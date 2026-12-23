import base64
import json
import mimetypes
import os
import re
from typing import Any, Dict, Optional
import httpx
from PIL import Image
from app.core.config import settings

try:
    from rapidfuzz import fuzz
except ImportError:
    import difflib
    class FuzzFallback:
        @staticmethod
        def token_set_ratio(s1, s2):
            t1 = set(re.findall(r"\w+", str(s1).lower()))
            t2 = set(re.findall(r"\w+", str(s2).lower()))
            if not t1 or not t2:
                return 0.0
            intersection = t1 & t2
            diff1 = t1 - intersection
            diff2 = t2 - intersection
            if intersection == t1 or intersection == t2:
                return 100.0
            s_inter = " ".join(sorted(intersection))
            s1_sorted = (s_inter + " " + " ".join(sorted(diff1))).strip()
            s2_sorted = (s_inter + " " + " ".join(sorted(diff2))).strip()
            r1 = difflib.SequenceMatcher(None, s_inter, s1_sorted).ratio()
            r2 = difflib.SequenceMatcher(None, s_inter, s2_sorted).ratio()
            r3 = difflib.SequenceMatcher(None, s1_sorted, s2_sorted).ratio()
            return max(r1, r2, r3) * 100.0
    fuzz = FuzzFallback()

try:
    import pytesseract
except ImportError:
    pytesseract = None


AADHAAR_REGEX = re.compile(r"\b(\d{4})[ -]?(\d{4})[ -]?(\d{4})\b")
PAN_REGEX = re.compile(r"\b([A-Z]{5}[0-9]{4}[A-Z]{1})\b")
ELECTRICITY_METER_REGEX = re.compile(r"\b(?:MTR|METER|CA|CONS|CONSUMER)[^\d]{0,5}(\d{8,12})\b", re.IGNORECASE)


def mask_aadhaar_text(text: str) -> str:
    """No-op passthrough - Aadhaar numbers are kept in full per explicit CA office instruction.
    Kept as a function (rather than removing the call site) so this stays a single, obvious
    place to re-enable masking later if policy ever changes back."""
    return text


def scan_with_gemini_openrouter(
    image_path: str,
    master_applicant_name: str,
    master_target_address: str,
    doc_type: str = "OTHER",
) -> Optional[Dict[str, Any]]:
    """
    Scan and analyze documents using Google Gemini Vision (Direct Google API primary,
    OpenRouter automatic fallback).
    Performs forensic OCR (full, unmasked Aadhaar number per CA office instruction) and fuzzy matching.
    """
    endpoints = settings.get_llm_endpoints(
        primary_gemini=settings.GEMINI_MODEL,
        primary_openrouter=settings.OPENROUTER_MODEL,
    )
    if not endpoints:
        return None

    try:
        mime_type, _ = mimetypes.guess_type(image_path)
        if not mime_type:
            mime_type = "image/jpeg"

        with open(image_path, "rb") as img_file:
            base64_image = base64.b64encode(img_file.read()).decode("utf-8")

        data_uri = f"data:{mime_type};base64,{base64_image}"

        prompt = f"""
You are a forensic document scrutiny specialist for a Chartered Accountant (CA) firm conducting bank loan Contact Point Verification (CPV).
Analyze the provided document or physical property image.

MASTER APPLICANT DATA TO VERIFY:
- Applicant Name: "{master_applicant_name}"
- Target Property Address: "{master_target_address}"
- Expected Category: "{doc_type}"

INSTRUCTIONS:
1. Identify the document type (e.g. AADHAAR_CARD, PAN_CARD, UTILITY_BILL, SALARY_SLIP, PROPERTY_EXTERIOR, PROPERTY_INTERIOR, ELECTRICITY_METER, OTHER).
2. Extract the name on the document and calculate a match score (0-100) against the master applicant name.
3. Extract the address (if present) and calculate a match score (0-100) against the master target address.
4. Extract unique identifiers (full Aadhaar number, PAN Number, Meter Number, Consumer Number, Employee ID/Code, Udyam Registration Number e.g. UDYAM-GJ-01-0123456, and ONLY the applicant's own business 15-character GSTIN from a GST Registration Certificate / GSTR / Financial Statement — NEVER extract a bank, electricity/gas utility, or vehicle/vendor quotation GSTIN; return null for gst_number on utility bills, bank statements, and quotations).
5. Note any signs of photo tampering, font mismatch, or discrepancies.
6. ENGLISH ONLY OUTPUT: All extracted fields (extracted_name, extracted_address, summary, discrepancy_reasons) MUST be in English (Latin alphabet) only. If any text on the document is in Gujarati or Hindi, transliterate or translate it into English. Never output Gujarati or Devanagari characters.

Return ONLY a valid JSON object with the following keys:
{{
  "detected_doc_type": "string",
  "extracted_name": "string or null",
  "extracted_aadhaar": "full 12-digit Aadhaar number exactly as printed, digits only, or null",
  "is_uidai_masked": false,
  "extracted_pan": "string or null",
  "extracted_meter_no": "string or null",
  "employee_code": "string or null",
  "udyam_number": "string or null",
  "gst_number": "string or null",
  "extracted_address": "string or null",
  "fuzzy_match_scores": {{
    "applicant_name_score": 98.5,
    "address_score": 94.0
  }},
  "is_discrepancy": false,
  "discrepancy_reasons": [],
  "confidence_score": 0.98,
  "summary": "1-2 sentence forensic summary of the document"
}}
"""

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
                headers["HTTP-Referer"] = "https://railway.app"
                headers["X-Title"] = settings.PROJECT_NAME

            payload = {
                "model": model,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {
                                "type": "image_url",
                                "image_url": {"url": data_uri}
                            }
                        ]
                    }
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.1,
                "max_tokens": 1000,
            }

            with httpx.Client(timeout=30.0) as client:
                response = client.post(
                    f"{base_url}/chat/completions",
                    headers=headers,
                    json=payload,
                )

            if response.status_code == 200:
                result = response.json()
                from app.services.cloudbill_telemetry import report_llm_usage
                report_llm_usage(result, model, provider, f"ocr_parser:{doc_type}")
                content = result["choices"][0]["message"]["content"]
                parsed_json = json.loads(content)
                # Strip third-party / non-GST-document GSTINs (utility bills, bank statements, vendor quotations)
                if parsed_json.get("gst_number"):
                    from app.services.pdf_separator import is_gst_source_page, is_third_party_gstin
                    det_dt = parsed_json.get("detected_doc_type") or doc_type
                    if is_third_party_gstin(parsed_json.get("gst_number")) or not is_gst_source_page(
                        det_dt, parsed_json.get("summary")
                    ):
                        parsed_json["gst_number"] = None
                parsed_json["scanned_by"] = f"{provider} ({model})"
                return parsed_json
            if response.status_code in (401, 402, 403):
                failed_providers.add(provider)
                continue
            if response.status_code in (404, 410):
                continue
            break

    except Exception:
        # Fall back to local parsing if OpenRouter call fails or network times out
        pass

    return None


def extract_text_from_image(image_path: str) -> str:
    """Extract raw text from an image using pytesseract with fallback."""
    if pytesseract is None:
        return ""
    try:
        with Image.open(image_path) as img:
            text = pytesseract.image_to_string(img)
            return text.strip()
    except Exception:
        return ""


def parse_document_ocr(
    image_path: str,
    master_applicant_name: str,
    master_target_address: str,
    doc_type: str = "OTHER",
) -> Dict[str, Any]:
    """
    Primary document scrutiny pipeline:
    1. Attempts high-accuracy, cost-effective Gemini Vision via OpenRouter.
    2. Seamlessly falls back to local Tesseract OCR + RapidFuzz matching if needed.
    """
    # 1. Try Gemini Vision via OpenRouter
    gemini_result = scan_with_gemini_openrouter(
        image_path=image_path,
        master_applicant_name=master_applicant_name,
        master_target_address=master_target_address,
        doc_type=doc_type,
    )
    if gemini_result:
        return gemini_result

    # 2. Local Fallback Engine (Tesseract + Regex + RapidFuzz)
    raw_text = extract_text_from_image(image_path)
    masked_text = mask_aadhaar_text(raw_text)

    extracted_aadhaar = None
    aadhaar_match = AADHAAR_REGEX.search(raw_text)
    if aadhaar_match:
        extracted_aadhaar = f"{aadhaar_match.group(1)} {aadhaar_match.group(2)} {aadhaar_match.group(3)}"

    extracted_pan = None
    pan_match = PAN_REGEX.search(raw_text)
    if pan_match:
        extracted_pan = pan_match.group(1)

    extracted_meter_no = None
    meter_match = ELECTRICITY_METER_REGEX.search(raw_text)
    if meter_match:
        extracted_meter_no = meter_match.group(1)

    name_score = 0.0
    if master_applicant_name and raw_text:
        name_score = float(fuzz.token_set_ratio(master_applicant_name.lower(), raw_text.lower()))

    address_score = 0.0
    if master_target_address and raw_text:
        address_score = float(fuzz.token_set_ratio(master_target_address.lower(), raw_text.lower()))

    is_discrepancy = False
    discrepancy_reasons = []

    if doc_type in ["AADHAAR_CARD", "PAN_CARD"] and name_score < 75.0 and len(raw_text) > 20:
        is_discrepancy = True
        discrepancy_reasons.append(f"Name fuzzy match is low ({name_score:.1f}%)")

    if doc_type == "UTILITY_BILL" and address_score < 60.0 and len(raw_text) > 30:
        is_discrepancy = True
        discrepancy_reasons.append(f"Property address fuzzy match is low ({address_score:.1f}%)")

    return {
        "scanned_by": "Local OCR + RapidFuzz Engine",
        "raw_text_length": len(raw_text),
        "masked_text": masked_text[:2000],
        "extracted_aadhaar": extracted_aadhaar,
        "is_uidai_masked": False,
        "extracted_pan": extracted_pan,
        "extracted_meter_no": extracted_meter_no,
        "fuzzy_match_scores": {
            "applicant_name_score": round(name_score, 1),
            "address_score": round(address_score, 1),
        },
        "is_discrepancy": is_discrepancy,
        "discrepancy_reasons": discrepancy_reasons,
        "summary": "Document processed via local OCR fallback engine.",
    }
