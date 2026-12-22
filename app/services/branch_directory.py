"""Master directory of Bank Branches & RLPs with Branch Codes and Communication Emails.

Source: CA Office VENDOR CREATION LIST.xlsx (67 Union Bank of India Branches & RLPs).
Used for case creation / edit dropdown auto-fill and branch communication data only;
never alters certified report formats.
"""
import re
from typing import Dict, List, Optional

BRANCH_DIRECTORY: List[Dict[str, str]] = [
    {"bank": "Union Bank of India", "branch_name": "AB NEW MANINAGAR", "branch_code": "829978", "email": "ubin0829978@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "ADALAJ", "branch_code": "913634", "email": "ubin0913634@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "AMBAWADI", "branch_code": "933597", "email": "ubin0933597@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "AMRAPURA", "branch_code": "933856", "email": "ubin0933856@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "AN RANIP", "branch_code": "829021", "email": "ubin0829021@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "ASARWA", "branch_code": "535354", "email": "ubin0535354@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "BAREJA", "branch_code": "531367", "email": "ubin0531367@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "BAVLA", "branch_code": "913669", "email": "ubin0913669@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "BODAKDEV", "branch_code": "553816", "email": "ubin0553816@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "BOPAL", "branch_code": "574619", "email": "ubin0574619@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "CG ROAD", "branch_code": "543551", "email": "ubin0543551@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "CHANDHKHEDA ORANGEMALL", "branch_code": "911798", "email": "ubin0911798@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "CHANDKHEDA DHARTI CRYSTAL", "branch_code": "826693", "email": "ubin0826693@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "CHANDKHEDA NEW CG ROAD", "branch_code": "826243", "email": "ubin0826243@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "CHANGODAR", "branch_code": "916480", "email": "ubin0916480@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "CHILODA", "branch_code": "539422", "email": "ubin0539422@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "DEHGAM", "branch_code": "934399", "email": "ubin0934399@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "DHOLKA", "branch_code": "559563", "email": "ubin0559563@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "DRIVE IN ROAD", "branch_code": "555797", "email": "ubin0555797@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "GOTA", "branch_code": "591017", "email": "ubin0591017@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "GURUKUL", "branch_code": "905551", "email": "ubin0905551@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "KALOL", "branch_code": "538761", "email": "ubin0538761@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "KATHWADA", "branch_code": "540340", "email": "ubin0540340@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "KHANPUR", "branch_code": "536156", "email": "ubin0536156@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "KUDASAN", "branch_code": "575097", "email": "ubin0575097@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "KUJAD", "branch_code": "564745", "email": "ubin0564745@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "MANINAGAR", "branch_code": "535681", "email": "ubin0535681@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "MANSA", "branch_code": "930351", "email": "ubin0930351@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "MJ LIBRARY", "branch_code": "904601", "email": "ubin0904601@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "MUSEUM BRANCH", "branch_code": "531324", "email": "ubin0531324@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "NANDOL", "branch_code": "829501", "email": "ubin0829501@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "NARANPURA", "branch_code": "934887", "email": "ubin0934887@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "NARODA SHRUADH COMPLEX", "branch_code": "536644", "email": "ubin0536644@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "NEW NARODA", "branch_code": "824551", "email": "ubin0824551@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "NEW RANIP", "branch_code": "934488", "email": "ubin0934488@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "NIKOL", "branch_code": "562190", "email": "ubin0562190@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "ODHAV CIRCLE", "branch_code": "934071", "email": "ubin0934071@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "ODHAV IOC PETROL PUMP", "branch_code": "548332", "email": "ubin0548332@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "PRAHLADHNAGAR CAMPUS CORNER", "branch_code": "916897", "email": "ubin0916897@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "PRAHLADNAGAR RIVERA ARCADE", "branch_code": "557790", "email": "ubin0557790@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "PREMCHANDNAGAR", "branch_code": "560685", "email": "ubin0560685@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "RANDHEJA", "branch_code": "934895", "email": "ubin0934895@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "RANIP", "branch_code": "575721", "email": "ubin0575721@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "RATANPUR", "branch_code": "573191", "email": "ubin0573191@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "RLP BHAVNAGAR", "branch_code": "", "email": "rlp.bhavnagar@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "RLP GANDHINAGAR", "branch_code": "", "email": "rlp.gandhinagar@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SABARMATI", "branch_code": "592579", "email": "ubin0592579@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SARDARNAGAR", "branch_code": "559547", "email": "ubin0559547@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SATELLITE", "branch_code": "905569", "email": "ubin0905569@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SECTOR 06", "branch_code": "817139", "email": "ubin0817139@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SECTOR 17", "branch_code": "535931", "email": "ubin0535931@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SECTOR 28", "branch_code": "904171", "email": "ubin0904171@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SG HIGHWAY", "branch_code": "906581", "email": "ubin0906581@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SHELA", "branch_code": "914959", "email": "ubin0914959@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "SR MARG", "branch_code": "544914", "email": "ubin0544914@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "TARSADI", "branch_code": "930083", "email": "ubin0930083@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "TRIMANDIR", "branch_code": "556769", "email": "ubin0556769@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "UDHYOG BHAVAN", "branch_code": "905836", "email": "ubin0905836@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "ULP AHMEDABAD", "branch_code": "", "email": "rlp.ahmedabad@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "USMANPURA", "branch_code": "813150", "email": "ubin0813150@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "VAISHNODEVI", "branch_code": "591807", "email": "ubin0591807@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "VASNA", "branch_code": "539295", "email": "ubin0539295@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "VASTRAL ABJIBAPA", "branch_code": "930717", "email": "ubin0930717@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "VASTRAL KESAR HEIGHTS", "branch_code": "559555", "email": "ubin0559555@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "VASTRAPUR", "branch_code": "539333", "email": "ubin0539333@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "VEDA", "branch_code": "540196", "email": "ubin0540196@unionbankofindia.bank.in"},
    {"bank": "Union Bank of India", "branch_name": "ZUNDAL", "branch_code": "555975", "email": "ubin0555975@unionbankofindia.bank.in"},
]


def _norm_branch_key(name: str) -> str:
    s = re.sub(r"\bbranch\b", "", str(name or ""), flags=re.I)
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    return s


_BY_EXACT: Dict[str, Dict[str, str]] = {b["branch_name"].upper(): b for b in BRANCH_DIRECTORY}
_BY_NORM: Dict[str, Dict[str, str]] = {_norm_branch_key(b["branch_name"]): b for b in BRANCH_DIRECTORY}
_BY_CODE: Dict[str, Dict[str, str]] = {b["branch_code"]: b for b in BRANCH_DIRECTORY if b["branch_code"]}


def lookup_branch_info(branch_name: Optional[str]) -> Optional[Dict[str, str]]:
    """Case-insensitive lookup by branch name, normalized name (ignoring 'Branch'), or 6-digit code."""
    raw = str(branch_name or "").strip()
    if not raw:
        return None
    up = raw.upper()
    if up in _BY_EXACT:
        return dict(_BY_EXACT[up])
    if raw in _BY_CODE:
        return dict(_BY_CODE[raw])
    nk = _norm_branch_key(raw)
    if nk in _BY_NORM:
        return dict(_BY_NORM[nk])
    return None
