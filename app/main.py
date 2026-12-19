import json
import os
import uuid
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select, text
from app.api.v1 import api_router
from app.core.config import settings
from app.core.database import AsyncSessionLocal, Base, engine
from app.core.security import hash_password
from app.models.loan_case import CaseStatus, LoanCase
from app.models.user import User, UserRole


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: ensure tables exist and create default super admin if none exists
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # create_all only creates missing tables, not missing columns on tables that
        # already exist in production - there is no Alembic migration runner set up for
        # this project, so new columns on existing tables are added here, idempotently,
        # on every boot. Safe to re-run: IF NOT EXISTS is a no-op once the column exists.
        await conn.execute(text(
            "ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS co_applicant_name VARCHAR(255)"
        ))
        await conn.execute(text(
            "ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS co_applicant_phone VARCHAR(50)"
        ))
        await conn.execute(text(
            "ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS office_address TEXT"
        ))
        await conn.execute(text(
            "ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS co_applicant_address TEXT"
        ))
        await conn.execute(text(
            "ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS co_applicant_office_address TEXT"
        ))
        for _slot in (3, 4, 5, 6, 7, 8):
            await conn.execute(text(
                f"ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS applicant_{_slot}_name VARCHAR(255)"
            ))
            await conn.execute(text(
                f"ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS applicant_{_slot}_phone VARCHAR(50)"
            ))
        await conn.execute(text(
            "ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS applicant_home_sharing TEXT"
        ))
        for _slot in (3, 4, 5, 6, 7, 8):
            await conn.execute(text(
                f"ALTER TABLE loan_cases ADD COLUMN IF NOT EXISTS applicant_{_slot}_address TEXT"
            ))
        # case_documents.doc_type is a native_enum=False Enum column, so SQLAlchemy sized it as
        # a plain VARCHAR to the longest DocumentType value AT THE TIME the column was first
        # created - it does not grow automatically when new, longer enum members (e.g.
        # PROFIT_LOSS_BALANCE_SHEET, 25 chars) are added later in app/models/document.py. A
        # stale VARCHAR(21) column (sized for the then-longest NEIGHBOR_VERIFICATION) started
        # rejecting every PDF ingest batch that classified any page as PROFIT_LOSS_BALANCE_SHEET
        # or COMPUTATION_OF_INCOME with an unhandled DBAPIError (seen live: "value too long for
        # type character varying(21)"), failing the ENTIRE batch insert, not just that one page.
        # Widened with headroom so future DocumentType additions don't repeat this.
        await conn.execute(text(
            "ALTER TABLE case_documents ALTER COLUMN doc_type TYPE VARCHAR(60)"
        ))
        await conn.execute(text(
            "ALTER TABLE certified_reports ADD COLUMN IF NOT EXISTS report_date VARCHAR(20)"
        ))

    # Seed default simple users (admin / admin@123 and agent1 / agent1@123)
    async with AsyncSessionLocal() as session:
        # 1. Super Admin / CA Partner (admin / admin@123)
        res_admin = await session.execute(select(User).where(User.email.in_(["admin", "admin@valuexca.com"])))
        admin_user = res_admin.scalars().first()
        if not admin_user:
            admin_user = User(
                email="admin",
                hashed_password=hash_password("admin@123"),
                full_name="CA Pranav N. Shah (Sr. Partner)",
                phone="+91 98200 12345",
                role=UserRole.SUPER_ADMIN,
                is_active=True,
            )
            session.add(admin_user)
        else:
            # Guarantee password is admin@123
            admin_user.hashed_password = hash_password("admin@123")
            # Guarantee the displayed name matches this firm's real senior partner - an older
            # seed/demo record ("CA Rohan Parekh, FCA") had been sitting in the live database
            # and kept showing up in the portal's logged-in badge and report signatures even
            # after the seed default above was corrected, since this branch only ever ran for
            # a brand-new user, never to fix an already-existing one.
            admin_user.full_name = "CA Pranav N. Shah (Sr. Partner)"

        # 1b. Independent CA Office Scrutiny Desk Users (user1, user2, user3)
        # Allows multiple CA office team members to log in simultaneously on separate computers
        # with full SUPER_ADMIN permissions (case creation, AI PDF/field-form ingestion, editing,
        # and report generation) while tracking their sessions independently.
        ca_desk_users_spec = [
            ("user1", "user1@123", "CA Office Desk 1 (user1)", "+91 98200 12346"),
            ("user2", "user2@123", "CA Office Desk 2 (user2)", "+91 98200 12347"),
            ("user3", "user3@123", "CA Office Desk 3 (user3)", "+91 98200 12348"),
        ]
        for u_email, u_pass, u_name, u_phone in ca_desk_users_spec:
            res_desk = await session.execute(
                select(User).where(User.email.in_([u_email, f"{u_email}@valuexca.com"]))
            )
            desk_user = res_desk.scalars().first()
            if not desk_user:
                desk_user = User(
                    email=u_email,
                    hashed_password=hash_password(u_pass),
                    full_name=u_name,
                    phone=u_phone,
                    role=UserRole.SUPER_ADMIN,
                    is_active=True,
                )
                session.add(desk_user)
            else:
                desk_user.hashed_password = hash_password(u_pass)
                desk_user.full_name = u_name
                desk_user.role = UserRole.SUPER_ADMIN
                desk_user.is_active = True

        # 2. Field Agent: Only seed initial agent1 if NO active field agent exists at all
        agent_cnt_res = await session.execute(
            select(func.count(User.id)).where(User.role == UserRole.FIELD_AGENT, User.is_active == True)
        )
        total_active_agents = agent_cnt_res.scalar() or 0

        res_agent = await session.execute(
            select(User).where(User.role == UserRole.FIELD_AGENT, User.is_active == True)
        )
        agent_user = res_agent.scalars().first()

        if total_active_agents == 0 and not agent_user:
            agent_user = User(
                email="agent1",
                hashed_password=hash_password("agent1@123"),
                full_name="Rajesh Varma (Field Agent 1)",
                phone="+91 91579 38887",
                role=UserRole.FIELD_AGENT,
                is_active=True,
            )
            session.add(agent_user)

        await session.commit()
        await session.refresh(admin_user)
        if agent_user:
            try:
                await session.refresh(agent_user)
            except Exception:
                pass

        # 3. Seed Default Master Cases (UBI, SBI, HDFC, ICICI, BOB)
        case_uuid_ubi = uuid.UUID("b901fc63-12a8-4e32-9c02-e20984cfb001")
        res_case = await session.execute(select(LoanCase).where(LoanCase.id == case_uuid_ubi))
        if not res_case.scalar_one_or_none():
            standard_cases = [
                LoanCase(
                    id=uuid.UUID("b901fc63-12a8-4e32-9c02-e20984cfb001"),
                    case_no="UBI-HL-2026-20L",
                    bank_name="Union Bank of India",
                    branch="Amrapura Branch",
                    applicant_name="Mrs. Rajkunvarba Pradeepsinh Vaghela",
                    applicant_phone="+91 81601 66900",
                    loan_type="HOME_LOAN",
                    loan_amount=2000000.0,
                    target_address="31, Siddhi Vinayak Bunglows, Near Gayatri Temple, Pethapur, Gandhinagar 382610",
                    target_lat=23.2156,
                    target_lon=72.6369,
                    status=CaseStatus.ASSIGNED,
                    created_by_id=admin_user.id,
                    assigned_agent_id=agent_user.id if agent_user else None,
                ),
                LoanCase(
                    id=uuid.UUID("c102ad74-23b9-4f43-ad13-f31095d0c002"),
                    case_no="SBI-HL-2026-45L",
                    bank_name="State Bank of India",
                    branch="Bandra West Branch",
                    applicant_name="Mr. Vikramaditya Sengupta",
                    applicant_phone="+91 98201 12233",
                    loan_type="HOME_LOAN",
                    loan_amount=4500000.0,
                    target_address="Flat 402, 4th Floor, Imperial Heights, Plot 12B, Bandra West, Mumbai 400050",
                    target_lat=19.0596,
                    target_lon=72.8295,
                    status=CaseStatus.ASSIGNED,
                    created_by_id=admin_user.id,
                    assigned_agent_id=agent_user.id if agent_user else None,
                ),
                LoanCase(
                    id=uuid.UUID("d203be85-34ca-4a54-be24-a42106e1d003"),
                    case_no="HDFC-LAP-2026-60L",
                    bank_name="HDFC Bank",
                    branch="Navrangpura Branch",
                    applicant_name="Mr. Jayeshbhai K. Patel",
                    applicant_phone="+91 98250 44556",
                    loan_type="LAP",
                    loan_amount=6000000.0,
                    target_address="14, Shanti Kunj, Near Commerce Six Roads, Navrangpura, Ahmedabad 380009",
                    target_lat=23.0372,
                    target_lon=72.5621,
                    status=CaseStatus.ASSIGNED,
                    created_by_id=admin_user.id,
                    assigned_agent_id=agent_user.id if agent_user else None,
                ),
                LoanCase(
                    id=uuid.UUID("e304cf96-45db-4b65-cf35-b53217f2e004"),
                    case_no="ICICI-PL-2026-15L",
                    bank_name="ICICI Bank",
                    branch="Ashram Road Branch",
                    applicant_name="Dr. Ananya Sharma",
                    applicant_phone="+91 94260 99887",
                    loan_type="PERSONAL_LOAN",
                    loan_amount=1500000.0,
                    target_address="C-12, Riverview Towers, Opp Gandhi Ashram, Ashram Road, Ahmedabad 380027",
                    target_lat=23.0305,
                    target_lon=72.5735,
                    status=CaseStatus.ASSIGNED,
                    created_by_id=admin_user.id,
                    assigned_agent_id=agent_user.id if agent_user else None,
                ),
                LoanCase(
                    id=uuid.UUID("f405da07-56ec-4c76-da46-c64328a3f005"),
                    case_no="BOB-HL-2026-30L",
                    bank_name="Bank of Baroda",
                    branch="Sector 11 Branch",
                    applicant_name="Mr. Mahendrasinh Solanki",
                    applicant_phone="+91 99781 23456",
                    loan_type="HOME_LOAN",
                    loan_amount=3000000.0,
                    target_address="Plot 452/2, Sector 11, Gandhinagar Capital Complex, Gandhinagar 382011",
                    target_lat=23.2350,
                    target_lon=72.6520,
                    status=CaseStatus.ASSIGNED,
                    created_by_id=admin_user.id,
                    assigned_agent_id=agent_user.id if agent_user else None,
                ),
            ]
            for sc in standard_cases:
                session.add(sc)
            await session.commit()

        # 4. Guarantee Pargi Bhavnaben case (UBI-HL-2026-531) is seeded with authentic field data
        case_uuid_pargi = uuid.UUID("b8df82fd-e33a-493e-8d4b-a802861cf294")
        pargi_form_payload = json.dumps({
            "marital_status": "Married",
            "community": "Hindu",
            "qualification": "Graduate",
            "occupation": "Job",
            "period_of_stay": "05 Years",
            "ownership": "Rented",
            "building_type": "2 BHK Independent House",
            "nameboard_visible": "No",
            "general_appearance": "Good",
            "locality": "Middle Class",
            "surroundings": "Developed",
            "assets_observed": "A.C., Fan, T.V., Sofa, Fridge, etc.",
            "evidence_enclosed": "Yes",
            "overall_status": "Positive",
            "person_met": "Mr. Balvant Bhai Pargi (Husband - 9909918965)",
            "family_members": [
                {"name": "Bhavna Ben", "relation": "Self", "age": "43", "earning": "Yes"},
                {"name": "Balvant Bhai", "relation": "Husband", "age": "50", "earning": "Yes"}
            ],
            "office_details": {
                "firm_name": "M/s. District Panchayat Education Committee",
                "address": "District Panchayat Education Committee, Dholka, Gujarat-382260",
                "landmark": "Dholka, Gujarat",
                "firm_type": "Government Job",
                "premises_ownership": "NA",
                "premises_owner": "NA",
                "owner_relation": "NA",
                "area": "Commercial",
                "period_of_stay": "15-03-2007",
                "established_since": "15-03-2007",
                "experience": "19 Years",
                "location": "Commercial",
                "employees": "Multiple Staff",
                "nameboard": "Yes",
                "infrastructure": "Good",
                "reg_or_emp_no": "DPEC-771",
                "position": "Teacher / Job",
                "assets": "Office Furniture, Computers, Records",
                "assessment": "Positive",
                "met": {"name": "Office Principal / Incharge", "contact": "02714-222345", "relation": "Employer"}
            },
            "net_salary": "45765",
            "form16_ay": ["2026-2027", "2025-2026"]
        })

        res_pargi = await session.execute(
            select(LoanCase).where((LoanCase.id == case_uuid_pargi) | (LoanCase.case_no == "UBI-HL-2026-531"))
        )
        existing_pargi = res_pargi.scalar_one_or_none()
        if not existing_pargi:
            pargi_case = LoanCase(
                id=case_uuid_pargi,
                case_no="UBI-HL-2026-531",
                bank_name="Union Bank of India",
                branch="Bagodara Branch",
                applicant_name="Mrs. Bhavnaben Pargi",
                applicant_phone="+91 99099 18965",
                loan_type="Personal Loan",
                loan_amount=1500000.0,
                target_address="3, Vajinath Society, Opp. Dev Vihar, Kalikund Saroda Road, Dholka, Ahmedabad-382225",
                target_lat=23.2156,
                target_lon=72.6369,
                status=CaseStatus.ASSIGNED,
                field_form_data=pargi_form_payload,
                created_by_id=admin_user.id,
                assigned_agent_id=agent_user.id if agent_user else None,
            )
            session.add(pargi_case)
            await session.commit()
        else:
            existing_pargi.field_form_data = pargi_form_payload
            existing_pargi.applicant_name = "Mrs. Bhavnaben Pargi"
            existing_pargi.applicant_phone = "+91 99099 18965"
            existing_pargi.branch = "Bagodara Branch"
            existing_pargi.target_address = "3, Vajinath Society, Opp. Dev Vihar, Kalikund Saroda Road, Dholka, Ahmedabad-382225"
            await session.commit()

    yield
    # Shutdown
    await engine.dispose()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="High-Performance Railway-Ready CPV & Loan Document Scrutiny Backend for CA Firms with PWA & OpenRouter Gemini Vision.",
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Compress JSON API polling, HTML, CSS & JS responses (~80-85% lower egress & faster portal load)
app.add_middleware(GZipMiddleware, minimum_size=1000)

# Versioned static JS bundles (?v=N query string, bumped by hand whenever the file actually
# changes - see ca-portal.js/agent-pwa.js/geofence-map.js references) are safe to cache
# aggressively: a stale cached copy can only ever be served under its OLD version number, never
# silently served as if it were a newer deploy. The HTML files themselves are deliberately left
# off this list, so a deploy is always picked up on next load with no version bump needed there.
CACHEABLE_STATIC_FILES = {
    "/static/ca-portal.js",
    "/static/agent-pwa.js",
    "/static/geofence-map.js",
    "/static/active-sessions.js",
    "/static/pwa-quick-chips.js",
    "/static/tailwind-built.css",
}


@app.middleware("http")
async def add_static_cache_headers(request: Request, call_next):
    try:
        from app.api.v1.activity import touch_passive_request_session
        touch_passive_request_session(request)
    except Exception:
        pass
    response = await call_next(request)
    path = request.url.path
    if path in ("/static/ca-portal.js", "/static/agent-pwa.js", "/static/geofence-map.js"):
        response.headers["Cache-Control"] = "no-cache"
    elif path in CACHEABLE_STATIC_FILES and "v" in request.query_params:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif response.status_code == 200 and "Cache-Control" not in response.headers:
        if path.startswith("/storage/separated_docs/") or path.startswith("/static/extracted_pages/") or path == "/api/v1/cases/thumb":
            response.headers["Cache-Control"] = "public, max-age=86400"
        elif path.startswith("/storage/"):
            response.headers["Cache-Control"] = (
                "public, max-age=86400" if "v" in request.query_params else "public, max-age=300"
            )
    return response


# Mount API Router
app.include_router(api_router, prefix=settings.API_V1_STR)

# Ensure directories exist on Railway Volume
os.makedirs("app/static", exist_ok=True)
os.makedirs("storage_uploads", exist_ok=True)
os.makedirs("storage_uploads/separated_docs", exist_ok=True)
os.makedirs("storage_uploads/ingested_pdfs", exist_ok=True)
os.makedirs("storage_uploads/ingested_images", exist_ok=True)
os.makedirs("storage_uploads/reports_generated", exist_ok=True)
os.makedirs("storage_uploads/reports_generated/archives", exist_ok=True)
os.makedirs("reports_generated", exist_ok=True)

# Fallback route for extracted pages: seamlessly serve from Railway persistent volume
@app.get("/static/extracted_pages/{case_id}/{filename:path}", include_in_schema=False)
async def serve_extracted_page_fallback(case_id: str, filename: str):
    # 1. Railway Persistent Volume (separated_docs)
    cand1 = os.path.join("storage_uploads", "separated_docs", case_id, filename)
    if os.path.exists(cand1):
        return FileResponse(cand1)
    # 2. Ephemeral static directory
    cand2 = os.path.join("app", "static", "extracted_pages", case_id, filename)
    if os.path.exists(cand2):
        return FileResponse(cand2)
    # 3. Direct case folder
    cand3 = os.path.join("storage_uploads", case_id, filename)
    if os.path.exists(cand3):
        return FileResponse(cand3)
    return JSONResponse(status_code=404, content={"detail": f"Document page '{filename}' not found on storage disk"})

# Mount Static Folders
app.mount("/static", StaticFiles(directory="app/static"), name="static")
app.mount("/storage", StaticFiles(directory="storage_uploads"), name="storage")


@app.get("/health", tags=["System Health"])
async def health_check():
    """Railway health check endpoint."""
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "database": "connected",
        "openrouter_model": settings.OPENROUTER_MODEL,
        "geofence_threshold_meters": settings.GEOFENCE_MAX_DISTANCE_METERS,
    }


# Serve PWA Manifest & Service Worker directly from root
@app.get("/manifest.json", include_in_schema=False)
async def get_manifest():
    manifest_path = "app/static/manifest.json"
    if os.path.exists(manifest_path):
        return FileResponse(manifest_path, media_type="application/manifest+json")
    return JSONResponse(status_code=404, content={"detail": "Manifest not found"})


@app.get("/sw.js", include_in_schema=False)
async def get_service_worker():
    sw_path = "app/static/sw.js"
    if os.path.exists(sw_path):
        return FileResponse(sw_path, media_type="application/javascript")
    return JSONResponse(status_code=404, content={"detail": "Service worker not found"})


# Frontend Navigation Routes
@app.get("/", include_in_schema=False)
async def index_root():
    portal_path = "app/static/index.html"
    if os.path.exists(portal_path):
        return FileResponse(portal_path, media_type="text/html")
    return HTMLResponse("<h1>VALUEX CA Verification Platform</h1><p>Visit <a href='/pwa'>Field Agent PWA</a> or <a href='/portal'>CA Portal</a></p>")


# These two pages are the entire app and change on every deploy. Without an explicit
# Cache-Control header a browser may serve a stale copy straight from its local cache after a
# new deploy (no request to the server at all, so even a hard "the data isn't there" look is
# really just old JS) — seen twice while testing a live fix: the fix was deployed and correct,
# but the open tab kept showing the pre-fix page until forced to bypass its cache. "no-cache"
# does not disable caching, it just makes the browser always revalidate with the server first
# (a cheap 304 when unchanged), so this costs nothing and removes that whole class of confusion.
NO_CACHE_HEADERS = {"Cache-Control": "no-cache"}


@app.get("/pwa", include_in_schema=False)
async def pwa_field_agent():
    pwa_path = "app/static/agent-pwa.html"
    if os.path.exists(pwa_path):
        return FileResponse(pwa_path, media_type="text/html", headers=NO_CACHE_HEADERS)
    return HTMLResponse("<h1>Field Agent PWA</h1>", headers=NO_CACHE_HEADERS)


@app.get("/portal", include_in_schema=False)
async def ca_portal():
    portal_path = "app/static/ca-portal.html"
    if os.path.exists(portal_path):
        return FileResponse(portal_path, media_type="text/html", headers=NO_CACHE_HEADERS)
    return HTMLResponse("<h1>CA Scrutiny Portal</h1>", headers=NO_CACHE_HEADERS)
