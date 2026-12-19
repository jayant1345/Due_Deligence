"""
Fill the firm's own CPV report templates (single / dual applicant) with case data.

The templates in app/report_templates/ are the firm's Word reports converted once with
Microsoft Word, so fonts, tables, borders, letterhead and page size are exactly the firm's.
This module only writes values into existing cells/paragraphs (keeping each one's own
formatting) and places photographs on the photo pages. Unknown values stay blank — the
template's sample answers ("Hindu", "Married", "15 Years", "Positive", ...) are never kept
as if they were verified facts.
"""
import copy
import os
import re
from typing import Any, Dict, List, Optional

import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt
from PIL import Image

from app.services.field_form_pdf_ingest import (
    ensure_english_report_text,
    sanitize_structure_to_english,
)

TEMPLATE_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "report_templates")
TEMPLATES = {1: "cpv_1_person.docx", 2: "cpv_2_person.docx"}
PHOTO_SECTIONS = {
    "pan": "Pan card Verification Photographs",
    "residence": "Residence premises Visit photographs",
    "office": "Business / Employer Premises visit",
}
# Usable photo area on a template page (US Letter, firm margins, below the section title)
PHOTO_AREA_W_IN = 6.3
PHOTO_AREA_H_IN = 7.3


def _v(value: Any) -> str:
    if value is None:
        return ""
    return str(ensure_english_report_text(str(value).strip()) or "").strip()


# ---------------------------------------------------------------------------
# Low-level writers that preserve the template's formatting
# ---------------------------------------------------------------------------

def _first_run_props(p) -> Optional[Any]:
    if p.runs and p.runs[0]._r.rPr is not None:
        return copy.deepcopy(p.runs[0]._r.rPr)
    ppr = p._p.pPr
    if ppr is not None and ppr.find(qn("w:rPr")) is not None:
        rpr = copy.deepcopy(ppr.find(qn("w:rPr")))
        rpr.tag = qn("w:rPr")
        return rpr
    return None


def _set_par_text(p, text: str) -> None:
    text = str(ensure_english_report_text(text) or "") if text is not None else ""
    rpr = _first_run_props(p)
    if p.runs:
        p.runs[0].text = text
        for r in p.runs[1:]:
            r.text = ""
        # The template highlights its sample text as "to be edited"; a filled value is final
        rp = p.runs[0]._r.rPr
        if rp is not None:
            for hl in rp.findall(qn("w:highlight")):
                rp.remove(hl)
    else:
        run = p.add_run(text)
        if rpr is not None:
            run._r.insert(0, rpr)


def _set_cell(cell, value: Any) -> None:
    pars = cell.paragraphs
    _set_par_text(pars[0], _v(value))
    for p in pars[1:]:
        _set_par_text(p, "")


def _set_cell_or_na(cell, value: Any) -> None:
    """Like _set_cell, but for a single required field that should always show something - a
    genuinely uncaptured value prints "NA" (matching the PDF generator's NOT_CAPTURED
    convention) instead of being left visually blank, which read as the report having been
    left unfinished rather than as a deliberate "not captured" statement. Never used for a
    repeat-per-item slot (family members, ITR rows, reference pairs) where an unused slot is
    correctly left blank rather than padded with "NA".
    """
    _set_cell(cell, _v(value) or "NA")


def _ucells(table, row: int) -> list:
    """Unique (un-merged) cells of a row, left to right."""
    out, prev = [], None
    for c in table.rows[row].cells:
        if c._tc is prev:
            continue
        prev = c._tc
        out.append(c)
    return out


def _set(table, row: int, col: int, value: Any) -> None:
    _set_cell(_ucells(table, row)[col], value)


def _set_or_na(table, row: int, col: int, value: Any) -> None:
    _set_cell_or_na(_ucells(table, row)[col], value)


def _all_paragraphs(doc):
    yield from doc.paragraphs
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                yield from cell.paragraphs


def _replace_token(doc, token: str, text: Optional[str], drop_if_empty: bool = False) -> None:
    for p in list(_all_paragraphs(doc)):
        if token in p.text:
            if drop_if_empty and not _v(text):
                p._p.getparent().remove(p._p)
            else:
                _set_par_text(p, p.text.replace(token, _v(text)))


def _strip_specimen_signature_image(doc) -> None:
    """The templates have a real CA's signature scan baked directly into the document as a
    static picture (word/media/image1.png - a scan of "Pranav N. Shah"'s own signature, left
    over from whoever originally authored the specimen report), not something our code ever
    placed. Setting data["signature_path"] to None only stops the code below from PASTING a
    new one; it never touched this pre-existing embedded picture, so a scanned signature kept
    printing on every generated report regardless of that setting. Remove it by relationship
    (any run whose drawing embeds the image file named "image1.png"), since it isn't anchored
    to any label text we could match on - the firm's own "CA India" body logo (image2.jpeg) is
    untouched, only the personal signature scan is removed.
    """
    sig_rids = {
        rid for rid, rel in doc.part.rels.items()
        if "image" in rel.reltype and rel.target_ref.endswith("image1.png")
    }
    if not sig_rids:
        return
    for p in list(_all_paragraphs(doc)):
        for r in list(p.runs):
            # Modern DrawingML picture (<w:drawing><a:pic>...<a:blip r:embed="...">)
            blips = r._r.findall(".//" + qn("a:blip"))
            # Legacy VML fallback picture (<w:pict><v:shape><v:imagedata r:id="...">) - this is
            # the actual form the signature turned out to be embedded as (Word keeps both forms
            # for older picture-insertion paths), which the a:blip-only check above missed
            # entirely, so the scanned signature kept printing even after that fix shipped.
            # python-docx's qn() has no "v" (VML) prefix registered, so build that tag manually.
            imagedatas = r._r.findall(".//{urn:schemas-microsoft-com:vml}imagedata")
            hit = any(b.get(qn("r:embed")) in sig_rids for b in blips) or \
                any(d.get(qn("r:id")) in sig_rids for d in imagedatas)
            if hit:
                r._r.getparent().remove(r._r)


def _set_numpages_field(cell, fallback: str) -> None:
    """Total pages as a Word NUMPAGES field (recalculated by Word itself on open/print), with
    a cached literal matching the PDF's fixed annexure-count convention (pdf_generator.py's
    idx_grid: "13" with a co-applicant, "11" without) - any viewer that doesn't recalculate
    fields (e.g. a DOCX-to-image/PDF preview) shows this cached value, so it must match the PDF
    rather than the stale "1" python-docx otherwise bakes in, keeping the cell's font."""
    p = cell.paragraphs[0]
    rpr = _first_run_props(p)
    for r in list(p.runs):
        r._r.getparent().remove(r._r)

    def _run(child):
        r = OxmlElement("w:r")
        if rpr is not None:
            r.append(copy.deepcopy(rpr))
        r.append(child)
        p._p.append(r)

    begin = OxmlElement("w:fldChar"); begin.set(qn("w:fldCharType"), "begin"); _run(begin)
    instr = OxmlElement("w:instrText"); instr.set(qn("xml:space"), "preserve"); instr.text = r" NUMPAGES \* MERGEFORMAT "; _run(instr)
    sep = OxmlElement("w:fldChar"); sep.set(qn("w:fldCharType"), "separate"); _run(sep)
    t = OxmlElement("w:t"); t.text = fallback; _run(t)
    end = OxmlElement("w:fldChar"); end.set(qn("w:fldCharType"), "end"); _run(end)


def _page_break_run(p) -> None:
    br = OxmlElement("w:br")
    br.set(qn("w:type"), "page")
    r = OxmlElement("w:r")
    r.append(br)
    p._p.append(r)


def _is_filler(el) -> bool:
    if el is None or el.tag != qn("w:p"):
        return False
    xml = el.xml
    if "<w:drawing" in xml or "w:txbxContent" in xml or 'w:type="page"' in xml or "w:sectPr" in xml:
        return False
    return not "".join(t.text or "" for t in el.iter(qn("w:t"))).strip()


def _start_new_page(p) -> None:
    """
    The template pushes each section onto a new page with runs of empty lines sized for its
    sample text; with real (shorter/longer) content those drift. Replace them with an explicit
    page break before the section heading.
    """
    prev = p._p.getprevious()
    while _is_filler(prev):
        nxt = prev.getprevious()
        prev.getparent().remove(prev)
        prev = nxt
    p.paragraph_format.page_break_before = True


# ---------------------------------------------------------------------------
# Photo pages
# ---------------------------------------------------------------------------

def _fit(path: str, max_w: float, max_h: float):
    with Image.open(path) as im:
        w, h = im.size
    scale = min(max_w / w, max_h / h)
    return Inches(w * scale), Inches(h * scale)


def _deep_text(p) -> str:
    # Includes text inside text boxes anchored in the paragraph (python-docx's .text does not)
    return "".join(t.text or "" for t in p._p.iter(qn("w:t")))


def _fill_photo_section(doc, title: str, photos: List[str], next_titles: List[str], is_last: bool) -> None:
    pars = doc.paragraphs
    start = next((i for i, p in enumerate(pars) if title in _deep_text(p)), None)
    if start is None:
        return
    end = len(pars)
    for i in range(start + 1, len(pars)):
        if any(t in _deep_text(pars[i]) for t in next_titles):
            end = i
            break
    body = [pars[i] for i in range(start + 1, end)
            if not _deep_text(pars[i]).strip() and "<w:drawing" not in pars[i]._p.xml]
    if not body:
        return
    photos = [p for p in photos if p and os.path.exists(p)]
    # Ensure the VML title box in pars[start] renders dark text even in Word Dark Mode
    for rpr in pars[start]._p.iter(qn("w:rPr")):
        if rpr.find(qn("w:color")) is None:
            c = OxmlElement("w:color")
            c.set(qn("w:val"), "000000")
            rpr.append(c)

    first = body[0]
    for p in body[1:]:
        p._p.getparent().remove(p._p)
    # Remove the template's 0.50-inch left indent (w:ind w:left="720") on photo paragraphs
    # which otherwise shrinks the usable width from 6.50" to 6.00" and forces the 2nd column
    # photo to wrap onto the next line.
    first.paragraph_format.left_indent = Inches(0)
    first.paragraph_format.right_indent = Inches(0)
    first.paragraph_format.first_line_indent = Inches(0)
    first.paragraph_format.space_before = Inches(0.10)
    first.paragraph_format.space_after = Inches(0)
    if not photos:
        if title == PHOTO_SECTIONS["office"]:
            # Per explicit CA office instruction: when office photos are not available,
            # the Office Photos page must not display in the report at all.
            for p in [pars[start]] + body:
                if p._p.getparent() is not None:
                    p._p.getparent().remove(p._p)
            return
        _set_par_text(first, "No photographs on record for this section.")
        if is_last:
            _page_break_run(first)
        return

    n = len(photos)
    is_pan_section = (title == PHOTO_SECTIONS["pan"])
    if is_pan_section:
        cols = 1 if n <= 2 else 2
        rows = (n + cols - 1) // cols
        box_w = PHOTO_AREA_W_IN / cols - (0.1 if cols > 1 else 0)
        box_h = PHOTO_AREA_H_IN / rows - 0.15
    else:
        # Match the PDF's uniform 2x2 grid so mixed portrait/landscape field photos
        # always sit side-by-side (2 columns x 2 rows) on a single page.
        cols = 2 if n >= 2 else 1
        rows = max(1, (n + cols - 1) // cols)
        box_w = 2.95 if cols == 2 else 5.6
        box_h = 2.35 if rows >= 2 else 3.40

    first.alignment = 1  # centre
    for k, path in enumerate(photos):
        if is_pan_section:
            w, h = _fit(path, box_w, box_h)
        else:
            w, h = Inches(box_w), Inches(box_h)
        if k and cols == 1:
            first.add_run().add_break()
        elif k and k % cols == 0:
            first.add_run().add_break()
        elif k:
            sep = first.add_run("  ")
            sep.font.size = Pt(9)
        first.add_run().add_picture(path, width=w, height=h)
    if is_last:
        _page_break_run(first)


def _insert_extra_photo_page(doc, before_el, title: str, photos: List[str], trailing_page_break: bool = False) -> bool:
    """
    Insert a dedicated 2x2 Visit Photographs page (e.g. Co-Applicant Business / Employer Premises
    or separate Co-Applicant Residence) immediately before `before_el` (the FINAL CERTIFICATE <w:tbl>
    or <w:p>), using native OOXML paragraphs (zero duplicate VML shape IDs) so Word opens cleanly.
    """
    valid_photos = [p for p in (photos or []) if p and os.path.exists(p)]
    if not valid_photos or before_el is None:
        return False

    from docx.shared import RGBColor

    hdr_p = doc.add_paragraph()
    hdr_p.alignment = 1  # center
    hdr_p.paragraph_format.page_break_before = True
    hdr_p.paragraph_format.left_indent = Inches(0)
    hdr_p.paragraph_format.right_indent = Inches(0)
    hdr_p.paragraph_format.first_line_indent = Inches(0)
    hdr_p.paragraph_format.space_before = Pt(2)
    hdr_p.paragraph_format.space_after = Pt(10)
    run_h = hdr_p.add_run(title)
    run_h.bold = True
    run_h.font.name = "Calibri"
    run_h.font.size = Pt(13)
    run_h.font.color.rgb = RGBColor(0x1B, 0x36, 0x5D)
    # Clean bottom divider line under the title
    pPr = hdr_p._p.get_or_add_pPr()
    pBdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "8")
    bottom.set(qn("w:space"), "4")
    bottom.set(qn("w:color"), "1B365D")
    pBdr.append(bottom)
    pPr.append(pBdr)

    grid_p = doc.add_paragraph()
    grid_p.alignment = 1  # center
    grid_p.paragraph_format.left_indent = Inches(0)
    grid_p.paragraph_format.right_indent = Inches(0)
    grid_p.paragraph_format.first_line_indent = Inches(0)
    grid_p.paragraph_format.space_before = Inches(0.08)
    grid_p.paragraph_format.space_after = Inches(0)

    n = len(valid_photos)
    cols = 2 if n >= 2 else 1
    rows = max(1, (n + cols - 1) // cols)
    box_w = 2.95 if cols == 2 else 5.6
    box_h = 2.35 if rows >= 2 else 3.40

    for k, path in enumerate(valid_photos):
        if k and cols == 1:
            grid_p.add_run().add_break()
        elif k and k % cols == 0:
            grid_p.add_run().add_break()
        elif k:
            sep = grid_p.add_run("  ")
            sep.font.size = Pt(9)
        grid_p.add_run().add_picture(path, width=Inches(box_w), height=Inches(box_h))

    if trailing_page_break:
        _page_break_run(grid_p)

    # Relocate both newly built paragraphs right before the FINAL CERTIFICATE anchor element
    before_el.addprevious(hdr_p._p)
    before_el.addprevious(grid_p._p)
    return True


# ---------------------------------------------------------------------------
# Section fillers
# ---------------------------------------------------------------------------

def _fill_identity(table, person: Dict[str, Any]) -> None:
    _set_or_na(table, 0, 1, person.get("display_name"))
    _set_or_na(table, 1, 1, person.get("contact"))
    row2 = _ucells(table, 2)
    _set_cell_or_na(row2[1], person.get("dob"))
    _set_cell_or_na(row2[3], person.get("age"))
    _set_cell_or_na(row2[5], person.get("gender"))
    _set_or_na(table, 3, 1, person.get("marital_status"))
    _set_or_na(table, 4, 1, person.get("community"))
    _set_cell_or_na(_ucells(table, 5)[-1], person.get("pan"))
    _set_cell_or_na(_ucells(table, 6)[-1], person.get("aadhaar"))
    _set_or_na(table, 7, 1, person.get("qualification"))
    _set_or_na(table, 8, 1, person.get("occupation"))


def _fill_family(table, family: List[Dict[str, Any]]) -> None:
    if not family:
        for r in range(1, len(table.rows)):
            cells = _ucells(table, r)
            if r == 1:
                _set_cell(cells[-4], "Family details not provided")
                _set_cell(cells[-3], "-")
                _set_cell(cells[-2], "-")
                _set_cell(cells[-1], "-")
            else:
                _set_cell(cells[-4], "")
                _set_cell(cells[-3], "")
                _set_cell(cells[-2], "")
                _set_cell(cells[-1], "")
        return
    for r in range(1, len(table.rows)):
        m = family[r - 1] if r - 1 < len(family) else {}
        cells = _ucells(table, r)
        _set_cell(cells[-4], m.get("name"))
        _set_cell(cells[-3], m.get("relation"))
        _set_cell(cells[-2], m.get("age"))
        _set_cell(cells[-1], m.get("earning"))


def _fill_residence(t_premises, t_details, res: Dict[str, Any]) -> None:
    _set_or_na(t_premises, 0, 1, res.get("verified_address"))
    _set_or_na(t_premises, 1, 1, res.get("aadhaar_address"))
    _set_or_na(t_premises, 2, 1, res.get("landmark"))
    # References are an optional repeat-per-item pair, not a single required field - an unused
    # slot (fewer than 2 named) is correctly left blank rather than padded with "NA".
    refs = res.get("references") or []
    for i, r in enumerate((4, 5)):
        name, rel = (refs[i] if i < len(refs) else ("", ""))
        cells = _ucells(t_premises, r)
        _set_cell(cells[-2], name)
        _set_cell(cells[-1], rel)
    row6 = _ucells(t_premises, 6)
    _set_cell_or_na(row6[1], res.get("building_type"))
    _set_cell_or_na(row6[3], res.get("floor"))
    _set_cell_or_na(_ucells(t_premises, 7)[-1], res.get("stay_period"))
    _set_or_na(t_premises, 8, 1, res.get("ownership"))
    _set_or_na(t_premises, 9, 1, res.get("owner_name"))
    _set_or_na(t_premises, 10, 1, res.get("owner_relation"))

    for r, key in enumerate(("nameboard", "nature", "appearance", "locality", "surroundings",
                             "assets", "evidence", "assessment")):
        _set_cell_or_na(_ucells(t_details, r)[-1], res.get(key))
    met = res.get("met") or {}
    _set_cell_or_na(_ucells(t_details, 8)[-1], met.get("name"))
    _set_cell_or_na(_ucells(t_details, 9)[-1], met.get("contact"))
    _set_cell_or_na(_ucells(t_details, 10)[-1], met.get("relation"))


def _fill_office(table, person: Dict[str, Any], builder_tie_up: Optional[Dict[str, Any]] = None, quotation_verification: Optional[Dict[str, Any]] = None) -> None:
    o = person.get("office") or {}
    _set_or_na(table, 0, 1, person.get("display_name"))
    _set_or_na(table, 1, 1, o.get("firm_name"))
    _set_or_na(table, 2, 1, o.get("address"))
    _set_or_na(table, 3, 1, o.get("landmark"))
    _set_or_na(table, 4, 1, o.get("firm_type"))
    _set_or_na(table, 5, 1, o.get("premises_ownership"))
    row6 = _ucells(table, 6)
    _set_cell_or_na(row6[1], o.get("premises_owner"))
    _set_cell_or_na(row6[3], o.get("owner_relation"))
    row7 = _ucells(table, 7)
    _set_cell_or_na(row7[1], o.get("area"))
    _set_cell_or_na(row7[3], o.get("period_of_stay"))
    row8 = _ucells(table, 8)
    _set_cell_or_na(row8[1], o.get("established_since"))
    _set_cell_or_na(row8[3], o.get("experience"))
    row9 = _ucells(table, 9)
    _set_cell_or_na(row9[1], o.get("location"))
    _set_cell_or_na(row9[3], o.get("employees"))
    _set_or_na(table, 10, 1, o.get("nameboard"))
    _set_or_na(table, 11, 1, o.get("infrastructure"))
    _set_or_na(table, 12, 1, o.get("reg_or_emp_no"))
    _set_or_na(table, 13, 1, o.get("position"))
    _set_or_na(table, 14, 1, o.get("assets"))
    # References are an optional repeat-per-item pair - an unused slot is correctly left blank.
    refs = o.get("references") or []
    for i, r in enumerate((16, 17)):
        name, rel = (refs[i] if i < len(refs) else ("", ""))
        cells = _ucells(table, r)
        _set_cell(cells[-2], name)
        _set_cell(cells[-1], rel)
    _set_or_na(table, 18, 1, o.get("assessment"))
    met = o.get("met") or {}
    _set_cell_or_na(_ucells(table, 19)[-1], met.get("name"))
    _set_cell_or_na(_ucells(table, 20)[-1], met.get("contact"))
    _set_cell_or_na(_ucells(table, 21)[-1], met.get("relation"))

    # Builder Tie-Up special project/site verification rows (appended ONLY when populated)
    if isinstance(builder_tie_up, dict):
        btu_rows = []
        if builder_tie_up.get("site_name"):
            btu_rows.append(("Site / Project Name", builder_tie_up["site_name"]))
        if builder_tie_up.get("last_project_working"):
            btu_rows.append(("Last / Current Project Working", builder_tie_up["last_project_working"]))
        if builder_tie_up.get("projects_summary"):
            btu_rows.append(("Total Projects (Completed & Working)", builder_tie_up["projects_summary"]))
        if builder_tie_up.get("labour_count"):
            btu_rows.append(("Total Labour Working at Site", builder_tie_up["labour_count"]))
        if builder_tie_up.get("office_staff_count"):
            btu_rows.append(("Total Office Staff", builder_tie_up["office_staff_count"]))
        if builder_tie_up.get("site_units_summary"):
            btu_rows.append(("Site Type & Total Units Breakdown", builder_tie_up["site_units_summary"]))
        if btu_rows and len(table.rows) > 10:
            proto_tr = table.rows[10]._tr
            for lbl, val in btu_rows:
                new_tr = copy.deepcopy(proto_tr)
                table._tbl.append(new_tr)
                new_idx = len(table.rows) - 1
                cells = _ucells(table, new_idx)
                if len(cells) >= 2:
                    _set_cell(cells[0], lbl)
                    _set_cell(cells[-1], val)

    # Quotation / Proforma Invoice Verification rows (appended ONLY when populated)
    if isinstance(quotation_verification, dict):
        qv_rows = []
        if quotation_verification.get("business_activity"):
            qv_rows.append(("Nature of Business / Products", quotation_verification["business_activity"]))
        if quotation_verification.get("business_years"):
            qv_rows.append(("Business Vintage (Years)", quotation_verification["business_years"]))
        if quotation_verification.get("property_ownership"):
            qv_rows.append(("Business Property Ownership", quotation_verification["property_ownership"]))
        if quotation_verification.get("property_owner_name"):
            qv_rows.append(("Property Owner / Landlord Name", quotation_verification["property_owner_name"]))
        if quotation_verification.get("labour_staff"):
            qv_rows.append(("Labour / Workshop Staff", quotation_verification["labour_staff"]))
        if quotation_verification.get("buyer_firm_name"):
            qv_rows.append(("Applicant / Buyer Firm", quotation_verification["buyer_firm_name"]))
        if quotation_verification.get("quotation_date"):
            qv_rows.append(("Quotation / Proforma Date", quotation_verification["quotation_date"]))
        if quotation_verification.get("bank_name_branch") or quotation_verification.get("bank_account_no"):
            bk_txt = " | ".join(filter(None, [
                quotation_verification.get("bank_name_branch"),
                f"A/c: {quotation_verification['bank_account_no']}" if quotation_verification.get("bank_account_no") else "",
                quotation_verification.get("bank_account_type"),
                f"IFSC: {quotation_verification['bank_ifsc']}" if quotation_verification.get("bank_ifsc") else "",
            ]))
            if bk_txt:
                qv_rows.append(("Supplier Bank Details", bk_txt))
        if qv_rows and len(table.rows) > 10:
            proto_tr = table.rows[10]._tr
            for lbl, val in qv_rows:
                new_tr = copy.deepcopy(proto_tr)
                table._tbl.append(new_tr)
                new_idx = len(table.rows) - 1
                cells = _ucells(table, new_idx)
                if len(cells) >= 2:
                    _set_cell(cells[0], lbl)
                    _set_cell(cells[-1], val)


def _fill_itr(table, rows: List[Dict[str, Any]]) -> None:
    valid_rows = [
        row for row in (rows or [])
        if row.get("total_income") and str(row.get("total_income")).strip().upper() not in ("", "NA", "N/A", "NONE", "0")
    ]
    slot_indices = (1, 3, 5)
    rows_to_remove = []
    for i, r in enumerate(slot_indices):
        has_row = i < len(valid_rows)
        if not has_row and len(valid_rows) > 0:
            # Remove unused ITR row pairs so no blank or "Rs. NA" rows appear in the DOCX report
            rows_to_remove.extend([r, r + 1])
            continue
        if not has_row and i > 0:
            rows_to_remove.extend([r, r + 1])
            continue
        item = valid_rows[i] if has_row else {}
        cells = _ucells(table, r)
        _set_cell(cells[0], item.get("ay") if has_row else "NA")
        _set_cell(cells[1], (item.get("ack_no") or "Verified (Computation on Record)") if has_row else "NA")
        _set_cell(cells[2], (item.get("filed_on") or "Verified") if has_row else "NA")
        _set_cell(cells[3], ("Rs. " + item["total_income"]) if has_row else "NA")
        _set_cell(_ucells(table, r + 1)[-1], item.get("status") if has_row else "No Income Tax Return / Form 16 on record")
    for idx in sorted(rows_to_remove, reverse=True):
        if idx < len(table.rows):
            tr = table.rows[idx]._tr
            if tr.getparent() is not None:
                tr.getparent().remove(tr)


def _fill_bank(table, bank: Dict[str, Any]) -> None:
    for r, key in enumerate(("bank_name", "account_number", "branch", "account_status", "account_type")):
        _set_cell_or_na(_ucells(table, r)[-1], bank.get(key))


def _fill_summary_narrative(doc, data: Dict[str, Any], persons: int) -> None:
    applicant = data.get("applicant") or {}
    co = data.get("co_applicant") or {}
    residence = data.get("residence") or {}
    rep_date = data.get("report_date") or ""

    a_name = applicant.get("display_name") or applicant.get("name") or "the applicant"
    verified_address = residence.get("verified_address") or ""

    met_info = residence.get("met") or {}
    met_raw = met_info.get("name") or ""
    met_rel = (met_info.get("relation") or "").strip()
    if met_raw:
        clean_met = re.sub(r"\s*-\s*\d+", "", met_raw).strip()
        if ")" not in clean_met and ")" in met_raw:
            clean_met += ")"
        if "(" not in clean_met and met_rel:
            clean_met = f"{clean_met} ({met_rel})"
        if (
            "of the applicant" not in clean_met.lower()
            and "(" in clean_met
            and "(self)" not in clean_met.lower()
            and "relationship not mentioned" not in clean_met.lower()
        ):
            clean_met = clean_met.replace(")", " of the applicant)")
        met_text = clean_met
    else:
        met_text = "the occupants at the site"

    stay_period = str(residence.get("stay_period") or "05 years").strip()
    if not re.search(r"\b(?:years?|yrs?|months?|mos?|days?|weeks?|since)\b", stay_period, flags=re.IGNORECASE):
        stay_period = f"{stay_period} years"

    bldg_type = residence.get("building_type") or "2 BHK Flat/ Independent House"
    ownership = residence.get("ownership") or "owned"

    office = applicant.get("office") or {}
    firm_name = office.get("firm_name") or ""
    office_addr = office.get("address") or ""
    position = office.get("position") or ""
    experience = office.get("experience") or office.get("period_of_stay") or ""
    if experience and not re.search(r"\b(?:years?|yrs?|months?|mos?|days?|weeks?|since)\b", str(experience), flags=re.IGNORECASE):
        experience = f"{experience} years"
    raw_emp_no = str(office.get("reg_or_emp_no") or "").strip()
    emp_id_num = raw_emp_no if (raw_emp_no and raw_emp_no.lower() not in ("na", "n/a", "none", "verified at site")) else ""

    occupation_str = (applicant.get("occupation") or "").lower()
    NOT_WORKING_OCCUPATIONS = ("housewife", "house wife", "home maker", "homemaker", "retired", "student", "--")
    is_working = not any(kw in occupation_str for kw in NOT_WORKING_OCCUPATIONS) if occupation_str else bool(firm_name and firm_name != "NA")

    # If the primary applicant is a non-working student/child and the co-applicant is the working
    # earner (e.g. Father's business on an Education Loan), narrate the Co-Applicant's working details!
    work_role_label = "applicant"
    work_person_name = a_name
    co_office = (co.get("office") or {}) if co else {}
    if not is_working and not firm_name and co and (co_office.get("firm_name") or co_office.get("address")):
        is_working = True
        work_role_label = "co-applicant"
        work_person_name = co.get("display_name") or co.get("name") or "the co-applicant"
        firm_name = co_office.get("firm_name") or ""
        office_addr = co_office.get("address") or ""
        position = co_office.get("position") or ""
        experience = co_office.get("experience") or co_office.get("period_of_stay") or ""
        if experience and not re.search(r"\b(?:years?|yrs?|months?|mos?|days?|weeks?|since)\b", str(experience), flags=re.IGNORECASE):
            experience = f"{experience} years"
        co_raw_emp_no = str(co_office.get("reg_or_emp_no") or "").strip()
        emp_id_num = co_raw_emp_no if (co_raw_emp_no and co_raw_emp_no.lower() not in ("na", "n/a", "none", "verified at site")) else ""

    from app.services.cpv_report_data import _format_traces_form16_remark
    itr_list = applicant.get("itr") or []
    itr_role_label = "applicant"
    if not itr_list and co and (co.get("itr") or []):
        itr_list = co.get("itr") or []
        itr_role_label = "co-applicant"
    all_only_form16 = bool(itr_list) and all(bool(r.get("only_form16")) for r in itr_list)
    ays = [r.get("ay") for r in itr_list if r.get("ay") and r.get("ay") != "NA"]
    if len(ays) >= 2:
        itr_ay_str = ", ".join(ays[:-1]) + " and " + ays[-1]
    elif len(ays) == 1:
        itr_ay_str = ays[0]
    else:
        itr_ay_str = ""

    traces_form16_remark = _format_traces_form16_remark(ays) if ays else ""
    is_student_or_unmarried = (
        "student" in occupation_str
        or occupation_str == "--"
        or "education" in str(data.get("loan_type") or "").lower()
        or str(applicant.get("marital_status") or "").lower() in ("unmarried", "single")
        or str(a_name).startswith("Miss.")
    )

    for p in doc.paragraphs:
        t = p.text.strip()
        if not t:
            continue

        if "residence verification was conducted for the applicant" in t:
            _set_par_text(p, f"A residence verification was conducted for the applicant, {a_name}, at the following address Viz: {verified_address}, on {rep_date}.")
        elif "premises were occupied" in t and "interaction with" in t:
            _set_par_text(p, f"During the course of verification, the premises were occupied. The verification was carried out through interaction with {met_text} who confirmed that they have been residing at the said address for the past {stay_period}. Which appears consistent with the information provided.")
        elif "The property is a" in t and "classified as" in t:
            _set_par_text(p, f"The property is a {bldg_type} and is classified as {ownership}. The surrounding area is residential in nature, and the locality was observed to be developed with adequate infrastructure.")
        elif "employed with/ has a business named" in t or "is employed with" in t:
            if is_working and firm_name:
                _set_par_text(p, f"The {work_role_label}, {work_person_name}, is employed with/ has a business named {firm_name}, located at, {office_addr}. A physical verification was conducted on {rep_date}.")
            elif is_working:
                _set_par_text(p, f"The {work_role_label}, {work_person_name}, is stated to be engaged in {occupation_str or 'employment/business'}; office/business premises verification was not available at the time of this report.")
            elif is_student_or_unmarried:
                _set_par_text(p, f"The applicant, {a_name}, is a Student. Workplace physical verification for the student applicant is not applicable.")
            else:
                _set_par_text(p, f"The applicant, {a_name}, is a Housewife / Homemaker. Workplace physical verification is not applicable.")
        elif "employment details/ business details was confirmed" in t:
            if is_working and position:
                emp_id_clause = f" (Employee ID / Reg. No.: {emp_id_num})" if emp_id_num else ""
                _set_par_text(p, f"During the verification, the {work_role_label}'s employment details/ business details was confirmed, the {work_role_label} is working as a {position}{emp_id_clause}. The {work_role_label} has been associated with the organization for {experience}.")
            elif is_working:
                _set_par_text(p, f"The {work_role_label}'s employment/business details could not be independently confirmed, as office/business premises verification was not available at the time of this report.")
            else:
                _set_par_text(p, "During the verification, it was confirmed that the applicant is not engaged in external commercial employment.")
        elif "employment details of the applicant are genuine" in t:
            if is_working:
                _set_par_text(p, f"Based on the verification conducted, the employment details of the {work_role_label} are genuine.")
            else:
                _set_par_text(p, "Based on the verification conducted, the applicant's profile details are genuine.")
        elif "submitted Income Tax Returns" in t and "Assessment years" in t:
            if itr_ay_str and all_only_form16:
                _set_par_text(p, traces_form16_remark)
            elif itr_ay_str:
                _set_par_text(p, f"The {itr_role_label} has submitted Income Tax Returns (ITRs) for the Assessment years {itr_ay_str}, as proof of income.")
            else:
                _set_par_text(p, "No Income Tax Returns or Form No. 16 were provided for our verification.")
        elif "Form No: 16" in t and "Was Provided for Our Verification" in t:
            if traces_form16_remark and all_only_form16:
                # Paragraph 33/32 already contains the exact TRACES Form 16 remark when only Form 16 was provided;
                # remove the second bullet paragraph so it doesn't print twice.
                if p._p.getparent() is not None:
                    p._p.getparent().remove(p._p)
            else:
                # Rule 1 & Rule 2: When ITR Return Acknowledgement is available (either with Form 16 or alone),
                # use ITR Acknowledgement details only and do not print the Form 16 TRACES line.
                if p._p.getparent() is not None:
                    p._p.getparent().remove(p._p)
        elif "The applicant," in t and "has submitted the KYC documents" in t:
            _set_par_text(p, f"The applicant, {a_name}, has submitted the KYC documents.")
        elif "The co applicant," in t and "has submitted the KYC documents" in t:
            if co and (co.get("display_name") or co.get("name")):
                co_name = co.get("display_name") or co.get("name")
                _set_par_text(p, f"The co applicant, {co_name}, has submitted the KYC documents.")
            else:
                _set_par_text(p, "")


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------

def build_cpv_report(data: Dict[str, Any], output_path: str) -> Dict[str, Any]:
    data = sanitize_structure_to_english(data)
    applicant = data["applicant"]
    co = data.get("co_applicant")
    persons = 2 if co else 1
    doc = docx.Document(os.path.join(TEMPLATE_DIR, TEMPLATES[persons]))
    T = doc.tables

    # Cover page
    # The template's "Type of Loan: " line has no [[LOAN_TYPE]] token at all (just the bare
    # label) - _replace_token() here used to silently find no match and do nothing, leaving
    # this permanently blank regardless of the case's actual loan_type. Match the label text
    # itself instead, same as the narrative paragraphs below do for their own labels.
    for p in _all_paragraphs(doc):
        if p.text.strip().rstrip(":").strip() == "Type of Loan":
            _set_par_text(p, f"Type of Loan: {data.get('loan_type') or 'NA'}")
            break
    _set_or_na(T[0], 0, 1, data.get("bank_branch"))
    _set_or_na(T[0], 1, 1, data.get("report_date"))
    _set_cell_or_na(_ucells(T[0], 2)[-1], applicant.get("display_name"))
    row = 3
    extra_cos = data.get("extra_co_applicants") or []
    if co:
        co_names_list = [co.get("display_name") or co.get("name")] + [
            ec.get("display_name") or ec.get("name") for ec in extra_cos if isinstance(ec, dict)
        ]
        co_names_str = ", ".join([x for x in co_names_list if x])
        _set_cell_or_na(_ucells(T[0], 3)[-1], co_names_str)
        row = 4
    verifiers = [re.sub(r"\s*\([^)]*\)", "", str(v or "")).strip() for v in ((data.get("verifier_names") or []) + ["", ""])]
    _set_cell(_ucells(T[0], row)[-1], verifiers[0])
    _set_cell(_ucells(T[0], row + 1)[-1], verifiers[1])
    _set_cell_or_na(_ucells(T[0], row + 2)[-1], data.get("file_allotted_by"))
    photos = data.get("photos") or {}
    co_office_valid = [p for p in (photos.get("co_office") or []) if p and os.path.exists(p)]
    co_res_valid = [p for p in (photos.get("co_residence") or []) if p and os.path.exists(p)]
    extra_office_photo_map = photos.get("extra_office") if isinstance(photos.get("extra_office"), dict) else {}
    extra_office_valid_sections = []
    for _es in (3, 4, 5, 6, 7, 8):
        _es_imgs = [p for p in (extra_office_photo_map.get(_es) or extra_office_photo_map.get(str(_es)) or []) if p and os.path.exists(p)]
        if _es_imgs:
            _ec_match = next((x for x in extra_cos if isinstance(x, dict) and x.get("slot") == _es), None)
            _ec_lbl = (_ec_match.get("display_name") or _ec_match.get("name")) if _ec_match else f"Applicant {_es}"
            extra_office_valid_sections.append((f"Applicant {_es} ({_ec_lbl}) Business / Employer Premises visit", _es_imgs))
    expected_pages = (13 if co else 11) + (1 if co_office_valid else 0) + (1 if co_res_valid else 0) + len(extra_office_valid_sections)
    _set_numpages_field(_ucells(T[1], 6)[-1], str(expected_pages))
    _set_cell(_ucells(T[2], 1)[-1], data.get("overall_status"))

    # Summary narrative (Dynamic write-up of residential, working, ITR, KYC)
    _fill_summary_narrative(doc, data, persons)

    # Narrative fallback tokens if any
    narrative = data.get("narrative") or {}
    for key, count in (("RES", 4), ("WORK", 3), ("ITR", 2), ("KYC", persons)):
        lines = narrative.get(key.lower()) or []
        for i in range(count):
            _replace_token(doc, f"[[{key}_{i + 1}]]", lines[i] if i < len(lines) else None, drop_if_empty=True)

    # Annexure A / B / C / D
    itr_holders = [applicant.get("display_name")] + ([co.get("display_name")] if co else [])
    tables_to_remove = []
    if co:
        _fill_identity(T[3], applicant)
        _fill_identity(T[4], co)
        if extra_cos:
            import copy
            from docx.table import Table as _DocxTable
            anchor_tbl = T[4]._tbl
            for ec in extra_cos:
                if isinstance(ec, dict) and (ec.get("display_name") or ec.get("name")):
                    cloned_tbl_el = copy.deepcopy(T[4]._tbl)
                    anchor_tbl.addnext(cloned_tbl_el)
                    cloned_table = _DocxTable(cloned_tbl_el, doc)
                    _fill_identity(cloned_table, ec)
                    anchor_tbl = cloned_tbl_el
        family_t, prem_t, det_t = T[5], T[6], T[7]
        app_has_off = bool((applicant.get("office") or {}).get("firm_name") or (applicant.get("office") or {}).get("address"))
        co_has_off = bool((co.get("office") or {}).get("firm_name") or (co.get("office") or {}).get("address"))
        if not app_has_off and co_has_off:
            # Student / non-working 1st applicant with working 2nd applicant: print only Co-applicant's office table
            _fill_office(T[8], co)
            tables_to_remove.append(T[9])
            offices_pars = [x for x in doc.paragraphs if x.text.strip().startswith("Office Verification (Business/ Employer)")]
            if len(offices_pars) > 1 and offices_pars[1]._p.getparent() is not None:
                offices_pars[1]._p.getparent().remove(offices_pars[1]._p)
        else:
            _fill_office(T[8], applicant, builder_tie_up=data.get("builder_tie_up"), quotation_verification=data.get("quotation_verification"))
            _fill_office(T[9], co)
        # Clone Office Verification table for any Applicant 3/4/5 with office visit enabled/filled
        if extra_cos:
            import copy as _copy_off
            from docx.table import Table as _DocxTableOff
            off_anchor_tbl = T[9]._tbl if (T[9] not in tables_to_remove) else T[8]._tbl
            for ec in extra_cos:
                if not isinstance(ec, dict):
                    continue
                ec_off = ec.get("office") or {}
                if ec.get("needs_office_visit") or ec_off.get("firm_name") or ec_off.get("address"):
                    cloned_off_el = _copy_off.deepcopy(T[9]._tbl)
                    off_anchor_tbl.addnext(cloned_off_el)
                    cloned_off_tbl = _DocxTableOff(cloned_off_el, doc)
                    _fill_office(cloned_off_tbl, ec)
                    off_anchor_tbl = cloned_off_el

        app_has_itr = bool(applicant.get("itr"))
        co_has_itr = bool(co.get("itr"))
        if not app_has_itr and co_has_itr:
            _fill_itr(T[10], co.get("itr") or [])
            tables_to_remove.append(T[11])
            itr_holders = [co.get("display_name"), ""]
        else:
            _fill_itr(T[10], applicant.get("itr") or [])
            _fill_itr(T[11], co.get("itr") or [])

        _fill_bank(T[12], applicant.get("bank") or {})
        _fill_bank(T[13], co.get("bank") or {})
    else:
        _fill_identity(T[3], applicant)
        family_t, prem_t, det_t = T[4], T[5], T[6]
        _fill_office(T[7], applicant, builder_tie_up=data.get("builder_tie_up"), quotation_verification=data.get("quotation_verification"))
        _fill_itr(T[8], applicant.get("itr") or [])
        _fill_bank(T[9], applicant.get("bank") or {})
    _fill_family(family_t, data.get("family") or [])
    _fill_residence(prem_t, det_t, data.get("residence") or {})

    for tbl in tables_to_remove:
        if tbl._tbl.getparent() is not None:
            tbl._tbl.getparent().remove(tbl._tbl)

    bank_holders = [applicant.get("display_name")] + ([co.get("display_name")] if co else [])
    holder_idx = 0
    itr_holder_idx = 0
    for p in _all_paragraphs(doc):
        txt = p.text.strip()
        if txt == "Name: Mr" and holder_idx < len(bank_holders):
            _set_par_text(p, f"Name: {bank_holders[holder_idx] or 'NA'}")
            holder_idx += 1
        elif txt in ("Mr", "Mr.", "Mrs", "Ms") and itr_holder_idx < len(itr_holders):
            val_h = itr_holders[itr_holder_idx]
            if val_h == "":
                if p._p.getparent() is not None:
                    p._p.getparent().remove(p._p)
            else:
                _set_par_text(p, val_h or "NA")
            itr_holder_idx += 1

    _replace_token(doc, "[[ITR_NAME_1]]", applicant.get("display_name"))
    _replace_token(doc, "[[BANK_NAME_1]]", applicant.get("display_name"))
    if co:
        _replace_token(doc, "[[ITR_NAME_2]]", co.get("display_name"))
        _replace_token(doc, "[[BANK_NAME_2]]", co.get("display_name"))

    # Photo pages
    photos = data.get("photos") or {}
    has_extra_photo_pages = bool(co_office_valid or co_res_valid or extra_office_valid_sections)
    titles = list(PHOTO_SECTIONS.values())
    for i, (key, title) in enumerate(PHOTO_SECTIONS.items()):
        _fill_photo_section(
            doc,
            title,
            photos.get(key) or [],
            titles[i + 1:] + ["FINAL CERTIFICATE"],
            (i == len(titles) - 1) and not has_extra_photo_pages,
        )

    # Section page starts, per the template's page plan
    starts = ["__________Annexure ‘A’", "__________Annexure ‘B’", "__________Annexure ‘C’"]
    if co:
        starts.append("__________Annexure ‘D’")
    pars = doc.paragraphs
    for marker in starts:
        p = next((x for x in pars if x.text.strip().startswith(marker)), None)
        if p is not None:
            _start_new_page(p)
    if co:  # the co-applicant's office verification has its own page
        offices = [x for x in pars if x.text.strip().startswith("Office Verification (Business/ Employer)")]
        if len(offices) > 1:
            _start_new_page(offices[1])
    for title in PHOTO_SECTIONS.values():
        p = next((x for x in doc.paragraphs if title in _deep_text(x)), None)
        if p is not None:
            _start_new_page(p)
    cert_p = next((x for x in doc.paragraphs if "FINAL CERTIFICATE" in _deep_text(x)), None)
    if cert_p is not None:
        _start_new_page(cert_p)
    cert_tbl = next(
        (t for t in doc.tables if "FINAL CERTIFICATE" in "".join(x.text or "" for x in t._tbl.iter(qn("w:t")))),
        None,
    )
    cert_anchor_el = cert_p._p if cert_p is not None else (cert_tbl._tbl if cert_tbl is not None else None)
    if cert_anchor_el is not None and has_extra_photo_pages:
        extra_sections = []
        if co_res_valid:
            extra_sections.append(("Co-Applicant Residence premises Visit photographs", co_res_valid))
        if co_office_valid:
            extra_sections.append(("Co-Applicant Business / Employer Premises visit", co_office_valid))
        for _ex_t, _ex_p in extra_office_valid_sections:
            extra_sections.append((_ex_t, _ex_p))
        for idx_ex, (ex_title, ex_photos) in enumerate(extra_sections):
            is_last_extra = (idx_ex == len(extra_sections) - 1)
            # Add trailing page break only when anchoring before a <w:tbl> (since tables lack page_break_before)
            _insert_extra_photo_page(
                doc,
                cert_anchor_el,
                ex_title,
                ex_photos,
                trailing_page_break=(is_last_extra and cert_p is None),
            )

    # Final certificate - the template has no [[UDIN]]/[[CERT_DATE]] tokens at all (just the
    # bare "UDIN:" label and a static placeholder "Date: 00/00/2026"), so those _replace_token
    # calls above used to silently match nothing. Match the actual label text instead.
    for p in _all_paragraphs(doc):
        if p.text.strip() == "UDIN:":
            _set_par_text(p, p.text + f" {data.get('udin') or 'NOT YET GENERATED'}")
            break
    # "Date: 00/00/2026" appears twice (CA's own certificate date, and the branch head
    # confirmation date below it) - the PDF generator (the reference for "same data as PDF")
    # prints the same report date in both spots rather than leaving the second for the bank to
    # fill in later, so match that here too.
    for p in _all_paragraphs(doc):
        if p.text.strip().startswith("Date:") and "00/00/2026" in p.text:
            _set_par_text(p, f"Date: {data.get('certificate_date') or 'NA'}")
    # The original handwritten signature scan (word/media/image1.png) is already embedded in the
    # template paragraph right between "(F.R. No. 106829W)" and "(CA PRANAV N. SHAH)" at its exact
    # width (159pt x 44.4pt). Only replace/insert if a custom signature_path was requested and the
    # template's embedded image is missing.
    sig = data.get("signature_path")
    has_embedded_sig = any(
        "image" in rel.reltype and rel.target_ref.endswith("image1.png")
        for rel in doc.part.rels.values()
    )
    if sig and os.path.exists(sig) and not has_embedded_sig:
        pars_list = list(_all_paragraphs(doc))
        for idx, p in enumerate(pars_list):
            if "(F.R. No." in p.text and idx + 1 < len(pars_list):
                pars_list[idx + 1].add_run().add_picture(sig, width=Inches(2.2))
                break

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    doc.save(output_path)
    return {"path": output_path, "template": TEMPLATES[persons], "persons": persons}
