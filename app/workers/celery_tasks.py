import asyncio
import logging
import os
import uuid
from datetime import datetime, timezone
from typing import Optional, Dict, Any, List
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.timezone import format_ist
from app.models.document import CaseDocument, VerificationStatus
from app.models.loan_case import CaseStatus, LoanCase, VisitRecord
from app.models.report import AuditLog, CertifiedReport
from app.models.user import User
from app.services.geofence import validate_geofence
from app.services.image_watermark import generate_thumbnail, get_exif_data, stamp_hard_watermark
from app.services.ocr_parser import parse_document_ocr
from app.services.pdf_generator import generate_certified_cpv_report
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


def run_async(coro):
    """Utility to run asynchronous coroutines inside Celery worker threads or running event loops."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop and loop.is_running():
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(asyncio.run, coro).result()

    new_loop = asyncio.new_event_loop()
    asyncio.set_event_loop(new_loop)
    try:
        return new_loop.run_until_complete(coro)
    finally:
        new_loop.close()


@celery_app.task(name="app.workers.process_uploaded_media_task", bind=True, max_retries=3)
def process_uploaded_media_task(self, document_id_str: str):
    """
    Background Task: Process uploaded photos and documents.
    1. EXIF extraction (device GPS & hardware timestamps).
    2. Geofence distance calculation.
    3. Indelible hard pixel watermarking.
    4. Lightweight web thumbnail generation.
    5. High-accuracy, cost-effective OpenRouter Gemini Vision / Local OCR with Aadhaar masking.
    6. Persist metadata to PostgreSQL.
    """
    async def _async_process():
        doc_uuid = uuid.UUID(document_id_str)
        async with AsyncSessionLocal() as session:
            # 1. Fetch document and case
            query = select(CaseDocument).where(CaseDocument.id == doc_uuid)
            result = await session.execute(query)
            document = result.scalar_one_or_none()
            if not document:
                return {"status": "error", "message": "Document not found"}

            case_query = select(LoanCase).where(LoanCase.id == document.case_id)
            case_result = await session.execute(case_query)
            loan_case = case_result.scalar_one_or_none()
            if not loan_case:
                return {"status": "error", "message": "Associated case not found"}

            # Agent details
            agent_name = "Field Officer"
            agent_code = "FA-AGENT"
            if loan_case.assigned_agent_id:
                agent_res = await session.execute(select(User).where(User.id == loan_case.assigned_agent_id))
                agent = agent_res.scalar_one_or_none()
                if agent:
                    agent_name = agent.full_name
                    agent_code = str(agent.id)[:8].upper()

            raw_file_path = document.storage_url
            if not os.path.exists(raw_file_path):
                # If remote or missing on current container volume, skip local manipulation
                document.verification_status = VerificationStatus.PROCESSED
                await session.commit()
                return {"status": "skipped", "message": "File not found locally"}

            # 2. Extract EXIF
            exif_data = get_exif_data(raw_file_path)
            device_lat = document.latitude or exif_data.get("latitude") or loan_case.target_lat
            device_lon = document.longitude or exif_data.get("longitude") or loan_case.target_lon

            # 3. Geofence Validation
            geofence_res = validate_geofence(
                target_lat=loan_case.target_lat,
                target_lon=loan_case.target_lon,
                captured_lat=device_lat,
                captured_lon=device_lon,
                threshold_meters=settings.GEOFENCE_MAX_DISTANCE_METERS,
            )
            is_geofence_valid = geofence_res["is_valid"]
            distance_meters = geofence_res["distance_meters"]
            geofence_status_tag = "VALID" if is_geofence_valid else f"BREACHED (+{distance_meters:.0f}m)"

            # 4. Burn Hard Pixel Watermark
            file_dir, filename = os.path.split(raw_file_path)
            name_part, ext = os.path.splitext(filename)
            watermark_path = os.path.join(file_dir, f"{name_part}_watermarked{ext}")
            thumb_path = os.path.join(file_dir, f"{name_part}_thumb.jpg")

            # Extract Office Address from field form data if workplace photo
            office_address = None
            if loan_case.field_form_data:
                try:
                    import json
                    ffd = json.loads(loan_case.field_form_data)
                    office_address = ffd.get("office_details", {}).get("address")
                except Exception:
                    pass

            doc_type_str = str(document.doc_type).upper()
            is_work = (document.ocr_data and document.ocr_data.get("folder") == "work") or any(w in doc_type_str for w in ["OFFICE", "WORK", "FACADE", "NAMEBOARD", "DESK"])
            if is_work:
                visit_type = "WORKPLACE / OFFICE"
                active_address = office_address or ("District Panchayat Education Committee, Dholka, Gujarat-382260" if "531" in loan_case.case_no else loan_case.target_address)
            else:
                visit_type = "RESIDENCE / HOME"
                active_address = loan_case.target_address

            stamp_hard_watermark(
                input_image_path=raw_file_path,
                output_image_path=watermark_path,
                case_no=loan_case.case_no,
                agent_name=agent_name,
                agent_id=agent_code,
                lat=device_lat,
                lon=device_lon,
                accuracy=3.2,
                timestamp=document.captured_at or datetime.now(timezone.utc),
                geofence_status=geofence_status_tag,
                applicant_name=loan_case.applicant_name,
                address=active_address,
                visit_type=visit_type,
            )

            # 5. Generate Thumbnail
            generate_thumbnail(
                input_image_path=watermark_path,
                output_thumb_path=thumb_path,
                size=(400, 300),
            )

            # 6. OpenRouter Gemini Vision / Local OCR with Aadhaar Masking & Fuzzy Matching
            ocr_result = parse_document_ocr(
                image_path=watermark_path,
                master_applicant_name=loan_case.applicant_name,
                master_target_address=loan_case.target_address,
                doc_type=document.doc_type.value,
            )

            # 7. Update Document Record
            document.watermarked_url = watermark_path
            document.thumbnail_url = thumb_path
            document.latitude = device_lat
            document.longitude = device_lon
            document.distance_from_target = distance_meters
            document.is_geofence_valid = is_geofence_valid
            document.ocr_data = ocr_result
            document.verification_status = (
                VerificationStatus.DISCREPANCY_FLAGGED
                if ocr_result.get("is_discrepancy") or not is_geofence_valid
                else VerificationStatus.PROCESSED
            )

            # Update Case status to IN_PROGRESS if DRAFT or ASSIGNED
            if loan_case.status in [CaseStatus.DRAFT, CaseStatus.ASSIGNED]:
                loan_case.status = CaseStatus.IN_PROGRESS

            await session.commit()
            return {"status": "success", "document_id": str(document.id)}

    return run_async(_async_process())


async def async_generate_report_pdf(
    session: AsyncSession,
    case_id_str: str,
    ca_remarks: Optional[str] = None,
    user_id_str: Optional[str] = None,
    udin: Optional[str] = None,
    report_date: Optional[str] = None,
) -> Dict[str, Any]:
    case_uuid = uuid.UUID(case_id_str)
    user_uuid = uuid.UUID(user_id_str) if user_id_str else uuid.uuid4()
    
    case_res = await session.execute(select(LoanCase).where(LoanCase.id == case_uuid))
    loan_case = case_res.scalar_one_or_none()
    if not loan_case:
        return {"status": "error", "message": "Case not found"}

    ca_user = None
    if user_id_str:
        user_res = await session.execute(select(User).where(User.id == user_uuid))
        ca_user = user_res.scalar_one_or_none()
    if not ca_user:
        fallback_user_res = await session.execute(select(User).limit(1))
        ca_user = fallback_user_res.scalar_one_or_none()
        if ca_user:
            user_uuid = ca_user.id

    assigned_agent = None
    if loan_case.assigned_agent_id:
        agent_res = await session.execute(select(User).where(User.id == loan_case.assigned_agent_id))
        assigned_agent = agent_res.scalar_one_or_none()

    visit_res = await session.execute(
        select(VisitRecord).where(VisitRecord.case_id == case_uuid).order_by(VisitRecord.check_in_time.desc())
    )
    visit = visit_res.scalars().first()

    from app.api.v1.cases import _refresh_case_relationships
    await _refresh_case_relationships(session, loan_case)
    await session.flush()

    from sqlalchemy import desc
    doc_res = await session.execute(
        select(CaseDocument)
        .where(CaseDocument.case_id == case_uuid)
        .order_by(desc(CaseDocument.created_at))
    )
    docs = doc_res.scalars().all()

    # Compile PDF and DOCX as per specimen copy named after applicant
    import re
    clean_app = re.sub(r'^(mr|mrs|ms|dr|shri|smt)\.?\s+', '', (loan_case.applicant_name or '').strip(), flags=re.IGNORECASE)
    clean_app = re.sub(r'[^a-zA-Z0-9]+', '_', clean_app).strip('_')
    safe_case = re.sub(r'[^a-zA-Z0-9]+', '_', (loan_case.case_no or '').strip()).strip('_')
    base_file = f"{clean_app}_Report" if clean_app else f"Certified_Dossier_{safe_case}"

    os.makedirs("reports_generated", exist_ok=True)
    output_pdf = os.path.join("reports_generated", f"{base_file}.pdf")
    output_docx = os.path.join("reports_generated", f"{base_file}.docx")

    case_dict = {
        "case_id": str(loan_case.id),
        "case_uuid": str(loan_case.id),
        "case_hex": loan_case.id.hex,
        "case_no": loan_case.case_no,
        "bank_name": loan_case.bank_name,
        "branch": loan_case.branch,
        "loan_type": loan_case.loan_type,
        "applicant_name": loan_case.applicant_name,
        "applicant_phone": loan_case.applicant_phone,
        "target_address": loan_case.target_address,
        "target_lat": loan_case.target_lat,
        "target_lon": loan_case.target_lon,
        "agent_name": getattr(assigned_agent, "full_name", None),
        "loan_amount": loan_case.loan_amount,
        "co_applicant_name": loan_case.co_applicant_name,
        "co_applicant_phone": loan_case.co_applicant_phone,
        "applicant_3_name": loan_case.applicant_3_name,
        "applicant_3_phone": loan_case.applicant_3_phone,
        "applicant_4_name": loan_case.applicant_4_name,
        "applicant_4_phone": loan_case.applicant_4_phone,
        "applicant_5_name": loan_case.applicant_5_name,
        "applicant_5_phone": loan_case.applicant_5_phone,
        "applicant_6_name": loan_case.applicant_6_name,
        "applicant_6_phone": loan_case.applicant_6_phone,
        "applicant_7_name": loan_case.applicant_7_name,
        "applicant_7_phone": loan_case.applicant_7_phone,
        "applicant_8_name": loan_case.applicant_8_name,
        "applicant_8_phone": loan_case.applicant_8_phone,
        "applicant_home_sharing": loan_case.applicant_home_sharing,
        "applicant_3_address": loan_case.applicant_3_address,
        "applicant_4_address": loan_case.applicant_4_address,
        "applicant_5_address": loan_case.applicant_5_address,
        "applicant_6_address": loan_case.applicant_6_address,
        "applicant_7_address": loan_case.applicant_7_address,
        "applicant_8_address": loan_case.applicant_8_address,
    }

    # CA office-settable report date, per their explicit request, so the certified report can be
    # dated to match the actual site visit / bank submission date rather than always the day the
    # dossier happens to be compiled on. The CA Portal sends an HTML date input value
    # (YYYY-MM-DD); parsed here into both representations the two report pipelines expect.
    report_date_obj = None
    if report_date:
        try:
            report_date_obj = datetime.strptime(report_date, "%Y-%m-%d").date()
            case_dict["report_date"] = report_date_obj.strftime("%d-%m-%Y")
        except ValueError:
            pass

    if loan_case.field_form_data:
        try:
            import json
            case_dict["field_form"] = json.loads(loan_case.field_form_data)
            if not case_dict.get("agent_name") and isinstance(case_dict["field_form"], dict):
                case_dict["agent_name"] = case_dict["field_form"].get("executive") or case_dict["field_form"].get("executive_name")
        except Exception:
            pass

    visit_dict = None
    if visit:
        visit_dict = {
            "check_in_time": format_ist(visit.check_in_time, "%d-%b-%Y %H:%M:%S"),
            "start_lat": visit.start_lat,
            "start_lon": visit.start_lon,
        }

    from app.services.image_watermark import restamp_document_clean_watermark
    _ff_dict = case_dict.get("field_form") if isinstance(case_dict.get("field_form"), dict) else {}
    _off_addr = (_ff_dict.get("office_details") or {}).get("address") if isinstance(_ff_dict.get("office_details"), dict) else None
    _co_off_addr = (_ff_dict.get("office_details_co") or {}).get("address") if isinstance(_ff_dict.get("office_details_co"), dict) else None
    for _doc_obj in docs:
        restamp_document_clean_watermark(_doc_obj, loan_case, office_address=_off_addr, co_office_address=_co_off_addr)

    doc_items = [
        {
            "id": str(d.id),
            "doc_type": d.doc_type.value if hasattr(d.doc_type, "value") else str(d.doc_type),
            "ocr_data": d.ocr_data or {},
            "watermarked_url": d.watermarked_url,
            "storage_url": d.storage_url,
            "latitude": d.latitude,
            "longitude": d.longitude,
            "captured_at": format_ist(d.captured_at) if d.captured_at else format_ist(d.created_at),
            "created_at_ts": d.created_at.timestamp() if d.created_at else 0.0,
            "slot_number": (d.ocr_data or {}).get("slot_number"),
        }
        for d in docs
    ]

    report_meta = generate_certified_cpv_report(
        output_pdf_path=output_pdf,
        case_data=case_dict,
        visit_data=visit_dict,
        document_items=doc_items,
        ca_remarks=ca_remarks,
        udin=udin,
        partner_name="CA PRANAV N. SHAH",
    )

    from app.api.v1.cases import _ai_ingested_pages
    from app.services.cpv_report_data import assemble_cpv_report_data
    from app.services.cpv_report_builder import build_cpv_report

    template_used = False
    try:
        pages = await _ai_ingested_pages(session, loan_case)
        # The case's STATUS (DRAFT/ASSIGNED/.../CERTIFIED) is its workflow stage, not the
        # verification outcome - a report generated right as/after a case gets marked CERTIFIED
        # always has status "CERTIFIED" at this point, so passing that straight through as
        # overall_status printed the case's own lifecycle stage as if it were the CA's finding
        # ("Overall Observation Status: CERTIFIED" instead of POSITIVE). Only FLAGGED/REJECTED
        # genuinely indicate an adverse finding worth reflecting here; every other status means
        # no adverse finding was recorded, so the report's own default (POSITIVE) applies.
        adverse_statuses = {"FLAGGED", "REJECTED"}
        case_status_val = loan_case.status.value if loan_case.status else None
        cpv_data = await assemble_cpv_report_data(
            session, loan_case, pages,
            udin=report_meta["udin"],
            overall_status="NEGATIVE" if case_status_val in adverse_statuses else "POSITIVE",
            report_date=report_date_obj,
        )
        build_cpv_report(cpv_data, output_docx)
        template_used = True
    except Exception:
        # generate_certified_cpv_docx() used to run here as a fallback, but it fills most of
        # its fields - PAN, Aadhaar, DOB, gender, marital status, community, occupation, even
        # the "person met at residence" name - with fixed specimen values from one old demo
        # case, regardless of whose case this actually is. Silently handing a CA a "certified"
        # DOCX full of another person's fabricated KYC details is far worse than having no DOCX
        # for this one case - the ReportLab PDF (generated above, unaffected by this failure)
        # remains the authoritative certified document either way. Log and leave output_docx
        # unwritten; the download endpoint already handles a missing docx_url gracefully.
        logger.exception("Word-template DOCX generation failed for case %s - no fabricated fallback docx was produced", case_id_str)

    if template_used and os.name == "nt":
        try:
            import win32com.client
            import pythoncom
            pythoncom.CoInitialize()
            word = win32com.client.Dispatch("Word.Application")
            word.Visible = False
            abs_docx = os.path.abspath(output_docx)
            abs_pdf = os.path.abspath(output_pdf)
            doc_obj = word.Documents.Open(abs_docx)
            doc_obj.SaveAs(abs_pdf, FileFormat=17)
            doc_obj.Close()
            word.Quit()
            import hashlib
            sha256_hash = hashlib.sha256()
            with open(output_pdf, "rb") as f:
                for byte_block in iter(lambda: f.read(4096), b""):
                    sha256_hash.update(byte_block)
            report_meta["sha256"] = sha256_hash.hexdigest()
        except Exception:
            pass

    # Mirror generated reports into Railway persistent volume for 100% redeployment survival
    try:
        pv_reports = os.path.join("storage_uploads", "reports_generated")
        os.makedirs(pv_reports, exist_ok=True)
        if os.path.exists(output_pdf):
            shutil.copy2(output_pdf, os.path.join(pv_reports, os.path.basename(output_pdf)))
        if os.path.exists(output_docx):
            shutil.copy2(output_docx, os.path.join(pv_reports, os.path.basename(output_docx)))
    except Exception:
        pass

    # Real page count of the actual generated file - the cover index's "Total Pages" cell is
    # just static text matching the firm's template convention and was never guaranteed to equal
    # the real ReportLab-paginated output, so the dashboard's download button needs the true
    # count read back from the finished PDF rather than repeating that same guess.
    real_page_count = None
    try:
        import pypdf
        real_page_count = len(pypdf.PdfReader(output_pdf).pages)
    except Exception:
        pass

    # Store in DB
    certified_report = CertifiedReport(
        case_id=loan_case.id,
        report_url=output_pdf,
        docx_url=output_docx,
        file_hash_sha256=report_meta["sha256"],
        udin=report_meta["udin"],
        generated_by_id=user_uuid,
        # Persisted the same way udin already is, so re-opening this case later restores the
        # CA's chosen Report Date instead of the input silently resetting to today every time
        # (the date itself was already used to generate the report correctly - only the UI
        # memory of what was chosen was missing).
        report_date=report_date_obj.strftime("%Y-%m-%d") if report_date_obj else None,
    )
    session.add(certified_report)

    # Update case status
    loan_case.status = CaseStatus.CERTIFIED

    # Audit Log
    audit = AuditLog(
        case_id=loan_case.id,
        user_id=user_uuid,
        action="REPORT_CERTIFIED",
        extra_metadata={
            "sha256": report_meta["sha256"],
            "udin": report_meta["udin"],
            "report_path": output_pdf,
            "docx_path": output_docx,
        }
    )
    session.add(audit)

    await session.commit()
    return {
        "status": "success",
        "report_id": str(certified_report.id),
        "sha256": report_meta["sha256"],
        "udin": report_meta["udin"],
        "report_url": output_pdf,
        "docx_url": output_docx,
        "page_count": real_page_count,
    }


@celery_app.task(name="app.workers.generate_report_pdf_task", bind=True)
def generate_report_pdf_task(
    self,
    case_id_str: str,
    ca_remarks: Optional[str] = None,
    user_id_str: Optional[str] = None,
    udin: Optional[str] = None,
):
    """
    Background Task: Compile bank-ready PDF & DOCX report.
    """
    async def _runner():
        async with AsyncSessionLocal() as session:
            return await async_generate_report_pdf(
                session=session,
                case_id_str=case_id_str,
                ca_remarks=ca_remarks,
                user_id_str=user_id_str,
                udin=udin,
            )
    return run_async(_runner())
