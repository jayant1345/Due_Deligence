"""
Monthly Bill Export Service (Excel .xlsx & CSV .csv) — Exact 29-Column CA Office Format.

Matches `DEC26 MONTHLY BILL.xlsx` column-for-column (29 columns, exact 2-row merged header
for APPLICANT and CO APPLICANT groups, formatted dates, numeric BILL AMT & CONVEYANCE
with totals row) so CA office staff no longer have to maintain a separate manual Excel sheet.
"""
import csv
import io
import json
import re
from datetime import datetime, timezone, timedelta, date
from typing import Any, Dict, List, Optional, Tuple

IST = timezone(timedelta(hours=5, minutes=30))

# Flat 29-column headers for CSV (exact 1:1 order with DEC26 MONTHLY BILL.xlsx)
MONTHLY_BILL_CSV_HEADERS: List[str] = [
    "SR NO.",
    "STATUS",
    "REC DATE",
    "BRANCH",
    "SIR/ MA'AM",
    "LOAN TYPE",
    "LOAN AMOUNT",
    "NO. OF APP",
    "DOCUMENTS",
    "APPLICANT NAME",
    "APPLICANT MOBILE NUMBER",
    "APPLICANT HOME ADDRESS",
    "APPLICANT OFFICE ADDRESS",
    "CO APPLICANT NAME",
    "CO APPLICANT MOBILE NUMBER",
    "CO APPLICANT HOME ADDRESS",
    "CO APPLICANT OFFICE ADDRESS",
    "FIELD STAFF",
    "Visit Aloted Date",
    "VISIT DATE",
    "DATE OF SUBMISSION",
    "BILLED BRANCH",
    "BILL AMT",
    "CONVEYANCE",
    "PRINT STATUS",
    "INVOICE NO.",
    "DISPATCH",
    "QUERY",
    "DRAFT BY",
]

# Column widths matching DEC26 MONTHLY BILL.xlsx (A..AC)
EXCEL_COL_WIDTHS: Dict[int, float] = {
    1: 9.0,    # SR NO.
    2: 18.0,   # STATUS
    3: 14.0,   # REC DATE
    4: 22.0,   # BRANCH
    5: 20.0,   # SIR/ MA'AM
    6: 20.0,   # LOAN TYPE
    7: 16.0,   # LOAN AMOUNT
    8: 12.0,   # NO. OF APP
    9: 20.0,   # DOCUMENTS
    10: 36.0,  # APPLICANT NAME
    11: 18.0,  # APPLICANT MOBILE NUMBER
    12: 44.0,  # APPLICANT HOME ADDRESS
    13: 42.0,  # APPLICANT OFFICE ADDRESS
    14: 34.0,  # CO APPLICANT NAME
    15: 18.0,  # CO APPLICANT MOBILE NUMBER
    16: 38.0,  # CO APPLICANT HOME ADDRESS
    17: 42.0,  # CO APPLICANT OFFICE ADDRESS
    18: 18.0,  # FIELD STAFF
    19: 16.0,  # Visit Aloted Date
    20: 16.0,  # VISIT DATE
    21: 18.0,  # DATE OF SUBMISSION
    22: 20.0,  # BILLED BRANCH
    23: 13.0,  # BILL AMT
    24: 14.0,  # CONVEYANCE
    25: 16.0,  # PRINT STATUS
    26: 16.0,  # INVOICE NO.
    27: 16.0,  # DISPATCH
    28: 44.0,  # QUERY
    29: 16.0,  # DRAFT BY
}


def _parse_ff(raw: Any) -> Dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            d = json.loads(raw)
            return d if isinstance(d, dict) else {}
        except Exception:
            return {}
    return {}


def _to_ist_date(dt: Any) -> Optional[date]:
    if dt is None:
        return None
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST).date()
    if isinstance(dt, date):
        return dt
    s = str(dt).strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            pass
    try:
        iso = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if iso.tzinfo is None:
            iso = iso.replace(tzinfo=timezone.utc)
        return iso.astimezone(IST).date()
    except Exception:
        return None


def _fmt_date_str(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, (datetime, date)):
        d = _to_ist_date(val)
        return d.strftime("%d-%m-%Y") if d else ""
    s = str(val).strip()
    if not s:
        return ""
    d = _to_ist_date(s)
    return d.strftime("%d-%m-%Y") if d else s


def _excel_date_or_str(val: Any) -> Any:
    if val is None:
        return ""
    if isinstance(val, (datetime, date)):
        return _to_ist_date(val) or ""
    s = str(val).strip()
    if not s:
        return ""
    # Preserve free-text notes like "ALREADY DONE IN SEP" while converting ISO dates to real Excel dates
    if re.match(r"^\d{4}-\d{2}-\d{2}", s) or re.match(r"^\d{2}[-/.]\d{2}[-/.]\d{4}$", s):
        d = _to_ist_date(s)
        if d:
            return d
    return s


def _clean_addr(addr: Any) -> str:
    s = str(addr or "").strip()
    if s.lower() in ("pending ai extraction", "pending", "na", "n/a", "-", "—"):
        return ""
    return s


def _format_loan_amount_lacs(amount: Any) -> str:
    if amount is None:
        return ""
    try:
        n = float(amount)
        if n <= 0:
            return ""
        lacs = n / 100000.0
        if abs(lacs - round(lacs)) < 0.005:
            return f"{int(round(lacs))} Lacs"
        return f"{lacs:.2f} Lacs"
    except (TypeError, ValueError):
        return str(amount).strip()


def _parse_number_or_str(val: Any) -> Any:
    if val is None:
        return ""
    s = str(val).strip().replace(",", "").replace("₹", "").strip()
    if not s:
        return ""
    try:
        f = float(s)
        return int(f) if abs(f - round(f)) < 1e-6 else round(f, 2)
    except ValueError:
        return str(val).strip()


def _auto_status_label(case_status: Any) -> str:
    st = (case_status.value if hasattr(case_status, "value") else str(case_status or "")).strip().upper()
    if st in ("CERTIFIED", "APPROVED"):
        return "REPORT DONE"
    if st == "REJECTED":
        return "CANCELLED"
    if st == "PENDING_CA_REVIEW":
        return "REPORT PENDING"
    if st == "FLAGGED":
        return "QUERY / FLAGGED"
    return "VISIT PENDING"


def _summarize_documents_checklist(ff: Dict[str, Any]) -> str:
    dc = ff.get("document_checklist")
    if not isinstance(dc, dict):
        return ""
    apps = dc.get("applicants")
    if not isinstance(apps, dict) or not apps:
        return ""
    labels = [("kyc", "KYC"), ("residence", "Res"), ("office", "Off"), ("bank", "Bank")]
    n = max(1, min(5, int(dc.get("applicant_count") or len(apps) or 1)))
    total_checked = 0
    total_boxes = 0
    parts = []
    for i in range(1, n + 1):
        row = apps.get(str(i))
        if not isinstance(row, dict):
            continue
        done = [lbl for k, lbl in labels if row.get(k)]
        total_checked += len(done)
        total_boxes += len(labels)
        if n == 1:
            if len(done) == 4:
                return "COMPLETE (4/4)"
            if done:
                return f"{', '.join(done)} ({len(done)}/4)"
        else:
            tag = "A1" if i == 1 else f"C{i - 1}"
            parts.append(f"{tag}:{len(done)}/4")
    if total_boxes > 0 and total_checked == total_boxes:
        return f"COMPLETE ({total_checked}/{total_boxes})"
    if total_checked == 0:
        return ""
    return " | ".join(parts)


def _count_applicants(case_obj: Any, ff: Dict[str, Any]) -> int:
    count = 1
    if (getattr(case_obj, "co_applicant_name", None) or "").strip() or (ff.get("co_applicant_name") or "").strip():
        count = max(count, 2)
    for idx in (3, 4, 5, 6, 7, 8):
        if (getattr(case_obj, f"applicant_{idx}_name", None) or "").strip() or (ff.get(f"applicant_{idx}_name") or "").strip():
            count = max(count, idx)
    for key in ("document_checklist", "income_status"):
        sub = ff.get(key)
        if isinstance(sub, dict):
            try:
                sub_n = int(sub.get("applicant_count") or 0)
                if 1 <= sub_n <= 8:
                    count = max(count, sub_n)
            except (TypeError, ValueError):
                pass
    return count


def _short_agent_name(full_name: Optional[str]) -> str:
    s = str(full_name or "").strip()
    if not s:
        return ""
    # Remove trailing role suffixes like "(Field Verification Officer)" or "(FA-9042)"
    s = re.sub(r"\s*\([^)]*\)\s*$", "", s).strip()
    return s


def build_monthly_bill_row(
    sr_no: int,
    case_obj: Any,
    agent_name: Optional[str] = None,
    allotted_date_auto: Optional[datetime] = None,
    visit_date_auto: Optional[datetime] = None,
    submission_date_auto: Optional[datetime] = None,
    for_excel: bool = True,
) -> List[Any]:
    """Build one 29-column row matching DEC26 MONTHLY BILL.xlsx column-for-column."""
    ff = _parse_ff(getattr(case_obj, "field_form_data", None))
    bt = ff.get("billing_tracker") if isinstance(ff.get("billing_tracker"), dict) else {}
    inc = ff.get("income_status") if isinstance(ff.get("income_status"), dict) else {}
    inc_apps = inc.get("applicants") if isinstance(inc.get("applicants"), dict) else {}

    # 2. STATUS
    status_val = str(bt.get("bill_status") or "").strip() or _auto_status_label(getattr(case_obj, "status", None))

    # 3. REC DATE
    rec_date_raw = str(bt.get("rec_date") or "").strip() or getattr(case_obj, "created_at", None)
    rec_date_val = _excel_date_or_str(rec_date_raw) if for_excel else _fmt_date_str(rec_date_raw)

    # 4. BRANCH
    branch_val = str(getattr(case_obj, "branch", None) or "").strip()

    # 5. SIR / MA'AM
    sir_maam_val = str(ff.get("file_allotted_by") or ff.get("allotted_by") or "").strip()

    # 6. LOAN TYPE
    loan_type_val = str(getattr(case_obj, "loan_type", None) or "").strip()

    # 7. LOAN AMOUNT
    loan_amt_val = _format_loan_amount_lacs(getattr(case_obj, "loan_amount", None))

    # 8. NO. OF APP
    no_of_app = _count_applicants(case_obj, ff)

    # 9. DOCUMENTS
    docs_val = str(bt.get("documents_note") or "").strip() or _summarize_documents_checklist(ff)

    # 10-13. APPLICANT (NAME, MOBILE, HOME ADDRESS, OFFICE ADDRESS)
    app_name = str(getattr(case_obj, "applicant_name", None) or "").strip()
    app_phone = str(getattr(case_obj, "applicant_phone", None) or ff.get("contact_number") or "").strip()
    app_home = _clean_addr(getattr(case_obj, "target_address", None))
    off_main = ff.get("office_details") if isinstance(ff.get("office_details"), dict) else {}
    app_office = _clean_addr(getattr(case_obj, "office_address", None) or off_main.get("address"))
    a1_inc = inc_apps.get("1") if isinstance(inc_apps.get("1"), dict) else {}
    if not app_office:
        if a1_inc.get("has_income") and a1_inc.get("work_mode") == "WFH":
            app_office = "WORK FROM HOME"
        elif str(off_main.get("work_from_home") or "").strip().lower() == "yes":
            app_office = "WORK FROM HOME"
        elif a1_inc.get("office_address"):
            app_office = _clean_addr(a1_inc.get("office_address"))
        elif off_main.get("firm_name"):
            app_office = f"Company Name : {str(off_main.get('firm_name')).strip()}"

    # 14-17. CO-APPLICANT (NAME, MOBILE, HOME ADDRESS, OFFICE ADDRESS)
    co_names = []
    co_phones = []
    co_homes = []
    co_offices = []
    co_main_name = str(getattr(case_obj, "co_applicant_name", None) or ff.get("co_applicant_name") or "").strip()
    if co_main_name:
        co_names.append(co_main_name)
    co_main_phone = str(getattr(case_obj, "co_applicant_phone", None) or ff.get("co_applicant_contact") or "").strip()
    if co_main_phone:
        co_phones.append(co_main_phone)
    co_main_home = _clean_addr(getattr(case_obj, "co_applicant_address", None))
    if co_main_home:
        co_homes.append(co_main_home)
    elif co_main_name and app_home:
        co_homes.append(app_home)

    off_co = ff.get("office_details_co") if isinstance(ff.get("office_details_co"), dict) else {}
    co_main_off = _clean_addr(getattr(case_obj, "co_applicant_office_address", None) or off_co.get("address"))
    a2_inc = inc_apps.get("2") if isinstance(inc_apps.get("2"), dict) else {}
    if not co_main_off and co_main_name:
        if a2_inc.get("has_income") and a2_inc.get("work_mode") == "WFH":
            co_main_off = "WORK FROM HOME"
        elif a2_inc.get("has_income") is False:
            co_main_off = "Only Home Visit"
        elif a2_inc.get("office_address"):
            co_main_off = _clean_addr(a2_inc.get("office_address"))
        elif off_co.get("firm_name"):
            co_main_off = f"Company Name : {str(off_co.get('firm_name')).strip()}"
    if co_main_off:
        co_offices.append(co_main_off)

    # Append Applicants 3..8 neatly if present
    for slot_i in (3, 4, 5, 6, 7, 8):
        sn = str(getattr(case_obj, f"applicant_{slot_i}_name", None) or ff.get(f"applicant_{slot_i}_name") or "").strip()
        sp = str(getattr(case_obj, f"applicant_{slot_i}_phone", None) or ff.get(f"applicant_{slot_i}_phone") or "").strip()
        sa = _clean_addr(getattr(case_obj, f"applicant_{slot_i}_address", None))
        if sn:
            co_names.append(f"Co-App {slot_i - 1}: {sn}")
        if sp:
            co_phones.append(sp)
        if sa:
            co_homes.append(f"Co-App {slot_i - 1}: {sa}")

    co_name_val = " | ".join(co_names)
    co_phone_val = " / ".join(co_phones)
    co_home_val = " | ".join(co_homes)
    co_off_val = " | ".join(co_offices)

    # 18. FIELD STAFF
    field_staff_val = _short_agent_name(agent_name) or str(ff.get("verifier_agent_name") or ff.get("executive") or "").strip()

    # 19. Visit Aloted Date
    allotted_raw = str(bt.get("visit_allotted_date") or "").strip() or allotted_date_auto
    allotted_val = _excel_date_or_str(allotted_raw) if for_excel else _fmt_date_str(allotted_raw)

    # 20. VISIT DATE
    visit_raw = str(bt.get("visit_date") or "").strip() or visit_date_auto
    visit_val = _excel_date_or_str(visit_raw) if for_excel else _fmt_date_str(visit_raw)

    # 21. DATE OF SUBMISSION
    sub_raw = str(bt.get("date_of_submission") or "").strip() or submission_date_auto
    sub_val = _excel_date_or_str(sub_raw) if for_excel else _fmt_date_str(sub_raw)

    # 22-29. Billing & Tracker Columns
    billed_branch = str(bt.get("billed_branch") or "").strip()
    bill_amt = _parse_number_or_str(bt.get("bill_amt")) if for_excel else str(bt.get("bill_amt") or "").strip()
    conveyance = _parse_number_or_str(bt.get("conveyance")) if for_excel else str(bt.get("conveyance") or "").strip()
    print_status = str(bt.get("print_status") or "").strip()
    invoice_no = str(bt.get("invoice_no") or "").strip()
    dispatch = str(bt.get("dispatch") or "").strip()
    query_val = str(bt.get("query") or "").strip()
    draft_by = str(bt.get("draft_by") or ff.get("ca_dealing_clerk") or ff.get("dealing_clerk") or "").strip()

    return [
        sr_no,
        status_val,
        rec_date_val,
        branch_val,
        sir_maam_val,
        loan_type_val,
        loan_amt_val,
        no_of_app,
        docs_val,
        app_name,
        app_phone,
        app_home,
        app_office,
        co_name_val,
        co_phone_val,
        co_home_val,
        co_off_val,
        field_staff_val,
        allotted_val,
        visit_val,
        sub_val,
        billed_branch,
        bill_amt,
        conveyance,
        print_status,
        invoice_no,
        dispatch,
        query_val,
        draft_by,
    ]


def generate_monthly_bill_csv_bytes(rows: List[List[Any]]) -> bytes:
    """Return UTF-8 with BOM CSV bytes matching all 29 columns in exact DEC26 MONTHLY BILL order."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(MONTHLY_BILL_CSV_HEADERS)
    for row in rows:
        writer.writerow(["" if v is None else str(v) for v in row])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def generate_monthly_bill_xlsx_bytes(rows: List[List[Any]], sheet_title: str = "MONTHLY BILL") -> bytes:
    """
    Generate an Excel .xlsx workbook matching DEC26 MONTHLY BILL.xlsx column-for-column,
    including the exact 2-row merged header layout (J1:M1 = APPLICANT, N1:Q1 = CO APPLICANT,
    and A1:A2 .. AC1:AC2 vertical merges), borders, date formatting, status colors, and totals.
    """
    import openpyxl
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\\/*?:\[\]]", " ", sheet_title)[:31].strip() or "MONTHLY BILL"

    # Row 1 & Row 2 Headers (Exact match to DEC26 MONTHLY BILL.xlsx)
    row1_single_cols: List[Tuple[int, str]] = [
        (1, "SR NO."),
        (2, "STATUS"),
        (3, "REC DATE"),
        (4, "BRANCH"),
        (5, "SIR/ MA'AM"),
        (6, "LOAN TYPE"),
        (7, "LOAN AMOUNT"),
        (8, "NO. OF APP"),
        (9, "DOCUMENTS"),
        (18, "FIELD STAFF"),
        (19, "Visit Aloted Date"),
        (20, "VISIT DATE"),
        (21, "DATE OF SUBMISSION"),
        (22, "BILLED BRANCH"),
        (23, "BILL AMT"),
        (24, "CONVEYANCE"),
        (25, "PRINT STATUS"),
        (26, "INVOICE NO."),
        (27, "DISPATCH"),
        (28, "QUERY"),
        (29, "DRAFT BY"),
    ]
    for col_idx, title in row1_single_cols:
        ws.cell(1, col_idx, title)
        ws.merge_cells(start_row=1, start_column=col_idx, end_row=2, end_column=col_idx)

    # Group headers: APPLICANT (J1:M1) & CO APPLICANT (N1:Q1)
    ws.cell(1, 10, "APPLICANT")
    ws.merge_cells("J1:M1")
    for idx, sub in enumerate(["NAME", "MOBILE NUMBER", "HOME ADDRESS", "OFFICE ADDRESS"], start=10):
        ws.cell(2, idx, sub)

    ws.cell(1, 14, "CO APPLICANT")
    ws.merge_cells("N1:Q1")
    for idx, sub in enumerate(["NAME", "MOBILE NUMBER", "HOME ADDRESS", "OFFICE ADDRESS"], start=14):
        ws.cell(2, idx, sub)

    # Styling
    thin_side = Side(style="thin", color="94A3B8")
    med_side = Side(style="medium", color="1E3A8A")
    grid_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)
    hdr_border = Border(left=thin_side, right=thin_side, top=med_side, bottom=med_side)

    hdr_fill_main = PatternFill("solid", fgColor="1E3A8A")     # Deep Navy
    hdr_fill_app = PatternFill("solid", fgColor="1D4ED8")      # Royal Blue (APPLICANT)
    hdr_fill_co = PatternFill("solid", fgColor="4338CA")       # Indigo (CO APPLICANT)
    hdr_fill_sub = PatternFill("solid", fgColor="DBEAFE")      # Light Blue sub-headers
    hdr_font_white = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    hdr_font_dark = Font(name="Calibri", size=10, bold=True, color="0F172A")
    data_font = Font(name="Calibri", size=10, bold=False, color="0F172A")
    bold_font = Font(name="Calibri", size=10, bold=True, color="0F172A")

    fill_done = PatternFill("solid", fgColor="DCFCE7")
    fill_cancel = PatternFill("solid", fgColor="FEE2E2")
    fill_pending = PatternFill("solid", fgColor="FEF9C3")
    fill_total = PatternFill("solid", fgColor="E2E8F0")

    align_center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    align_left = Alignment(horizontal="left", vertical="top", wrap_text=True)
    align_num = Alignment(horizontal="right", vertical="center")

    ws.row_dimensions[1].height = 30
    ws.row_dimensions[2].height = 24

    for r in (1, 2):
        for c in range(1, 30):
            cell = ws.cell(r, c)
            cell.border = hdr_border
            cell.alignment = align_center
            if r == 1 and 10 <= c <= 13:
                cell.fill = hdr_fill_app
                cell.font = hdr_font_white
            elif r == 1 and 14 <= c <= 17:
                cell.fill = hdr_fill_co
                cell.font = hdr_font_white
            elif r == 2 and 10 <= c <= 17:
                cell.fill = hdr_fill_sub
                cell.font = hdr_font_dark
            else:
                cell.fill = hdr_fill_main
                cell.font = hdr_font_white

    # Write Data Rows starting at Row 3
    date_cols = {3, 19, 20, 21}
    center_cols = {1, 2, 3, 7, 8, 18, 19, 20, 21, 25}
    num_cols = {23, 24}

    for r_offset, row_vals in enumerate(rows):
        r_idx = 3 + r_offset
        status_upper = str(row_vals[1] or "").strip().upper()
        for c_idx, val in enumerate(row_vals, start=1):
            cell = ws.cell(r_idx, c_idx, val)
            cell.font = bold_font if c_idx in (1, 2) else data_font
            cell.border = grid_border
            if c_idx in date_cols and isinstance(val, (date, datetime)):
                cell.number_format = "dd-mm-yyyy"
                cell.alignment = align_center
            elif c_idx in num_cols and isinstance(val, (int, float)):
                cell.number_format = "#,##0"
                cell.alignment = align_num
            elif c_idx in center_cols:
                cell.alignment = align_center
            else:
                cell.alignment = align_left

            if c_idx == 2:
                if "DONE" in status_upper:
                    cell.fill = fill_done
                elif "CANCEL" in status_upper:
                    cell.fill = fill_cancel
                elif "PENDING" in status_upper:
                    cell.fill = fill_pending

    # Summary Total Row at bottom when rows exist
    if rows:
        tot_r = 3 + len(rows)
        last_data_r = 2 + len(rows)
        ws.row_dimensions[tot_r].height = 22
        for c in range(1, 30):
            cell = ws.cell(tot_r, c)
            cell.fill = fill_total
            cell.font = bold_font
            cell.border = hdr_border
            cell.alignment = align_center
        ws.cell(tot_r, 1, "TOTAL")
        ws.cell(tot_r, 2, f"{len(rows)} Cases")
        ws.cell(tot_r, 23, f"=SUM(W3:W{last_data_r})").number_format = "#,##0"
        ws.cell(tot_r, 23).alignment = align_num
        ws.cell(tot_r, 24, f"=SUM(X3:X{last_data_r})").number_format = "#,##0"
        ws.cell(tot_r, 24).alignment = align_num

    # Column widths + Freeze Panes + AutoFilter
    for c_idx, width in EXCEL_COL_WIDTHS.items():
        ws.column_dimensions[get_column_letter(c_idx)].width = width
    ws.freeze_panes = "A3"
    ws.auto_filter.ref = f"A2:AC{max(2, 2 + len(rows))}"

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
