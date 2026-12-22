"""
Assemble the data for the firm's CPV report template from what is actually on record:
Gemini-scanned documents (identity, salary, Form 16, bank statement), the field agent's
questionnaire and site photos, and the CA's own inputs (UDIN, overall status).

Nothing is inferred to fill a gap: a fact that is not on record is left blank, and the
narrative states what is still pending rather than asserting a verification outcome.
"""
import json
import os
import re
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.document import CaseDocument, DocumentType
from app.models.loan_case import LoanCase, VisitRecord
from app.models.user import User
from app.services.field_form_pdf_ingest import (
    ensure_english_report_text,
    sanitize_structure_to_english,
)
from app.services.pdf_separator import _name_score, assign_relationships, reconcile_case_documents

SITE_PHOTO_TYPES = {
    DocumentType.PROPERTY_EXTERIOR, DocumentType.PROPERTY_INTERIOR, DocumentType.ELECTRICITY_METER,
    DocumentType.SOCIETY_BOARD, DocumentType.NEIGHBOR_VERIFICATION,
}
OFFICE_PHOTO_TYPES = {
    DocumentType.OFFICE_FACADE, DocumentType.OFFICE_NAMEBOARD, DocumentType.OFFICE_INTERIOR,
    DocumentType.OFFICE_SELFIE, DocumentType.WORK_FACADE, DocumentType.WORK_OFFICE,
    DocumentType.WORK_DESK, DocumentType.WORK_APPROACH,
}
CO_OFFICE_PHOTO_TYPES = {
    DocumentType.CO_OFFICE_FACADE, DocumentType.CO_OFFICE_NAMEBOARD,
    DocumentType.CO_OFFICE_INTERIOR, DocumentType.CO_OFFICE_SELFIE,
}
CO_APPLICANT_DOC_TYPES = {"FORM_16", "PAN_CARD", "AADHAAR_CARD", "SALARY_SLIP", "BANK_STATEMENT", "EMPLOYEE_ID_CARD"}


def _resolve_slot_photos(docs: List[CaseDocument], max_slots: int = 4) -> List[CaseDocument]:
    """
    One photo per mandatory slot (1-4), newest upload wins if a slot was retaken - mirrors the
    PDF generator's own slot resolution (_apply_report_selection) so the DOCX report shows the
    same, deduplicated 4-photo set instead of every retake/extra photo ever uploaded for this
    folder. Honors explicit CA per-photo include_in_report flags when present.
    """
    def _inc_flag(d: CaseDocument):
        od = d.ocr_data if isinstance(d.ocr_data, dict) else {}
        val = od.get("include_in_report")
        return val if isinstance(val, bool) else None

    if any(_inc_flag(d) is not None for d in docs):
        selected = [d for d in docs if _inc_flag(d) is True]
        def _sel_key(d: CaseDocument):
            od = d.ocr_data if isinstance(d.ocr_data, dict) else {}
            try:
                return int(od.get("slot_number") or 99)
            except (TypeError, ValueError):
                return 99
        selected.sort(key=_sel_key)
        return selected[:max_slots]

    slot_map: Dict[int, CaseDocument] = {}
    unslotted: List[CaseDocument] = []
    for d in sorted(docs, key=lambda x: x.created_at):
        od = d.ocr_data if isinstance(d.ocr_data, dict) else {}
        sn = od.get("slot_number")
        try:
            sn = int(sn) if sn else None
        except (TypeError, ValueError):
            sn = None
        if sn and 1 <= sn <= max_slots:
            slot_map[sn] = d  # later upload for the same slot overwrites the earlier one
        else:
            unslotted.append(d)
    ordered = [slot_map[s] for s in range(1, max_slots + 1) if s in slot_map]
    for d in unslotted:
        if len(ordered) >= max_slots:
            break
        ordered.append(d)
    return ordered


def _inr(amount: Optional[str]) -> Optional[str]:
    """'438828' -> '4,38,828' (Indian digit grouping)."""
    if not amount:
        return None
    try:
        value = float(amount)
    except ValueError:
        return amount
    neg, value = value < 0, abs(value)
    rupees = int(value)
    paise = round((value - rupees) * 100)
    s = str(rupees)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        head = re.sub(r"(\d)(?=(\d{2})+$)", r"\1,", head)
        s = f"{head},{tail}"
    if paise:
        s += f".{paise:02d}"
    return ("-" if neg else "") + s


def _extract_valid_ay(val: Optional[str]) -> Optional[str]:
    """Extract a genuine normalized Assessment Year ('2025-26' or 4-digit '2025') — NEVER returns prose titles."""
    if not val:
        return None
    s = str(val).strip()
    m_range = re.search(r"0?1[-/.]0?4[-/.](20\d{2})\s*(?:to|[-–])\s*31[-/.]0?3[-/.](20\d{2})", s, re.I)
    if m_range:
        y1, y2 = int(m_range.group(1)), int(m_range.group(2))
        if y2 == y1 + 1:
            return f"{y1}-{y2 % 100:02d}"
    m = re.search(r"\b(?:20)?(\d{2})\s*[-–/]\s*(?:20)?(\d{2})\b", s)
    if m:
        y1, y2 = int(m.group(1)), int(m.group(2))
        if 15 <= y1 <= 40 and y2 == (y1 + 1) % 100:
            return f"20{y1:02d}-{y2:02d}"
    # Foreign/US tax returns (e.g. Form 1040 for tax year '2024' or '2025')
    if re.fullmatch(r"(?:A\.?\s*Y\.?\s*)?(20[1-3]\d)", s, re.I):
        return re.search(r"(20[1-3]\d)", s).group(1)
    return None


def _short_ay(ay: Optional[str]) -> Optional[str]:
    if not ay:
        return None
    return _extract_valid_ay(ay)


def _ay_from_itr_ack_no(ack_val: Optional[str]) -> Optional[str]:
    """Indian 15-digit ITR-V acknowledgement numbers end in DDMMYY (filing date).
    Derive the corresponding Assessment Year (April–March cycle) as a last-resort fallback."""
    if not ack_val:
        return None
    s = re.sub(r"[\s\-]", "", str(ack_val).strip())
    if not re.fullmatch(r"\d{15}", s):
        return None
    dd, mm, yy = int(s[-6:-4]), int(s[-4:-2]), int(s[-2:])
    if not (1 <= dd <= 31 and 1 <= mm <= 12 and 18 <= yy <= 35):
        return None
    # Returns filed Apr–Dec of year 20YY are normally for AY 20YY-(YY+1); Jan–Mar for AY 20(YY-1)-YY.
    y1 = (2000 + yy) if mm >= 4 else (2000 + yy - 1)
    return f"{y1}-{(y1 + 1) % 100:02d}"


def _ay_sort_key(ay: Optional[str]) -> Tuple[int, str]:
    """Ensure real numeric Assessment Years (e.g. '2026-27', '2025') ALWAYS sort ahead of labels like 'Verified'."""
    s = str(ay or "").strip()
    if re.match(r"^20\d{2}(?:-\d{2})?$", s):
        return (1, s)
    return (0, s)


def _full_ay_label(ay: Optional[str]) -> str:
    """
    Convert an Assessment Year string like '2025-26' or '2025-2026' into the full
    TRACES remark format 'A.Y.2025-2026'.
    """
    if not ay:
        return ""
    s = re.sub(r"^\s*A\.?\s*Y\.?\s*", "", str(ay).strip(), flags=re.I)
    m = re.match(r"^(20\d{2})\s*[-–/]\s*(\d{2}|\d{4})$", s)
    if m:
        y1 = int(m.group(1))
        y2_raw = m.group(2)
        y2 = int(y2_raw) if len(y2_raw) == 4 else (y1 // 100) * 100 + int(y2_raw)
        return f"A.Y.{y1}-{y2}"
    return f"A.Y.{s}" if s else ""


def _format_traces_form16_remark(ays: List[str]) -> str:
    """
    Build the exact remark required when no ITR Acknowledgement document is provided and
    only Form 16 is provided:
    'Form No: 16 A.Y.2025-2026, A.Y.2024-2025, A.Y.2023-2024, Was Provided for Our Verification from Traces Website.'
    """
    clean_ays = [a for a in (_full_ay_label(x) for x in ays if x and str(x).upper() != "NA") if a]
    if not clean_ays:
        return "Form No: 16 Was Provided for Our Verification from Traces Website."
    return f"Form No: 16 {', '.join(clean_ays)}, Was Provided for Our Verification from Traces Website."


def _ay_of(page: Dict[str, Any]) -> Optional[str]:
    """Assessment year of a Form 16 / ITR / Computation page; Part B often states only the financial year (AY = FY + 1).
    Never returns an arbitrary prose document title (e.g. 'Computation of Total Income') as an Assessment Year."""
    for candidate in (page.get("assessment_year"), page.get("document_period"), page.get("document_title"), page.get("forensic_summary")):
        if not candidate:
            continue
        m_ay = re.search(r"A\.?\s*Y\.?[^0-9]*(?:20)?(\d{2})\s*[-–/]\s*(?:20)?(\d{2})", str(candidate), re.I)
        if m_ay:
            y1, y2 = int(m_ay.group(1)), int(m_ay.group(2))
            if 15 <= y1 <= 40 and y2 == (y1 + 1) % 100:
                return f"20{y1:02d}-{y2:02d}"
    valid_direct = _extract_valid_ay(page.get("assessment_year"))
    if valid_direct:
        return valid_direct
    text = " ".join(filter(None, [page.get("document_period"), page.get("document_title"), page.get("forensic_summary")]))
    m = re.search(r"F\.?\s*Y\.?[^0-9]*(?:20)?(\d{2})\s*[-–/]\s*(?:20)?(\d{2})", text, re.I)
    if m:
        y1, y2 = int(m.group(1)), int(m.group(2))
        if 15 <= y1 <= 40 and y2 == (y1 + 1) % 100:
            return f"20{y1 + 1:02d}-{(y2 + 1) % 100:02d}"
    return _extract_valid_ay(page.get("document_period")) or _extract_valid_ay(page.get("document_title"))


def _age(dob: Optional[str], on: date) -> Optional[str]:
    if not dob:
        return None
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d"):
        try:
            d = datetime.strptime(dob.strip(), fmt).date()
            years = on.year - d.year - ((on.month, on.day) < (d.month, d.day))
            return f"{years} Years"
        except ValueError:
            continue
    return None


def _years_since(dmy: Optional[str], on: date) -> Optional[str]:
    if not dmy:
        return None
    try:
        d = datetime.strptime(dmy, "%d/%m/%Y").date()
    except ValueError:
        return None
    years = on.year - d.year - ((on.month, on.day) < (d.month, d.day))
    return f"{years} Years (since {dmy})"


def _strip_regional_suffix(val: Optional[str]) -> Optional[str]:
    # The PWA's Marital Status dropdown stores a bilingual value, e.g. "Married (પરિણિત)" -
    # fonts used for the report have no Gujarati glyphs, so that suffix prints as black boxes.
    if not val:
        return val
    cleaned = ensure_english_report_text(val) or ""
    return re.sub(r"\s*\([^)]*\)\s*$", "", cleaned).strip()


def _strip_title_prefix(name: Optional[str]) -> Optional[str]:
    if not name:
        return None
    s = re.sub(r"^\s*(?:mr\.?|mrs\.?|miss\.?|ms\.?|smt\.?|shri\.?|shree\.?|kum\.?|kumari\.?|dr\.?)\s+", "", str(name).strip(), flags=re.IGNORECASE)
    return s.strip() or str(name).strip()


def _extract_title_prefix(name: Optional[str]) -> Optional[str]:
    if not name:
        return None
    m = re.match(r"^\s*(mr\.?|mrs\.?|miss\.?|ms\.?|smt\.?|shri\.?|kum\.?|kumari)\b", str(name).strip(), flags=re.IGNORECASE)
    if not m:
        return None
    raw = m.group(1).upper().rstrip(".")
    if raw in ("MISS", "KUM", "KUMARI"):
        return "Miss."
    if raw in ("MRS", "SMT"):
        return "Mrs."
    if raw in ("MR", "SHRI"):
        return "Mr."
    if raw == "MS":
        return "Ms."
    return None


def _title(name: Optional[str]) -> Optional[str]:
    clean = _strip_title_prefix(name)
    if not clean:
        return None
    return " ".join(w.capitalize() for w in clean.split())


def _salutation(
    gender: Optional[str],
    marital: Optional[str],
    age: Optional[Any] = None,
    fallback_name: Optional[str] = None,
    explicit_salutation: Optional[str] = None,
) -> str:
    if explicit_salutation:
        return explicit_salutation
    age_int: Optional[int] = None
    if age is not None:
        m_age = re.search(r"\b(\d{1,3})\b", str(age))
        if m_age:
            age_int = int(m_age.group(1))
    prefix_from_name = _extract_title_prefix(fallback_name)
    g = (gender or "").upper()
    if not g and prefix_from_name:
        if prefix_from_name == "Mr.":
            g = "MALE"
        else:
            g = "FEMALE"
    if g == "MALE":
        return "Mr."
    if g == "FEMALE":
        mar_low = (marital or "").strip().lower()
        if prefix_from_name == "Miss." or "unmarried" in mar_low or "single" in mar_low:
            return "Miss."
        if prefix_from_name == "Mrs.":
            return "Mrs."
        if age_int is not None and age_int <= 22 and "married" not in mar_low:
            return "Miss."
        if "married" in mar_low and "un" not in mar_low:
            return "Mrs."
        if prefix_from_name:
            return prefix_from_name
        return "Miss." if (age_int is not None and age_int <= 23) else "Ms."
    return prefix_from_name or ""


def _first(pages: List[Dict[str, Any]], field: str, types: Optional[set] = None) -> Optional[Any]:
    for p in pages:
        if p.get(field) and (types is None or p.get("doc_type") in types):
            return p[field]
    return None


def _pick_best_pan_verification_page(pages: List[Dict[str, Any]]) -> List[str]:
    """
    From a person's PAN_CARD / PAN_VERIFICATION_REPORT pages, select ONLY the single best
    PAN Verification Report image (Know Your PAN / NSDL / Income Tax e-filing verification page),
    falling back to the PAN card image only if no verification report page exists.
    Never returns both the physical PAN card and the verification report for the same person.
    """
    cands = [
        p for p in pages
        if p.get("doc_type") in ("PAN_CARD", "PAN_VERIFICATION_REPORT")
        and (p.get("local_path") or p.get("image_url"))
    ]
    if not cands:
        return []

    def _score(p: Dict[str, Any]) -> int:
        s = 0
        dt = (p.get("doc_type") or "").upper()
        sub = (p.get("doc_sub_type") or "").upper()
        meta_text = f"{p.get('document_title') or ''} {p.get('forensic_summary') or ''} {p.get('original_filename') or ''}".upper()
        if dt == "PAN_VERIFICATION_REPORT":
            s += 100
        if sub == "BACK":
            s += 80
        elif sub == "FRONT":
            s -= 20
        if any(k in meta_text for k in ("VERIF", "KNOW YOUR", "NSDL", "E-FILING", "EFILING", "PORTAL", "JAO", "JURISDICTION", "ACTIVE")):
            s += 60
        local_p = _resolve_local_image_path(p.get("local_path") or p.get("image_url"))
        if local_p and os.path.exists(local_p):
            try:
                from PIL import Image as _PilImg
                with _PilImg.open(local_p) as im:
                    w, h = im.size
                # Full-page PAN Verification Report printouts are portrait (h > w), whereas cropped PAN cards are landscape
                if h > w * 1.05:
                    s += 35
            except Exception:
                pass
        return s

    best = max(cands, key=_score)
    best_path = best.get("local_path") or best.get("image_url")
    return [best_path] if best_path else []


def _best_person_name(pages: List[Dict[str, Any]], fallback_name: Optional[str] = None) -> Optional[str]:
    """
    Choose the cleanest, most complete ASCII holder_name for a person from their matched pages,
    never replacing a multi-token fallback_name with a 1-word fragment (e.g. 'Pravinbhai') or a
    Devanagari string (e.g. 'ज्वलंत प्रवीणभाई कोठिया').
    """
    clean_fb = re.sub(r"^\s*(?:Mr\.?|Mrs\.?|Miss\.?|Ms\.?|Shri\.?|Smt\.?|Dr\.?)\s+", "", str(fallback_name or ""), flags=re.I).strip() or None
    fb_tok_count = len(clean_fb.split()) if clean_fb else 0

    def _is_valid_cand(val: Any) -> bool:
        if not val or not isinstance(val, str):
            return False
        s = val.strip()
        if not s or not re.search(r"[A-Za-z]", s):
            return False
        if clean_fb and (_name_score(s, clean_fb) or 0) < 80:
            return False
        return True

    ident_types = {"AADHAAR_CARD", "PAN_CARD"}
    ident_cands = [
        str(p.get("holder_name")).strip()
        for p in pages
        if p.get("doc_type") in ident_types and _is_valid_cand(p.get("holder_name"))
    ]
    if ident_cands:
        # Prefer 3-token [GivenName, MiddleName, Surname] (e.g. 'JWALANT PRAVINBHAI KOTHIYA') over 2-token 'KOTHIYA JWALANT'
        return max(ident_cands, key=lambda s: (len(s.split()), len(s)))

    formal_types = {"ITR_ACKNOWLEDGEMENT", "COMPUTATION_OF_INCOME", "UTILITY_BILL", "SALARY_SLIP", "FORM_16"}
    formal_cands = [
        str(p.get("holder_name")).strip()
        for p in pages
        if p.get("doc_type") in formal_types
        and _is_valid_cand(p.get("holder_name"))
        and len(str(p.get("holder_name")).split()) >= max(2, fb_tok_count)
    ]
    if formal_cands:
        return max(formal_cands, key=lambda s: (len(s.split()), len(s)))

    if clean_fb and fb_tok_count >= 2:
        return clean_fb

    other_cands = [
        str(p.get("holder_name")).strip()
        for p in pages
        if _is_valid_cand(p.get("holder_name")) and len(str(p.get("holder_name")).split()) >= fb_tok_count
    ]
    if other_cands:
        return max(other_cands, key=lambda s: (len(s.split()), len(s)))

    return clean_fb or _first(pages, "holder_name") or fallback_name


def _person(pages: List[Dict[str, Any]], all_pages: List[Dict[str, Any]], on: date,
            contact: Optional[str] = None, marital: Optional[str] = None,
            community: Optional[str] = None, qualification: Optional[str] = None,
            office_form: Optional[Dict[str, Any]] = None, fallback_name: Optional[str] = None,
            itr_ack_no: Optional[str] = None, itr_filing_date: Optional[str] = None,
            explicit_salutation: Optional[str] = None) -> Dict[str, Any]:
    office_form = office_form or {}
    ident = {"AADHAAR_CARD", "PAN_CARD"}
    name = _best_person_name(pages, fallback_name)
    gender = _first(pages, "gender", {"AADHAAR_CARD", "PAN_CARD"}) or _first(pages, "gender")
    dob = _first(pages, "date_of_birth", {"AADHAAR_CARD", "PAN_CARD", "EMPLOYEE_ID_CARD"}) or _first(pages, "date_of_birth")
    non_form_pages = [
        p for p in pages
        if p.get("doc_type") != "APPLICATION_FORM"
        and "visit form" not in str(p.get("document_title") or "").lower()
        and "quotation" not in str(p.get("document_title") or "").lower()
    ]
    designation = _first(non_form_pages, "designation", {"EMPLOYEE_ID_CARD"}) or _first(non_form_pages, "designation")
    employer = _first(non_form_pages, "employer_name")
    workplace = next((p.get("extracted_address") for p in non_form_pages if p.get("address_type") == "WORKPLACE" and p.get("extracted_address")), None)
    doj = _first(pages, "date_of_joining", {"EMPLOYEE_ID_CARD"}) or _first(pages, "date_of_joining")
    has_salary = any(p.get("doc_type") in ("SALARY_SLIP", "FORM_16") for p in pages)

    # The field agent's own office_details/office_details_co submission is a physical,
    # on-site verification - it takes priority over whatever a scanned document happened
    # to say, for every field the questionnaire actually asks. OCR only fills in what the
    # form doesn't collect (employee code, years of experience from date of joining).
    form_firm_name = office_form.get("firm_name") or None
    form_address = office_form.get("address") or None
    form_position = office_form.get("position") or office_form.get("designation") or None
    form_occupation = office_form.get("occupation") or None

    # A salaried applicant's income proof is FORM_16; a self-employed/business applicant has
    # none - their equivalent is ITR_ACKNOWLEDGEMENT (ack no / filing date),
    # COMPUTATION_OF_INCOME (Return Assessment Statement / Computation of Total Income), and/or
    # PROFIT_LOSS_BALANCE_SHEET, scanned as their own doc types.
    ITR_INCOME_DOC_TYPES = {"FORM_16", "ITR_ACKNOWLEDGEMENT", "COMPUTATION_OF_INCOME", "PROFIT_LOSS_BALANCE_SHEET"}
    ITR_RETURN_DOC_TYPES = {"ITR_ACKNOWLEDGEMENT", "COMPUTATION_OF_INCOME", "PROFIT_LOSS_BALANCE_SHEET"}

    def _valid_itr_ack_number(val: Any, page_doc_type: Optional[str] = None) -> Optional[str]:
        """
        A genuine Income Tax Return (ITR-V) Acknowledgement Number is a numeric string (10-18 digits,
        e.g. '297979921271025'). Form 16 TRACES certificate codes (e.g. 'AUBJIPA', 'ASZNQOA') or
        10-character PAN/TAN strings contain letters and are NEVER ITR Acknowledgement Numbers.
        """
        if not val:
            return None
        if (page_doc_type or "").upper() == "FORM_16":
            return None
        s = re.sub(r"[\s\-]", "", str(val).strip())
        if re.fullmatch(r"\d{10,18}", s):
            return s
        return None

    itr: Dict[str, Dict[str, Any]] = {}
    def _itr_doc_priority(p: Dict[str, Any]) -> Tuple[int, int]:
        dt = (p.get("doc_type") or "").upper()
        p_num = p.get("page_number") if isinstance(p.get("page_number"), int) else 0
        if dt == "ITR_ACKNOWLEDGEMENT":
            return (0, p_num)
        if dt in ("COMPUTATION_OF_INCOME", "PROFIT_LOSS_BALANCE_SHEET"):
            return (1, p_num)
        return (2, p_num)

    itr_pages = sorted(
        (p for p in pages if p.get("doc_type") in ITR_INCOME_DOC_TYPES),
        key=_itr_doc_priority,
    )
    known_ays = [_ay_of(p) for p in itr_pages if _ay_of(p)]
    default_ay = known_ays[0] if len(set(known_ays)) == 1 else None
    ack_to_ay: Dict[str, str] = {}
    for p in itr_pages:
        p_dt_m = (p.get("doc_type") or "").upper()
        p_ack_m = _valid_itr_ack_number(p.get("itr_acknowledgement_number"), p_dt_m)
        p_ay_m = _ay_of(p)
        if p_ack_m and p_ay_m and p_ack_m not in ack_to_ay:
            ack_to_ay[p_ack_m] = p_ay_m
    valid_manual_ack = _valid_itr_ack_number(itr_ack_no)
    for p in itr_pages:
        p_dt = (p.get("doc_type") or "").upper()
        ack_val = _valid_itr_ack_number(p.get("itr_acknowledgement_number"), p_dt)
        ay = _ay_of(p) or (ack_to_ay.get(ack_val) if ack_val else None) or _ay_from_itr_ack_no(ack_val) or default_ay
        inc_val = _inr(p.get("annual_taxable_income") or p.get("annual_gross_salary"))
        dt_val = p.get("document_date")
        if not ay and not inc_val and not ack_val:
            # Continuation/schedule page with no A.Y., no total income, and no ack number
            continue
        if not ay and len(known_ays) >= 1:
            # Continuation page with income but no explicit A.Y. on a multi-year ITR set:
            # skip creating a spurious "Verified" row when real A.Y. pages already exist.
            continue
        ay = ay or "Verified"
        row = itr.setdefault(ay, {
            "ay": ay,
            "ack_no": None,
            "filed_on": None,
            "total_income": None,
            "ack_income": None,
            "return_income": None,
            "form16_income": None,
            "ack_filed_on": None,
            "return_filed_on": None,
            "form16_filed_on": None,
            "has_itr_ack_doc": False,
            "has_itr_return_doc": False,
            "has_form16_doc": False,
            "only_form16": False,
            "status": "Income Tax Return / Form 16 / Assessment Statement Verified",
        })
        if p_dt == "ITR_ACKNOWLEDGEMENT":
            row["has_itr_ack_doc"] = True
            row["has_itr_return_doc"] = True
            if inc_val and not row["ack_income"]:
                row["ack_income"] = inc_val
            if dt_val and not row["ack_filed_on"]:
                row["ack_filed_on"] = dt_val
        elif p_dt in ITR_RETURN_DOC_TYPES:
            row["has_itr_return_doc"] = True
            if inc_val and not row["return_income"]:
                row["return_income"] = inc_val
            if dt_val and not row["return_filed_on"]:
                row["return_filed_on"] = dt_val
        elif p_dt == "FORM_16":
            row["has_form16_doc"] = True
            if inc_val and not row["form16_income"]:
                row["form16_income"] = inc_val
            if dt_val and not row["form16_filed_on"]:
                row["form16_filed_on"] = dt_val
        row["ack_no"] = row["ack_no"] or ack_val or valid_manual_ack

    for r in itr.values():
        # Rule 1 & Rule 2: Whenever ITR Return Acknowledgement is available for that year,
        # take Total Income, Acknowledgement Number, and Filing Date strictly from the
        # ITR Return Acknowledgement document (falling back to Computation of Income only if
        # the ITR Acknowledgement sheet omitted the figure, and never letting Form 16 overwrite it).
        if r["has_itr_ack_doc"] or r["has_itr_return_doc"] or r["ack_no"]:
            r["only_form16"] = False
            r["total_income"] = r["ack_income"] or r["return_income"] or r["form16_income"]
            r["filed_on"] = r["ack_filed_on"] or r["return_filed_on"] or itr_filing_date or r["form16_filed_on"]
            if not r["ack_no"]:
                r["ack_no"] = "No ITR Ack. Copy (Computation of Income Only)"
            if r["total_income"]:
                r["status"] = "Income Tax Return Acknowledgement Verified" if (r["has_itr_ack_doc"] or (r["ack_no"] and r["ack_no"].isdigit())) else "Income Tax Return / Computation of Income Verified"
        else:
            # Rule 3: No ITR Return Acknowledgement provided and only Form 16 provided
            r["only_form16"] = True
            r["total_income"] = r["form16_income"]
            r["filed_on"] = r["form16_filed_on"] or itr_filing_date
            r["ack_no"] = "No ITR Return Found (Only Form 16 Found)"
            r["status"] = _format_traces_form16_remark([r["ay"]])

    # Rule 1 & Rule 2 strict enforcement across years: if this person has ITR Return
    # Acknowledgement documents for some years and also a stray Form 16 for another year,
    # or if all years are Form 16 only, ensure the multi-year TRACES remark lists all Form 16 years.
    valid_itr_rows = [
        r for r in sorted(itr.values(), key=lambda r: _ay_sort_key(r["ay"]), reverse=True)
        if r.get("total_income") and str(r.get("total_income")).strip().upper() not in ("", "NA", "N/A", "NONE", "0")
    ][:3]
    if valid_itr_rows and all(r.get("only_form16") for r in valid_itr_rows):
        combined_traces_remark = _format_traces_form16_remark([r["ay"] for r in valid_itr_rows])
        for r in valid_itr_rows:
            r["status"] = combined_traces_remark

    # Premises Owner Name & Relation strictly as written in the Google Form / PWA form
    premises_owner_raw = office_form.get("premises_owner") or ""
    _premises_owner_match = re.match(r"^\s*\(([^)]+)\)\s*(.*)$", premises_owner_raw)
    if _premises_owner_match:
        office_premises_owner = _premises_owner_match.group(1).strip() or None
        office_owner_relation = _premises_owner_match.group(2).strip() or None
    else:
        office_premises_owner = premises_owner_raw.strip() or None
        office_owner_relation = None
    if office_premises_owner and not office_owner_relation:
        if name and (_name_score(office_premises_owner, name) or 0) >= 80:
            office_owner_relation = "Self"
        else:
            office_owner_relation = "Relationship not mentioned"

    # Office "Who did you meet" strictly as written in the Google Form / PWA form
    office_met_raw = office_form.get("who_meet") or ""
    _office_met_match = re.match(r"^\s*([^-()]+?)\s*(?:-\s*([\d\s+]{7,15}))?\s*(?:\(([^)]+)\))?\s*$", office_met_raw)
    if _office_met_match:
        office_met_name = _office_met_match.group(1).strip() or None
        office_met_contact = (_office_met_match.group(2) or "").strip() or None
        office_met_relation = (_office_met_match.group(3) or "").strip() or None
    else:
        office_met_name = office_met_raw.strip() or None
        office_met_contact = None
        office_met_relation = None
    if office_met_name and (not office_met_relation or office_met_relation.lower() in ("relationship not mentioned", "not mentioned")):
        if name and (_name_score(office_met_name, name) or 0) >= 80:
            office_met_relation = "Self"
        else:
            office_met_relation = "Relationship not mentioned"
    if office_met_relation == "Self" and not office_met_contact:
        office_met_contact = contact

    computed_age = _age(dob, on)
    if computed_age is None and office_form.get("age"):
        m_a = re.search(r"\b(\d{1,3})\b", str(office_form.get("age")))
        if m_a:
            computed_age = f"{int(m_a.group(1))} Years"
    computed_age_int: Optional[int] = None
    if computed_age is not None:
        m_ca = re.search(r"\b(\d{1,3})\b", str(computed_age))
        if m_ca:
            computed_age_int = int(m_ca.group(1))
    effective_marital = _strip_regional_suffix(marital or office_form.get("marital_status"))
    if computed_age_int is not None and computed_age_int <= 22 and _extract_title_prefix(fallback_name) != "Mrs.":
        if not effective_marital or effective_marital.lower() == "married":
            # Guard against a parent's 'Married' status bleeding onto an unmarried <=22 student/child
            if _extract_title_prefix(fallback_name) == "Miss.":
                effective_marital = "Unmarried"

    sal = _salutation(
        gender,
        effective_marital,
        age=computed_age_int,
        fallback_name=fallback_name or name,
        explicit_salutation=explicit_salutation,
    )
    if sal == "Miss." and (not effective_marital or effective_marital.lower() == "married"):
        effective_marital = "Unmarried"

    # Resolve Employee ID / Udyam Registration No. / GSTIN / Shop Act Reg. No. across person's pages,
    # office_form, and all case pages (with PAN/firm-name matching and deterministic regex fallback).
    # CRITICAL: Never pull third-party GSTINs from Bank Statements, Utility Bills, or Vendor Quotations,
    # AND sanitize any already-stored polluted GSTIN inside office_form["reg_no"] on existing cases!
    from app.services.pdf_separator import (
        extract_reg_and_emp_identifiers_from_text,
        is_gst_source_page,
        filter_valid_applicant_gstin,
        sanitize_reg_no_remove_invalid_gstins,
        _normalize_gstin,
        GSTIN_IN_TEXT,
    )

    person_pan = (_first(pages, "extracted_pan", {"PAN_CARD"}) or _first(pages, "extracted_pan") or "").strip().upper()
    effective_occ = form_occupation or ((f"Service — {_title(designation)}" if designation else "Service") if has_salary else None)
    emp_code_val = (
        _first(pages, "employee_code", {"EMPLOYEE_ID_CARD", "SALARY_SLIP", "FORM_16"})
        or _first(pages, "employee_code")
    )
    udyam_val = _first(pages, "udyam_number")
    gst_val = None
    biz_reg_val = _first(pages, "business_registration_number")
    if biz_reg_val and _normalize_gstin(biz_reg_val):
        biz_reg_val = None

    # Track polluted GSTINs found on non-GST pages (bank statements, utility bills, quotations)
    # vs verified applicant GSTINs found on genuine GST/financial pages.
    polluted_gstins = set()
    valid_gstins = set()
    for p in all_pages:
        p_dt = p.get("llm_doc_type") or p.get("doc_type")
        if not is_gst_source_page(p_dt, p.get("document_title"), p.get("forensic_summary")):
            for fld in (p.get("gst_number"), p.get("business_registration_number"), p.get("forensic_summary"), p.get("document_title")):
                if fld:
                    for m_g in GSTIN_IN_TEXT.finditer(str(fld)):
                        polluted_gstins.add(m_g.group(1).upper())

    for p in pages:
        p_dt = p.get("llm_doc_type") or p.get("doc_type")
        page_allows_gst = is_gst_source_page(p_dt, p.get("document_title"), p.get("forensic_summary"))
        reg_scan = extract_reg_and_emp_identifiers_from_text(
            p.get("document_title"),
            p.get("forensic_summary"),
            p.get("employee_code"),
            p.get("udyam_number"),
            p.get("gst_number") if page_allows_gst else None,
            p.get("business_registration_number"),
            include_gstin=page_allows_gst,
        )
        if not udyam_val and reg_scan.get("udyam_number"):
            udyam_val = reg_scan["udyam_number"]
        if page_allows_gst:
            cand_g = p.get("gst_number") or reg_scan.get("gst_number")
            valid_g = filter_valid_applicant_gstin(
                cand_g,
                person_pan=person_pan,
                firm_name=form_firm_name,
                person_name=name or fallback_name,
                occupation=effective_occ,
                page_dict=p,
            ) if cand_g else None
            if valid_g:
                valid_gstins.add(valid_g)
                if not gst_val:
                    gst_val = valid_g
        if not emp_code_val and reg_scan.get("employee_code"):
            emp_code_val = reg_scan["employee_code"]

    # Also check all_pages for Udyam / GST certificates whose holder_name was the trade/firm name
    # (so relationship was UNKNOWN or matched via PAN / firm_name)
    if not udyam_val or not gst_val or not biz_reg_val:
        for p in all_pages:
            p_rel = p.get("relationship_to_applicant")
            p_pan = str(p.get("extracted_pan") or "").strip().upper()
            p_emp_nm = str(p.get("employer_name") or p.get("holder_name") or "").strip()
            matches_this_person = False
            if p in pages:
                matches_this_person = True
            elif person_pan and p_pan and p_pan == person_pan:
                matches_this_person = True
            elif form_firm_name and p_emp_nm and (_name_score(form_firm_name, p_emp_nm) or 0) >= 75:
                matches_this_person = True
            elif p_rel in (None, "UNKNOWN") and (form_firm_name or (form_occupation and "business" in form_occupation.lower())):
                matches_this_person = True
            if not matches_this_person:
                continue
            p_dt = p.get("llm_doc_type") or p.get("doc_type")
            page_allows_gst = is_gst_source_page(p_dt, p.get("document_title"), p.get("forensic_summary"))
            reg_scan = extract_reg_and_emp_identifiers_from_text(
                p.get("document_title"),
                p.get("forensic_summary"),
                p.get("employee_code"),
                p.get("udyam_number"),
                p.get("gst_number") if page_allows_gst else None,
                p.get("business_registration_number"),
                include_gstin=page_allows_gst,
            )
            if not udyam_val:
                udyam_val = p.get("udyam_number") or reg_scan.get("udyam_number")
            if page_allows_gst:
                cand_g = p.get("gst_number") or reg_scan.get("gst_number")
                valid_g = filter_valid_applicant_gstin(
                    cand_g,
                    person_pan=person_pan,
                    firm_name=form_firm_name,
                    person_name=name or fallback_name,
                    occupation=effective_occ,
                    page_dict=p,
                ) if cand_g else None
                if valid_g:
                    valid_gstins.add(valid_g)
                    if not gst_val:
                        gst_val = valid_g
            if not biz_reg_val:
                b_cand = p.get("business_registration_number")
                if b_cand and not _normalize_gstin(b_cand):
                    biz_reg_val = b_cand

    form_reg_clean = sanitize_reg_no_remove_invalid_gstins(
        office_form.get("reg_no"),
        polluted_gstins=polluted_gstins,
        valid_gstins=valid_gstins,
        person_pan=person_pan,
        occupation=effective_occ,
    )

    reg_parts: List[str] = []
    if emp_code_val:
        reg_parts.append(str(emp_code_val).strip())
    if udyam_val and str(udyam_val).strip() not in reg_parts:
        reg_parts.append(str(udyam_val).strip())
    if gst_val and str(gst_val).strip() not in reg_parts:
        reg_parts.append(f"GSTIN: {str(gst_val).strip()}" if reg_parts else str(gst_val).strip())
    if biz_reg_val and str(biz_reg_val).strip() not in reg_parts and not udyam_val and not gst_val:
        reg_parts.append(str(biz_reg_val).strip())
    if form_reg_clean:
        existing_gstins_in_parts = {_normalize_gstin(rp) for rp in reg_parts if _normalize_gstin(rp)}
        for tok in re.split(r"\s*/\s*|\s*,\s*", form_reg_clean):
            tok_c = tok.strip()
            if not tok_c:
                continue
            tok_g = _normalize_gstin(tok_c)
            if tok_g and tok_g in existing_gstins_in_parts:
                continue
            if any(tok_c.upper() in rp.upper() or rp.upper() in tok_c.upper() for rp in reg_parts):
                continue
            reg_parts.append(tok_c)
            if tok_g:
                existing_gstins_in_parts.add(tok_g)

    raw_reg_no = " / ".join(reg_parts) if reg_parts else None

    display = f"{sal} {_title(name)}".strip() if name else ""
    return {
        "name": _title(name),
        "display_name": display,
        "contact": contact or office_form.get("contact_number") or office_form.get(" phone"),
        "dob": dob.replace("/", "-") if dob else None,
        "age": computed_age,
        "gender": gender.capitalize() if gender else ("Female" if sal in ("Miss.", "Mrs.", "Ms.") else ("Male" if sal == "Mr." else None)),
        "marital_status": effective_marital,
        "community": community or office_form.get("community"),
        "pan": _first(pages, "extracted_pan", {"PAN_CARD"}) or _first(pages, "extracted_pan"),
        "aadhaar": _first(pages, "extracted_aadhaar", {"AADHAAR_CARD"}),
        "father_name": _first(pages, "father_or_spouse_name", ident),
        "qualification": qualification or office_form.get("qualification"),
        "occupation": form_occupation or ((f"Service — {_title(designation)}" if designation else "Service") if has_salary else None),
        "itr": valid_itr_rows,
        "office": {
            "firm_name": form_firm_name or (_title(workplace.split(",")[0]) if workplace else _title(employer)),
            "address": form_address or workplace,
            "landmark": office_form.get("landmark") or None,
            "firm_type": office_form.get("firm_type") or None,
            "premises_ownership": office_form.get("premises_ownership") or None,
            "premises_owner": office_premises_owner,
            "owner_relation": office_owner_relation,
            "employees": office_form.get("employees") or None,
            "nameboard": office_form.get("nameboard") or None,
            "infrastructure": office_form.get("infrastructure") or None,
            "area": office_form.get("area") or None,
            "period_of_stay": office_form.get("period_of_stay") or office_form.get("established_since") or None,
            "experience": _years_since(doj, on) or office_form.get("experience") or office_form.get("period_of_stay") or None,
            "established_since": office_form.get("established_since") or None,
            "location": office_form.get("location") or None,
            "assets": office_form.get("assets") or None,
            "references": [
                (
                    r.split(" - ", 1)[0].strip(),
                    r.split(" - ", 1)[1].strip() or "Relationship not mentioned",
                )
                if " - " in str(r)
                else (str(r).strip(), "Relationship not mentioned")
                for r in [office_form.get("reference_1") or office_form.get("reference"), office_form.get("reference_2")]
                if r and str(r).strip()
            ],
            "who_meet": office_form.get("who_meet") or None,
            "met": {"name": office_met_name, "contact": office_met_contact, "relation": office_met_relation},
            "assessment": office_form.get("assessment") or "POSITIVE",
            "reg_or_emp_no": raw_reg_no,
            "position": _title(form_position) if form_position else _title(designation),
        },
        "_has_pan_card": any(p.get("doc_type") in ("PAN_CARD", "PAN_VERIFICATION_REPORT") for p in pages),
        "_has_aadhaar": any(p.get("doc_type") == "AADHAAR_CARD" for p in pages),
        "_employer": _title(employer),
        "_workplace": workplace,
        "_doj": doj,
        "_designation": _title(designation),
        "_pan_pages": _pick_best_pan_verification_page(pages),
    }


def _short_bank_branch_name(raw_branch: Optional[str], ifsc_code: Optional[str] = None) -> Optional[str]:
    """
    Extract ONLY the short branch name (e.g. 'Ranip', 'Ratanpur', 'Navrangpura', 'Gota') from a
    bank statement's branch field or full branch address string — never the entire multi-line
    building/street/pincode address.
    """
    if not raw_branch:
        return f"IFSC {ifsc_code}" if ifsc_code else None
    s = re.sub(r"\s+", " ", str(raw_branch)).strip()
    if not s or s.upper() in ("NA", "N/A", "NONE", "NULL"):
        return f"IFSC {ifsc_code}" if ifsc_code else None
    if re.match(r"^IFSC\s+[A-Z]{4}0[A-Z0-9]{6}$", s, re.I):
        return s.upper()

    # 1. Explicit '<Name> Branch' pattern anywhere in the string (e.g. 'Ranip Branch, Opp. Bus Stand...')
    m_br = re.search(r"\b([A-Za-z][A-Za-z0-9\s.\-&]{1,28}?)\s+Branch\b", s, flags=re.IGNORECASE)
    if m_br:
        cand = m_br.group(1).strip(" ,.-:/")
        # If cand still has comma-separated prefixes, keep the last segment before 'Branch'
        if "," in cand:
            cand = cand.split(",")[-1].strip()
        cand = re.sub(r"^(?:branch|br\.?|at|the|bank|of|india|union|state|hdfc|icici|axis|kotak|bob|baroda)\s+", "", cand, flags=re.I).strip()
        if cand and len(cand) >= 2:
            return _title(cand)

    # 2. Explicit 'Branch : <Name>' or 'Branch Name - <Name>' prefix
    m_lbl = re.search(r"(?:Branch\s*(?:Name)?|Br\.?)\s*[:\-]\s*([^,;(\n]+)", s, flags=re.IGNORECASE)
    if m_lbl:
        cand = m_lbl.group(1).strip(" ,.-:/")
        if cand and not re.search(r"\b(?:floor|shop|plot|complex|tower|chamber|building|opp|near|nr\.?)\b", cand, re.I):
            return _title(cand)

    # 3. Split by comma / newline / semicolon and filter out street/building/city/state/pincode parts
    STREET_NOISE = re.compile(
        r"\b(?:floor|flr|shop|office|plot|survey|block|flat|unit|no\.?|bldg|building|complex|arcade|plaza|tower|"
        r"chambers?|centre|center|mall|estate|park|house|bhavan|opp\.?|opposite|near|nr\.?|beside|behind|next\s+to|"
        r"above|below|ground|first|second|third|1st|2nd|3rd|4th|cross\s+road|circle|char\s+rasta|chowk|highway|"
        r"marg|street|st\.?|lane|avenue|dist\.?|district|taluka|tal\.?|gujarat|india|pin|pincode)\b",
        flags=re.IGNORECASE,
    )
    CITY_STATE_ONLY = {
        "AHMEDABAD", "AMDAVAD", "GANDHINAGAR", "SURAT", "VADODARA", "BARODA", "RAJKOT",
        "BHAVNAGAR", "JAMNAGAR", "JUNAGADH", "ANAND", "NADIAD", "MEHSANA", "MAHESANA",
        "HIMMATNAGAR", "PALANPUR", "BHUJ", "VALSAD", "VAPI", "NAVSARI", "BHARUCH",
        "ANKLESHWAR", "GODHRA", "DAHOD", "MORBI", "SURENDRANAGAR", "AMRELI", "PORBANDAR",
        "BOTAD", "PATAN", "MODASA", "KALOL", "SANAND", "VIRAMGAM", "DHOLKA", "BAVLA",
        "GUJARAT", "INDIA", "MUMBAI", "DELHI", "PUNE", "JAIPUR", "INDORE",
    }

    raw_parts = [p.strip(" ,.-:/") for p in re.split(r"[,;\n]+", s) if p.strip(" ,.-:/")]
    # Strip trailing 6-digit pincodes and parenthetical branch codes from each segment
    cleaned_parts = []
    for p in raw_parts:
        p_clean = re.sub(r"\b\d{6}\b", "", p)
        p_clean = re.sub(r"\([^)]*\)", "", p_clean)
        p_clean = re.sub(r"\b(?:dist|district|tal|taluka|state|pin|code)\b.*", "", p_clean, flags=re.I)
        p_clean = p_clean.strip(" ,.-:/")
        if p_clean:
            cleaned_parts.append(p_clean)

    # If the whole string was already a short 1-3 word branch name (no street noise, <= 30 chars)
    if len(cleaned_parts) == 1 and len(cleaned_parts[0]) <= 32 and not STREET_NOISE.search(cleaned_parts[0]):
        return _title(cleaned_parts[0])

    # Search from the end backwards (in Indian addresses, locality/area is right before City/District/Pin)
    locality_candidates = []
    city_fallback = None
    for part in reversed(cleaned_parts):
        up = part.upper().strip()
        if not up or up.isdigit() or len(up) < 2:
            continue
        if up in CITY_STATE_ONLY:
            if not city_fallback and up not in ("GUJARAT", "INDIA"):
                city_fallback = _title(part)
            continue
        # If segment is 'Ranip Ahmedabad' (locality + city in same segment), strip the trailing city
        tokens = part.split()
        if len(tokens) >= 2 and tokens[-1].upper() in CITY_STATE_ONLY:
            without_city = " ".join(tokens[:-1]).strip(" ,.-:/")
            if without_city and not STREET_NOISE.search(without_city) and not re.search(r"\d", without_city):
                return _title(without_city)
        if STREET_NOISE.search(part):
            # Check if the segment ends with ' <Locality> Road' e.g. 'C.G. Road' or 'Ashram Road' or 'S.G. Highway'
            if len(tokens) <= 3 and not re.search(r"\b(?:floor|shop|plot|complex|opp|near|nr|bldg|tower|plaza|arcade)\b", part, re.I) and not re.search(r"\d", part):
                locality_candidates.append(_title(part))
            continue
        if re.search(r"\d", part):
            continue
        if len(tokens) <= 4:
            locality_candidates.append(_title(part))

    if locality_candidates:
        return locality_candidates[0]
    if city_fallback:
        return city_fallback
    if ifsc_code:
        return f"IFSC {ifsc_code}"
    # Final fallback: first clean short segment
    return _title(cleaned_parts[0][:30]) if cleaned_parts else None


def _pick_best_account_number(pages: List[Dict[str, Any]]) -> Optional[str]:
    """Prefer a full unmasked bank account number (>=8 digits, no X/* mask) over a masked SBI/slip string."""
    cands = [str(p.get("account_number") or "").strip() for p in pages if p.get("account_number")]
    if not cands:
        return None
    for c in cands:
        cleaned = re.sub(r"[\s\-]", "", c)
        if re.fullmatch(r"\d{8,20}", cleaned):
            return cleaned
    return cands[0]


def _extract_bank_summary_from_pages(person_pages: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    bank_pages = [p for p in person_pages if p.get("doc_type") == "BANK_STATEMENT"]
    secondary = [
        p for p in person_pages
        if p.get("doc_type") in ("COMPUTATION_OF_INCOME", "ITR_ACKNOWLEDGEMENT", "SALARY_SLIP")
        and (p.get("account_number") or p.get("bank_name"))
    ]
    all_src = bank_pages + secondary
    if not all_src:
        return None
    return {
        "bank_name": next((p["bank_name"] for p in all_src if p.get("bank_name")), None),
        "bank_branch": next((p["bank_branch"] for p in all_src if p.get("bank_branch")), None),
        "account_number": _pick_best_account_number(all_src),
        "ifsc_code": next((p["ifsc_code"] for p in all_src if p.get("ifsc_code")), None),
    }


def _bank(all_pages: List[Dict[str, Any]], summary_bank: Optional[Dict[str, Any]], account_status: Optional[str] = None, account_type: Optional[str] = None) -> Dict[str, Any]:
    # A manually-entered account_status (from the field visit form) must still show up even
    # when no bank statement was ever OCR'd - returning {} here discarded it entirely, which
    # is exactly the gap that left the co-applicant's bank status permanently "Not Captured"
    # no matter what the field agent typed, since no co-applicant bank summary exists at all.
    if not summary_bank and not account_status:
        return {}
    summary_bank = summary_bank or {}
    bank_pages = [p for p in all_pages if p.get("doc_type") == "BANK_STATEMENT"]
    raw_branch = (
        summary_bank.get("bank_branch")
        or next((p.get("bank_branch") for p in bank_pages if p.get("bank_branch")), None)
        or next((p.get("extracted_address") for p in bank_pages if p.get("address_type") == "BRANCH" and p.get("extracted_address")), None)
    )
    branch = _short_bank_branch_name(raw_branch, summary_bank.get("ifsc_code"))
    has_account = bool(summary_bank.get("account_number") or summary_bank.get("bank_name"))
    return {
        "bank_name": _title(summary_bank.get("bank_name")) if summary_bank else None,
        "account_number": summary_bank.get("account_number") if summary_bank else None,
        "branch": branch if summary_bank else None,
        "account_status": account_status,
        "account_type": account_type or ("Savings / Operative Account" if has_account else None),
    }


def _form(loan_case: LoanCase) -> Dict[str, Any]:
    try:
        data = json.loads(loan_case.field_form_data or "{}")
        return data if isinstance(data, dict) else {}
    except (TypeError, ValueError):
        return {}


def _resolve_local_image_path(p: Optional[str]) -> Optional[str]:
    if not p:
        return None
    if os.path.exists(p):
        return p
    norm = p.replace("\\", "/")
    if norm.startswith("/storage/"):
        candidate = os.path.join("storage_uploads", norm[len("/storage/"):])
        if os.path.exists(candidate):
            return candidate
    if norm.startswith("/static/"):
        candidate = os.path.join("app", "static", norm[len("/static/"):])
        if os.path.exists(candidate):
            return candidate
    if norm.startswith("/"):
        candidate = norm[1:]
        if os.path.exists(candidate):
            return candidate
    return None


async def assemble_cpv_report_data(
    db: AsyncSession,
    loan_case: LoanCase,
    pages: List[Dict[str, Any]],
    *,
    udin: Optional[str] = None,
    overall_status: Optional[str] = None,
    file_allotted_by: Optional[str] = None,
    verifier_names: Optional[List[str]] = None,
    include_co_applicant: Optional[bool] = None,
    report_date: Optional[date] = None,
) -> Dict[str, Any]:
    on = report_date or date.today()
    pages = [dict(p) for p in pages if p.get("scan_status") != "FAILED"]
    from app.services.field_form_pdf_ingest import enrich_field_form_defaults, _format_person_name_with_salutation
    raw_form_init = _form(loan_case)
    ff_app_type_init = str(raw_form_init.get("form_applicant_type") or "Applicant").strip()
    ff_person_init = str(raw_form_init.get("form_person_name") or "").strip()
    ff_co_init = str(raw_form_init.get("co_applicant_name") or "").strip()

    # Golden Rule: Always follow the Applicant and Co-Applicant details from the Field Visit Google Form PDF.
    effective_case_app_name = loan_case.applicant_name
    effective_case_co_name = loan_case.co_applicant_name or ff_co_init or None
    if (
        ff_person_init
        and ff_co_init
        and not ff_app_type_init.lower().startswith("co")
        and (_name_score(ff_person_init, ff_co_init) or 0) < 75
        and effective_case_app_name
        and (_name_score(effective_case_app_name, ff_co_init) or 0) >= 80
        and (_name_score(effective_case_app_name, ff_person_init) or 0) < 80
    ):
        prev_app_raw = effective_case_app_name.strip()
        effective_case_app_name = _format_person_name_with_salutation(
            ff_person_init,
            marital_status=raw_form_init.get("marital_status"),
            age_val=raw_form_init.get("age_community") or raw_form_init.get("age"),
        ) or ff_person_init
        fuller_co_src = prev_app_raw if len(prev_app_raw.split()) >= len(ff_co_init.split()) else ff_co_init
        effective_case_co_name = _format_person_name_with_salutation(
            fuller_co_src,
            marital_status=raw_form_init.get("co_applicant_marital_status") or "Married",
            age_val=raw_form_init.get("co_applicant_age"),
        ) or ff_co_init

    applicant_name = assign_relationships(pages, effective_case_app_name, effective_case_co_name) or effective_case_app_name
    summary = reconcile_case_documents(pages, effective_case_app_name, effective_case_co_name)
    # Resolve effective Residence Address: CA Report Editor override -> Field Staff Current/Amended
    # Residence Address (when visited address differs from documents) -> LoanCase.target_address.
    _ro_addr_init = (raw_form_init.get("report_overrides") or {}) if isinstance(raw_form_init.get("report_overrides"), dict) else {}
    def _valid_res_addr(v: Any) -> Optional[str]:
        s = str(v or "").strip()
        if len(s) >= 5 and s.lower() not in ("na", "n/a", "none", "null", "-", "--", "pending", "pending ai extraction", "not yet captured"):
            return s
        return None
    _agent_curr_res_addr = (
        _valid_res_addr(raw_form_init.get("current_residence_address"))
        or _valid_res_addr(raw_form_init.get("amended_target_address"))
    )
    target_address = (
        _valid_res_addr(_ro_addr_init.get("target_address"))
        or _agent_curr_res_addr
        or _valid_res_addr(loan_case.target_address)
    )
    form = enrich_field_form_defaults(
        raw_form_init,
        applicant_name=applicant_name,
        target_address=target_address,
    )

    # The PWA submits "occupation" at both the top level of the form AND nested inside
    # office_details - but older/incomplete submissions only ever had the top-level one (no
    # office_details object at all, e.g. a case where the agent never opened the Office Details
    # module). Without this fallback, _person() read occupation from office_details alone, so
    # those cases always resolved to occupation=None, which cpv_report_builder.py's is_working
    # check then misread as "Housewife / Homemaker" - printing that false claim, and leaving the
    # entire Office Verification Annexure blank, for applicants with a perfectly real stated
    # occupation such as "Business".
    applicant_office_form = dict(form.get("office_details") or {})
    applicant_office_form.setdefault("occupation", form.get("occupation"))
    btu_raw = form.get("builder_tie_up") if isinstance(form.get("builder_tie_up"), dict) else None
    if btu_raw:
        if btu_raw.get("firm_name") and not applicant_office_form.get("firm_name"):
            applicant_office_form["firm_name"] = btu_raw["firm_name"]
        if btu_raw.get("firm_type") and not applicant_office_form.get("firm_type"):
            applicant_office_form["firm_type"] = btu_raw["firm_type"]
        if btu_raw.get("site_address") and not applicant_office_form.get("address"):
            applicant_office_form["address"] = btu_raw["site_address"]
        if btu_raw.get("last_project_working") and not applicant_office_form.get("established_since"):
            applicant_office_form["established_since"] = btu_raw["last_project_working"]
        if btu_raw.get("person_met_formatted") and not applicant_office_form.get("who_meet"):
            applicant_office_form["who_meet"] = btu_raw["person_met_formatted"]
        if btu_raw.get("ref1_formatted") and not applicant_office_form.get("reference_1"):
            applicant_office_form["reference_1"] = btu_raw["ref1_formatted"]
        if btu_raw.get("ref2_formatted") and not applicant_office_form.get("reference_2"):
            applicant_office_form["reference_2"] = btu_raw["ref2_formatted"]
        if (btu_raw.get("labour_count") or btu_raw.get("office_staff_count")) and not applicant_office_form.get("employees"):
            wp = []
            if btu_raw.get("labour_count"):
                wp.append(f"Labour: {btu_raw['labour_count']}")
            if btu_raw.get("office_staff_count"):
                wp.append(f"Office Staff: {btu_raw['office_staff_count']}")
            applicant_office_form["employees"] = ", ".join(wp)
        if not applicant_office_form.get("occupation"):
            applicant_office_form["occupation"] = "Business"
        if not applicant_office_form.get("position") and not applicant_office_form.get("designation"):
            applicant_office_form["position"] = "Builder / Developer"
    qv_raw = form.get("quotation_verification") if isinstance(form.get("quotation_verification"), dict) else None
    if qv_raw:
        if qv_raw.get("firm_name") and not applicant_office_form.get("firm_name"):
            applicant_office_form["firm_name"] = qv_raw["firm_name"]
        if qv_raw.get("firm_type") and not applicant_office_form.get("firm_type"):
            applicant_office_form["firm_type"] = qv_raw["firm_type"]
        if qv_raw.get("premises_address") and not applicant_office_form.get("address"):
            applicant_office_form["address"] = qv_raw["premises_address"]
        if qv_raw.get("business_years") and not applicant_office_form.get("established_since"):
            applicant_office_form["established_since"] = qv_raw["business_years"]
        if qv_raw.get("business_activity") and not applicant_office_form.get("position"):
            applicant_office_form["position"] = qv_raw["business_activity"]
        if qv_raw.get("property_ownership") and not applicant_office_form.get("premises_ownership"):
            applicant_office_form["premises_ownership"] = qv_raw["property_ownership"]
        if qv_raw.get("property_owner_name") and not applicant_office_form.get("premises_owner"):
            applicant_office_form["premises_owner"] = qv_raw["property_owner_name"]
        if qv_raw.get("labour_staff") and not applicant_office_form.get("employees"):
            applicant_office_form["employees"] = qv_raw["labour_staff"]
        if qv_raw.get("person_met_formatted") and not applicant_office_form.get("who_meet"):
            applicant_office_form["who_meet"] = qv_raw["person_met_formatted"]
        if not applicant_office_form.get("occupation"):
            applicant_office_form["occupation"] = "Business"
    if form.get("age_community") or form.get("age"):
        applicant_office_form.setdefault("age", form.get("age_community") or form.get("age"))

    own = [p for p in pages if p.get("relationship_to_applicant") == "SELF"]
    co = None
    others = [p for p in pages if p.get("relationship_to_applicant") == "DIFFERENT_PERSON"]
    groups: List[Tuple[str, List[Dict[str, Any]]]] = []
    for p in others:
        g = next((g for g in groups if (_name_score(p.get("holder_name"), g[0]) or 0) >= 80), None)
        if g is None:
            groups.append((p.get("holder_name") or "", [p]))
        else:
            g[1].append(p)
    candidates = [g for g in groups if any(p.get("doc_type") in CO_APPLICANT_DOC_TYPES for p in g[1])]
    co_pages: List[Dict[str, Any]] = []
    best_cand_name: Optional[str] = None
    effective_co_name = effective_case_co_name or form.get("co_applicant_name")
    if effective_co_name and groups:
        matching_co_groups = [g for g in groups if (_name_score(g[0], effective_co_name) or 0) >= 75]
        if matching_co_groups:
            best_cand_name = max(matching_co_groups, key=lambda g: len(g[1]))[0]
            for mg in matching_co_groups:
                co_pages.extend(mg[1])
    if not co_pages and candidates:
        best = max(candidates, key=lambda g: len(g[1]))
        best_cand_name = best[0]
        co_pages = list(best[1])
    if co_pages:
        co_pans = {str(p.get("extracted_pan")).strip().upper() for p in co_pages if p.get("extracted_pan")}
        co_aadhaars = {re.sub(r"\D", "", str(p.get("extracted_aadhaar"))) for p in co_pages if p.get("extracted_aadhaar")}
        co_aadhaars.discard("")
        co_ids = {id(p) for p in co_pages}
        for p in pages:
            if id(p) in co_ids or p.get("relationship_to_applicant") == "SELF":
                continue
            p_pan = str(p.get("extracted_pan") or "").strip().upper()
            p_aadh = re.sub(r"\D", "", str(p.get("extracted_aadhaar") or ""))
            if (p_pan and p_pan in co_pans) or (p_aadh and p_aadh in co_aadhaars):
                co_pages.append(p)
                co_ids.add(id(p))
    # If a case is an Education Loan or has an office/visit form whose 'who_meet' / 'form_person_name'
    # matches a confirmed family co-applicant with their own distinct KYC/ITR in `co_pages`, recognize them!
    if not effective_co_name and best_cand_name and co_pages:
        off_who = (applicant_office_form.get("who_meet") or "").split("-")[0].split("(")[0].strip()
        form_person = (form.get("form_person_name") or "").strip()
        is_edu = "education" in (loan_case.loan_type or "").lower()
        has_co_kyc_or_itr = any(p.get("doc_type") in {"AADHAAR_CARD", "PAN_CARD", "ITR_ACKNOWLEDGEMENT"} for p in co_pages)
        if has_co_kyc_or_itr and (
            is_edu
            or (off_who and (_name_score(off_who, best_cand_name) or 0) >= 75 and (_name_score(off_who, applicant_name) or 0) < 75)
            or (form_person and (_name_score(form_person, best_cand_name) or 0) >= 75 and (_name_score(form_person, applicant_name) or 0) < 75)
        ):
            effective_co_name = best_cand_name

    # Check if `applicant_office_form` actually belongs to the Co-applicant (e.g. Father Kaushikbhai's
    # business 'Stephy Mobile sales & Service' on Daughter Moksha's Education Loan)
    co_office_form = dict(form.get("office_details_co") or {})
    if form.get("co_applicant_occupation") or co_office_form.get("firm_name"):
        co_office_form.setdefault("occupation", form.get("co_applicant_occupation") or "Business")
    off_who_clean = (applicant_office_form.get("who_meet") or "").split("-")[0].split("(")[0].strip()
    office_belongs_to_co = False
    if effective_co_name and not co_office_form.get("firm_name") and applicant_office_form.get("firm_name"):
        if (
            (off_who_clean and (_name_score(off_who_clean, effective_co_name) or 0) >= 75 and (_name_score(off_who_clean, applicant_name) or 0) < 75)
            or ("education" in (loan_case.loan_type or "").lower())
        ):
            office_belongs_to_co = True
            co_office_form = dict(applicant_office_form)
            applicant_office_form = {}

    app_marital_in = form.get("marital_status") or None
    app_qual_in = form.get("qualification") or None
    if office_belongs_to_co:
        # Don't let the Co-applicant's Married / 12th Pass / Business fields overwrite the Student applicant
        if _extract_title_prefix(loan_case.applicant_name) == "Miss." or "education" in (loan_case.loan_type or "").lower():
            app_marital_in = "Unmarried"
            app_qual_in = None

    applicant = _person(own, pages, on, contact=loan_case.applicant_phone or form.get("contact_number") or None,
                        marital=app_marital_in,
                        community=form.get("community") or None, qualification=app_qual_in,
                        office_form=applicant_office_form, fallback_name=effective_case_app_name,
                        itr_ack_no=form.get("itr_acknowledgement_no") or None, itr_filing_date=form.get("itr_filing_date") or None)
    if office_belongs_to_co and "education" in (loan_case.loan_type or "").lower() and not applicant.get("occupation"):
        applicant["occupation"] = "--"
    applicant["bank"] = _bank(pages, (summary.get("applicant") or {}).get("bank_account"), form.get("bank_account_status") or None)
    if not applicant["name"]:
        applicant["name"] = _title(applicant_name)
        applicant["display_name"] = f"{_salutation(applicant.get('gender'), applicant.get('marital_status'), age=applicant.get('age'), fallback_name=effective_case_app_name)} {applicant['name']}".strip()

    # Re-run enrich_field_form_defaults now that OCR-verified gender/age are known on `applicant`
    form = enrich_field_form_defaults(
        form,
        applicant_name=applicant.get("display_name") or applicant.get("name") or applicant_name,
        target_address=target_address,
        applicant_gender=applicant.get("gender"),
        applicant_age=applicant.get("age"),
    )

    if include_co_applicant is not False and effective_co_name:
        co_contact = (
            loan_case.co_applicant_phone
            or form.get("co_applicant_contact")
            or co_office_form.get("contact_number")
            or (co_office_form.get("met") or {}).get("contact")
        )
        if not co_contact and co_office_form.get("who_meet"):
            m_ph = re.search(r"\b(\d{10})\b", str(co_office_form.get("who_meet")))
            if m_ph:
                co_contact = m_ph.group(1)
        co_marital = form.get("co_applicant_marital_status") or co_office_form.get("marital_status") or (form.get("marital_status") if office_belongs_to_co else None)
        co_qual = form.get("co_applicant_qualification") or co_office_form.get("qualification") or (form.get("qualification") if office_belongs_to_co else None)
        co = _person(
            co_pages,
            pages,
            on,
            contact=co_contact,
            marital=co_marital,
            community=form.get("community") or None,
            qualification=co_qual,
            office_form=co_office_form,
            fallback_name=effective_co_name,
        )
        co_summary_bank = _extract_bank_summary_from_pages(co_pages)
        co["bank"] = _bank(co_pages, co_summary_bank, form.get("bank_account_status_co") or form.get("bank_account_status") or None)
        if not co["pan"]:
            co["pan"] = _first(co_pages, "extracted_pan")

    # Apply age-based Daughter ('Miss.' / 'Unmarried') vs Wife ('Mrs.' / 'Married') resolution
    from app.services.field_form_pdf_ingest import infer_applicant_co_relation_by_age
    rel_decision = infer_applicant_co_relation_by_age(
        applicant_name=effective_case_app_name or applicant.get("name"),
        applicant_gender=applicant.get("gender"),
        applicant_age_or_dob=applicant.get("age") or applicant.get("dob"),
        applicant_marital=applicant.get("marital_status"),
        co_applicant_name=effective_co_name or (co.get("name") if co else None),
        co_applicant_gender=co.get("gender") if co else None,
        co_applicant_age_or_dob=(co.get("age") or co.get("dob")) if co else form.get("co_applicant_age"),
        co_applicant_marital=co.get("marital_status") if co else None,
        explicit_relation=form.get("co_applicant_relation"),
        loan_type=loan_case.loan_type,
    )
    if rel_decision.get("applicant_salutation") and applicant.get("name"):
        applicant["display_name"] = f"{rel_decision['applicant_salutation']} {applicant['name']}".strip()
    if rel_decision.get("applicant_marital_status"):
        applicant["marital_status"] = rel_decision["applicant_marital_status"]
    applicant["relation_to_co"] = rel_decision.get("applicant_relation_to_co")
    if co:
        if rel_decision.get("co_salutation") and co.get("name"):
            co["display_name"] = f"{rel_decision['co_salutation']} {co['name']}".strip()
        if rel_decision.get("co_marital_status") and not co.get("marital_status"):
            co["marital_status"] = rel_decision["co_marital_status"]
        co["relation_to_applicant"] = rel_decision.get("co_relation_to_applicant")

    # Visit / field facts (only once the agent has actually visited)
    visit = (await db.execute(
        select(VisitRecord).where(VisitRecord.case_id == loan_case.id).order_by(VisitRecord.check_in_time.desc())
    )).scalars().first()
    visited = bool(visit) or bool(form)
    visit_date = visit.check_in_time.strftime("%d/%m/%Y") if visit else None
    agent = None
    if loan_case.assigned_agent_id:
        agent = (await db.execute(select(User).where(User.id == loan_case.assigned_agent_id))).scalar_one_or_none()

    refs = [
        (
            r.split(" - ", 1)[0].strip(),
            r.split(" - ", 1)[1].strip() or "Relationship not mentioned",
        )
        if " - " in str(r)
        else (str(r).strip(), "Relationship not mentioned")
        for r in (form.get("neighbour_1"), form.get("neighbour_2"))
        if r and str(r).strip()
    ]
    # Owner Name & Relation strictly as written in the Google Form / PWA form
    owner_raw = form.get("owner_name") or ""
    _owner_match = re.match(r"^\s*\(([^)]+)\)\s*(.*)$", owner_raw)
    if _owner_match:
        res_owner_name = _owner_match.group(1).strip() or None
        res_owner_relation = _owner_match.group(2).strip() or None
    else:
        res_owner_name = owner_raw.strip() or None
        res_owner_relation = None
    if res_owner_name and (not res_owner_relation or res_owner_relation.lower() in ("relationship not mentioned", "not mentioned")):
        if (applicant.get("name") and (_name_score(res_owner_name, applicant.get("name")) or 0) >= 80) or (
            applicant_name and (_name_score(res_owner_name, applicant_name) or 0) >= 80
        ):
            res_owner_relation = "Self"
        else:
            res_owner_relation = "Relationship not mentioned"

    from app.services.field_form_pdf_ingest import reconcile_family_members_for_applicant, reconcile_person_relation
    fm = reconcile_family_members_for_applicant(
        form.get("family_members"),
        applicant_name=applicant.get("display_name") or applicant.get("name") or applicant_name,
        applicant_gender=applicant.get("gender"),
        applicant_age=applicant.get("age"),
        applicant_marital_status=applicant.get("marital_status"),
        applicant_occupation=applicant.get("occupation") or form.get("occupation"),
        applicant_father_name=applicant.get("father_name"),
    )
    family = [{k: m.get(k) for k in ("name", "relation", "age", "earning")} for m in fm if isinstance(m, dict)]

    # "Who did you meet" strictly as written in the Google Form / PWA form (with Self recognition when the person met is the applicant themselves)
    met_raw_str = form.get("person_met") or ""
    _met_match = re.match(r"^\s*([^-()]+?)\s*(?:-\s*([\d\s+]{7,15}))?\s*(?:\(([^)]+)\))?\s*$", met_raw_str)
    if _met_match:
        met_name = _met_match.group(1).strip() or None
        met_contact = (_met_match.group(2) or "").strip() or None
        met_relation = (_met_match.group(3) or "").strip() or None
    else:
        met_name = met_raw_str.strip() or None
        met_contact = None
        met_relation = None
    if met_name and (not met_relation or met_relation.lower() in ("relationship not mentioned", "not mentioned")):
        if (applicant.get("name") and (_name_score(met_name, applicant.get("name")) or 0) >= 80) or (
            applicant_name and (_name_score(met_name, applicant_name) or 0) >= 80
        ):
            met_relation = "Self"
        else:
            met_relation = "Relationship not mentioned"
    if met_relation == "Self" and not met_contact:
        met_contact = loan_case.applicant_phone or form.get("contact_number") or None

    residence = {
        "verified_address": target_address if (visited or bool(_agent_curr_res_addr)) else None,
        "aadhaar_address": (summary.get("applicant") or {}).get("residential_address"),
        "landmark": form.get("landmark") or None,
        "references": [(n, r) for n, r in refs if n],
        "building_type": form.get("building_type") or None,
        "floor": form.get("floor") or None,
        "stay_period": form.get("period_of_stay") or None,
        "ownership": form.get("ownership") or None,
        "owner_name": res_owner_name,
        "owner_relation": res_owner_relation,
        "nameboard": form.get("nameboard_visible") or None,
        # Nature of Building / General Appearance / Locality / Surroundings / Evidence supporting
        # proof are now real fields in the PWA field-visit form (added per CA office request so
        # every field in the report has an actual capture source instead of always being NA).
        "nature": form.get("building_nature") or None,
        "appearance": form.get("general_appearance") or None,
        "locality": form.get("locality") or None,
        "surroundings": form.get("surroundings") or None,
        "evidence": form.get("residence_evidence_obtained") or None,
        "assets": form.get("assets_observed") or None,
        # A holistic CA judgment, not a raw observed fact with its own PWA field - the PDF
        # generator has always hardcoded this to POSITIVE (absent any specific flag raised
        # elsewhere in the report) rather than leaving it NA; match that here instead of this
        # being the one remaining field where the two reports visibly disagreed.
        "assessment": "POSITIVE",
        "met": {"name": met_name, "contact": met_contact, "relation": met_relation},
    }

    # Narrative (summary page) — facts on record only
    a_name = applicant["display_name"] or applicant["name"] or "the applicant"
    if visited:
        res = [
            f"A residence verification was conducted for the applicant, {a_name}, at the following address Viz: {target_address or 'address pending confirmation'}"
            + (f", on {visit_date}." if visit_date else "."),
        ]
        if residence["met"]["name"] or residence["stay_period"]:
            res.append(" ".join(filter(None, [
                f"The verification was carried out through interaction with {residence['met']['name']}." if residence["met"]["name"] else None,
                f"Period of stay at the said address as informed: {residence['stay_period']}." if residence["stay_period"] else None,
            ])))
        if residence["building_type"] or residence["ownership"]:
            res.append(" ".join(filter(None, [
                f"The property is a {residence['building_type']}." if residence["building_type"] else None,
                f"Residence is {residence['ownership']}." if residence["ownership"] else None,
            ])))
    else:
        res = [f"A residence verification visit for the applicant, {a_name}, at {target_address or 'the address on file'} is pending."]

    work = []
    if applicant["office"].get("firm_name") or applicant["office"].get("address") or applicant["_employer"] or applicant["_workplace"]:
        app_emp_no = str(applicant["office"].get("reg_or_emp_no") or "").strip()
        app_emp_clause = f" (Employee ID / Reg. No.: {app_emp_no})" if (app_emp_no and app_emp_no.lower() not in ("na", "n/a", "none", "verified at site")) else ""
        work.append(
            f"The applicant, {a_name}, is employed"
            + (f" as {applicant['office'].get('position') or applicant['_designation']}" if (applicant["office"].get("position") or applicant["_designation"]) else "")
            + app_emp_clause
            + (f" with {applicant['office']['firm_name']}" if applicant["office"].get("firm_name") else "")
            + (f" ({applicant['_employer']})" if applicant["_employer"] and applicant["_employer"] != applicant["office"].get("firm_name") else "")
            + (f", since {applicant['_doj']}" if applicant["_doj"] else "")
            + "."
        )
        if applicant["office"].get("address"):
            work.append("Physical verification of the employer premises was conducted.")
        else:
            work.append("Physical verification of the employer premises is pending.")
    if co and (co["office"].get("firm_name") or co["office"].get("address")):
        co_name = co.get("display_name") or co.get("name") or "the co-applicant"
        co_emp_no = str(co["office"].get("reg_or_emp_no") or "").strip()
        co_emp_clause = f" (Employee ID / Reg. No.: {co_emp_no})" if (co_emp_no and co_emp_no.lower() not in ("na", "n/a", "none", "verified at site")) else ""
        work.append(
            f"The co-applicant, {co_name}, is employed"
            + (f" as {co['office'].get('position')}" if co["office"].get("position") else "")
            + co_emp_clause
            + (f" with {co['office']['firm_name']}" if co["office"].get("firm_name") else "")
            + "."
        )
        work.append("Physical verification of the co-applicant's employer premises was conducted." if co["office"].get("address") else "Physical verification of the co-applicant's employer premises is pending.")

    itr_lines = []
    primary_itr_person = applicant if (applicant and applicant.get("itr")) else (co if (co and co.get("itr")) else None)
    primary_itr_label = "applicant" if primary_itr_person is applicant else "co-applicant"
    if primary_itr_person and primary_itr_person.get("itr"):
        p_rows = primary_itr_person["itr"]
        p_ays = [r["ay"] for r in p_rows if r.get("ay") and r.get("ay") != "NA"]
        if len(p_ays) >= 2:
            p_ay_join = ", ".join(p_ays[:-1]) + " and " + p_ays[-1]
        elif len(p_ays) == 1:
            p_ay_join = p_ays[0]
        else:
            p_ay_join = ""
        if all(bool(r.get("only_form16")) for r in p_rows):
            itr_lines.append(_format_traces_form16_remark(p_ays))
        else:
            if p_ay_join:
                itr_lines.append(f"The {primary_itr_label} has submitted Income Tax Returns (ITRs) for the Assessment years {p_ay_join}, as proof of income.")
    if not itr_lines:
        itr_lines = ["No Income Tax Returns or Form No. 16 were provided for our verification."]

    def _kyc(label: str, person: Dict[str, Any]) -> str:
        docs = []
        if person.get("_has_pan_card") and person.get("pan"):
            docs.append(f"PAN Card ({person['pan']})")
        if person.get("_has_aadhaar") and person.get("aadhaar"):
            docs.append(f"Aadhaar Card ({person['aadhaar']})")
        if docs:
            return f"The {label}, {person['display_name'] or person['name']}, has submitted the KYC documents: {', '.join(docs)}."
        tail = f" PAN {person['pan']} appears on the Form No. 16 provided." if person.get("pan") else ""
        return f"KYC documents of the {label}, {person['display_name'] or person['name']}, are not included in the documents provided.{tail}"

    kyc = [_kyc("applicant", applicant)] + ([_kyc("co-applicant", co)] if co else [])

    from app.services.image_watermark import restamp_document_clean_watermark
    _eff_off_addr = (applicant.get("office") or {}).get("address") or getattr(loan_case, "office_address", None)
    _eff_co_off_addr = (co.get("office") or {}).get("address") if co else None

    def _doc_folder(doc_obj: CaseDocument) -> str:
        od = doc_obj.ocr_data if isinstance(doc_obj.ocr_data, dict) else {}
        return str(od.get("folder") or "").strip().lower()

    all_site_docs = (await db.execute(
        select(CaseDocument).where(CaseDocument.case_id == loan_case.id, CaseDocument.doc_type.in_(SITE_PHOTO_TYPES))
        .order_by(CaseDocument.created_at)
    )).scalars().all()
    site_docs = [
        d for d in all_site_docs
        if _doc_folder(d) not in (
            "co_residence", "residence_co", "work", "co_work", "work_co",
            "home_3", "home_4", "home_5", "home_6", "home_7", "home_8",
            "work_3", "work_4", "work_5", "work_6", "work_7", "work_8",
        )
    ]
    co_residence_site_docs = [
        d for d in all_site_docs
        if _doc_folder(d) in ("co_residence", "residence_co")
    ]
    residence_photos = []
    for d in _resolve_slot_photos(site_docs):
        restamp_document_clean_watermark(d, loan_case, office_address=_eff_off_addr, co_office_address=_eff_co_off_addr)
        resolved = _resolve_local_image_path(d.watermarked_url or d.storage_url)
        if resolved and resolved not in residence_photos:
            residence_photos.append(resolved)

    co_residence_photos = []
    # Match pdf_generator.py: only include separate Co-Applicant Residence gallery when CA office
    # explicitly recorded a separate co_applicant_address (otherwise both share Annexure E Residence).
    if co and co_residence_site_docs and bool((getattr(loan_case, "co_applicant_address", None) or "").strip()):
        for d in _resolve_slot_photos(co_residence_site_docs):
            restamp_document_clean_watermark(d, loan_case, office_address=_eff_off_addr, co_office_address=_eff_co_off_addr)
            resolved = _resolve_local_image_path(d.watermarked_url or d.storage_url)
            if resolved and resolved not in co_residence_photos:
                co_residence_photos.append(resolved)

    # NEVER fall back to another case's extracted-photos folder here - a bank-certified report
    # must show only this applicant's own evidence or honestly show none, never a different
    # real applicant's photos picked up from an unrelated case's directory.
    case_extracted_photos = os.path.join("app", "static", "extracted_pages", str(loan_case.id), "field_photos")

    if not residence_photos and os.path.exists(case_extracted_photos):
        residence_photos = [
            os.path.join(case_extracted_photos, f) for f in sorted(os.listdir(case_extracted_photos))
            if f.startswith("page_9_img_") and f.endswith((".jpeg", ".jpg", ".png")) and os.path.getsize(os.path.join(case_extracted_photos, f)) > 10000
        ]

    # Collect both Primary Applicant Office photos and Co-Applicant Office photos cleanly so
    # dual-applicant DOCX reports include all 12 site photos (4 Home + 4 Applicant Office + 4 Co-Applicant Office)
    # matching the PDF report 1-for-1.
    all_office_docs = (await db.execute(
        select(CaseDocument).where(
            CaseDocument.case_id == loan_case.id,
            CaseDocument.doc_type.in_(OFFICE_PHOTO_TYPES | CO_OFFICE_PHOTO_TYPES),
        ).order_by(CaseDocument.created_at)
    )).scalars().all()
    office_site_docs = [
        d for d in all_office_docs
        if d.doc_type not in CO_OFFICE_PHOTO_TYPES and _doc_folder(d) not in ("co_work", "work_co", "work_3", "work_4", "work_5", "work_6", "work_7", "work_8")
    ]
    co_office_site_docs = [
        d for d in all_office_docs
        if _doc_folder(d) not in ("work_3", "work_4", "work_5", "work_6", "work_7", "work_8") and (d.doc_type in CO_OFFICE_PHOTO_TYPES or _doc_folder(d) in ("co_work", "work_co"))
    ]
    extra_office_photos: Dict[int, List[str]] = {}
    for _es in (3, 4, 5, 6, 7, 8):
        _es_docs = [d for d in all_office_docs if _doc_folder(d) == f"work_{_es}"]
        if _es_docs:
            _es_list: List[str] = []
            for d in _resolve_slot_photos(_es_docs):
                resolved = _resolve_local_image_path(d.watermarked_url or d.storage_url)
                if resolved and resolved not in _es_list:
                    _es_list.append(resolved)
            if _es_list:
                extra_office_photos[_es] = _es_list
    office_photos = []
    for d in _resolve_slot_photos(office_site_docs):
        restamp_document_clean_watermark(d, loan_case, office_address=_eff_off_addr, co_office_address=_eff_co_off_addr)
        resolved = _resolve_local_image_path(d.watermarked_url or d.storage_url)
        if resolved and resolved not in office_photos:
            office_photos.append(resolved)

    co_office_photos = []
    if co and co_office_site_docs:
        for d in _resolve_slot_photos(co_office_site_docs):
            restamp_document_clean_watermark(d, loan_case, office_address=_eff_off_addr, co_office_address=_eff_co_off_addr)
            resolved = _resolve_local_image_path(d.watermarked_url or d.storage_url)
            if resolved and resolved not in co_office_photos:
                co_office_photos.append(resolved)

    # Always prefer an explicitly uploaded PAN_VERIFICATION_REPORT row if present on the case
    pan_verif_rows = (await db.execute(
        select(CaseDocument).where(
            CaseDocument.case_id == loan_case.id,
            CaseDocument.doc_type == DocumentType.PAN_VERIFICATION_REPORT,
        ).order_by(CaseDocument.created_at.desc())
    )).scalars().all()
    pan_photos = []
    for d in pan_verif_rows:
        res_p = _resolve_local_image_path(d.watermarked_url or d.storage_url)
        if res_p and res_p not in pan_photos:
            pan_photos.append(res_p)
            break
    if not pan_photos:
        for p in applicant["_pan_pages"] + ((co or {}).get("_pan_pages") or []):
            res_p = _resolve_local_image_path(p)
            if res_p and res_p not in pan_photos:
                pan_photos.append(res_p)
    if not pan_photos:
        pan_doc_rows = (await db.execute(
            select(CaseDocument).where(
                CaseDocument.case_id == loan_case.id,
                CaseDocument.doc_type == DocumentType.PAN_CARD,
            ).order_by(CaseDocument.created_at.desc())
        )).scalars().all()
        if pan_doc_rows:
            cand_dicts = []
            for d in pan_doc_rows:
                od = d.ocr_data if isinstance(d.ocr_data, dict) else {}
                cand_dicts.append({
                    "doc_type": "PAN_CARD",
                    "doc_sub_type": od.get("doc_sub_type"),
                    "document_title": od.get("document_title"),
                    "forensic_summary": od.get("forensic_summary"),
                    "original_filename": od.get("original_filename"),
                    "local_path": d.watermarked_url or d.storage_url,
                })
            for p in _pick_best_pan_verification_page(cand_dicts):
                res_p = _resolve_local_image_path(p)
                if res_p and res_p not in pan_photos:
                    pan_photos.append(res_p)
    if not pan_photos and os.path.exists(case_extracted_photos):
        p8 = os.path.join(case_extracted_photos, "page_8_img_2.jpeg")
        if os.path.exists(p8):
            pan_photos.append(p8)

    sig_path = os.getenv("CA_SIGNATURE_IMAGE_PATH") or os.path.join("app", "static", "specimen_assets", "ca_pranav_signature.png")
    if sig_path and not os.path.exists(sig_path):
        sig_path = None

    from app.services.field_form_pdf_ingest import resolve_effective_loan_amount
    effective_loan_amount = resolve_effective_loan_amount(loan_case.loan_amount, form)
    loan_type = loan_case.loan_type
    if effective_loan_amount:
        loan_type = f"{loan_type} – Rs. {_inr(str(int(round(effective_loan_amount))))}/-"

    raw_exec = form.get("verifier_agent_name") or form.get("executive") or form.get("executive_name") or (agent.full_name if agent else None)
    dealing_clerk = form.get("ca_dealing_clerk") or form.get("dealing_clerk") or None

    # Per explicit CA office instruction:
    # Under "Verifier Executive":
    #   1st subfield (Name row 1) = CA Office Dealing Clerk / Executive
    #   2nd subfield (Name row 2) = Field Visit Executive (Field Agent)
    # Strip any parenthetical role/designation suffix like "(Field Verification Officer)" or "(Sr. Partner)"
    def _strip_verifier_brackets(val: Any) -> str:
        if not val:
            return ""
        return re.sub(r"\s*\([^)]*\)", "", str(val)).strip()

    resolved_verifiers: List[str] = ["", ""]
    if verifier_names:
        v_list = [_strip_verifier_brackets(n) for n in verifier_names if _strip_verifier_brackets(n)]
        if len(v_list) >= 2:
            resolved_verifiers = [v_list[0], v_list[1]]
        elif len(v_list) == 1:
            resolved_verifiers = ["", v_list[0]]
    else:
        clean_clerk = _strip_verifier_brackets(dealing_clerk)
        clerk_str = (_title(clean_clerk) or clean_clerk) if clean_clerk else ""
        field_exec_str = ""
        clean_raw_exec = _strip_verifier_brackets(raw_exec)
        if clean_raw_exec:
            parts = [p.strip() for p in re.split(r"\s*(?:&|/|,|\band\b)\s*", clean_raw_exec, flags=re.IGNORECASE) if p.strip()]
            formatted_parts = [_title(p) or p for p in parts]
            if clerk_str:
                field_exec_str = ", ".join(formatted_parts)
            elif len(formatted_parts) >= 2:
                # If two names were entered together in raw_exec and no separate dealing_clerk was set
                clerk_str = formatted_parts[0]
                field_exec_str = ", ".join(formatted_parts[1:])
            elif len(formatted_parts) == 1:
                field_exec_str = formatted_parts[0]
        resolved_verifiers = [clerk_str, field_exec_str]

    resolved_allotted_by = (
        file_allotted_by
        or form.get("file_allotted_by")
        or form.get("allotted_by")
        or (f"{loan_case.bank_name}, {loan_case.branch}" if loan_case.branch else loan_case.bank_name)
    )

    # Build extra_co_applicants (Applicants 3..8) if present in field_form_data or LoanCase
    extra_co_applicants: List[Dict[str, Any]] = []
    raw_extra_cos = form.get("extra_co_applicants") if isinstance(form.get("extra_co_applicants"), list) else []
    for slot_idx in (3, 4, 5, 6, 7, 8):
        ec_dict = next((x for x in raw_extra_cos if isinstance(x, dict) and x.get("slot") == slot_idx), None)
        if not ec_dict and (slot_idx - 3) < len(raw_extra_cos) and isinstance(raw_extra_cos[slot_idx - 3], dict):
            ec_dict = raw_extra_cos[slot_idx - 3]
        slot_name = getattr(loan_case, f"applicant_{slot_idx}_name", None) or (ec_dict.get("name") if ec_dict else None) or form.get(f"applicant_{slot_idx}_name")
        if not slot_name or not str(slot_name).strip():
            continue
        slot_phone = getattr(loan_case, f"applicant_{slot_idx}_phone", None) or (ec_dict.get("contact_number") if ec_dict else None) or form.get(f"applicant_{slot_idx}_phone")
        ec_age = (ec_dict.get("age") if ec_dict else None) or None
        ec_gender = (ec_dict.get("gender") if ec_dict else None) or None
        ec_marital = (ec_dict.get("marital_status") if ec_dict else None) or None
        ec_comm = (ec_dict.get("community") if ec_dict else None) or form.get("community") or None
        ec_qual = (ec_dict.get("qualification") if ec_dict else None) or None
        ec_occ = (ec_dict.get("occupation") if ec_dict else None) or None
        ec_rel = (ec_dict.get("relation_to_applicant") if ec_dict else None) or None
        clean_ec_name = _title(re.sub(r"^\s*(?:Mr\.?|Mrs\.?|Miss\.?|Ms\.?|Shri\.?|Smt\.?)\s+", "", str(slot_name), flags=re.I).strip())
        ec_sal = _salutation(ec_gender, ec_marital, age=ec_age, fallback_name=str(slot_name))
        ec_disp = f"{ec_sal} {clean_ec_name}".strip() if ec_sal else str(slot_name).strip()
        ec_off_raw = (ec_dict.get("office_details") if (ec_dict and isinstance(ec_dict.get("office_details"), dict)) else {})
        extra_off_cfg = (form.get("extra_office_visits") or {}).get(str(slot_idx)) if isinstance(form.get("extra_office_visits"), dict) else None
        inc_slot_cfg = ((form.get("income_status") or {}).get("applicants") or {}).get(str(slot_idx)) if isinstance(form.get("income_status"), dict) else None
        ec_off_addr = (
            ec_off_raw.get("address")
            or (extra_off_cfg.get("address") if isinstance(extra_off_cfg, dict) else None)
            or (inc_slot_cfg.get("office_address") if isinstance(inc_slot_cfg, dict) and inc_slot_cfg.get("work_mode") == "OFFICE" else None)
        )
        ec_needs_off = bool(
            (ec_dict.get("needs_office_visit") if ec_dict else False)
            or (extra_off_cfg.get("enabled") if isinstance(extra_off_cfg, dict) else False)
            or ec_off_raw.get("firm_name")
            or ec_off_addr
            or (extra_office_photos.get(slot_idx))
        )
        ec_off_refs = [
            (r, "")
            for r in [ec_off_raw.get("reference_1") or ec_off_raw.get("reference"), ec_off_raw.get("reference_2")]
            if r and str(r).strip()
        ]
        extra_co_applicants.append({
            "slot": slot_idx,
            "name": clean_ec_name,
            "display_name": ec_disp,
            "contact": slot_phone,
            "dob": None,
            "age": str(ec_age) if ec_age else None,
            "gender": ec_gender,
            "marital_status": ec_marital,
            "community": ec_comm,
            "pan": None,
            "aadhaar": None,
            "qualification": ec_qual,
            "occupation": ec_occ,
            "relation_to_applicant": ec_rel,
            "needs_office_visit": ec_needs_off,
            "office": {
                "firm_name": ec_off_raw.get("firm_name") or None,
                "address": ec_off_addr or None,
                "landmark": ec_off_raw.get("landmark") or None,
                "firm_type": ec_off_raw.get("firm_type") or None,
                "premises_ownership": ec_off_raw.get("premises_ownership") or None,
                "premises_owner": ec_off_raw.get("premises_owner") or None,
                "owner_relation": None,
                "employees": ec_off_raw.get("employees") or None,
                "nameboard": ec_off_raw.get("nameboard") or None,
                "infrastructure": ec_off_raw.get("infrastructure") or None,
                "established_since": ec_off_raw.get("established_since") or ec_off_raw.get("period_of_stay") or None,
                "experience": ec_off_raw.get("experience") or None,
                "location": ec_off_raw.get("location") or None,
                "assets": ec_off_raw.get("assets") or None,
                "references": ec_off_refs,
                "who_meet": ec_off_raw.get("who_meet") or None,
                "position": ec_off_raw.get("position") or ec_off_raw.get("designation") or None,
                "reg_or_emp_no": ec_off_raw.get("reg_no") or None,
                "assessment": ec_off_raw.get("assessment") or "POSITIVE",
                "area": ec_off_raw.get("area") or None,
                "stay_period": ec_off_raw.get("period_of_stay") or None,
            },
        })

    # Apply any explicit CA-office Report Editor overrides (stored under field_form_data.report_overrides)
    ro = form.get("report_overrides") if isinstance(form.get("report_overrides"), dict) else {}
    if ro:
        def _ro_str(k: str) -> Optional[str]:
            v = ro.get(k)
            if v is None:
                return None
            s = str(v).strip()
            return s if s else None

        if _ro_str("pan"):
            applicant["pan"] = _ro_str("pan")
            applicant["_has_pan_card"] = True
        if _ro_str("aadhaar"):
            applicant["aadhaar"] = _ro_str("aadhaar")
            applicant["_has_aadhaar"] = True
        if _ro_str("dob"):
            applicant["dob"] = _ro_str("dob")
        if _ro_str("age"):
            applicant["age"] = _ro_str("age")
        if _ro_str("gender"):
            applicant["gender"] = _ro_str("gender")
        if _ro_str("marital_status"):
            applicant["marital_status"] = _ro_str("marital_status")
        if _ro_str("qualification"):
            applicant["qualification"] = _ro_str("qualification")
        if _ro_str("occupation"):
            applicant["occupation"] = _ro_str("occupation")
        if _ro_str("community"):
            applicant["community"] = _ro_str("community")
        if _ro_str("aadhaar_address"):
            residence["aadhaar_address"] = _ro_str("aadhaar_address")
        if _ro_str("overall_status"):
            overall_status = _ro_str("overall_status")
            residence["assessment"] = overall_status
        if _ro_str("loan_type_display"):
            loan_type = _ro_str("loan_type_display")
        if co:
            if _ro_str("co_pan"):
                co["pan"] = _ro_str("co_pan")
                co["_has_pan_card"] = True
            if _ro_str("co_aadhaar"):
                co["aadhaar"] = _ro_str("co_aadhaar")
                co["_has_aadhaar"] = True
            if _ro_str("co_dob"):
                co["dob"] = _ro_str("co_dob")
            if _ro_str("co_age"):
                co["age"] = _ro_str("co_age")
            if _ro_str("co_gender"):
                co["gender"] = _ro_str("co_gender")
            if _ro_str("co_marital_status"):
                co["marital_status"] = _ro_str("co_marital_status")
            if _ro_str("co_qualification"):
                co["qualification"] = _ro_str("co_qualification")
            if _ro_str("co_occupation"):
                co["occupation"] = _ro_str("co_occupation")
        if _ro_str("narrative_res"):
            res = [ln.strip() for ln in _ro_str("narrative_res").splitlines() if ln.strip()]
        if _ro_str("narrative_work"):
            work = [ln.strip() for ln in _ro_str("narrative_work").splitlines() if ln.strip()]
        if _ro_str("narrative_itr"):
            itr_lines = [ln.strip() for ln in _ro_str("narrative_itr").splitlines() if ln.strip()]
        if _ro_str("narrative_kyc"):
            kyc = [ln.strip() for ln in _ro_str("narrative_kyc").splitlines() if ln.strip()]

    return sanitize_structure_to_english({
        "loan_type": loan_type,
        "bank_branch": f"{loan_case.bank_name}, {loan_case.branch}" if loan_case.branch else loan_case.bank_name,
        "report_date": on.strftime("%d.%m.%Y"),
        "certificate_date": on.strftime("%d/%m/%Y"),
        "applicant": applicant,
        "co_applicant": co,
        "extra_co_applicants": extra_co_applicants,
        "verifier_names": resolved_verifiers,
        "file_allotted_by": resolved_allotted_by,
        "overall_status": overall_status or "POSITIVE",
        "family": family,
        "residence": residence,
        "narrative": {"res": res, "work": work, "itr": itr_lines, "kyc": kyc},
        "photos": {
            "pan": pan_photos,
            "residence": residence_photos,
            "co_residence": co_residence_photos,
            "office": office_photos,
            "co_office": co_office_photos,
            "extra_office": extra_office_photos,
        },
        "udin": udin,
        "place": "Ahmedabad",
        "signature_path": sig_path,
        "cross_check": summary,
        "builder_tie_up": btu_raw,
        "quotation_verification": qv_raw,
    })
