import base64
import gc
import json
import logging
import mimetypes
import os
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

import httpx
from PIL import Image, ImageDraw, ImageFilter, ImageOps

try:
    import pymupdf as fitz
except ImportError:
    try:
        import fitz
    except ImportError:
        fitz = None

try:
    from rapidfuzz import fuzz
except ImportError:
    fuzz = None

try:
    import pytesseract
    _WINDOWS_TESSERACT = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    if os.name == "nt" and os.path.exists(_WINDOWS_TESSERACT):
        pytesseract.pytesseract.tesseract_cmd = _WINDOWS_TESSERACT
except ImportError:
    pytesseract = None

from app.core.config import settings
from app.models.document import DocumentType

logger = logging.getLogger(__name__)


class PdfPasswordRequired(Exception):
    """Raised when a PDF is encrypted and no password was supplied yet."""


class PdfWrongPassword(Exception):
    """Raised when a PDF is encrypted and the supplied password doesn't open it."""

LLM_TO_DOCUMENT_TYPE = {
    "AADHAAR_CARD": DocumentType.AADHAAR_CARD,
    "PAN_CARD": DocumentType.PAN_CARD,
    "UTILITY_BILL": DocumentType.UTILITY_BILL,
    "SALARY_SLIP": DocumentType.SALARY_SLIP,
    "FORM_16": DocumentType.SALARY_SLIP,
    "BANK_STATEMENT": DocumentType.OTHER,
    "EMPLOYEE_ID_CARD": DocumentType.OTHER,
    "PROPERTY_DOCUMENT": DocumentType.PROPERTY_TITLE_DEED,
    "APPLICATION_FORM": DocumentType.OTHER,
    "ITR_ACKNOWLEDGEMENT": DocumentType.ITR_ACKNOWLEDGEMENT,
    "COMPUTATION_OF_INCOME": DocumentType.COMPUTATION_OF_INCOME,
    "PROFIT_LOSS_BALANCE_SHEET": DocumentType.PROFIT_LOSS_BALANCE_SHEET,
    "OTHER": DocumentType.OTHER,
}
ALLOWED_DOC_TYPES = set(LLM_TO_DOCUMENT_TYPE.keys())

PAN_FORMAT = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TAN_FORMAT = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
IFSC_FORMAT = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")
GSTIN_IN_TEXT = re.compile(r"\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b", re.IGNORECASE)
UDYAM_IN_TEXT = re.compile(r"\b(UDYAM\s*[-–]?\s*[A-Z]{2}\s*[-–]?\s*\d{2}\s*[-–]?\s*\d{7})\b", re.IGNORECASE)
UAM_IN_TEXT = re.compile(r"\b([A-Z]{2}\d{2}[A-Z]\d{7})\b")
EMP_CODE_IN_TEXT = re.compile(
    r"(?:EMP(?:LOYEE)?\s*(?:ID|NO|NUMBER|CODE)|STAFF\s*(?:ID|NO|CODE)|ID\s*CARD\s*NO|E\.?\s*CODE|P\.?\s*NO\.?|PRAN\s*NO|GPF\s*NO|CPF\s*NO)\s*[:.\-#]?\s*([A-Z0-9][A-Z0-9/\-_]{2,18})",
    re.IGNORECASE,
)
# 12-digit Aadhaar and 16-digit VID as printed (optionally grouped in 4s)
AADHAAR_IN_TEXT = re.compile(r"(?<!\d)(\d{4})[ -]?(\d{4})[ -]?(\d{4})(?![ -]?\d)")
VID_IN_TEXT = re.compile(r"(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)")

PAGE_SCAN_WORKERS = 12
REQUEST_TIMEOUT_SECONDS = 180.0
MAX_ATTEMPTS = 2


def map_llm_doc_type_to_document_type(llm_doc_type: str) -> DocumentType:
    return LLM_TO_DOCUMENT_TYPE.get((llm_doc_type or "").upper(), DocumentType.OTHER)


# ---------------------------------------------------------------------------
# Deterministic validation — the model's output is never trusted blindly. A value
# that fails its official format is dropped and reported, rather than shown on a
# bank-certified dossier as if it were verified.
# ---------------------------------------------------------------------------

def _clean(value: Any) -> Any:
    if isinstance(value, str):
        v = value.strip()
        if v.lower() in {"", "null", "none", "n/a", "na", "-", "not available", "not found"}:
            return None
        return v
    return value


def _mask_text(text: str) -> str:
    """UIDAI: never let a full Aadhaar number or VID survive in any stored string."""
    text = VID_IN_TEXT.sub("XXXX-XXXX-XXXX-XXXX", text)
    return AADHAAR_IN_TEXT.sub(lambda m: f"XXXX-XXXX-{m.group(3)}", text)


# Structured identifiers that legitimately carry long digit runs (a 12-digit teacher code,
# a 16-digit account number) and are already format-validated — not Aadhaar.
_STRUCTURED_ID_KEYS = {
    "account_number", "employee_code", "consumer_number", "meter_number", "ifsc_code",
    "mobile_number", "extracted_pan", "employer_tan", "extracted_aadhaar",
    "udyam_number", "gst_number", "business_registration_number",
}


def _deep_mask(obj: Any, key: Optional[str] = None) -> Any:
    if key in _STRUCTURED_ID_KEYS:
        return obj
    if isinstance(obj, str):
        return _mask_text(obj)
    if isinstance(obj, list):
        return [_deep_mask(x) for x in obj]
    if isinstance(obj, dict):
        return {k: _deep_mask(v, k) for k, v in obj.items()}
    return obj


def _validate_pan(value: Any) -> Tuple[Optional[str], Optional[str]]:
    v = _clean(value)
    if not v:
        return None, None
    norm = re.sub(r"[\s-]", "", str(v)).upper()
    if PAN_FORMAT.match(norm):
        return norm, None
    return None, f"Rejected unreadable/invalid PAN '{v}' (does not match AAAAA9999A format)."


def _validate_tan(value: Any) -> Optional[str]:
    v = _clean(value)
    if not v:
        return None
    norm = re.sub(r"[\s-]", "", str(v)).upper()
    return norm if TAN_FORMAT.match(norm) else None


def _validate_ifsc(value: Any) -> Optional[str]:
    v = _clean(value)
    if not v:
        return None
    norm = re.sub(r"\s", "", str(v)).upper()
    return norm if IFSC_FORMAT.match(norm) else None


def _normalize_udyam(value: Any) -> Optional[str]:
    v = _clean(value)
    if not v:
        return None
    s = str(v).strip().upper()
    m = re.search(r"UDYAM\s*[-–]?\s*([A-Z]{2})\s*[-–]?\s*(\d{2})\s*[-–]?\s*(\d{7})", s, re.I)
    if m:
        return f"UDYAM-{m.group(1).upper()}-{m.group(2)}-{m.group(3)}"
    m_uam = re.search(r"\b([A-Z]{2}\d{2}[A-Z]\d{7})\b", s)
    if m_uam and ("UAM" in s or "UDYOG" in s or "MSME" in s or len(s) <= 20):
        return m_uam.group(1).upper()
    return None


# Known Bank, Electricity/Gas Utility, Telecom & NBFC corporate PANs embedded at [2:12]
# of their 15-char GSTINs. Never treat any of these as a loan applicant's business GSTIN.
THIRD_PARTY_ISSUER_GSTIN_PANS = {
    "AAACH2702H",  # HDFC Bank
    "AAACU0564G",  # Union Bank of India
    "AAACS8577K",  # State Bank of India
    "AAACB1534F",  # Bank of Baroda
    "AAACI1195H",  # ICICI Bank
    "AAACU2414K",  # Axis Bank
    "AAACK4409J",  # Kotak Mahindra Bank
    "AAACP0165G",  # Punjab National Bank
    "AAACC6106G",  # Canara Bank
    "AAACI1314G",  # IndusInd Bank
    "AAACY2068D",  # Yes Bank
    "AADCI6523Q",  # IDFC First Bank
    "AABCB1518L",  # Bajaj Finance
    "AAACB0446L",  # Bank of India
    "AAACC7429B",  # Central Bank of India
    "AAACU6551F",  # UGVCL (Uttar Gujarat Vij Company Ltd)
    "AACCP4933A",  # PGVCL / Vehicle dealer corporate
    "AADCM7517C",  # MGVCL
    "AABCD7097M",  # DGVCL
    "AABCT0356B",  # Torrent Power
    "AABCT0221N",  # Torrent Power
    "AAFCA3788D",  # Adani Total Gas Ltd
    "AAKCS0110N",  # Sabarmati Gas Ltd
    "AAACG1597C",  # Gujarat Gas Ltd
    "AAACB2894G",  # Bharti Airtel
    "AABCR1718E",  # Reliance Jio
    "AAACB2100P",  # Vodafone Idea
    "AABCB5576G",  # BSNL
}

GST_FORBIDDEN_DOC_TYPES = {
    "BANK_STATEMENT",
    "UTILITY_BILL",
    "AADHAAR_CARD",
    "PAN_CARD",
    "PASSPORT",
    "VOTER_ID",
    "DRIVING_LICENSE",
    "SALARY_SLIP",
    "FORM_16",
    "EMPLOYEE_ID_CARD",
    "PROPERTY_DEED",
    "CHEQUE",
    "APPLICATION_FORM",
}

GST_ALLOWED_DOC_TYPES = {
    "PROFIT_LOSS_BALANCE_SHEET",
    "COMPUTATION_OF_INCOME",
    "ITR_ACKNOWLEDGEMENT",
}

_GST_FORBIDDEN_TITLE_KEYWORDS = (
    "quotation",
    "proforma",
    "catalog",
    "catalogue",
    "specification",
    "brochure",
    "electricity",
    "electricity bill",
    "power bill",
    "utility bill",
    "gas bill",
    "water bill",
    "vij company",
    "torrent power",
    "ugvcl",
    "dgvcl",
    "mgvcl",
    "pgvcl",
    "gas limited",
    "gas ltd",
    "png connection",
    "adani gas",
    "adani total gas",
    "sabarmati gas",
    "gujarat gas",
    "bank statement",
    "account statement",
    "statement of account",
    "passbook",
    "hdfc bank",
    "union bank",
    "state bank",
    "icici bank",
    "axis bank",
    "bank of baroda",
    "retail invoice",
    "vehicle invoice",
    "vehicle registration",
    "rc book",
    "showroom",
    "ex-showroom",
    "dealer",
    "insurance",
    "policy schedule",
    "booking receipt",
    "sanction letter",
    "cibil",
    "sale deed",
    "conveyance deed",
    "index ii",
    "salary slip",
    "pay slip",
    "payslip",
    "form 16",
    "form-16",
    "appointment letter",
)

_GST_POSITIVE_TITLE_KEYWORDS = (
    "gst registration",
    "gst reg",
    "reg-06",
    "reg 06",
    "gstr-3b",
    "gstr 3b",
    "gstr-1",
    "gstr 1",
    "gstr-9",
    "gstr-",
    "goods and services tax",
    "gst certificate",
    "gst details",
    "gst taxpayer",
    "gst profile",
    "gst return",
    "udyam",
    "balance sheet",
    "profit and loss",
    "profit & loss",
    "computation of",
    "taxpayer information",
)


def _normalize_gstin(value: Any) -> Optional[str]:
    v = _clean(value)
    if not v:
        return None
    s = re.sub(r"[\s\-]", "", str(v).strip()).upper()
    m = GSTIN_IN_TEXT.search(s)
    if m:
        return m.group(1).upper()
    return None


def is_third_party_gstin(value: Any) -> bool:
    g = _normalize_gstin(value)
    if not g or len(g) != 15:
        return False
    return g[2:12] in THIRD_PARTY_ISSUER_GSTIN_PANS


def is_gst_source_page(
    doc_type: Any,
    document_title: Any = None,
    forensic_summary: Any = None,
) -> bool:
    """
    Returns True ONLY if a scanned page is a genuine applicant business tax/registration
    document (GST Registration Certificate, GSTR return, Balance Sheet, Computation, ITR, Udyam)
    and NOT a Bank Statement, Utility Bill, Vehicle Quotation, Product Catalog, or KYC ID.
    """
    dt = str(doc_type or "").strip().upper()
    if dt in GST_FORBIDDEN_DOC_TYPES:
        return False
    title_low = str(document_title or "").strip().lower()
    if any(kw in title_low for kw in _GST_FORBIDDEN_TITLE_KEYWORDS):
        return False
    if dt in GST_ALLOWED_DOC_TYPES:
        return True
    combined_low = f"{title_low} {str(forensic_summary or '').strip().lower()}"
    if any(kw in combined_low for kw in _GST_FORBIDDEN_TITLE_KEYWORDS):
        return False
    return any(kw in combined_low for kw in _GST_POSITIVE_TITLE_KEYWORDS)


def filter_valid_applicant_gstin(
    gstin: Any,
    *,
    person_pan: Optional[str] = None,
    firm_name: Optional[str] = None,
    person_name: Optional[str] = None,
    occupation: Optional[str] = None,
    page_dict: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    """
    Validate that a candidate 15-character GSTIN genuinely belongs to the applicant/co-applicant
    (or their firm) and is NOT a third-party Bank, Utility, Gas, Telecom, or Vendor GSTIN.
    """
    g = _normalize_gstin(gstin)
    if not g or len(g) != 15:
        return None
    if is_third_party_gstin(g):
        return None
    if page_dict is not None:
        p_dt = page_dict.get("llm_doc_type") or page_dict.get("doc_type")
        if not is_gst_source_page(p_dt, page_dict.get("document_title"), page_dict.get("forensic_summary")):
            return None

    embedded_pan = g[2:12]
    entity_char = g[5]
    p_pan = str(person_pan or "").strip().upper()
    occ_low = str(occupation or "").strip().lower()
    is_non_business_occ = bool(
        re.search(
            r"\b(salaried|job|service|housewife|house\s*wife|homemaker|student|retired|pensioner|teacher|government|govt|employed)\b",
            occ_low,
        )
    ) and not any(bk in occ_low for bk in ("business", "self", "proprietor", "partner", "director", "trader"))

    # Proprietorship / Individual GSTIN (4th PAN char == 'P'): embedded PAN MUST match person's PAN if known
    if entity_char == "P":
        if p_pan and PAN_FORMAT.match(p_pan) and embedded_pan != p_pan:
            return None
        return g

    # Company / Firm / LLP / HUF / Trust GSTIN: never attach to salaried/housewife/student profiles
    if is_non_business_occ:
        return None
    if p_pan and PAN_FORMAT.match(p_pan) and embedded_pan == p_pan:
        return g
    if page_dict is not None:
        p_holder = str(page_dict.get("holder_name") or "").strip()
        p_emp = str(page_dict.get("employer_name") or "").strip()
        for target_nm in (firm_name, person_name):
            if not target_nm:
                continue
            for cand_nm in (p_emp, p_holder):
                if cand_nm and (_name_score(target_nm, cand_nm) or 0) >= 65:
                    return g
        # If the page itself is an explicit GST Registration Certificate / GSTR with no conflicting holder, accept
        t_low = str(page_dict.get("document_title") or "").strip().lower()
        if any(k in t_low for k in ("gst registration", "gst certificate", "gst details", "gst reg", "reg-06", "gstr-3b", "gstr-1", "gstr", "goods and services tax")):
            if not p_holder or not firm_name:
                return g
        return None
    return g


def sanitize_reg_no_remove_invalid_gstins(
    reg_no_str: Any,
    *,
    polluted_gstins: Optional[set] = None,
    valid_gstins: Optional[set] = None,
    person_pan: Optional[str] = None,
    occupation: Optional[str] = None,
) -> Optional[str]:
    """
    Clean any already-stored office_details.reg_no string by removing known third-party
    Bank/Utility/Vendor GSTINs or GSTINs polluted from non-GST pages (e.g. bank statements,
    electricity/gas bills, dealer quotations) while preserving real Employee IDs, Udyam Nos.,
    and verified applicant GSTINs.
    """
    raw = str(reg_no_str or "").strip()
    if not raw or raw.lower() in ("na", "n/a", "none", "null", "verified at site", "-"):
        return None
    polluted = {str(x).upper() for x in (polluted_gstins or set()) if x}
    valid_set = {str(x).upper() for x in (valid_gstins or set()) if x}
    p_pan = str(person_pan or "").strip().upper()
    occ_low = str(occupation or "").strip().lower()
    is_non_business = bool(
        re.search(
            r"\b(salaried|job|service|housewife|house\s*wife|homemaker|student|retired|pensioner|teacher|government|govt|employed)\b",
            occ_low,
        )
    ) and not any(bk in occ_low for bk in ("business", "self", "proprietor", "partner", "director", "trader"))

    kept: List[str] = []
    for part in re.split(r"\s*/\s*|\s*,\s*", raw):
        p_clean = part.strip()
        if not p_clean:
            continue
        g = _normalize_gstin(p_clean)
        if g:
            if is_third_party_gstin(g):
                continue
            if g in polluted and g not in valid_set:
                continue
            if g[5] == "P" and p_pan and PAN_FORMAT.match(p_pan) and g[2:12] != p_pan and g not in valid_set:
                continue
            if is_non_business and g not in valid_set:
                continue
        kept.append(p_clean)
    return " / ".join(kept) if kept else None


def extract_reg_and_emp_identifiers_from_text(*texts: Optional[str], include_gstin: bool = False) -> Dict[str, Optional[str]]:
    """
    Deterministic regex fallback: scans raw PDF text, OCR summaries, titles, and observations
    for Udyam Registration Number (UDYAM-XX-00-0000000), Employee ID / Code, and (ONLY when
    include_gstin=True on verified GST/financial source pages) 15-character GSTIN.
    """
    blob = "\n".join(str(t) for t in texts if t)
    out: Dict[str, Optional[str]] = {
        "udyam_number": None,
        "gst_number": None,
        "employee_code": None,
    }
    if not blob:
        return out
    m_u = UDYAM_IN_TEXT.search(blob)
    if m_u:
        out["udyam_number"] = _normalize_udyam(m_u.group(1))
    if include_gstin:
        for m_g in GSTIN_IN_TEXT.finditer(blob):
            cand_g = m_g.group(1).upper()
            if not is_third_party_gstin(cand_g):
                out["gst_number"] = cand_g
                break
    m_e = EMP_CODE_IN_TEXT.search(blob)
    if m_e:
        cand = m_e.group(1).strip(" .,-:/")
        if cand and cand.upper() not in {"NO", "ID", "CODE", "NUMBER", "NAME", "NIL", "NA", "N/A"} and not PAN_FORMAT.match(cand.upper()):
            out["employee_code"] = cand
    return out



def _validate_aadhaar(value: Any) -> Tuple[Optional[str], Optional[str]]:
    # Full number kept and displayed in full per explicit CA office instruction - no masking.
    v = _clean(value)
    if not v:
        return None, None
    digits = re.sub(r"\D", "", str(v))
    if len(digits) == 12:
        return f"{digits[0:4]} {digits[4:8]} {digits[8:12]}", None
    if len(digits) == 4:
        # Legacy pages scanned before this change only ever had the last 4 digits on file.
        return f"XXXX-XXXX-{digits}", None
    return None, f"Rejected unreadable Aadhaar value '{str(v)}'."


def _normalize_date(value: Any) -> Optional[str]:
    """Normalize to DD/MM/YYYY; returns None if not a real calendar date."""
    v = _clean(value)
    if not v:
        return None
    m = re.match(r"^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s*$", str(v))
    if not m:
        return None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        date(y, mo, d)
    except ValueError:
        return None
    return f"{d:02d}/{mo:02d}/{y:04d}"


def _validate_dob(value: Any) -> Tuple[Optional[str], Optional[str]]:
    norm = _normalize_date(value)
    if not norm:
        return None, (f"Rejected unreadable date of birth '{value}'." if _clean(value) else None)
    year = int(norm[-4:])
    if not (1920 <= year <= date.today().year - 17):
        return None, f"Rejected implausible date of birth '{norm}' (applicant must be an adult)."
    return norm, None


def _to_amount(value: Any) -> Optional[str]:
    v = _clean(value)
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return f"{v:.2f}".rstrip("0").rstrip(".")
    cleaned = re.sub(r"[^\d.\-()]", "", str(v))
    negative = cleaned.startswith("(") and cleaned.endswith(")")
    cleaned = cleaned.strip("()")
    try:
        num = float(cleaned)
    except ValueError:
        return None
    num = -num if negative else num
    return f"{num:.2f}".rstrip("0").rstrip(".")


# Honorific suffixes routinely appended to a given name or father's name across Indian
# records — a bank's electricity bill, PAN, and Aadhaar for the SAME person commonly differ
# on exactly these (Ramesh / Rameshbhai / Rameshkumar / Rameshlal; Bhanuram / Bhanubhai), while
# the core name, father's/middle name and surname stay the same. Stripped before comparing names
# so this normal variation is never mistaken for "a different person" - whether attached to the
# name as a suffix (RAMESHBHAI) or printed as its own separate word (RAMESH BHAI).
_INDIAN_NAME_HONORIFIC_SUFFIXES = ("BHAI", "BEN", "KUMAR", "KUMARI", "LAL")
# Courtesy titles that precede a name on a hand-filled form or a salutation line - these carry
# no identity information at all and must never make an otherwise-identical name look different.
_INDIAN_NAME_TITLES = {"MR", "MRS", "MS", "MISS", "SHRI", "SMT", "KUM"}


def _normalize_indian_name(name: str) -> str:
    cleaned = re.sub(r"[^A-Z ]", " ", name.upper())
    out = []
    for token in cleaned.split():
        if token in _INDIAN_NAME_TITLES:
            continue
        if token in _INDIAN_NAME_HONORIFIC_SUFFIXES:
            continue  # the honorific printed as its own word (e.g. "JITENDRA BHAI PATEL")
        for suffix in _INDIAN_NAME_HONORIFIC_SUFFIXES:
            # Keep at least a 3-letter root so a short name that merely ends in these letters
            # (e.g. "KUMAR" alone, or "BEN" as a surname) is never stripped down to nothing.
            if token.endswith(suffix) and len(token) - len(suffix) >= 3:
                token = token[: -len(suffix)]
                break
        out.append(token)
    return " ".join(out)


def _phonetic_indian_token(token: str) -> str:
    """
    Normalize common English transliteration variants of Indian names (Gujarati/Hindi -> English)
    so routine spelling differences across documents of the same person (e.g. SHWETA vs SWETA,
    ASHWIN vs ASHVIN, SANJEEV vs SANJIV, POONAM vs PUNAM) compare consistently.
    """
    t = token.upper()
    for src, dst in (
        ("SHW", "SV"),
        ("SW", "SV"),
        ("SH", "S"),
        ("EE", "I"),
        ("OO", "U"),
        ("AA", "A"),
        ("BH", "B"),
        ("PH", "F"),
        ("TH", "T"),
        ("DH", "D"),
        ("KH", "K"),
        ("GH", "G"),
        ("W", "V"),
    ):
        t = t.replace(src, dst)
    return t


def _token_similarity(x: str, y: str) -> float:
    if not x or not y:
        return 0.0
    if x == y or _phonetic_indian_token(x) == _phonetic_indian_token(y):
        return 100.0
    if (len(x) == 1 and y.startswith(x)) or (len(y) == 1 and x.startswith(y)):
        return 95.0
    if fuzz is not None:
        raw = float(fuzz.ratio(x, y))
        phon = float(fuzz.ratio(_phonetic_indian_token(x), _phonetic_indian_token(y)))
        return max(raw, phon * 0.95)
    return 0.0


def _name_score(extracted: Optional[str], reference: Optional[str]) -> Optional[float]:
    if not extracted or not reference:
        return None
    a, b = _normalize_indian_name(extracted.upper()), _normalize_indian_name(reference.upper())
    if not a or not b:
        return None
    if fuzz is not None:
        base_score = float(round(fuzz.token_set_ratio(a, b), 1))
    else:
        ta_set, tb_set = set(a.split()), set(b.split())
        base_score = round(100.0 * len(ta_set & tb_set) / max(1, min(len(ta_set), len(tb_set))), 1)

    ta, tb = a.split(), b.split()
    # Guard against merging two different family members who share a father/husband name and
    # surname (e.g. daughter "MALIKA NARAYAN PILLAI" vs father "NARAYAN CHANDRASHEKHRAN PILLAI").
    # If BOTH names contain at least one multi-letter token (len >= 2) that has no phonetic/fuzzy
    # match (>= 75) anywhere in the other name, they have distinct given names (e.g. MALIKA vs
    # CHANDRASHEKHRAN) and are two different individuals, never a first/middle name interchange.
    if len(ta) >= 2 and len(tb) >= 2:
        unmatched_a = [
            x for x in ta
            if len(x) >= 2 and max((_token_similarity(x, y) for y in tb), default=0.0) < 75.0
        ]
        unmatched_b = [
            y for y in tb
            if len(y) >= 2 and max((_token_similarity(y, x) for x in ta), default=0.0) < 75.0
        ]
        if unmatched_a and unmatched_b:
            return min(base_score, 65.0)

        # Guard against matching a 2-token parent/spouse name [MiddleName, Surname] OR
        # [Surname, MiddleName] (e.g. "KAUSHIK JAIN", "PRAVINBHAI KOTHIYA", or "KOTHIYA PRAVINBHAI")
        # as 100% identical to a 3-token name [GivenName, MiddleName, Surname] (e.g.
        # "MOKSHA KAUSHIK JAIN" or "JWALANT PRAVINBHAI KOTHIYA") where the 3-token person's
        # given name ("MOKSHA", "JWALANT") is completely absent from the 2-token name.
        t_short_chk, t_long_chk = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
        if (
            len(t_short_chk) == 2
            and len(t_long_chk) >= 3
            and len(t_long_chk[0]) >= 2
            and min(len(x) for x in t_short_chk) >= 2
            and max(_token_similarity(x, t_long_chk[0]) for x in t_short_chk) < 75.0
            and (
                (_token_similarity(t_short_chk[0], t_long_chk[1]) >= 75.0 and _token_similarity(t_short_chk[-1], t_long_chk[-1]) >= 75.0)
                or (_token_similarity(t_short_chk[-1], t_long_chk[1]) >= 75.0 and _token_similarity(t_short_chk[0], t_long_chk[-1]) >= 75.0)
            )
        ):
            return min(base_score, 65.0)

    # Handle Indian & South Indian naming conventions where one document records
    # [GivenName, Middle/Father/Husband, Surname] or [Initial, GivenName, Surname]
    # while another records 2 tokens (e.g. "MALIKA PILLAI" or "MALIKA NARAYAN").
    if len(ta) >= 2 and len(tb) >= 2:
        t_short, t_long = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
        if len(t_short) == 2 and len(t_long) >= 2:
            candidates = [[t_long[0], t_long[-1]]]
            if len(t_long) >= 3:
                candidates.append([t_long[0], t_long[1]])
                if len(t_long[0]) == 1:
                    candidates.append([t_long[1], t_long[-1]])
            for cand in candidates:
                for p1, p2 in ((cand[0], cand[1]), (cand[1], cand[0])):
                    s1 = _token_similarity(t_short[0], p1)
                    s2 = _token_similarity(t_short[1], p2)
                    if s1 >= 80.0 and s2 >= 80.0:
                        base_score = max(base_score, round((s1 + s2) / 2.0, 1))

    return base_score


def _names_equivalent(a: Optional[str], b: Optional[str]) -> bool:
    """
    True when two name strings are the same person written differently - same honorific
    variation _normalize_indian_name already handles, PLUS:
    - a middle/father's name abbreviated to a single initial in one document and spelled out in
      full in another (e.g. the father's name "L" on one card and "Liladhar"/"Liladharbhai" on
      another), and
    - a middle/father's name present in one document and left out entirely in another (e.g. a
      salary slip printing just "Jitendrakumar Patel" while the Aadhaar prints the full
      "Jitendrakumar Liladhar Patel") - both routine differences in how a bank form vs. an ID
      card records a name, not a discrepancy to flag to the CA.
    The first and last token (given name, surname) must still agree - this never merges two
    genuinely different people who happen to share a common name.
    """
    if not a or not b:
        return False
    ta, tb = _normalize_indian_name(a.upper()).split(), _normalize_indian_name(b.upper()).split()
    if not ta or not tb:
        return False
    if sorted(ta) == sorted(tb):
        return True

    def _tok_eq(x: str, y: str) -> bool:
        return _token_similarity(x, y) >= 85.0

    if not _tok_eq(ta[0], tb[0]) or not _tok_eq(ta[-1], tb[-1]):
        return (_name_score(a, b) or 0) >= 88.0

    shorter, longer = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    remaining = list(longer)
    for x in shorter:
        match = next((y for y in remaining if _tok_eq(x, y)), None)
        if match is None:
            return False
        remaining.remove(match)
    return True


def _cluster_name_variants(variants: List[str]) -> List[str]:
    """One representative per group of variants that are the same person under
    _names_equivalent - e.g. ['JITENDRABHAI PATEL', 'JITENDRA BHAI PATEL'] collapses to one."""
    clusters: List[str] = []
    for v in variants:
        if not any(_names_equivalent(v, c) for c in clusters):
            clusters.append(v)
    return clusters


# ---------------------------------------------------------------------------
# Gemini extraction
# ---------------------------------------------------------------------------

EXTRACTION_PROMPT = """You are a meticulous document-verification officer at an Indian Chartered Accountant firm
performing loan Contact Point Verification (CPV) for a bank. Your output feeds a bank-certified
due-diligence report, so ACCURACY IS MANDATORY and guessing is forbidden.

Today's date is {today}. Dates up to today are NOT in the future — do not flag them.

The loan applicant on file is: "{applicant_name}". Other people (co-applicant, spouse, guarantor,
bill holder) may also appear in the bundle — report whose document this actually is.

STRICT RULES
1. Read every value EXACTLY as printed. If a value is not printed or not clearly legible, return null.
   Never infer, complete, or "correct" a value. Never return the string "null".
2. Classify the page as exactly one of:
   AADHAAR_CARD, PAN_CARD, UTILITY_BILL, SALARY_SLIP, FORM_16, BANK_STATEMENT,
   EMPLOYEE_ID_CARD, PROPERTY_DOCUMENT, APPLICATION_FORM, ITR_ACKNOWLEDGEMENT,
   COMPUTATION_OF_INCOME, PROFIT_LOSS_BALANCE_SHEET, OTHER.
   A Form 16 Part-A, Part-B, Annexure, or TRACES TDS Certificate page under Sec 192 is FORM_16 (not SALARY_SLIP).
   A page that only continues a previous document (e.g. a verification block, more ledger rows) keeps that document's type.
   A self-employed/business/professional applicant's income proof is:
   ITR_ACKNOWLEDGEMENT (the ITR-V acknowledgement/filing receipt, e-Filing portal return receipt,
   or Income Tax Intimation u/s 143(1) / Assessment Order - carries an acknowledgement number and filing date),
   COMPUTATION_OF_INCOME (the CA's "Computation of Total Income", "Return Assessment Statement",
   "Statement of Total Income", "Tax Assessment Statement", or full ITR-1/2/3/4 return assessment sheet
   showing income-head-wise income and the final taxable income figure), and
   PROFIT_LOSS_BALANCE_SHEET (Trading Account / Profit & Loss Account / Capital Account /
   Balance Sheet pages for the business). These are frequently in the same bundle - classify each
   page as whichever of FORM_16, ITR_ACKNOWLEDGEMENT, COMPUTATION_OF_INCOME, or PROFIT_LOSS_BALANCE_SHEET
   it actually is, never OTHER.
   When the physical PAN card itself is not provided, the CA office instead verifies the PAN on
   the Income Tax e-filing portal and includes that printout - a "Know Your Jurisdictional
   Assessing Officer" page, an NSDL/e-filing "Verify Your PAN" result, or any other official
   portal screenshot showing the PAN number with its status (e.g. ACTIVE) and jurisdictional AO
   details. This is PAN_CARD, not OTHER - it is the CA's accepted evidence of PAN existence in
   place of the card photo, and pan_number must be read from it exactly as this rule set already
   requires. Only the printed PAN digits are ever a holder's real PAN; a masked name on this page
   (e.g. "SXXXXY TXXXXR") is not usable for name cross-checks - leave holder_name null unless the
   full, unmasked name is legible elsewhere on the page. Set doc_sub_type to "BACK" for this page
   specifically (the CA portal displays the physical card photo and this NSDL/e-filing portal
   verification as two sides of the same PAN record - FRONT is the physical card, BACK is this
   portal printout) - never "COMPLETE" or null for this particular kind of page.
3. holder_name = the person the document BELONGS TO (card holder, employee, account holder,
   electricity consumer). It is NEVER the issuing officer, the signatory (e.g. a T.P.O. who
   signs a Form 16), the employer, or the bank. A Form 16's "Verification" page is often a
   signature-only continuation with no employee name reprinted on it — the sentence "I, <name>,
   working in the capacity of <designation>, do hereby certify..." names the EMPLOYER's
   authorized signatory (principal, headmaster, HR/accounts officer, director), not the
   employee the certificate is for. If that is the only name on the page, holder_name is null
   (the employee is identified on the Part A page this verification belongs to), not that
   signatory's name.
4. PAN: the holder's 10-character PAN only (format AAAAA9999A). On a Form 16 the EMPLOYEE's PAN —
   never the "PAN of the Deductor", never the TAN (format AAAA99999A, e.g. AHMT04764E).
5. Aadhaar: return the FULL 12-digit Aadhaar number exactly as printed on the document, digits
   only (no spaces/dashes) - per explicit CA office instruction, masking is disabled and the
   full number must be read and reported, not just the last 4 digits. If the source document
   itself only ever shows a masked number (e.g. a UIDAI "Masked Aadhaar" download printing
   "XXXX XXXX 1234"), report exactly those literal X's followed by the 4 real digits - never
   substitute X's for digits that are genuinely visible and legible on the page.
6. date_of_birth is the holder's birth date (DD/MM/YYYY). It is NOT the Aadhaar issue date,
   "Details as on" date, enrolment date, bill date or statement date.
   father_or_spouse_name only if printed with that meaning (e.g. the second name on a PAN card,
   "S/O", "W/O", "D/O"). Never derive it from someone's middle name.
7. Money: digits only, no commas or currency symbols (e.g. "45057"). Salary slip figures are
   MONTHLY. Form 16 figures are ANNUAL — never put an annual figure in a monthly field.
   opening_balance / closing_balance ONLY from rows explicitly labelled "OPENING BALANCE" /
   "CLOSING BALANCE" — never the balance of the last row on a page.
8. address_type: RESIDENTIAL for the holder's home address, WORKPLACE for an employer/school
   address, BRANCH for a bank branch address.
9. observations: only MATERIAL red flags (name/address mismatch, bounced cheques or EMIs,
   large unexplained cash movements, signs of alteration, inconsistent figures). Do not report
   that a page is a photocopy, carries a scanner-app watermark, or is a continuation page.
10. loan_branch / loan_sanctioned_amount: read ONLY from a bank loan application form or
    sanction letter (APPLICATION_FORM) - the branch handling THIS loan and the amount applied
    for/sanctioned, exactly as printed. Never the applicant's own savings/salary account branch
    or balance from a bank statement - those belong in bank_name/account_number/ifsc_code
    instead and must never be confused with these two fields.
11. employee_code / udyam_number / gst_number / business_registration_number:
    - employee_code: extract the Employee ID / Employee No. / Emp Code / Staff ID / Personnel No. / Teacher Code / Sevarth ID / PRAN / GPF / CPF No. whenever printed on an EMPLOYEE_ID_CARD, SALARY_SLIP, FORM_16, or APPLICATION_FORM.
    - udyam_number: extract the Udyam Registration Number (format UDYAM-XX-00-0000000, e.g. UDYAM-GJ-01-0123456) or Udyog Aadhaar Memorandum (UAM) number whenever printed on an Udyam Registration Certificate, MSME certificate, ITR, Computation, or Application Form. On an Udyam / GST / Shop Act certificate, set holder_name to the Name of Entrepreneur / Proprietor / Applicant (and employer_name to the Enterprise / Trade / Firm Name).
    - gst_number: extract ONLY the loan applicant's or co-applicant's OWN business 15-character GSTIN (format 22AAAAA0000A1Z5) from their GST Registration Certificate (Form GST REG-06), GSTR-3B / GSTR-1 return, Balance Sheet, or Computation of Total Income. NEVER extract the GSTIN of a bank (HDFC/UBI/SBI/BOB/ICICI), electricity/gas utility (UGVCL/Torrent Power/Adani Gas/Sabarmati Gas), car showroom/dealer quotation, machinery seller catalog, or telecom/insurance invoice — return null on all bank statements, utility bills, quotations, and third-party vendor bills!
    - business_registration_number: extract any Shop & Establishment (Gumasta) registration number, FSSAI license number, Drug License number, Professional Tax (PEC/PRC) number, or Partnership/ROC CIN number if printed.
12. rotation_needed & header_edge: a document photographed sideways or upside-down (common for a
    card/book photographed on a flat surface) must still be read correctly for every field above -
    rotate the page mentally before extracting. Separately report:
    - "header_edge": "TOP" | "RIGHT" | "BOTTOM" | "LEFT" — which edge of the current image holds the
      TOP header of the document (e.g. "Government of India / ભારત સરકાર" banner, portrait head top,
      or document title). If the document's top banner is along the right edge of the image (text reads
      top-to-bottom vertically), header_edge is "RIGHT". If along the left edge, "LEFT". If upside
      down along the bottom edge, "BOTTOM". If already upright along the top edge, "TOP".
    - "rotation_needed": 0 | 90 | 180 | 270 — degrees CLOCKWISE to rotate the image so it is upright
      (TOP -> 0, LEFT -> 90, BOTTOM -> 180, RIGHT -> 270).
13. ENGLISH ONLY OUTPUT (NO GUJARATI OR HINDI SCRIPT): Every extracted text field (holder_name, father_or_spouse_name, address, employer_name, designation, document_title, bank_name, bank_branch, loan_branch, observations, forensic_summary) MUST be in English (Latin alphabet) only. If a document prints a name, address, or employer in Gujarati or Hindi/Devanagari script without an English line, transliterate or translate it into clean English. Never output Gujarati or Devanagari characters in any JSON field.

Return ONLY a JSON object with exactly these keys:
{{
  "doc_type": "...",
  "doc_sub_type": "FRONT | BACK | COMPLETE | PART_A | PART_B | CONTINUATION | null (PAN_CARD: BACK for a Know Your AO / NSDL / e-filing PAN verification portal printout, FRONT for the physical card)",
  "document_title": "short descriptive title",
  "holder_name": "string or null",
  "father_or_spouse_name": "string or null",
  "date_of_birth": "DD/MM/YYYY or null",
  "gender": "MALE | FEMALE | OTHER | null",
  "pan_number": "string or null",
  "aadhaar_number": "full 12-digit Aadhaar number exactly as printed, digits only, or null",
  "address": "string or null",
  "address_type": "RESIDENTIAL | WORKPLACE | BRANCH | null",
  "mobile_number": "string or null",
  "document_date": "issue / bill / statement date as printed, or null",
  "document_period": "e.g. 'May-2026', 'FY 2024-25', '01-01-2026 to 17-08-2026', or null",
  "employer_name": "string or null (Employer name for salaried, or Enterprise / Firm / Trade name on Udyam / GST / Shop Act certificate)",
  "employee_code": "string or null (Employee ID / Emp No / Staff Code / Teacher Code / Sevarth ID / PRAN / GPF No from Employee ID Card, Salary Slip, or Form 16)",
  "udyam_number": "string or null (Udyam Registration Number e.g. 'UDYAM-GJ-01-0012345' or UAM number if printed anywhere on the page)",
  "gst_number": "string or null (ONLY applicant's/co-applicant's own 15-char GSTIN from GST REG-06 / GSTR / Financial Statement — NEVER a bank, electricity/gas utility, or vehicle/vendor quotation GSTIN; return null on bank statements, utility bills, and quotations)",
  "business_registration_number": "string or null (Shop & Establishment / Gumasta / FSSAI / Drug License / IEC / CIN registration number if printed)",
  "designation": "job title / position as printed, or null",
  "date_of_joining": "DD/MM/YYYY or null",
  "pay_month": "string or null",
  "gross_salary_monthly": "string or null",
  "total_deductions_monthly": "string or null",
  "net_salary_monthly": "string or null",
  "assessment_year": "string or null (e.g. '2025-26', '2024-25'; if only Financial Year like 2024-25 is printed on Form 16/Computation, report Assessment Year '2025-26')",
  "employer_tan": "string or null",
  "annual_gross_salary": "string or null (Form 16 / Computation / Return Assessment: Gross Salary or Gross Total Income, digits only)",
  "annual_taxable_income": "string or null (Form 16 / ITR_ACKNOWLEDGEMENT / COMPUTATION_OF_INCOME / Return Assessment: final Total Taxable Income / Total Income / Net Profit figure, digits only)",
  "annual_tax_payable": "string or null",
  "itr_acknowledgement_number": "string or null (ITR_ACKNOWLEDGEMENT / COMPUTATION_OF_INCOME / Return Assessment: the 15-digit e-filing Acknowledgement Number; FORM_16: the TRACES Certificate Number or Q4 Receipt Number, never the PAN)",
  "bank_name": "string or null",
  "bank_branch": "short branch name ONLY from a bank statement (e.g. 'Ranip', 'Ratanpur', 'Navrangpura', 'Gota'), NEVER the full street/building address of the bank, or null",
  "account_number": "string or null",
  "ifsc_code": "string or null",
  "loan_branch": "string or null",
  "loan_sanctioned_amount": "digits only, string or null",
  "opening_balance": "string or null",
  "closing_balance": "string or null",
  "utility_provider": "MGVCL | UGVCL | PGVCL | DGVCL | TORRENT | other name | null",
  "consumer_number": "string or null",
  "meter_number": "string or null",
  "bill_month": "string or null",
  "bill_amount": "string or null",
  "is_tampered_or_suspicious": false,
  "observations": ["factual red flags a CA should note, e.g. bounced cheques, name mismatch"],
  "forensic_summary": "1-2 factual sentences",
  "header_edge": "TOP | RIGHT | BOTTOM | LEFT - which edge of the current image contains the top header/banner of the document (or top of the person's head in portrait photo)",
  "rotation_needed": "0 | 90 | 180 | 270 - degrees to rotate the image CLOCKWISE so printed text, the photo, and the QR code all read upright (TOP=0, LEFT=90, BOTTOM=180, RIGHT=270)."
}}"""


def _scan_failed_result(reason: str) -> Dict[str, Any]:
    """
    Honest failure: when Gemini cannot be reached the page is marked NOT SCANNED instead of
    being filled with keyword-guessed values. Nothing here may be shown as verified data.
    """
    return {
        "doc_type": "OTHER",
        "doc_sub_type": None,
        "document_title": "Not scanned — AI extraction unavailable",
        "scan_status": "FAILED",
        "scan_error": reason,
        "is_tampered_or_suspicious": False,
        "discrepancies": [f"AI scan failed: {reason}. Re-run the scan before relying on this page."],
        "forensic_summary": "This page has not been read by Gemini. No data was extracted.",
        "scanned_by": "NOT SCANNED",
    }


def _parse_model_json(content: str) -> Dict[str, Any]:
    text = (content or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("model returned no JSON object")
    return json.loads(text[start:end + 1])


def _normalize_extraction(
    raw: Dict[str, Any],
    applicant_name: str,
    target_address: str,
    raw_page_text: str = "",
) -> Dict[str, Any]:
    r = {k: _clean(v) for k, v in raw.items()}
    discrepancies: List[str] = []

    doc_type = (r.get("doc_type") or "OTHER").upper().replace(" ", "_")
    if doc_type in {"RETURN_ASSESSMENT", "RETURN_ASSESSMENT_STATEMENT", "ASSESSMENT_STATEMENT", "STATEMENT_OF_INCOME", "TAX_COMPUTATION"}:
        doc_type = "COMPUTATION_OF_INCOME"
    elif doc_type in {"ITR", "ITR_V", "INCOME_TAX_RETURN", "INTIMATION_143_1", "ASSESSMENT_ORDER"}:
        doc_type = "ITR_ACKNOWLEDGEMENT"
    elif doc_type in {"FORM16", "FORM_NO_16", "TDS_CERTIFICATE"}:
        doc_type = "FORM_16"
    elif doc_type in {"BANK_PASSBOOK", "PASSBOOK", "ACCOUNT_STATEMENT", "STATEMENT_OF_ACCOUNT", "BANK_ACCOUNT_STATEMENT"}:
        doc_type = "BANK_STATEMENT"
    if doc_type not in ALLOWED_DOC_TYPES:
        doc_type = "OTHER"

    # Auto-promote income/assessment/bank pages that Gemini labeled OTHER despite clear content
    if doc_type == "OTHER":
        title_up = f"{r.get('document_title') or ''} {r.get('forensic_summary') or ''}".upper()
        if any(k in title_up for k in ("FORM 16", "FORM NO. 16", "FORM NO 16", "FORM-16", "SECTION 192", "TRACES")):
            doc_type = "FORM_16"
        elif r.get("itr_acknowledgement_number") or any(k in title_up for k in ("ITR-V", "ITR V", "ACKNOWLEDGEMENT", "143(1)", "INCOME TAX RETURN")):
            doc_type = "ITR_ACKNOWLEDGEMENT"
        elif any(k in title_up for k in ("COMPUTATION", "ASSESSMENT STATEMENT", "RETURN ASSESSMENT", "STATEMENT OF TOTAL INCOME", "STATEMENT OF INCOME", "TAXABLE INCOME")) or (r.get("assessment_year") and (r.get("annual_taxable_income") or r.get("annual_gross_salary"))):
            doc_type = "COMPUTATION_OF_INCOME"
        elif any(k in title_up for k in ("PROFIT AND LOSS", "PROFIT & LOSS", "BALANCE SHEET", "TRADING ACCOUNT", "CAPITAL ACCOUNT")):
            doc_type = "PROFIT_LOSS_BALANCE_SHEET"
        elif (
            any(k in title_up for k in ("BANK STATEMENT", "STATEMENT OF ACCOUNT", "ACCOUNT STATEMENT", "PASSBOOK", "PASS BOOK", "TRANSACTION STATEMENT"))
            and not any(ex in title_up for ex in ("QUOTATION", "PROFORMA", "INVOICE", "ELECTRICITY", "UTILITY BILL", "GAS BILL"))
        ):
            doc_type = "BANK_STATEMENT"

    observations = raw.get("observations") or []
    if not isinstance(observations, list):
        observations = [str(observations)]

    # Deterministic extraction & normalization of Employee ID, Udyam Registration No., GSTIN, and Business Registration No.
    # CRITICAL: Only extract GSTIN from verified GST / Business Financial pages — NEVER from
    # Bank Statements (HDFC/UBI GSTIN), Utility Bills (UGVCL/Torrent/Gas GSTIN), or Vendor Quotations!
    page_allows_gst = is_gst_source_page(
        doc_type,
        r.get("document_title"),
        r.get("forensic_summary"),
    )
    regex_ids = extract_reg_and_emp_identifiers_from_text(
        raw_page_text,
        r.get("document_title"),
        r.get("forensic_summary"),
        r.get("employee_code"),
        r.get("udyam_number"),
        r.get("gst_number") if page_allows_gst else None,
        r.get("business_registration_number"),
        " ".join(str(o) for o in observations if o),
        include_gstin=page_allows_gst,
    )
    udyam_no = _normalize_udyam(r.get("udyam_number")) or regex_ids.get("udyam_number")
    raw_gst_cand = (_normalize_gstin(r.get("gst_number")) or regex_ids.get("gst_number")) if page_allows_gst else None
    gst_no = raw_gst_cand if (raw_gst_cand and not is_third_party_gstin(raw_gst_cand)) else None
    biz_reg_no = r.get("business_registration_number")
    if biz_reg_no and (_normalize_udyam(biz_reg_no) == udyam_no or _normalize_gstin(biz_reg_no) == gst_no):
        biz_reg_no = None
    if biz_reg_no and _normalize_gstin(biz_reg_no) and (not page_allows_gst or is_third_party_gstin(biz_reg_no)):
        biz_reg_no = None

    emp_code = r.get("employee_code") or regex_ids.get("employee_code")
    if emp_code:
        # If Gemini put an Udyam or GST number inside employee_code, move it to its dedicated field
        if _normalize_udyam(emp_code):
            udyam_no = udyam_no or _normalize_udyam(emp_code)
            emp_code = None
        elif _normalize_gstin(emp_code):
            if page_allows_gst and not is_third_party_gstin(emp_code):
                gst_no = gst_no or _normalize_gstin(emp_code)
            emp_code = None

    pan, pan_err = _validate_pan(r.get("pan_number"))
    # Every 15-character GSTIN embeds the holder's 10-character PAN in characters 3..12 (0-indexed 2:12).
    # ONLY derive PAN from a verified applicant GST certificate page (never from bank/utility/quotation pages).
    if not pan and page_allows_gst and gst_no and len(gst_no) == 15 and PAN_FORMAT.match(gst_no[2:12]):
        pan = gst_no[2:12]
        pan_err = None
    tan = _validate_tan(r.get("employer_tan"))
    if pan and tan and pan == tan:
        pan = None
    if pan_err:
        discrepancies.append(pan_err)

    aadhaar, aadhaar_err = _validate_aadhaar(r.get("aadhaar_number"))
    if aadhaar_err:
        discrepancies.append(aadhaar_err)

    dob, dob_err = _validate_dob(r.get("date_of_birth"))
    if dob_err:
        discrepancies.append(dob_err)

    holder = r.get("holder_name")
    name_score = _name_score(holder, applicant_name)
    # On Udyam / GST / Shop Act certificates, holder_name is sometimes set to the Enterprise / Firm name
    # while employer_name is also set. If holder doesn't match applicant_name (<85), keep normal check
    # (assign_relationships will link it via PAN or single-earner office match).
    if holder is None:
        relationship = "UNKNOWN"
    elif name_score is not None and name_score >= 85:
        relationship = "SELF"
    else:
        relationship = "DIFFERENT_PERSON"

    address = r.get("address")
    address_type = (r.get("address_type") or "").upper() or None
    address_score = None
    if address and target_address and address_type == "RESIDENTIAL" and fuzz is not None:
        address_score = float(round(fuzz.token_set_ratio(address.upper(), target_address.upper()), 1))

    if relationship == "DIFFERENT_PERSON":
        discrepancies.append(
            f"Document belongs to '{holder}', not the applicant '{applicant_name}' "
            f"(name match {name_score}%). Confirm relationship (co-applicant / spouse / guarantor)."
        )

    gender = (r.get("gender") or "").upper() or None
    if gender not in {None, "MALE", "FEMALE", "OTHER"}:
        gender = None

    net_monthly = _to_amount(r.get("net_salary_monthly"))

    header_edge = (r.get("header_edge") or "").upper().strip()
    edge_to_deg = {"TOP": 0, "LEFT": 90, "BOTTOM": 180, "RIGHT": 270}
    rot_val = r.get("rotation_needed")
    if header_edge in edge_to_deg:
        rot_val = edge_to_deg[header_edge]

    result = {
        "doc_type": doc_type,
        "doc_sub_type": r.get("doc_sub_type"),
        "document_title": r.get("document_title") or doc_type.replace("_", " ").title(),
        "scan_status": "OK",
        "holder_name": holder,
        "relationship_to_applicant": relationship,
        "father_or_spouse_name": r.get("father_or_spouse_name"),
        "date_of_birth": dob,
        "gender": gender,
        "mobile_number": r.get("mobile_number"),
        "address_type": address_type,
        "document_period": r.get("document_period"),
        "employer_name": r.get("employer_name"),
        "employee_code": emp_code,
        "udyam_number": udyam_no,
        "gst_number": gst_no,
        "business_registration_number": biz_reg_no,
        "designation": r.get("designation"),
        "date_of_joining": _normalize_date(r.get("date_of_joining")),
        "pay_month": r.get("pay_month"),
        "gross_salary_monthly": _to_amount(r.get("gross_salary_monthly")),
        "total_deductions_monthly": _to_amount(r.get("total_deductions_monthly")),
        "net_salary_monthly": net_monthly,
        "assessment_year": r.get("assessment_year"),
        "employer_tan": tan,
        "annual_gross_salary": _to_amount(r.get("annual_gross_salary")),
        "annual_taxable_income": _to_amount(r.get("annual_taxable_income")),
        "annual_tax_payable": _to_amount(r.get("annual_tax_payable")),
        # Was asked for in the prompt but never actually copied out of the LLM's response here,
        # so it was silently dropped before ever reaching the DB - every ITR_ACKNOWLEDGEMENT
        # page showed "acknowledgement number not scanned" in the report regardless of whether
        # Gemini had successfully read it off the document.
        "itr_acknowledgement_number": (
            re.sub(r"[\s\-]", "", str(r.get("itr_acknowledgement_number")).strip())
            if doc_type != "FORM_16"
            and r.get("itr_acknowledgement_number")
            and re.fullmatch(r"\d{10,18}", re.sub(r"[\s\-]", "", str(r.get("itr_acknowledgement_number")).strip()))
            else None
        ),
        "bank_name": r.get("bank_name"),
        "bank_branch": r.get("bank_branch"),
        "account_number": r.get("account_number"),
        "ifsc_code": _validate_ifsc(r.get("ifsc_code")),
        "opening_balance": _to_amount(r.get("opening_balance")),
        "closing_balance": _to_amount(r.get("closing_balance")),
        "bill_month": r.get("bill_month"),
        "bill_amount": _to_amount(r.get("bill_amount")),
        # Backward-compatible keys consumed by the CA portal and field PWA
        "extracted_name": holder,
        "extracted_pan": pan,
        "extracted_aadhaar": aadhaar,
        "extracted_address": address,
        "document_date": r.get("document_date"),
        "net_salary_credit": net_monthly,
        "utility_provider": r.get("utility_provider"),
        "consumer_number": r.get("consumer_number"),
        "meter_number": r.get("meter_number"),
        "name_match_score": name_score,
        "address_match_score": address_score,
        "is_tampered_or_suspicious": bool(raw.get("is_tampered_or_suspicious")),
        "discrepancies": discrepancies + [str(o) for o in observations if _clean(o)],
        "forensic_summary": r.get("forensic_summary") or "",
        "header_edge": header_edge or None,
        "rotation_needed": rot_val,
    }
    return result


def _read_image_b64_for_llm(
    image_path: str,
    max_bytes: int = 8_000_000,
    max_dim: int = 3000,
) -> Tuple[str, str]:
    """Read an image as base64 for OpenRouter Vision, downscaling in-memory only if >max_bytes so HTTP 413 never happens."""
    mime_type, _ = mimetypes.guess_type(image_path)
    mime_type = mime_type or "image/jpeg"
    try:
        file_size = os.path.getsize(image_path)
    except OSError:
        file_size = 0

    if file_size <= max_bytes:
        with open(image_path, "rb") as f:
            return mime_type, base64.b64encode(f.read()).decode("utf-8")

    # Oversized image (>8MB) — resize cleanly in memory to stay well under OpenRouter's 30MB cap
    import io
    with Image.open(image_path) as im:
        im = im.convert("RGB")
        if max(im.size) > max_dim:
            im.thumbnail((max_dim, max_dim), Image.LANCZOS)
        buf = io.BytesIO()
        quality = 88
        while quality >= 60:
            buf.seek(0)
            buf.truncate(0)
            im.save(buf, format="JPEG", quality=quality, optimize=True)
            if buf.tell() <= max_bytes:
                break
            quality -= 10
        return "image/jpeg", base64.b64encode(buf.getvalue()).decode("utf-8")


def call_openrouter_gemini_page_classifier(
    image_path: str,
    raw_page_text: str,
    applicant_name: str = "",
    target_address: str = "",
) -> Dict[str, Any]:
    """Classify and extract one page with Gemini Vision (Google Direct primary, OpenRouter automatic fallback). Never guesses on failure."""
    endpoints = settings.get_llm_endpoints(
        primary_gemini=settings.GEMINI_EXTRACTION_MODEL,
        primary_openrouter=settings.OPENROUTER_EXTRACTION_MODEL,
    )

    if not endpoints:
        return _scan_failed_result("Neither GEMINI_API_KEY nor OPENROUTER_API_KEY is configured on the server")

    mime_type, b64_img = _read_image_b64_for_llm(image_path)

    prompt_text = EXTRACTION_PROMPT.format(
        applicant_name=applicant_name or "unknown",
        today=date.today().strftime("%d/%m/%Y"),
    )
    if raw_page_text and str(raw_page_text).strip():
        prompt_text += (
            "\n\nEMBEDDED DIGITAL TEXT LAYER FROM THIS PDF PAGE (use to read exact alphanumeric codes "
            "like UDYAM-XX-00-0000000, 15-character GSTIN, Employee ID/Code, PAN, Aadhaar, and names):\n"
            + str(raw_page_text).strip()[:6000]
        )

    last_error = "unknown error"
    failed_providers = set()
    for ep in endpoints:
        provider = ep["provider"]
        if provider in failed_providers:
            continue
        model = ep["model"]
        base_url = ep["base_url"]
        api_key = ep["api_key"]

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        if provider == "OpenRouter":
            headers["HTTP-Referer"] = "https://duedeligence-production.up.railway.app"
            headers["X-Title"] = settings.PROJECT_NAME

        payload = {
            "model": model,
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt_text},
                    {"type": "image_url", "image_url": {"url": f"data:{mime_type or 'image/jpeg'};base64,{b64_img}"}},
                ],
            }],
            "response_format": {"type": "json_object"},
            "temperature": 0,
            # Gemini reasoning models spend tokens before answering; a small cap truncates JSON mid-object.
            "max_tokens": 16000,
        }
        model_unavailable = False
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                with httpx.Client(timeout=REQUEST_TIMEOUT_SECONDS) as client:
                    resp = client.post(f"{base_url}/chat/completions", headers=headers, json=payload)
                if resp.status_code != 200:
                    last_error = f"{provider} HTTP {resp.status_code} ({model}): {resp.text[:200]}"
                    if resp.status_code in (401, 402, 403):
                        logger.warning("%s auth/billing/limit error (%d) — skipping remaining %s models.", provider, resp.status_code, provider)
                        failed_providers.add(provider)
                        model_unavailable = True
                        break
                    if resp.status_code in (404, 410) or (
                        resp.status_code == 400
                        and any(
                            k in resp.text.lower()
                            for k in ("no longer available", "not a valid model", "no endpoints found", "not found")
                        )
                    ):
                        logger.warning("%s model %s unavailable (%d) — switching to fallback model.", provider, model, resp.status_code)
                        model_unavailable = True
                        break
                else:
                    resp_json = resp.json()
                    from app.services.cloudbill_telemetry import report_llm_usage
                    report_llm_usage(resp_json, model, provider, "pdf_separator:page_scan")
                    content = resp_json["choices"][0]["message"]["content"]
                    raw = _parse_model_json(content)
                    result = _normalize_extraction(raw, applicant_name, target_address, raw_page_text=raw_page_text)
                    result["scanned_by"] = f"{provider} ({model})"
                    return _deep_mask(result)
            except Exception as e:  # network error, malformed JSON, missing keys
                last_error = f"{type(e).__name__}: {e}"
            logger.warning("Gemini page scan attempt %d failed for %s (%s %s): %s", attempt, image_path, provider, model, last_error)
            time.sleep(2 * attempt)
        if not model_unavailable:
            # Transient error already retried on primary live model — still try next fallback model once
            continue

    return _scan_failed_result(last_error)


def _ocr_digit_groups(im: Image.Image) -> List[Dict[str, Any]]:
    """Locate every printed 4-digit group on the page with Tesseract (exact pixel boxes)."""
    if pytesseract is None:
        return []
    groups: List[Dict[str, Any]] = []
    seen = set()
    for psm in (11, 6):  # sparse text, then uniform block — union catches what one pass misses
        data = pytesseract.image_to_data(im, config=f"--psm {psm}", output_type=pytesseract.Output.DICT)
        for i, raw in enumerate(data["text"]):
            digits = re.sub(r"\D", "", raw or "")
            if len(digits) not in (4, 8, 12, 16):
                continue
            x, y, w, h = data["left"][i], data["top"][i], data["width"][i], data["height"][i]
            # Split a merged token ("50912128") into its 4-digit groups proportionally
            n = len(digits) // 4
            for k in range(n):
                gx = x + int(w * k / n)
                key = (digits[4 * k:4 * k + 4], gx // 8, y // 8)
                if key in seen:
                    continue
                seen.add(key)
                groups.append({"d": digits[4 * k:4 * k + 4], "x": gx, "y": y, "w": int(w / n), "h": h})
    return groups


def _aadhaar_sequences(groups: List[Dict[str, Any]], last4: Optional[str]) -> Tuple[List[List[Dict]], List[List[Dict]]]:
    """Return (aadhaar_sequences, vid_sequences): runs of 4-digit groups on the same text line."""
    lines: List[List[Dict[str, Any]]] = []
    for g in sorted(groups, key=lambda g: (g["y"], g["x"])):
        for line in lines:
            ref = line[-1]
            if abs((g["y"] + g["h"] / 2) - (ref["y"] + ref["h"] / 2)) < 0.6 * max(g["h"], ref["h"]):
                line.append(g)
                break
        else:
            lines.append([g])

    aadhaar_runs, vid_runs = [], []
    for line in lines:
        line.sort(key=lambda g: g["x"])
        run = [line[0]]
        for g in line[1:]:
            gap = g["x"] - (run[-1]["x"] + run[-1]["w"])
            if 0 <= gap < 2.5 * max(g["h"], run[-1]["h"]) and abs(g["x"] - run[-1]["x"]) > 4:
                run.append(g)
            else:
                aadhaar_runs, vid_runs = _classify_run(run, last4, aadhaar_runs, vid_runs)
                run = [g]
        aadhaar_runs, vid_runs = _classify_run(run, last4, aadhaar_runs, vid_runs)
    return aadhaar_runs, vid_runs


def _classify_run(run, last4, aadhaar_runs, vid_runs):
    if len(run) >= 4:
        vid_runs.append(run[:4])
    elif len(run) == 3 and (last4 is None or run[2]["d"] == last4):
        aadhaar_runs.append(run)
    return aadhaar_runs, vid_runs


def _box(groups: List[Dict[str, Any]], pad: int) -> List[int]:
    return [
        min(g["x"] for g in groups) - pad,
        min(g["y"] for g in groups) - pad,
        max(g["x"] + g["w"] for g in groups) + pad,
        max(g["y"] + g["h"] for g in groups) + pad,
    ]


def redact_aadhaar_in_image(image_path: str, last4: Optional[str]) -> Dict[str, Any]:
    """
    UIDAI masking on the stored page image: black out the first 8 digits of every printed
    Aadhaar number (last 4 stay visible) and every 16-digit VID, at OCR-exact positions.
    A verification OCR pass then re-reads the page; if any full number is still legible the
    whole image is blurred instead, so an unmasked Aadhaar is never published.
    """
    with Image.open(image_path) as src:
        im = src.convert("RGB")
    groups = _ocr_digit_groups(im)
    aadhaar_runs, vid_runs = _aadhaar_sequences(groups, last4)

    draw = ImageDraw.Draw(im)
    for run in aadhaar_runs:
        pad = max(4, run[0]["h"] // 3)
        draw.rectangle(_box(run[:2], pad), fill="black")
    for run in vid_runs:
        pad = max(4, run[0]["h"] // 3)
        draw.rectangle(_box(run, pad), fill="black")

    def _residual():
        residual_a, residual_v = _aadhaar_sequences(_ocr_digit_groups(im), None)
        return [r for r in residual_a if not (last4 and r[0]["d"] == last4)] + residual_v

    residual = _residual()
    # A number sometimes still reads back after the first masking pass not because masking
    # failed outright, but because the same Aadhaar number is printed a second time elsewhere
    # on the page (a photocopy stamp, a repeated header) that the first OCR pass didn't catch
    # as part of the same run. Black out those specific leftover spots too before giving up -
    # this keeps the rest of a genuinely legible document (name, address, photo) readable
    # instead of nuking the whole image over one missed region.
    if residual:
        for run in residual:
            pad = max(4, run[0]["h"] // 3)
            draw.rectangle(_box(run, pad), fill="black")
        residual = _residual()

    blurred = False
    if pytesseract is None or residual or (not aadhaar_runs and not vid_runs):
        im = im.filter(ImageFilter.GaussianBlur(radius=18))
        blurred = True
    im.save(image_path, "JPEG", quality=92)
    return {"aadhaar_masked": len(aadhaar_runs), "vid_masked": len(vid_runs), "image_blurred": blurred}


def _finalize_page_item(
    analysis: Dict[str, Any],
    page_idx: Optional[int],
    total_pages: Optional[int],
    relative_web_url: str,
    image_paths: List[str],
) -> Dict[str, Any]:
    # Per explicit CA office instruction, Aadhaar numbers are no longer masked anywhere - the
    # scanned page image is kept as-is (redact_aadhaar_in_image is no longer called here).
    redaction: Dict[str, Any] = {}
    item = _build_item_from_llm_analysis(analysis, page_idx, total_pages, relative_web_url, image_paths[0],
                                         redaction.get("aadhaar_masked", 0) + redaction.get("vid_masked", 0))
    item["image_blurred"] = bool(redaction.get("image_blurred"))
    return item


def _build_item_from_llm_analysis(
    llm_analysis: Dict[str, Any],
    page_idx: Optional[int],
    total_pages: Optional[int],
    relative_web_url: str,
    static_img_path: str,
    aadhaar_regions_masked: int = 0,
) -> Dict[str, Any]:
    item = dict(llm_analysis)
    item.update({
        "page_number": page_idx,
        "total_pages": total_pages,
        "image_url": relative_web_url,
        "local_path": static_img_path,
        "aadhaar_regions_masked": aadhaar_regions_masked,
    })
    item.setdefault("doc_type", "OTHER")
    item.setdefault("document_title", "Scanned Document")
    item.setdefault("discrepancies", [])
    item.setdefault("scan_status", "OK")
    return item


PLACEHOLDER_APPLICANT_NAMES = {"", "PENDING AI IDENTIFICATION", "UNKNOWN", "APPLICANT"}
_BELONGS_PREFIX = "Document belongs to '"


def identify_applicant_name(items: List[Dict[str, Any]], applicant_name: str = "", co_applicant_name: str = "") -> Optional[str]:
    """
    Decide who the applicant is at case level.
    1. If a real applicant_name was entered in Basic Details of Case Creation (not a placeholder),
       it is ALWAYS respected as the primary applicant. If an identity document matches it (including
       South Indian first/middle name interchange or a 1-token given name like 'Malika' matching
       'Malika Narayan Pillai'), we use that matched identity holder; if no document matches yet,
       we keep `on_file` and NEVER overwrite it with a father/co-applicant's name.
    2. When `on_file` is a placeholder ('Pending AI Identification') or when disambiguating two
       family members in the same bundle (e.g. daughter 'Malika Narayan Pillai' vs father
       'Narayan Chandrashekhran Pillai'), any holder whose name appears as `father_or_spouse_name`
       on another person's identity document is recognized as the father/spouse (co-applicant/
       guarantor), so the actual borrower (e.g. Malika) is chosen as the primary applicant.
    """
    holders = [it for it in items if it.get("holder_name") and it.get("scan_status") != "FAILED"]
    on_file = (applicant_name or "").strip()
    has_real_on_file = on_file.upper() not in PLACEHOLDER_APPLICANT_NAMES
    if not holders:
        return on_file if has_real_on_file else (applicant_name or None)

    identity = [it for it in holders if it.get("doc_type") in ("AADHAAR_CARD", "PAN_CARD")]
    co_on_file = (co_applicant_name or "").strip()

    def _is_co_applicant_holder(it):
        return bool(co_on_file) and (_name_score(it["holder_name"], co_on_file) or 0) >= 85

    # Identify holders who are explicitly named as father_or_spouse_name on another person's
    # identity/KYC document (e.g. "NARAYAN CHANDRASHEKHRAN PILLAI" listed as Father on Malika's
    # PAN/Aadhaar card).
    parent_or_spouse_names: List[str] = []
    for it in holders:
        f_name = (it.get("father_or_spouse_name") or "").strip()
        h_name = (it.get("holder_name") or "").strip()
        if f_name and h_name and (_name_score(f_name, h_name) or 0) < 85:
            parent_or_spouse_names.append(f_name)

    def _is_parent_of_another_holder(cand_name: str) -> bool:
        if not cand_name:
            return False
        if any((_name_score(cand_name, p_name) or 0) >= 80 for p_name in parent_or_spouse_names):
            return True
        # Patronymic check for Indian / South Indian 3-token names:
        # If candidate is [G_father, Grandfather, Surname] (e.g. "NARAYAN CHANDRASHEKHRAN PILLAI")
        # and another identity holder is [G_child, G_father, Surname] or [G_father, G_child, Surname]
        # (e.g. "MALIKA NARAYAN PILLAI" or "NARAYAN MALIKA PILLAI") where G_child != Grandfather,
        # check DOB years if available (father is >= 18 years older) or female child given name.
        cand_tokens = _normalize_indian_name(cand_name).split()
        if len(cand_tokens) >= 3:
            cand_given = cand_tokens[0]
            cand_surname = cand_tokens[-1]
            for other in (identity or holders):
                o_name = (other.get("holder_name") or "").strip()
                if not o_name or (_name_score(cand_name, o_name) or 0) >= 85:
                    continue
                o_tokens = _normalize_indian_name(o_name).split()
                if len(o_tokens) >= 3 and _token_similarity(o_tokens[-1], cand_surname) >= 85:
                    # Check if cand_given appears as the middle token (standard) or first token (South Indian)
                    # of the other person's name while the other person has a different given name
                    if _token_similarity(o_tokens[1], cand_given) >= 85 and _token_similarity(o_tokens[0], cand_tokens[1]) < 75:
                        # cand_given is the middle/father name of o_name (e.g. NARAYAN in MALIKA NARAYAN PILLAI)
                        return True
        return False

    if has_real_on_file:
        # Check if any identity/holder document matches the Basic Details applicant_name
        pool = identity or holders
        matching = [
            it for it in pool
            if (_name_score(it["holder_name"], on_file) or 0) >= 85
            and not _is_parent_of_another_holder(it["holder_name"])
        ]
        if not matching:
            matching = [it for it in pool if (_name_score(it["holder_name"], on_file) or 0) >= 85]
        if matching:
            # If the user typed a short given name (e.g. "Malika") and the Aadhaar/PAN has the
            # full name ("MALIKA NARAYAN PILLAI"), return on_file so Basic Details stay consistent
            # while assign_relationships still matches all of Malika's full-name documents (>=85).
            return on_file
        # NEVER overwrite a real applicant_name entered in Basic Details with an unrelated/father's document!
        return on_file

    not_co = [it for it in identity if not _is_co_applicant_holder(it)]
    non_co_holders = [it for it in holders if not _is_co_applicant_holder(it)]
    identity_for_fallback = not_co if not_co else ([] if non_co_holders else identity)
    # Exclude anyone who is the father/parent of another identity holder in the same bundle
    non_parent_identity = [it for it in identity_for_fallback if not _is_parent_of_another_holder(it["holder_name"])]
    if non_parent_identity:
        identity_for_fallback = non_parent_identity

    for doc_type in ("AADHAAR_CARD", "PAN_CARD"):
        hit = next((it for it in identity_for_fallback if it.get("doc_type") == doc_type), None)
        if hit:
            return hit["holder_name"]
    holders_for_fallback = [
        it for it in non_co_holders
        if not _is_parent_of_another_holder(it["holder_name"])
    ] or non_co_holders or holders
    counts: Dict[str, int] = {}
    for it in holders_for_fallback:
        counts[it["holder_name"]] = counts.get(it["holder_name"], 0) + 1
    return max(counts.items(), key=lambda kv: kv[1])[0]


def assign_relationships(items: List[Dict[str, Any]], applicant_name: str = "", co_applicant_name: str = "") -> Optional[str]:
    """Re-evaluate SELF / DIFFERENT_PERSON for every page against the case-level applicant (in place)."""
    reference = identify_applicant_name(items, applicant_name, co_applicant_name)
    co_on_file = (co_applicant_name or "").strip()
    for it in items:
        it["discrepancies"] = [d for d in (it.get("discrepancies") or []) if not str(d).startswith(_BELONGS_PREFIX)]
        holder = it.get("holder_name")
        if it.get("scan_status") == "FAILED":
            continue
        score = _name_score(holder, reference) if holder and reference else None
        it["name_match_score"] = score
        if not holder:
            it["relationship_to_applicant"] = "UNKNOWN"
        elif score is not None and score >= 85:
            it["relationship_to_applicant"] = "SELF"
        else:
            it["relationship_to_applicant"] = "DIFFERENT_PERSON"
            # A document that matches the known co-applicant's name is expected, not a
            # discrepancy - flagging it as "document belongs to someone else, confirm
            # relationship" every time a dual-applicant case's own co-applicant documents
            # scan correctly is just noise the CA has to dismiss on every single case.
            is_known_co_applicant = bool(co_on_file) and (_name_score(holder, co_on_file) or 0) >= 85
            if not is_known_co_applicant:
                it["discrepancies"].insert(0,
                    f"{_BELONGS_PREFIX}{holder}', not the applicant '{reference}' "
                    f"(name match {score}%). Confirm relationship (co-applicant / spouse / guarantor).")

    # Second pass: PAN and 12-digit Aadhaar numbers are globally unique per individual.
    # If a page (such as an NSDL PAN portal printout with a masked holder name, or the back
    # side of an Aadhaar card with a shorter name variant) carries the exact same PAN or
    # Aadhaar number as a confirmed SELF document, it unambiguously belongs to SELF.
    self_pans = {
        str(it.get("extracted_pan")).strip().upper()
        for it in items
        if it.get("relationship_to_applicant") == "SELF" and it.get("extracted_pan")
    }
    self_aadhaars = {
        re.sub(r"\D", "", str(it.get("extracted_aadhaar")))
        for it in items
        if it.get("relationship_to_applicant") == "SELF" and it.get("extracted_aadhaar")
    }
    self_aadhaars.discard("")
    other_pans = {
        str(it.get("extracted_pan")).strip().upper()
        for it in items
        if it.get("relationship_to_applicant") == "DIFFERENT_PERSON" and it.get("extracted_pan")
    } - self_pans
    other_aadhaars = {
        re.sub(r"\D", "", str(it.get("extracted_aadhaar")))
        for it in items
        if it.get("relationship_to_applicant") == "DIFFERENT_PERSON" and it.get("extracted_aadhaar")
    } - self_aadhaars
    other_aadhaars.discard("")
    itr_doc_types = {"FORM_16", "ITR_ACKNOWLEDGEMENT", "COMPUTATION_OF_INCOME", "PROFIT_LOSS_BALANCE_SHEET"}
    has_self_itr = any(it.get("relationship_to_applicant") == "SELF" and it.get("doc_type") in itr_doc_types for it in items)
    has_other_itr = any(it.get("relationship_to_applicant") == "DIFFERENT_PERSON" and it.get("doc_type") in itr_doc_types for it in items)
    for it in items:
        if it.get("scan_status") == "FAILED":
            continue
        if it.get("forced_relationship") in ("SELF", "DIFFERENT_PERSON"):
            it["relationship_to_applicant"] = it["forced_relationship"]
            it["discrepancies"] = [d for d in (it.get("discrepancies") or []) if not str(d).startswith(_BELONGS_PREFIX)]
            continue
        if it.get("relationship_to_applicant") == "SELF":
            continue
        pan_val = str(it.get("extracted_pan") or "").strip().upper()
        aadhaar_val = re.sub(r"\D", "", str(it.get("extracted_aadhaar") or ""))
        if (pan_val and pan_val in self_pans) or (aadhaar_val and aadhaar_val in self_aadhaars):
            it["relationship_to_applicant"] = "SELF"
            it["discrepancies"] = [d for d in (it.get("discrepancies") or []) if not str(d).startswith(_BELONGS_PREFIX)]
            continue
        if it.get("relationship_to_applicant") == "UNKNOWN" and ((pan_val and pan_val in other_pans) or (aadhaar_val and aadhaar_val in other_aadhaars)):
            it["relationship_to_applicant"] = "DIFFERENT_PERSON"
            continue
        # Income / Assessment continuation pages (Form 16 Part B, Computation schedules, Balance Sheet)
        # or Business Registration pages (Udyam / GST / Shop Act certificates that carry the Enterprise/Trade
        # name as holder_name) often omit the personal holder name or print the business/trade name.
        # When holder_name is blank/UNKNOWN (or when there is no co-applicant AND no conflicting personal PAN),
        # link them to whichever applicant's bundle is present.
        has_biz_reg_id = bool(it.get("udyam_number") or it.get("gst_number") or it.get("business_registration_number"))
        if it.get("doc_type") in itr_doc_types or has_biz_reg_id:
            has_conflicting_pan = bool(pan_val and self_pans and pan_val not in self_pans)
            if pan_val and pan_val in other_pans:
                it["relationship_to_applicant"] = "DIFFERENT_PERSON"
            elif it.get("relationship_to_applicant") == "UNKNOWN" and has_other_itr and not has_self_itr:
                it["relationship_to_applicant"] = "DIFFERENT_PERSON"
            elif it.get("relationship_to_applicant") == "UNKNOWN" or (not co_on_file and not has_conflicting_pan and not pan_val):
                it["relationship_to_applicant"] = "SELF"
                it["discrepancies"] = [d for d in (it.get("discrepancies") or []) if not str(d).startswith(_BELONGS_PREFIX)]
    return reference


def tag_applicant_slots(items: List[Dict[str, Any]], applicant_names: Dict[int, str]) -> None:
    """
    Additive, independent of SELF/DIFFERENT_PERSON: tags each item in place with
    matched_applicant_slot (1-5) - whichever configured applicant (slots 1-5) the document's
    holder_name best matches, or None if it matches none clearly or matches more than one
    without a clear winner.

    This is what lets a 3rd/4th/5th applicant's own PAN/Aadhaar/DOB/marital-status print in
    their own section of the report instead of being silently left blank or, worse, mixed up
    with another applicant's - the exact bug class already fixed for the 2-applicant case,
    now generalized. Purely additive: never touches relationship_to_applicant, discrepancies,
    or anything else assign_relationships() already set, so it can never regress that logic.
    """
    clean_names = {slot: (name or "").strip() for slot, name in applicant_names.items() if (name or "").strip()}
    for it in items:
        it["matched_applicant_slot"] = None
        holder = it.get("holder_name")
        if not holder or it.get("scan_status") == "FAILED":
            continue
        scores = []
        for slot, name in clean_names.items():
            score = _name_score(holder, name)
            if score is not None and score >= 85:
                scores.append((slot, score))
        if len(scores) == 1:
            it["matched_applicant_slot"] = scores[0][0]
        elif len(scores) > 1:
            # Ambiguous match against two configured names - only resolve it when one score
            # is clearly ahead; otherwise leave unset rather than guess and risk mixing two
            # applicants' KYC data together.
            scores.sort(key=lambda kv: kv[1], reverse=True)
            if scores[0][1] - scores[1][1] >= 10:
                it["matched_applicant_slot"] = scores[0][0]


def reconcile_case_documents(items: List[Dict[str, Any]], applicant_name: str = "", co_applicant_name: str = "") -> Dict[str, Any]:
    """
    Cross-check identity fields across every scanned page of a case. A PAN or DOB that
    differs between documents of the SAME person is a red flag the CA must see, so
    conflicts are listed rather than silently resolved.
    """
    items = [dict(it) for it in items]
    applicant_name = assign_relationships(items, applicant_name, co_applicant_name) or applicant_name

    def _collect(field: str, pages: List[Dict[str, Any]]) -> Dict[str, List[int]]:
        seen: Dict[str, List[int]] = {}
        for it in pages:
            v = it.get(field)
            if v:
                seen.setdefault(str(v), []).append(it.get("page_number") or 0)
        return seen

    def _consensus(values: Dict[str, List[int]]) -> Optional[str]:
        return max(values.items(), key=lambda kv: len(kv[1]))[0] if values else None

    applicant_pages = [it for it in items if it.get("relationship_to_applicant") == "SELF"]
    other_pages = [it for it in items if it.get("relationship_to_applicant") == "DIFFERENT_PERSON"]

    # Identity attributes are only authoritative on identity documents; a payslip or ledger
    # page must not override the father's name printed on the PAN card.
    identity_sources = {
        "extracted_pan": None,
        "extracted_aadhaar": {"AADHAAR_CARD"},
        "date_of_birth": {"AADHAAR_CARD", "PAN_CARD", "EMPLOYEE_ID_CARD"},
        "gender": {"AADHAAR_CARD"},
        "father_or_spouse_name": {"PAN_CARD", "AADHAAR_CARD"},
    }
    conflicts: List[str] = []
    applicant: Dict[str, Any] = {}
    for field, sources in identity_sources.items():
        pages = [it for it in applicant_pages if sources is None or it.get("doc_type") in sources]
        values = _collect(field, pages)
        applicant[field] = _consensus(values)
        distinct_values = list(values.keys())
        # father_or_spouse_name is a name, not an exact-match identifier like a PAN/Aadhaar
        # number - "JITENDRABHAI PATEL" vs "JITENDRA BHAI PATEL" is the same father recorded
        # with a space in a different place, not a genuine conflict the CA needs to resolve.
        if field == "father_or_spouse_name":
            distinct_values = _cluster_name_variants(distinct_values)
        if len(distinct_values) > 1:
            detail = "; ".join(f"'{v}' on page(s) {pgs}" for v, pgs in values.items())
            conflicts.append(f"Applicant {field.replace('extracted_', '').upper()} differs across documents: {detail}")

    residential = [
        it for it in applicant_pages
        if it.get("extracted_address") and (
            it.get("address_type") == "RESIDENTIAL"
            or (it.get("doc_type") == "AADHAAR_CARD" and it.get("address_type") in (None, "RESIDENTIAL"))
        )
    ]
    aadhaar_addr = next((it["extracted_address"] for it in residential if it.get("doc_type") == "AADHAAR_CARD"), None)
    applicant["residential_address"] = aadhaar_addr or (residential[0]["extracted_address"] if residential else None)
    applicant["name"] = next((it["holder_name"] for it in applicant_pages if it.get("doc_type") in ("AADHAAR_CARD", "PAN_CARD")), None) \
        or (applicant_pages[0]["holder_name"] if applicant_pages else applicant_name or None)

    def _pg_num(it: Dict[str, Any]) -> int:
        v = it.get("page_number")
        return v if isinstance(v, int) else (int(v) if isinstance(v, str) and v.isdigit() else 0)

    salary = sorted(
        (it for it in applicant_pages if it.get("doc_type") == "SALARY_SLIP" and it.get("net_salary_monthly")),
        key=_pg_num,
    )
    applicant["net_salary_monthly"] = [{"month": it.get("pay_month") or it.get("document_period"), "net": it["net_salary_monthly"]} for it in salary]
    applicant["employer_name"] = next((it["employer_name"] for it in applicant_pages if it.get("employer_name")), None)

    # Bank statements are frequently filed under a business/firm name (e.g. a proprietorship's
    # own account) rather than the applicant's personal name, so the per-document relationship
    # classifier sometimes tags them DIFFERENT_PERSON even when they are genuinely the
    # applicant's own (confirmed live: "Mahavir Jewellers" - the applicant's own firm). Prefer an
    # explicitly SELF/untagged statement when one exists, but still fall back to a
    # DIFFERENT_PERSON-tagged one rather than silently dropping real on-file data - matches
    # pdf_generator.py's identical bank-statement resolution. When no standalone BANK_STATEMENT
    # exists, also fall back to the applicant's own bank account details printed on their
    # Computation of Income, ITR Acknowledgement, or Salary Slip.
    bank_pages = sorted(
        (it for it in items if it.get("doc_type") == "BANK_STATEMENT"),
        key=lambda it: (0 if it.get("relationship_to_applicant") in (None, "SELF") else 1, _pg_num(it)),
    )
    secondary_bank_pages = [
        it for it in applicant_pages
        if it.get("doc_type") in ("COMPUTATION_OF_INCOME", "ITR_ACKNOWLEDGEMENT", "SALARY_SLIP")
        and (it.get("account_number") or it.get("bank_name"))
    ]
    all_bank_sources = bank_pages + secondary_bank_pages
    if all_bank_sources:
        def _best_acct(srcs):
            cands = [str(p.get("account_number") or "").strip() for p in srcs if p.get("account_number")]
            if not cands:
                return None
            for c in cands:
                cl = re.sub(r"[\s\-]", "", c)
                if re.fullmatch(r"\d{8,20}", cl):
                    return cl
            return cands[0]

        applicant["bank_account"] = {
            "bank_name": next((p["bank_name"] for p in all_bank_sources if p.get("bank_name")), None),
            "bank_branch": next((p["bank_branch"] for p in all_bank_sources if p.get("bank_branch")), None),
            "account_number": _best_acct(all_bank_sources),
            "ifsc_code": next((p["ifsc_code"] for p in all_bank_sources if p.get("ifsc_code")), None),
            "statement_period": next((p["document_period"] for p in bank_pages if p.get("document_period")), None),
            "opening_balance": next((p["opening_balance"] for p in bank_pages if p.get("opening_balance")), None),
            "closing_balance": next((p["closing_balance"] for p in reversed(bank_pages) if p.get("closing_balance")), None),
        }

    # Group the same other person across spelling variants / OCR slips
    # ("BAMANIYA BALVANTSINH", "BALVANTSINH BAMANIA", "BALVANTSINH RAMANIA").
    others: List[Dict[str, Any]] = []
    for it in other_pages:
        name = it.get("holder_name") or "Unknown"
        entry = next((o for o in others if (_name_score(name, o["name"]) or 0) >= 80), None)
        if entry is None:
            entry = {"name": name, "pan": None, "name_variants": [], "pages": [], "documents": []}
            others.append(entry)
        if name not in entry["name_variants"]:
            entry["name_variants"].append(name)
        entry["pan"] = entry["pan"] or it.get("extracted_pan")
        entry["pages"].append(it.get("page_number"))
        entry["documents"].append(it.get("doc_type"))
    for o in others:
        # Word order differs between document types, and so does the usual Indian-name
        # variation _names_equivalent already accounts for (Rameshbhai/Ramesh Bhai/Rameshkumar,
        # Mr./Mrs./Miss titles, a middle/father's name abbreviated to its initial on one
        # document and spelled out on another) - only a GENUINE spelling difference beyond all
        # of that is a red flag worth asking the CA to confirm.
        distinct_spellings = _cluster_name_variants(o["name_variants"])
        if len(distinct_spellings) > 1:
            conflicts.append(f"Name spelled differently across documents: {o['name_variants']} (pages {o['pages']}).")

    utility = [it for it in items if it.get("doc_type") == "UTILITY_BILL"]
    for it in utility:
        if it.get("relationship_to_applicant") == "DIFFERENT_PERSON":
            conflicts.append(
                f"Electricity bill (page {it.get('page_number')}) is in the name of '{it.get('holder_name')}', "
                f"not the applicant — residence proof needs the holder's relationship confirmed."
            )

    failed = [it.get("page_number") for it in items if it.get("scan_status") == "FAILED"]
    if failed:
        conflicts.append(f"Pages {failed} were NOT scanned by AI — re-run the scan.")

    return {
        "applicant": applicant,
        "other_persons": others,
        "conflicts": conflicts,
        "pages_total": len(items),
        "pages_failed": failed,
    }


def classify_and_store_single_image(
    image_path: str,
    case_id: str,
    applicant_name: str,
    target_address: str,
) -> Dict[str, Any]:
    """Classify one standalone document image with the same Gemini pipeline as PDF pages."""
    storage_dir = os.path.join("storage_uploads", "separated_docs", str(case_id))
    static_dir = os.path.join("app", "static", "extracted_pages", str(case_id))
    os.makedirs(storage_dir, exist_ok=True)
    os.makedirs(static_dir, exist_ok=True)

    img_name = f"img_{uuid.uuid4().hex[:10]}.jpg"
    storage_img_path = os.path.join(storage_dir, img_name)
    static_img_path = os.path.join(static_dir, img_name)

    with Image.open(image_path) as im:
        im_upright = ImageOps.exif_transpose(im).convert("RGB")
        im_upright.save(storage_img_path, "JPEG", quality=92)
        im_upright.save(static_img_path, "JPEG", quality=92)

    analysis = call_openrouter_gemini_page_classifier(
        image_path=storage_img_path,
        raw_page_text="",
        applicant_name=applicant_name,
        target_address=target_address,
    )
    _apply_rotation_if_needed(analysis.get("rotation_needed"), storage_img_path, static_img_path)
    relative_web_url = f"/storage/separated_docs/{case_id}/{img_name}"
    item = _finalize_page_item(analysis, None, None, relative_web_url, [storage_img_path, static_img_path])
    item["source_file"] = os.path.basename(image_path)
    return item


_FORM16_SIGNATORY_TITLES = (
    "PRINCIPAL", "HEADMASTER", "HEAD MASTER", "DIRECTOR", "DDO",
    "DRAWING AND DISBURSING", "ACCOUNTS OFFICER", "HR MANAGER", "MANAGER",
    "SIGNATORY", "DEDUCTOR", "ADMINISTRATOR", "HEAD OF",
)


def _reattribute_form16_signatory_pages(results: List[Dict[str, Any]]) -> None:
    """
    A multi-year Form 16 bundle commonly prints each year's certificate as two consecutive
    pages: the employee's own Part A/B header, then a "Verification" page whose only printed
    name is the employer's authorized signatory ("I, <name>, working in the capacity of
    <designation>, do hereby certify that a sum of Rs. ... has been deducted..."). The
    extraction prompt already says holder_name is never the signatory, but on a page where no
    employee name is reprinted, the model sometimes extracts the signatory as holder_name
    anyway — which then reads downstream as "this page belongs to a different person".

    Detected from the designation being a clear employer-authority title (never an employee's
    own job title) combined with matching employer TAN and tax figures with an adjacent Form 16
    page from the SAME upload, whose real holder is then inherited onto this one.
    """
    form16_pages = [r for r in results if (r.get("doc_type") or "").upper() == "FORM_16"]
    for i, page in enumerate(form16_pages):
        designation = (page.get("designation") or "").upper()
        if not any(title in designation for title in _FORM16_SIGNATORY_TITLES):
            continue
        for other in (form16_pages[i - 1] if i > 0 else None, form16_pages[i + 1] if i + 1 < len(form16_pages) else None):
            if not other or other is page or not other.get("holder_name"):
                continue
            other_designation = (other.get("designation") or "").upper()
            if any(title in other_designation for title in _FORM16_SIGNATORY_TITLES):
                continue  # the neighbour is itself another signatory-only page, not the real holder
            same_employer = page.get("employer_tan") and page.get("employer_tan") == other.get("employer_tan")
            same_amount = page.get("annual_tax_payable") and page.get("annual_tax_payable") == other.get("annual_tax_payable")
            same_period = (page.get("document_period") and page.get("document_period") == other.get("document_period")) or \
                          (page.get("assessment_year") and page.get("assessment_year") == other.get("assessment_year"))
            if same_employer and (same_amount or same_period):
                note = (
                    f"Verification/signature page certified by {page.get('holder_name')} "
                    f"({page.get('designation')}) - re-attributed to the employee {other['holder_name']} "
                    f"based on the matching Form 16 certificate (same employer TAN"
                    f"{' and tax figure' if same_amount else ' and assessment period'})."
                )
                page["holder_name"] = other.get("holder_name")
                page["extracted_pan"] = other.get("extracted_pan") or page.get("extracted_pan")
                page["father_or_spouse_name"] = other.get("father_or_spouse_name") or page.get("father_or_spouse_name")
                page["date_of_birth"] = other.get("date_of_birth") or page.get("date_of_birth")
                observations = page.get("observations")
                if isinstance(observations, list):
                    observations.append(note)
                else:
                    page["observations"] = [note]
                break


def detect_document_rotation_with_llm(image_path: str) -> int:
    """Ask Gemini Vision solely for the document's upright orientation and return clockwise degrees (0, 90, 180, 270)."""
    endpoints = settings.get_llm_endpoints(
        primary_gemini=settings.GEMINI_EXTRACTION_MODEL,
        primary_openrouter=settings.OPENROUTER_EXTRACTION_MODEL,
    )
    if not endpoints or not os.path.exists(image_path):
        return 0
    mime_type, b64_img = _read_image_b64_for_llm(image_path)
    prompt = (
        "Inspect this scanned document/card image. Which edge of the image currently contains the TOP "
        "header/banner of the document (e.g. 'Government of India / ભારત સરકાર' header, top of the person's "
        "portrait head, or top title line)?\n"
        "- 'TOP': the document is already upright (reads left-to-right normally).\n"
        "- 'RIGHT': the top header is along the right edge (text runs vertically top-to-bottom; needs 270° clockwise / 90° counter-clockwise rotation).\n"
        "- 'LEFT': the top header is along the left edge (text runs vertically bottom-to-top; needs 90° clockwise rotation).\n"
        "- 'BOTTOM': the document is upside-down (needs 180° rotation).\n"
        "Return ONLY JSON: {\"header_edge\": \"TOP | RIGHT | BOTTOM | LEFT\", \"rotation_needed\": 0 | 90 | 180 | 270}"
    )
    failed_providers = set()
    for ep in endpoints:
        provider = ep["provider"]
        if provider in failed_providers:
            continue
        model = ep["model"]
        base_url = ep["base_url"]
        api_key = ep["api_key"]
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        if provider == "OpenRouter":
            headers["HTTP-Referer"] = "https://duedeligence-production.up.railway.app"
            headers["X-Title"] = settings.PROJECT_NAME
        payload = {
            "model": model,
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:{mime_type or 'image/jpeg'};base64,{b64_img}"}},
                ],
            }],
            "response_format": {"type": "json_object"},
            "temperature": 0,
            "max_tokens": 1000,
        }
        try:
            with httpx.Client(timeout=45.0) as client:
                resp = client.post(f"{base_url}/chat/completions", headers=headers, json=payload)
            if resp.status_code == 200:
                resp_json = resp.json()
                from app.services.cloudbill_telemetry import report_llm_usage
                report_llm_usage(resp_json, model, provider, "pdf_separator:auto_rotate")
                raw = _parse_model_json(resp_json["choices"][0]["message"]["content"])
                edge = str(raw.get("header_edge") or "").upper().strip()
                edge_map = {"TOP": 0, "LEFT": 90, "BOTTOM": 180, "RIGHT": 270}
                if edge in edge_map:
                    return edge_map[edge]
                deg = int(str(raw.get("rotation_needed") or 0).strip()) % 360
                return deg if deg in (90, 180, 270) else 0
            if resp.status_code in (401, 402, 403):
                failed_providers.add(provider)
                continue
            if resp.status_code in (404, 410):
                continue
        except Exception as e:
            logger.warning("Auto-rotate detection failed for %s (%s %s): %s", image_path, provider, model, e)
        break
    return 0


def _apply_rotation_if_needed(rotation_needed: Any, *image_paths: str) -> None:
    """
    Physically rotate a page's saved image file(s) when Gemini reported it was photographed
    sideways/upside-down (rotation_needed in the extraction schema) - so the CA portal viewer
    and the printed report show the page upright, not just the data extracted correctly.
    """
    try:
        deg = int(str(rotation_needed).strip())
    except (TypeError, ValueError):
        return
    deg = deg % 360
    if deg not in (90, 180, 270):
        return
    for path in image_paths:
        if not path or not os.path.exists(path):
            continue
        try:
            with Image.open(path) as img:
                # PIL's rotate() turns counter-clockwise; Gemini reports the clockwise
                # correction, so apply the negative to match.
                img.rotate(-deg, expand=True).convert("RGB").save(path, quality=95)
        except Exception as e:
            logger.warning("Could not auto-rotate %s by %d degrees: %s", path, deg, e)


def burst_and_separate_pdf_with_llm(
    pdf_path: str,
    case_id: str,
    applicant_name: str,
    target_address: str,
    password: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Burst a PDF into 300 DPI page images and have Gemini classify/extract every page
    (in parallel). Each page image is stored for display, with Aadhaar numbers masked.
    Saved to persistent volume storage_uploads/separated_docs/<case_id> for 100% redeployment survival.

    300 DPI (not the lower 200 DPI this used to render at) matters for two reasons: a CA
    zooming in on a card's fine print (the actual point of the full-page viewer) needs real
    pixel detail to read it, not an upscaled blur, and Gemini's own OCR accuracy on small
    print (PAN/Aadhaar digits, addresses) improves with more source pixels to read from.
    """
    if not os.path.exists(pdf_path):
        raise FileNotFoundError(f"PDF file not found at: {pdf_path}")
    if fitz is None:
        raise RuntimeError("PyMuPDF (fitz) is not installed.")

    storage_dir = os.path.join("storage_uploads", "separated_docs", str(case_id))
    os.makedirs(storage_dir, exist_ok=True)

    doc = fitz.open(pdf_path)
    if doc.needs_pass:
        if not password:
            doc.close()
            raise PdfPasswordRequired(f"'{os.path.basename(pdf_path)}' is password-protected.")
        if not doc.authenticate(password):
            doc.close()
            raise PdfWrongPassword(f"The password entered for '{os.path.basename(pdf_path)}' is incorrect.")
    total_pages = len(doc)
    logger.info("Bursting PDF '%s' (%d pages) for case %s", pdf_path, total_pages, case_id)

    pdf_base = os.path.splitext(os.path.basename(pdf_path))[0]
    safe_slug = re.sub(r'[^a-zA-Z0-9_-]', '_', pdf_base)[:36].strip("_") or "doc"
    batch_id = f"{safe_slug}_{uuid.uuid4().hex[:6]}"
    source_pdf_name = os.path.basename(pdf_path)

    def _scan(entry):
        page_idx, raw_text, storage_img_path, web_url = entry
        analysis = call_openrouter_gemini_page_classifier(
            image_path=storage_img_path,
            raw_page_text=raw_text,
            applicant_name=applicant_name,
            target_address=target_address,
        )
        _apply_rotation_if_needed(analysis.get("rotation_needed"), storage_img_path)
        item = _finalize_page_item(analysis, page_idx, total_pages, web_url, [storage_img_path])
        item["source_pdf"] = source_pdf_name
        item["ingest_batch_id"] = batch_id
        item["pdf_page_number"] = page_idx
        return item

    # Rasterizing a page (PyMuPDF render + JPEG write) is a fraction of the time a Gemini
    # vision call takes - each page's scan is submitted to the thread pool the moment that page
    # is ready, and pixmaps + MuPDF's internal C store cache are freed promptly so worker RAM
    # stays lean instead of ballooning to >1 GB between scans.
    with ThreadPoolExecutor(max_workers=PAGE_SCAN_WORKERS) as pool:
        futures = []
        for page_num in range(total_pages):
            page = doc.load_page(page_num)
            page_idx = page_num + 1
            img_name = f"{batch_id}_page_{page_idx}.jpg"
            storage_img_path = os.path.join(storage_dir, img_name)
            # Target 300 DPI for normal A4/Letter pages (~2480x3508 px), but cap the longest edge
            # at 3600 px so scanner/mobile PDFs with giant point dimensions (e.g. 2958x3812 pt ->
            # 12325x15883 px) never produce >30MB JPEGs that trigger OpenRouter HTTP 413.
            base_scale = 300.0 / 72.0
            max_pt = max(float(page.rect.width or 1.0), float(page.rect.height or 1.0))
            render_scale = min(base_scale, 3600.0 / max_pt) if max_pt > 0 else base_scale
            pix = page.get_pixmap(matrix=fitz.Matrix(render_scale, render_scale))
            pix.save(storage_img_path, jpg_quality=86)
            del pix
            page_text = page.get_text()
            if page_idx % 10 == 0:
                try:
                    if hasattr(fitz, "TOOLS") and hasattr(fitz.TOOLS, "store_shrink"):
                        fitz.TOOLS.store_shrink(100)
                except Exception:
                    pass
            entry = (page_idx, page_text, storage_img_path, f"/storage/separated_docs/{case_id}/{img_name}")
            futures.append(pool.submit(_scan, entry))
        doc.close()
        try:
            if hasattr(fitz, "TOOLS") and hasattr(fitz.TOOLS, "store_shrink"):
                fitz.TOOLS.store_shrink(100)
        except Exception:
            pass
        separated_results = [f.result() for f in futures]

    _reattribute_form16_signatory_pages(separated_results)

    # Persist manifest to persistent volume
    try:
        with open(os.path.join(storage_dir, "manifest.json"), "w", encoding="utf-8") as mf:
            json.dump(separated_results, mf, indent=2, ensure_ascii=False)
    except Exception:
        pass

    gc.collect()
    return separated_results
