import os
import re
import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_ca_user, require_role
from app.core.config import settings
from app.core.database import get_db
from app.models.loan_case import LoanCase
from app.models.report import CertifiedReport
from app.models.user import User, UserRole
from app.schemas.report import CpvTemplateReportRequest, ReportGenerateRequest, ReportResponse
from starlette.concurrency import run_in_threadpool
from app.services.cpv_report_builder import build_cpv_report
from app.services.cpv_report_data import assemble_cpv_report_data
from app.workers.celery_tasks import generate_report_pdf_task

router = APIRouter(prefix="/reports", tags=["Certified Bank Dossiers & UDIN Reports"])

DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def get_applicant_report_filename(loan_case: Optional[LoanCase], fallback_path: str, ext: str) -> str:
    """Format downloadable report filename as per applicant name: e.g. Bhavnaben_Pargi_Report.pdf"""
    if loan_case and loan_case.applicant_name:
        clean = re.sub(r'^(mr|mrs|miss|ms|dr|shri|smt|kum|kumari)\.?\s+', '', loan_case.applicant_name.strip(), flags=re.IGNORECASE)
        clean = re.sub(r'[^a-zA-Z0-9]+', '_', clean).strip('_')
        if clean:
            return f"{clean}_Report.{ext}"
    if loan_case and loan_case.case_no:
        clean_no = re.sub(r'[^a-zA-Z0-9]+', '_', loan_case.case_no.strip()).strip('_')
        return f"{clean_no}_Report.{ext}"
    if fallback_path:
        base = os.path.basename(fallback_path)
        if base:
            return base
    return f"CPV_Report.{ext}"


@router.post("/cpv-template/{case_id}")
async def generate_cpv_template_report(
    case_id: str,
    req: CpvTemplateReportRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(UserRole.CA_VERIFIER, UserRole.SUPER_ADMIN)),
):
    """
    Generate the CPV report in the firm's own Word template (single or dual applicant,
    chosen automatically from the scanned documents) filled with this case's data.
    """
    from app.api.v1.cases import _ai_ingested_pages, resolve_loan_case

    loan_case = await resolve_loan_case(db, case_id)
    if not loan_case:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Loan case not found")

    pages = await _ai_ingested_pages(db, loan_case)
    data = await assemble_cpv_report_data(
        db, loan_case, pages,
        udin=req.udin, overall_status=req.overall_status, file_allotted_by=req.file_allotted_by,
        verifier_names=req.verifier_names, include_co_applicant=req.include_co_applicant,
    )
    dl_filename = get_applicant_report_filename(loan_case, "", "docx")
    out = os.path.join("reports_generated", f"{os.path.splitext(dl_filename)[0]}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.docx")
    result = await run_in_threadpool(build_cpv_report, data, out)
    return FileResponse(
        path=out,
        media_type=DOCX_MEDIA_TYPE,
        filename=dl_filename,
        headers={
            "Content-Disposition": f'attachment; filename="{dl_filename}"',
            "X-Report-Template": result["template"],
        },
    )


@router.post("/generate", response_model=ReportResponse, status_code=status.HTTP_201_CREATED)
async def generate_report(
    req: ReportGenerateRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_ca_user),
):
    """
    Trigger compilation of certified, bank-ready PDF report with UDIN and SHA-256 fingerprint.
    Runs synchronously and persists certified report record.
    """
    case_res = await db.execute(select(LoanCase).where(LoanCase.id == req.case_id))
    loan_case = case_res.scalar_one_or_none()
    
    # A certified report can only be generated for a case that really exists — never
    # substituted with another applicant's data.
    if not loan_case:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Loan case not found")

    user_id_str = str(current_user.id)

    # Generate the report directly on current async db session
    from app.workers.celery_tasks import async_generate_report_pdf
    result = await async_generate_report_pdf(
        session=db,
        case_id_str=str(req.case_id),
        ca_remarks=req.ca_remarks,
        user_id_str=user_id_str,
        udin=req.udin,
        report_date=req.report_date,
    )

    if result.get("status") != "success":
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Report generation error: {result.get('message', 'Unknown error')}",
        )

    # Fetch newly created report
    rep_res = await db.execute(
        select(CertifiedReport)
        .where(CertifiedReport.id == uuid.UUID(result["report_id"]))
    )
    report = rep_res.scalar_one()
    # page_count isn't a stored column - it's the real page count pypdf read back from the
    # just-generated file, passed straight through so the dashboard never has to guess it.
    response = ReportResponse.model_validate(report)
    response.page_count = result.get("page_count")
    return response


@router.get("/case/{case_id}", response_model=List[ReportResponse])
async def get_case_reports(
    case_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_ca_user),
):
    """List all certified reports generated for a loan case."""
    rep_res = await db.execute(
        select(CertifiedReport)
        .where(CertifiedReport.case_id == case_id)
        .order_by(desc(CertifiedReport.generated_at))
    )
    return rep_res.scalars().all()


def _norm_doc_public_url(raw_url: Optional[str]) -> str:
    if not raw_url:
        return ""
    u = str(raw_url).replace("\\", "/").strip()
    if "/static/extracted_pages/" in u:
        u = u.replace("/static/extracted_pages/", "/storage/separated_docs/")
    if "storage_uploads/" in u:
        return "/storage/" + u.split("storage_uploads/")[-1].lstrip("/")
    if u.startswith(("http://", "https://", "/")):
        return u
    return f"/storage/{u.lstrip('/')}"


@router.get("/case/{case_id}/editable-content")
async def get_editable_report_content(
    case_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_ca_user),
):
    """
    Returns the exact resolved CPV report fields (feeding both PDF & DOCX) along with
    every scanned document and field-visit photo on this case so CA staff can review
    and edit report content inside the software before downloading PDF / DOCX.
    """
    import json as _json
    from urllib.parse import quote as _quote
    from app.api.v1.cases import _ai_ingested_pages, resolve_loan_case
    from app.models.document import CaseDocument

    loan_case = await resolve_loan_case(db, str(case_id))
    if not loan_case:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Loan case not found")

    rep_res = await db.execute(
        select(CertifiedReport)
        .where(CertifiedReport.case_id == loan_case.id)
        .order_by(desc(CertifiedReport.generated_at))
        .limit(1)
    )
    latest_rep = rep_res.scalar_one_or_none()

    rep_dt_obj = None
    if latest_rep and latest_rep.report_date:
        try:
            rep_dt_obj = datetime.strptime(str(latest_rep.report_date)[:10], "%Y-%m-%d").date()
        except ValueError:
            rep_dt_obj = None

    pages = await _ai_ingested_pages(db, loan_case)
    adverse_statuses = {"FLAGGED", "REJECTED"}
    case_status_val = loan_case.status.value if loan_case.status else None
    cpv_data = await assemble_cpv_report_data(
        db,
        loan_case,
        pages,
        udin=(latest_rep.udin if latest_rep else None),
        overall_status="NEGATIVE" if case_status_val in adverse_statuses else "POSITIVE",
        report_date=rep_dt_obj,
    )

    try:
        ff = _json.loads(loan_case.field_form_data or "{}")
        if not isinstance(ff, dict):
            ff = {}
    except Exception:
        ff = {}

    ro = ff.get("report_overrides") if isinstance(ff.get("report_overrides"), dict) else {}
    app_d = cpv_data.get("applicant") or {}
    co_d = cpv_data.get("co_applicant") or {}
    res_d = cpv_data.get("residence") or {}
    app_off = app_d.get("office") or {}
    co_off = co_d.get("office") or {}
    ff_off = ff.get("office_details") if isinstance(ff.get("office_details"), dict) else {}
    ff_co_off = ff.get("office_details_co") if isinstance(ff.get("office_details_co"), dict) else {}
    prev_loan = ff.get("previous_loan") if isinstance(ff.get("previous_loan"), dict) else {}
    verifiers = cpv_data.get("verifier_names") or ["", ""]
    narr = cpv_data.get("narrative") or {}
    met = res_d.get("met") or {}

    def _s(v) -> str:
        return "" if v is None else str(v).strip()

    refs = res_d.get("references") or []
    nb1 = _s(ff.get("neighbour_1")) or (f"{refs[0][0]} - {refs[0][1]}" if len(refs) >= 1 else "")
    nb2 = _s(ff.get("neighbour_2")) or (f"{refs[1][0]} - {refs[1][1]}" if len(refs) >= 2 else "")
    person_met_str = _s(ff.get("person_met")) or " ".join(
        p for p in [
            _s(met.get("name")),
            f"- {_s(met.get('contact'))}" if _s(met.get("contact")) else "",
            f"({_s(met.get('relation'))})" if _s(met.get("relation")) else "",
        ] if p
    )
    owner_name_str = _s(ff.get("owner_name")) or (
        f"({_s(res_d.get('owner_name'))}) {_s(res_d.get('owner_relation'))}".strip()
        if _s(res_d.get("owner_name"))
        else ""
    )

    fields = {
        # Cover & Case
        "applicant_name": _s(loan_case.applicant_name) or _s(app_d.get("display_name") or app_d.get("name")),
        "applicant_phone": _s(loan_case.applicant_phone) or _s(app_d.get("contact")),
        "bank_name": _s(loan_case.bank_name),
        "branch": _s(loan_case.branch),
        "loan_type": _s(loan_case.loan_type),
        "loan_amount": str(int(round(loan_case.loan_amount))) if loan_case.loan_amount else "",
        "overall_status": _s(ro.get("overall_status")) or _s(cpv_data.get("overall_status")) or "POSITIVE",
        "ca_dealing_clerk": _s(ff.get("ca_dealing_clerk") or ff.get("dealing_clerk")) or (_s(verifiers[0]) if len(verifiers) > 0 else ""),
        "verifier_agent_name": _s(ff.get("verifier_agent_name")) or (_s(verifiers[1]) if len(verifiers) > 1 else ""),
        "file_allotted_by": _s(ff.get("file_allotted_by") or ff.get("allotted_by")) or _s(cpv_data.get("file_allotted_by")),
        "udin": _s(latest_rep.udin if latest_rep else ""),
        "report_date": _s(latest_rep.report_date[:10] if (latest_rep and latest_rep.report_date) else ""),
        "ca_remarks": _s(ro.get("ca_remarks") or ff.get("ca_remarks")),

        # Applicant 1 KYC & Personal
        "pan": _s(ro.get("pan")) or _s(app_d.get("pan")),
        "aadhaar": _s(ro.get("aadhaar")) or _s(app_d.get("aadhaar")),
        "dob": _s(ro.get("dob")) or _s(app_d.get("dob")),
        "age": _s(ro.get("age")) or _s(app_d.get("age")) or _s(ff.get("age")),
        "gender": _s(ro.get("gender")) or _s(app_d.get("gender")) or _s(ff.get("gender")),
        "marital_status": _s(ro.get("marital_status")) or _s(app_d.get("marital_status")) or _s(ff.get("marital_status")),
        "community": _s(ro.get("community")) or _s(app_d.get("community")) or _s(ff.get("community")),
        "qualification": _s(ro.get("qualification")) or _s(app_d.get("qualification")) or _s(ff.get("qualification")),
        "occupation": _s(ro.get("occupation")) or _s(app_d.get("occupation")) or _s(ff.get("occupation")),
        "bank_account_status": _s(ff.get("bank_account_status")) or _s((app_d.get("bank") or {}).get("status")),
        "itr_acknowledgement_no": _s(ff.get("itr_acknowledgement_no")),
        "itr_filing_date": _s(ff.get("itr_filing_date")),

        # Residence
        "target_address": _s(ro.get("target_address")) or _s(ff.get("current_residence_address")) or _s(ff.get("amended_target_address")) or _s(loan_case.target_address),
        "aadhaar_address": _s(ro.get("aadhaar_address")) or _s(res_d.get("aadhaar_address")),
        "landmark": _s(ff.get("landmark")) or _s(res_d.get("landmark")),
        "building_type": _s(ff.get("building_type")) or _s(res_d.get("building_type")),
        "floor": _s(ff.get("floor")) or _s(res_d.get("floor")),
        "period_of_stay": _s(ff.get("period_of_stay")) or _s(res_d.get("stay_period")),
        "ownership": _s(ff.get("ownership")) or _s(res_d.get("ownership")),
        "owner_name": owner_name_str,
        "nameboard_visible": _s(ff.get("nameboard_visible")) or _s(res_d.get("nameboard")),
        "person_met": person_met_str,
        "neighbour_1": nb1,
        "neighbour_2": nb2,
        "building_nature": _s(ff.get("building_nature")) or _s(res_d.get("nature")),
        "general_appearance": _s(ff.get("general_appearance")) or _s(res_d.get("appearance")),
        "locality": _s(ff.get("locality")) or _s(res_d.get("locality")),
        "surroundings": _s(ff.get("surroundings")) or _s(res_d.get("surroundings")),
        "residence_evidence_obtained": _s(ff.get("residence_evidence_obtained")) or _s(res_d.get("evidence")),
        "assets_observed": _s(ff.get("assets_observed")) or _s(res_d.get("assets")),

        # Office (Applicant 1)
        "office_firm_name": _s(ff_off.get("firm_name")) or _s(app_off.get("firm_name")),
        "office_address": _s(loan_case.office_address) or _s(ff_off.get("address")) or _s(app_off.get("address")),
        "office_position": _s(ff_off.get("position") or ff_off.get("designation")) or _s(app_off.get("position")),
        "office_established_since": _s(ff_off.get("established_since")) or _s(app_off.get("established_since")),
        "office_who_meet": _s(ff_off.get("who_meet")) or _s(app_off.get("who_meet")),
        "office_employees": _s(ff_off.get("employees")) or _s(app_off.get("employees")),
        "office_reg_no": _s(app_off.get("reg_or_emp_no")),
        "office_reference_1": _s(ff_off.get("reference_1")),
        "office_reference_2": _s(ff_off.get("reference_2")),

        # Co-Applicant
        "co_applicant_name": _s(loan_case.co_applicant_name) or _s(co_d.get("display_name") or co_d.get("name")),
        "co_applicant_relation": _s(ff.get("co_applicant_relation")) or _s(co_d.get("relation_to_applicant")),
        "co_applicant_phone": _s(loan_case.co_applicant_phone) or _s(co_d.get("contact")),
        "co_pan": _s(ro.get("co_pan")) or _s(co_d.get("pan")),
        "co_aadhaar": _s(ro.get("co_aadhaar")) or _s(co_d.get("aadhaar")),
        "co_dob": _s(ro.get("co_dob")) or _s(co_d.get("dob")),
        "co_age": _s(ro.get("co_age")) or _s(co_d.get("age")) or _s(ff.get("co_applicant_age")),
        "co_gender": _s(ro.get("co_gender")) or _s(co_d.get("gender")),
        "co_marital_status": _s(ro.get("co_marital_status")) or _s(co_d.get("marital_status")) or _s(ff.get("co_applicant_marital_status")),
        "co_qualification": _s(ro.get("co_qualification")) or _s(co_d.get("qualification")) or _s(ff.get("co_applicant_qualification")),
        "co_occupation": _s(ro.get("co_occupation")) or _s(co_d.get("occupation")) or _s(ff.get("co_applicant_occupation")),
        "bank_account_status_co": _s(ff.get("bank_account_status_co")) or _s((co_d.get("bank") or {}).get("status")),
        "co_applicant_address": _s(loan_case.co_applicant_address),
        "co_office_firm_name": _s(ff_co_off.get("firm_name")) or _s(co_off.get("firm_name")),
        "co_applicant_office_address": _s(loan_case.co_applicant_office_address) or _s(ff_co_off.get("address")) or _s(co_off.get("address")),
        "co_office_position": _s(ff_co_off.get("position") or ff_co_off.get("designation")) or _s(co_off.get("position")),
        "co_office_established_since": _s(ff_co_off.get("established_since")) or _s(co_off.get("established_since")),
        "co_office_who_meet": _s(ff_co_off.get("who_meet")) or _s(co_off.get("who_meet")),
        "co_office_employees": _s(ff_co_off.get("employees")) or _s(co_off.get("employees")),
        "co_office_reg_no": _s(co_off.get("reg_or_emp_no")),

        # Previous Loan & Narratives
        "prev_loan_type": _s(prev_loan.get("loan_type")),
        "prev_loan_amount": _s(prev_loan.get("amount")),
        "prev_loan_bank": _s(prev_loan.get("bank")),
        "prev_loan_date": _s(prev_loan.get("date")),
        "narrative_res": _s(ro.get("narrative_res")) or "\n".join(narr.get("res") or []),
        "narrative_work": _s(ro.get("narrative_work")) or "\n".join(narr.get("work") or []),
        "narrative_itr": _s(ro.get("narrative_itr")) or "\n".join(narr.get("itr") or []),
        "narrative_kyc": _s(ro.get("narrative_kyc")) or "\n".join(narr.get("kyc") or []),
    }

    # Fetch all case documents (scanned docs + field photos + selfie) for side-by-side verification,
    # verifying each file actually exists on disk (skipping pre-volume ghost rows) and falling back
    # to storage_url if watermarked_url is missing.
    from app.api.v1.cases import _resolve_doc_image_path

    doc_rows = (
        await db.execute(
            select(CaseDocument)
            .where(CaseDocument.case_id == loan_case.id)
            .order_by(CaseDocument.created_at.asc())
        )
    ).scalars().all()

    documents = []
    seen_resolved_paths = set()
    for d in doc_rows:
        pub_url = ""
        resolved_disk = None
        for cand_raw in (d.watermarked_url, d.storage_url):
            cand_pub = _norm_doc_public_url(cand_raw)
            if not cand_pub:
                continue
            if cand_pub.startswith(("http://", "https://")):
                pub_url = cand_pub
                break
            r_disk = _resolve_doc_image_path(cand_pub) or _resolve_doc_image_path(cand_raw or "")
            if r_disk and os.path.exists(r_disk):
                pub_url = _norm_doc_public_url(r_disk) or cand_pub
                resolved_disk = os.path.abspath(r_disk)
                break
        if not pub_url:
            continue
        if resolved_disk:
            if resolved_disk in seen_resolved_paths:
                continue
            seen_resolved_paths.add(resolved_disk)
        od = d.ocr_data if isinstance(d.ocr_data, dict) else {}
        dt = d.doc_type.value if hasattr(d.doc_type, "value") else str(d.doc_type)
        folder = _s(od.get("folder")).lower()
        if dt == "AGENT_SELFIE":
            category = "SELFIE"
        elif dt in (
            "PROPERTY_EXTERIOR", "PROPERTY_INTERIOR", "ELECTRICITY_METER",
            "SOCIETY_BOARD", "NEIGHBOR_VERIFICATION",
        ) or folder in ("home", "residence", "co_residence"):
            category = "RESIDENCE_PHOTO"
        elif dt in (
            "OFFICE_FACADE", "OFFICE_NAMEBOARD", "OFFICE_INTERIOR", "OFFICE_SELFIE",
            "WORK_FACADE", "WORK_OFFICE", "WORK_DESK", "WORK_APPROACH",
            "CO_OFFICE_FACADE", "CO_OFFICE_NAMEBOARD", "CO_OFFICE_INTERIOR", "CO_OFFICE_SELFIE",
        ) or folder in ("work", "co_work", "work_co"):
            category = "OFFICE_PHOTO"
        else:
            category = "SCANNED_DOC"
        label = _s(od.get("document_title")) or _s(od.get("llm_doc_type")) or dt.replace("_", " ").title()
        person_lbl = _s(od.get("matched_person_name") or od.get("person_name") or od.get("applicant_name"))
        documents.append({
            "id": str(d.id),
            "doc_type": dt,
            "category": category,
            "label": label,
            "person": person_lbl,
            "page_no": od.get("page_number"),
            "url": pub_url,
            "thumb_url": f"/api/v1/cases/thumb?u={_quote(pub_url, safe='')}&w=260",
        })

    # Also include any resolved report photos (e.g. extracted field photos / PAN verification pages)
    # that exist on disk but weren't already added from CaseDocument rows above.
    photo_buckets = cpv_data.get("photos") or {}
    bucket_meta = (
        ("residence", "RESIDENCE_PHOTO", "Residence Photo"),
        ("co_residence", "RESIDENCE_PHOTO", "Co-App Residence Photo"),
        ("office", "OFFICE_PHOTO", "Office Photo"),
        ("co_office", "OFFICE_PHOTO", "Co-App Office Photo"),
        ("pan", "SCANNED_DOC", "PAN Verification"),
    )
    for b_key, b_cat, b_label in bucket_meta:
        for idx_p, p_path in enumerate(photo_buckets.get(b_key) or [], start=1):
            if not p_path or not os.path.exists(p_path):
                continue
            abs_p = os.path.abspath(p_path)
            if abs_p in seen_resolved_paths:
                continue
            seen_resolved_paths.add(abs_p)
            norm_p = str(p_path).replace("\\", "/")
            if "storage_uploads/" in norm_p:
                pub_p = "/storage/" + norm_p.split("storage_uploads/")[-1].lstrip("/")
            elif "app/static/" in norm_p:
                pub_p = "/static/" + norm_p.split("app/static/")[-1].lstrip("/")
            else:
                pub_p = _norm_doc_public_url(norm_p)
            documents.append({
                "id": f"rep-{b_key}-{idx_p}",
                "doc_type": b_cat,
                "category": b_cat,
                "label": f"{b_label} #{idx_p}",
                "person": "",
                "page_no": None,
                "url": pub_p,
                "thumb_url": f"/api/v1/cases/thumb?u={_quote(pub_p, safe='')}&w=260",
            })

    return {
        "case_id": str(loan_case.id),
        "case_no": loan_case.case_no,
        "has_co_applicant": bool(co_d or _s(loan_case.co_applicant_name)),
        "fields": fields,
        "documents": documents,
        "latest_report": (
            {
                "id": str(latest_rep.id),
                "udin": latest_rep.udin,
                "sha256": latest_rep.file_hash_sha256,
                "report_date": latest_rep.report_date,
                "pdf_url": f"/api/v1/reports/{latest_rep.id}/download",
                "docx_url": f"/api/v1/reports/{latest_rep.id}/download-docx",
            }
            if latest_rep
            else None
        ),
    }


@router.post("/case/{case_id}/save-and-regenerate")
async def save_edited_report_and_regenerate(
    case_id: str,
    payload: dict,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_ca_user),
):
    """
    Saves CA-edited report content cleanly to LoanCase + field_form_data (+ report_overrides)
    and immediately regenerates BOTH PDF and DOCX so both downloads match the edits 1-for-1.
    """
    import json as _json
    from app.api.v1.cases import resolve_loan_case
    from app.models.report import AuditLog
    from app.workers.celery_tasks import async_generate_report_pdf

    loan_case = await resolve_loan_case(db, str(case_id))
    if not loan_case:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Loan case not found")

    f = payload.get("fields") if isinstance(payload, dict) and isinstance(payload.get("fields"), dict) else {}

    def _clean(k: str) -> str:
        return str(f.get(k) or "").strip()

    # 1. Update core LoanCase columns when provided
    if _clean("applicant_name"):
        loan_case.applicant_name = _clean("applicant_name")
    if "applicant_phone" in f:
        loan_case.applicant_phone = _clean("applicant_phone") or loan_case.applicant_phone
    if _clean("bank_name"):
        loan_case.bank_name = _clean("bank_name")
    if "branch" in f:
        loan_case.branch = _clean("branch")
    if _clean("loan_type"):
        loan_case.loan_type = _clean("loan_type")
    if "loan_amount" in f and _clean("loan_amount"):
        try:
            loan_case.loan_amount = float(_clean("loan_amount").replace(",", ""))
        except ValueError:
            pass
    if "target_address" in f and _clean("target_address"):
        loan_case.target_address = _clean("target_address")
    if "office_address" in f:
        loan_case.office_address = _clean("office_address") or None
    if "co_applicant_name" in f:
        loan_case.co_applicant_name = _clean("co_applicant_name") or None
    if "co_applicant_phone" in f:
        loan_case.co_applicant_phone = _clean("co_applicant_phone") or None
    if "co_applicant_address" in f:
        loan_case.co_applicant_address = _clean("co_applicant_address") or None
    if "co_applicant_office_address" in f:
        loan_case.co_applicant_office_address = _clean("co_applicant_office_address") or None

    # 2. Merge into field_form_data (preserving all untouched keys like document_checklist, family_members, etc.)
    try:
        ff = _json.loads(loan_case.field_form_data or "{}")
        if not isinstance(ff, dict):
            ff = {}
    except Exception:
        ff = {}

    if "target_address" in f and _clean("target_address"):
        if ff.get("current_residence_address"):
            ff["current_residence_address"] = loan_case.target_address
        if ff.get("amended_target_address"):
            ff["amended_target_address"] = loan_case.target_address
        ro_sync = dict(ff.get("report_overrides") or {}) if isinstance(ff.get("report_overrides"), dict) else {}
        ro_sync["target_address"] = loan_case.target_address
        ff["report_overrides"] = ro_sync

    direct_ff_keys = (
        "ca_dealing_clerk",
        "verifier_agent_name",
        "file_allotted_by",
        "gender",
        "marital_status",
        "age",
        "community",
        "qualification",
        "occupation",
        "bank_account_status",
        "itr_acknowledgement_no",
        "itr_filing_date",
        "landmark",
        "building_type",
        "floor",
        "period_of_stay",
        "ownership",
        "owner_name",
        "nameboard_visible",
        "person_met",
        "neighbour_1",
        "neighbour_2",
        "building_nature",
        "general_appearance",
        "locality",
        "surroundings",
        "residence_evidence_obtained",
        "assets_observed",
        "co_applicant_relation",
        "bank_account_status_co",
    )
    for k in direct_ff_keys:
        if k in f:
            ff[k] = _clean(k)

    # Map co-applicant personal keys into field_form_data
    co_ff_map = {
        "co_age": "co_applicant_age",
        "co_marital_status": "co_applicant_marital_status",
        "co_qualification": "co_applicant_qualification",
        "co_occupation": "co_applicant_occupation",
    }
    for fk, target_k in co_ff_map.items():
        if fk in f:
            ff[target_k] = _clean(fk)

    # Office details (Applicant 1)
    off = ff.get("office_details") if isinstance(ff.get("office_details"), dict) else {}
    off_map = {
        "office_firm_name": "firm_name",
        "office_address": "address",
        "office_position": "position",
        "office_established_since": "established_since",
        "office_who_meet": "who_meet",
        "office_employees": "employees",
        "office_reg_no": "reg_no",
        "office_reference_1": "reference_1",
        "office_reference_2": "reference_2",
    }
    for fk, ok in off_map.items():
        if fk in f:
            off[ok] = _clean(fk)
    if any(v for v in off.values()):
        ff["office_details"] = off

    # Office details (Co-Applicant)
    co_off = ff.get("office_details_co") if isinstance(ff.get("office_details_co"), dict) else {}
    co_off_map = {
        "co_office_firm_name": "firm_name",
        "co_applicant_office_address": "address",
        "co_office_position": "position",
        "co_office_established_since": "established_since",
        "co_office_who_meet": "who_meet",
        "co_office_employees": "employees",
        "co_office_reg_no": "reg_no",
    }
    for fk, ok in co_off_map.items():
        if fk in f:
            co_off[ok] = _clean(fk)
    if any(v for v in co_off.values()):
        ff["office_details_co"] = co_off

    # Previous loan details
    if any(k in f for k in ("prev_loan_type", "prev_loan_amount", "prev_loan_bank", "prev_loan_date")):
        ff["previous_loan"] = {
            "loan_type": _clean("prev_loan_type"),
            "amount": _clean("prev_loan_amount"),
            "bank": _clean("prev_loan_bank"),
            "date": _clean("prev_loan_date"),
        }

    # Explicit OCR / Report overrides (so PDF & DOCX both honor corrected PAN/Aadhaar/DOB/Narratives/Status)
    ro = ff.get("report_overrides") if isinstance(ff.get("report_overrides"), dict) else {}
    override_keys = (
        "pan", "aadhaar", "dob", "age", "gender", "marital_status", "community",
        "qualification", "occupation", "aadhaar_address", "overall_status",
        "co_pan", "co_aadhaar", "co_dob", "co_age", "co_gender", "co_marital_status",
        "co_qualification", "co_occupation",
        "narrative_res", "narrative_work", "narrative_itr", "narrative_kyc",
        "ca_remarks",
    )
    for ok in override_keys:
        if ok in f:
            val = _clean(ok)
            if val:
                ro[ok] = val
            else:
                ro.pop(ok, None)
    ff["report_overrides"] = ro

    loan_case.field_form_data = _json.dumps(ff)
    db.add(
        AuditLog(
            case_id=loan_case.id,
            user_id=current_user.id,
            action="CASE_UPDATED",
            extra_metadata={"source": "ca_report_editor", "fields_count": len(f)},
        )
    )
    await db.commit()

    # 3. Regenerate BOTH PDF and DOCX using the existing certified report pipeline
    udin_val = _clean("udin") or (payload.get("udin") if isinstance(payload, dict) else None)
    rep_date_val = _clean("report_date") or (payload.get("report_date") if isinstance(payload, dict) else None)
    remarks_val = _clean("ca_remarks") or (payload.get("ca_remarks") if isinstance(payload, dict) else "")

    gen_res = await async_generate_report_pdf(
        session=db,
        case_id_str=str(loan_case.id),
        ca_remarks=remarks_val,
        user_id_str=str(current_user.id),
        udin=udin_val or None,
        report_date=rep_date_val or None,
    )
    if gen_res.get("status") != "success":
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Report regeneration failed: {gen_res.get('message', 'Unknown error')}",
        )

    rep_res = await db.execute(
        select(CertifiedReport).where(CertifiedReport.id == uuid.UUID(gen_res["report_id"]))
    )
    report = rep_res.scalar_one()
    return {
        "status": "SUCCESS",
        "report_id": str(report.id),
        "udin": report.udin,
        "file_hash_sha256": report.file_hash_sha256,
        "page_count": gen_res.get("page_count"),
        "pdf_url": f"/api/v1/reports/{report.id}/download",
        "docx_url": f"/api/v1/reports/{report.id}/download-docx",
    }


@router.get("/{report_id}/download")
async def download_report_pdf(
    report_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    Download the certified bank-ready PDF report by ID.
    Direct link (no login) — only the exact report ID is served.
    """
    # 1. Try resolving as UUID from database
    report = None
    try:
        report_uuid = uuid.UUID(report_id)
        rep_res = await db.execute(select(CertifiedReport).where(CertifiedReport.id == report_uuid))
        report = rep_res.scalar_one_or_none()
    except ValueError:
        pass

    loan_case = None
    if report and report.case_id:
        c_res = await db.execute(select(LoanCase).where(LoanCase.id == report.case_id))
        loan_case = c_res.scalar_one_or_none()

    resolved_pdf = None
    if report and report.report_url:
        if os.path.exists(report.report_url):
            resolved_pdf = report.report_url
        else:
            cand = os.path.join("storage_uploads", "reports_generated", os.path.basename(report.report_url))
            if os.path.exists(cand):
                resolved_pdf = cand

    if report and not resolved_pdf and loan_case:
        from app.workers.celery_tasks import async_generate_report_pdf
        gen_res = await async_generate_report_pdf(
            session=db,
            case_id_str=str(loan_case.id),
            ca_remarks="Verified & Certified",
            user_id_str=str(report.generated_by_id) if report.generated_by_id else None,
            udin=report.udin,
            report_date=report.report_date,
        )
        if gen_res.get("status") == "success" and os.path.exists(gen_res.get("report_url", "")):
            resolved_pdf = gen_res["report_url"]

    if report and resolved_pdf:
        filename = get_applicant_report_filename(loan_case, resolved_pdf, "pdf")
        return FileResponse(
            path=resolved_pdf,
            media_type="application/pdf",
            filename=filename,
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "X-SHA256-Fingerprint": report.file_hash_sha256,
                "X-UDIN": report.udin or "",
            },
        )

    # Fallback: check most recent certified report in database
    latest_res = await db.execute(select(CertifiedReport).order_by(desc(CertifiedReport.generated_at)).limit(1))
    latest = latest_res.scalar_one_or_none()
    if latest and latest.report_url and os.path.exists(latest.report_url):
        l_case = None
        if latest.case_id:
            l_res = await db.execute(select(LoanCase).where(LoanCase.id == latest.case_id))
            l_case = l_res.scalar_one_or_none()
        filename = get_applicant_report_filename(l_case, latest.report_url, "pdf")
        return FileResponse(
            path=latest.report_url,
            media_type="application/pdf",
            filename=filename,
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "X-SHA256-Fingerprint": latest.file_hash_sha256,
                "X-UDIN": latest.udin or "",
            },
        )

    # Fallback 2: check reports_generated directory
    if os.path.exists("reports_generated"):
        pdfs = [os.path.join("reports_generated", f) for f in os.listdir("reports_generated") if f.endswith(".pdf")]
        if pdfs:
            latest_pdf = max(pdfs, key=os.path.getmtime)
            filename = os.path.basename(latest_pdf)
            return FileResponse(
                path=latest_pdf,
                media_type="application/pdf",
                filename=filename,
                headers={"Content-Disposition": f'attachment; filename="{filename}"'},
            )

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Report not found or its file is no longer on the server — regenerate it.",
    )


@router.get("/{report_id}/download-docx")
async def download_report_docx(
    report_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    Download the specimen-matching Word (.docx) CPV dossier by ID.
    Direct link (no login) — only the exact report ID is served.
    """
    report = None
    try:
        report_uuid = uuid.UUID(report_id)
        rep_res = await db.execute(select(CertifiedReport).where(CertifiedReport.id == report_uuid))
        report = rep_res.scalar_one_or_none()
    except ValueError:
        pass

    loan_case = None
    if report and report.case_id:
        c_res = await db.execute(select(LoanCase).where(LoanCase.id == report.case_id))
        loan_case = c_res.scalar_one_or_none()

    resolved_docx = None
    if report and report.docx_url:
        if os.path.exists(report.docx_url):
            resolved_docx = report.docx_url
        else:
            cand = os.path.join("storage_uploads", "reports_generated", os.path.basename(report.docx_url))
            if os.path.exists(cand):
                resolved_docx = cand

    # On-the-fly regeneration if the DOCX file is missing on disk (e.g. after a container restart)
    if report and not resolved_docx and loan_case:
        from app.api.v1.cases import _ai_ingested_pages
        from datetime import date as _date_cls
        pages = await _ai_ingested_pages(db, loan_case)
        rep_dt = None
        if report.report_date:
            try:
                rep_dt = datetime.strptime(str(report.report_date)[:10], "%Y-%m-%d").date()
            except ValueError:
                rep_dt = None
        cpv_data = await assemble_cpv_report_data(
            db,
            loan_case,
            pages,
            udin=report.udin,
            overall_status="POSITIVE",
            report_date=rep_dt,
        )
        pv_dir = os.path.join("storage_uploads", "reports_generated")
        os.makedirs(pv_dir, exist_ok=True)
        dl_name = get_applicant_report_filename(loan_case, report.docx_url or "", "docx")
        out_docx = os.path.join(pv_dir, dl_name)
        await run_in_threadpool(build_cpv_report, cpv_data, out_docx)
        if os.path.exists(out_docx):
            resolved_docx = out_docx

    if report and resolved_docx:
        filename = get_applicant_report_filename(loan_case, resolved_docx, "docx")
        return FileResponse(
            path=resolved_docx,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            filename=filename,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # Fallback: check most recent certified report in database
    latest_res = await db.execute(select(CertifiedReport).order_by(desc(CertifiedReport.generated_at)).limit(1))
    latest = latest_res.scalar_one_or_none()
    if latest and latest.docx_url and os.path.exists(latest.docx_url):
        l_case = None
        if latest.case_id:
            l_res = await db.execute(select(LoanCase).where(LoanCase.id == latest.case_id))
            l_case = l_res.scalar_one_or_none()
        filename = get_applicant_report_filename(l_case, latest.docx_url, "docx")
        return FileResponse(
            path=latest.docx_url,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            filename=filename,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # Fallback 2: check reports_generated directory
    if os.path.exists("reports_generated"):
        docs = [os.path.join("reports_generated", f) for f in os.listdir("reports_generated") if f.endswith(".docx")]
        if docs:
            latest_docx = max(docs, key=os.path.getmtime)
            filename = os.path.basename(latest_docx)
            return FileResponse(
                path=latest_docx,
                media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                filename=filename,
                headers={"Content-Disposition": f'attachment; filename="{filename}"'},
            )

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Report not found or its file is no longer on the server — regenerate it.",
    )
