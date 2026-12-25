(function () {
  const _caSessionId = (() => {
    try {
      let sid = sessionStorage.getItem("ca_live_session_id");
      if (!sid) {
        sid = "dash-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
        sessionStorage.setItem("ca_live_session_id", sid);
      }
      if (!sessionStorage.getItem("ca_live_session_started")) {
        sessionStorage.setItem("ca_live_session_started", new Date().toISOString());
      }
      return sid;
    } catch (_) {
      return "dash-fallback";
    }
  })();

  function _getAuthHeaders(extra) {
    try {
      if (typeof authHeaders === "function") return authHeaders(extra);
    } catch (_) {}
    const h = Object.assign({}, extra || {});
    const tok = localStorage.getItem("ca_token");
    if (tok && tok !== "demo-ca-token") h["Authorization"] = `Bearer ${tok}`;
    return h;
  }

  async function sendDashboardSessionHeartbeat() {
    try {
      const userEl = document.getElementById("caUserFullName");
      const userName = (userEl && userEl.textContent.trim()) || "CA Pranav N. Shah (Sr. Partner)";
      const curCase =
        typeof caseRegistry !== "undefined" && typeof activeCaseId !== "undefined" && activeCaseId && caseRegistry[activeCaseId]
          ? caseRegistry[activeCaseId].case_no
          : null;
      const startedIso = sessionStorage.getItem("ca_live_session_started") || null;
      const res = await fetch("/api/v1/activity-log/heartbeat", {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          session_id: _caSessionId,
          surface: "DASHBOARD",
          user_name: userName,
          role: "SUPER_ADMIN",
          active_case_no: curCase,
          started_at_iso: startedIso,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.active_count === "number") {
          const txt = `${data.active_count} active`;
          const navBadge = document.getElementById("navActiveSessionsBadge");
          const sliderBadge = document.getElementById("drawerSliderCountBadge");
          if (navBadge) navBadge.textContent = txt;
          if (sliderBadge) sliderBadge.textContent = txt;
        }
      }
    } catch (_) {}
  }

  function toggleActiveSessionsPanel(show) {
    const body = document.getElementById("activeSessionsCollapsibleBody");
    const knob = document.getElementById("activeSessionsToggleKnob");
    const lbl = document.getElementById("activeSessionsToggleLabel");
    const chk = document.getElementById("activeSessionsToggleInput");
    const isVisible = typeof show === "boolean" ? show : body && body.style.display === "none";
    if (chk && chk.checked !== isVisible) chk.checked = isVisible;
    if (body) body.style.display = isVisible ? "block" : "none";
    if (knob) knob.style.left = isVisible ? "18px" : "2px";
    if (lbl) lbl.textContent = isVisible ? "Hide" : "Show";
    if (isVisible) loadActiveSessionsTable();
  }

  function toggleLiveSessionsDrawer(forceState) {
    const panel = document.getElementById("liveSessionsDrawerPanel");
    const icon = document.getElementById("liveSessionsSliderIcon");
    if (!panel) return;
    const isOpen = typeof forceState === "boolean" ? forceState : panel.style.display === "none";
    panel.style.display = isOpen ? "block" : "none";
    if (icon) icon.textContent = isOpen ? "chevron_right" : "chevron_left";
    if (isOpen) loadActiveSessionsTable();
  }

  async function loadActiveSessionsTable() {
    const tbody = document.getElementById("activeSessionsTableBody");
    const drawerTbody = document.getElementById("drawerActiveSessionsTableBody");
    const countPill = document.getElementById("activeSessionsCountPill");
    const drawerCountPill = document.getElementById("drawerActiveSessionsCountPill");
    const navBadge = document.getElementById("navActiveSessionsBadge");
    const sliderBadge = document.getElementById("drawerSliderCountBadge");
    const breakdownEl = document.getElementById("activeSessionsBreakdown");
    const drawerBreakdownEl = document.getElementById("drawerActiveSessionsBreakdown");
    try {
      await sendDashboardSessionHeartbeat();
      const res = await fetch(`/api/v1/activity-log/active-sessions?session_id=${encodeURIComponent(_caSessionId)}`, {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      const total = data.total_active || 1;
      const pillText = `${total} active`;
      const bText = `(${data.dashboard_active || 0} Dashboard • ${data.pwa_active || 0} Mobile PWA)`;
      if (countPill) countPill.textContent = pillText;
      if (drawerCountPill) drawerCountPill.textContent = pillText;
      if (navBadge) navBadge.textContent = pillText;
      if (sliderBadge) sliderBadge.textContent = pillText;
      if (breakdownEl) breakdownEl.textContent = bText;
      if (drawerBreakdownEl) drawerBreakdownEl.textContent = bText;
      const rows = data.sessions || [];
      const emptyHtml = `<tr><td colspan="5" class="py-3 px-3 text-center text-xs text-slate-500 font-mono">No active sessions</td></tr>`;
      if (!rows.length) {
        if (tbody) tbody.innerHTML = emptyHtml;
        if (drawerTbody) drawerTbody.innerHTML = emptyHtml;
        return;
      }
      const esc = (s) => String(s || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const rowsHtml = rows
        .map((s) => {
          const isYou = Boolean(s.is_you);
          const rowBg = isYou ? "background-color: #fef3c7;" : "";
          const youBadge = isYou
            ? `<span style="background-color: #f59e0b; color: #111827;" class="ml-1.5 px-1.5 py-0.5 rounded font-headline font-bold text-[10px]">You</span>`
            : "";
          const isPwa = s.surface === "PWA";
          const surfBadge = isPwa
            ? `<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono font-bold text-[10px]">📱 Mobile PWA</span>`
            : `<span class="px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 border border-blue-300 font-mono font-bold text-[10px]">💻 CA Dashboard</span>`;
          const caseTag = s.active_case_no
            ? `<span class="ml-1 font-mono text-[10px] text-slate-500">• ${esc(s.active_case_no)}</span>`
            : "";
          return `
            <tr style="${rowBg}" class="border-b border-slate-200/70">
              <td class="py-2.5 px-3 font-mono text-xs text-slate-800">${s.index}</td>
              <td class="py-2.5 px-3 font-mono text-xs whitespace-nowrap">
                <span style="color: #be185d;">${esc(s.ip_address)}</span>${youBadge}
              </td>
              <td class="py-2.5 px-3 text-xs text-slate-800 whitespace-nowrap">
                ${surfBadge} <span class="ml-1 font-semibold">${esc(s.user_name)}</span>${caseTag}
              </td>
              <td class="py-2.5 px-3 text-xs text-slate-800 whitespace-nowrap">${esc(s.logged_in_at)}</td>
              <td class="py-2.5 px-3 text-xs text-slate-800 whitespace-nowrap">${esc(s.last_active)}</td>
            </tr>`;
        })
        .join("");
      if (tbody) tbody.innerHTML = rowsHtml;
      if (drawerTbody) drawerTbody.innerHTML = rowsHtml;
    } catch (_) {}
  }

  window.toggleActiveSessionsPanel = toggleActiveSessionsPanel;
  window.toggleLiveSessionsDrawer = toggleLiveSessionsDrawer;
  window.loadActiveSessionsTable = loadActiveSessionsTable;

  // ==========================================
  // PURELY ADDITIVE: DATE-WISE CASE ENTRY & KPI DETAILS REPORT CONTROLLER
  // ==========================================
  let _dwCachedCases = [];
  let _dwCurrentTitle = "Date-wise Case Entry Report";

  function _formatDateChipLabel(isoStr) {
    if (!isoStr || isoStr === "Unknown") return isoStr || "—";
    try {
      const [y, m, d] = isoStr.split("-").map(Number);
      const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
      return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
    } catch (_) {
      return isoStr;
    }
  }

  function _formatInrLakhs(amountVal) {
    const n = Number(amountVal);
    if (!Number.isFinite(n) || n <= 0) return "—";
    if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`;
    if (n >= 100000) return `₹${(n / 100000).toFixed(2)} Lacs`;
    return `₹${n.toLocaleString("en-IN")}`;
  }

  function _renderStatusPill(statusStr) {
    const s = String(statusStr || "DRAFT").toUpperCase();
    if (s === "CERTIFIED") {
      return `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">CERTIFIED (UDIN)</span>`;
    }
    if (s === "PENDING_CA_REVIEW") {
      return `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-blue-50 text-primary-container border border-blue-200">PENDING CA REVIEW</span>`;
    }
    if (s === "ASSIGNED" || s === "ASSIGNED_TO_FIELD") {
      return `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">ASSIGNED</span>`;
    }
    if (s === "IN_PROGRESS") {
      return `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200">IN PROGRESS</span>`;
    }
    if (s === "APPROVED") {
      return `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">APPROVED</span>`;
    }
    return `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">${s}</span>`;
  }

  function renderDateWiseModalRows(rows) {
    const tbody = document.getElementById("dwReportTableBody");
    const countBadge = document.getElementById("dwReportCountBadge");
    if (countBadge) countBadge.textContent = `${rows.length} Case${rows.length === 1 ? "" : "s"}`;
    if (!tbody) return;
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="py-8 text-center font-mono text-xs text-outline">No cases found for the selected date / filter.</td></tr>`;
      return;
    }
    const esc = (s) => String(s || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    tbody.innerHTML = rows
      .map((c, idx) => {
        const coLine = c.co_applicant_name
          ? `<div class="text-[10px] font-mono text-purple-700 mt-0.5">Co-App: ${esc(c.co_applicant_name)}</div>`
          : "";
        const phLine = c.applicant_phone
          ? `<div class="text-[10px] font-mono text-outline">${esc(c.applicant_phone)}</div>`
          : "";
        return `
          <tr class="hover:bg-surface-container-low/70 transition-colors">
            <td class="py-2.5 px-3 font-mono text-xs text-outline">${idx + 1}</td>
            <td class="py-2.5 px-3 font-mono text-xs whitespace-nowrap">
              <div class="font-bold text-on-surface">${esc(c.date_label)}</div>
              <div class="text-[10px] text-outline">${esc(c.time_label)}</div>
            </td>
            <td class="py-2.5 px-3 font-mono text-xs font-bold text-primary-container whitespace-nowrap">${esc(c.case_no)}</td>
            <td class="py-2.5 px-3">
              <div class="font-bold text-on-surface">${esc(c.applicant_name)}</div>
              ${coLine}
              ${phLine}
            </td>
            <td class="py-2.5 px-3">
              <div class="font-bold text-on-surface">${esc(c.bank_name)}</div>
              <div class="text-[11px] text-on-surface-variant font-medium">${esc(c.branch)}</div>
            </td>
            <td class="py-2.5 px-3">
              <div class="font-semibold text-on-surface">${esc(c.loan_type)}</div>
              <div class="font-mono text-[10px] font-bold text-secondary">${_formatInrLakhs(c.loan_amount)}</div>
            </td>
            <td class="py-2.5 px-3 text-xs font-medium text-on-surface">${esc(c.executive)}</td>
            <td class="py-2.5 px-3 whitespace-nowrap">${_renderStatusPill(c.status)}</td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap">
              <button type="button" onclick="openCaseFromDateWiseReport('${esc(c.id)}')" class="px-2.5 py-1 rounded bg-primary-container hover:bg-primary text-white font-mono text-[11px] font-bold cursor-pointer">Open Case</button>
            </td>
          </tr>`;
      })
      .join("");
  }

  function filterDateWiseModalRows() {
    const q = (document.getElementById("dwSearchInput")?.value || "").toLowerCase().trim();
    if (!q) {
      renderDateWiseModalRows(_dwCachedCases);
      return;
    }
    const filtered = _dwCachedCases.filter(
      (c) =>
        (c.case_no || "").toLowerCase().includes(q) ||
        (c.applicant_name || "").toLowerCase().includes(q) ||
        (c.co_applicant_name || "").toLowerCase().includes(q) ||
        (c.bank_name || "").toLowerCase().includes(q) ||
        (c.branch || "").toLowerCase().includes(q) ||
        (c.loan_type || "").toLowerCase().includes(q) ||
        (c.executive || "").toLowerCase().includes(q) ||
        (c.date_label || "").toLowerCase().includes(q)
    );
    renderDateWiseModalRows(filtered);
  }

  async function openDateWiseCaseReport(opts) {
    const options = opts || {};
    const modal = document.getElementById("modalDateWiseCaseReport");
    const titleEl = document.getElementById("dwReportTitle");
    const tbody = document.getElementById("dwReportTableBody");
    const chipsBox = document.getElementById("dwDateChipsContainer");
    const modalDateInp = document.getElementById("dwModalDateInput");
    const bannerDateInp = document.getElementById("mgmtDailyReportDateInput");
    const searchInp = document.getElementById("dwSearchInput");

    if (searchInp) searchInp.value = "";
    if (modal) modal.style.display = "flex";
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9" class="py-8 text-center font-mono text-xs text-outline">Loading case entry details...</td></tr>`;
    }

    const params = new URLSearchParams();
    if (options.date) {
      params.set("date", options.date);
      if (modalDateInp) modalDateInp.value = options.date;
      if (bannerDateInp) bannerDateInp.value = options.date;
    } else if (options.category) {
      params.set("category", options.category);
    } else {
      params.set("category", "actual_all");
    }

    try {
      const res = await fetch(`/api/v1/cases/date-wise-report?${params.toString()}`, {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) {
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="9" class="py-8 text-center font-mono text-xs text-rose-700">Could not load case report (HTTP ${res.status}).</td></tr>`;
        }
        return;
      }
      const data = await res.json();
      _dwCachedCases = Array.isArray(data.cases) ? data.cases : [];
      _dwCurrentTitle = data.title || "Date-wise Case Entry Report";
      if (titleEl) titleEl.textContent = _dwCurrentTitle;
      if (options.category === "today" && data.today_ist) {
        if (modalDateInp) modalDateInp.value = data.today_ist;
        if (bannerDateInp) bannerDateInp.value = data.today_ist;
      } else if (!options.date && modalDateInp) {
        modalDateInp.value = data.today_ist || "";
      }

      if (chipsBox && Array.isArray(data.date_wise_counts)) {
        const selectedDate = options.date || (options.category === "today" ? data.today_ist : "");
        chipsBox.innerHTML = data.date_wise_counts
          .slice(0, 14)
          .map((d) => {
            const isSel = d.date_iso === selectedDate;
            const cls = isSel
              ? "px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-mono text-[11px] font-bold shadow-xs cursor-pointer"
              : "px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100 text-emerald-950 border border-emerald-300 font-mono text-[11px] font-semibold cursor-pointer transition-colors";
            return `<button type="button" onclick="openDateWiseCaseReport({ date: '${d.date_iso}' })" class="${cls}">${_formatDateChipLabel(d.date_iso)}: <strong>${d.count}</strong></button>`;
          })
          .join("");
      }

      renderDateWiseModalRows(_dwCachedCases);
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="9" class="py-8 text-center font-mono text-xs text-rose-700">Network error while loading date-wise report.</td></tr>`;
      }
    }
  }

  function closeDateWiseCaseReport() {
    const modal = document.getElementById("modalDateWiseCaseReport");
    if (modal) modal.style.display = "none";
  }

  function openCaseFromDateWiseReport(caseId) {
    closeDateWiseCaseReport();
    if (!caseId) return;
    try {
      if (typeof activeCaseId !== "undefined") activeCaseId = caseId;
      if (typeof onCaseSelected === "function") onCaseSelected(caseId);
      if (typeof switchMainPortalView === "function") switchMainPortalView("scrutiny");
    } catch (_) {}
  }

  function exportDateWiseReportCsv() {
    if (!_dwCachedCases || !_dwCachedCases.length) {
      alert("No case rows to export.");
      return;
    }
    const headers = ["Sr No", "Entered Date", "Entered Time", "Case Reference", "Applicant Name", "Co-Applicant Name", "Phone", "Bank Name", "Branch", "Loan Type", "Loan Amount", "Executive / Staff", "Status", "Address"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      headers.join(","),
      ..._dwCachedCases.map((c, idx) =>
        [
          idx + 1,
          q(c.date_label),
          q(c.time_label),
          q(c.case_no),
          q(c.applicant_name),
          q(c.co_applicant_name),
          q(c.applicant_phone),
          q(c.bank_name),
          q(c.branch),
          q(c.loan_type),
          q(c.loan_amount || ""),
          q(c.executive),
          q(c.status),
          q(c.target_address),
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `CA_DateWise_Case_Report_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  window.openDateWiseCaseReport = openDateWiseCaseReport;
  window.closeDateWiseCaseReport = closeDateWiseCaseReport;
  window.filterDateWiseModalRows = filterDateWiseModalRows;
  window.openCaseFromDateWiseReport = openCaseFromDateWiseReport;
  window.exportDateWiseReportCsv = exportDateWiseReportCsv;

  // ==========================================
  // STRICT TWO EMPANELLED BANKS & DEDUPLICATED MULTI-FILTER (Bank + Branch + Type of Loan)
  // ==========================================
  const EMPANELLED_BANKS_ONLY = ["Union Bank of India", "Bank of Baroda"];

  const CANONICAL_LOAN_TYPES = [
    "Vehicle Loan",
    "Home Loan",
    "Education Loan",
    "Personal Loan",
    "Business Takeover",
    "Quotation Verification",
    "Pension Loan",
    "BT TOP UP",
    "Machinery Loan",
    "Builder Tie Up",
    "MSME Loan",
    "Cash Credit Loan",
    "Mudra Loan",
    "Others",
  ];

  // Normalize a case's loan_type or case_no prefix into one of the canonical loan types
  function resolveCaseLoanType(c) {
    if (!c) return "";
    const rawLt = String(c.loan_type || c.loan_facility || "").trim();
    const rawCaseNo = String(c.case_no || "").trim().toUpperCase();
    const low = rawLt.toLowerCase();
    if (low.includes("vehicle") || /\bVL\b/.test(rawLt.toUpperCase()) || /-VL[-_\d]/.test(rawCaseNo)) return "Vehicle Loan";
    if (low.includes("home") || low.includes("housing") || /\bHL\b/.test(rawLt.toUpperCase()) || /-HL[-_\d]/.test(rawCaseNo)) return "Home Loan";
    if (low.includes("education") || /\bEL\b/.test(rawLt.toUpperCase()) || /-EL[-_\d]/.test(rawCaseNo)) return "Education Loan";
    if (low.includes("personal") || /\bPL\b/.test(rawLt.toUpperCase()) || /-PL[-_\d]/.test(rawCaseNo)) return "Personal Loan";
    if (low.includes("takeover")) return "Business Takeover";
    if (low.includes("quotation")) return "Quotation Verification";
    if (low.includes("pension")) return "Pension Loan";
    if (low.includes("bt top") || low.includes("top up") || low.includes("top-up")) return "BT TOP UP";
    if (low.includes("machinery")) return "Machinery Loan";
    if (low.includes("builder")) return "Builder Tie Up";
    if (low.includes("msme")) return "MSME Loan";
    if (low.includes("cash credit") || /\bCC\b/.test(rawLt.toUpperCase())) return "Cash Credit Loan";
    if (low.includes("mudra")) return "Mudra Loan";
    for (const t of CANONICAL_LOAN_TYPES) {
      if (t.toLowerCase() === low) return t;
    }
    return rawLt && rawLt.toLowerCase() !== "loan" ? rawLt : "Others";
  }

  function caseMatchesLoanTypeFilter(c, loanTypeFilter) {
    if (!loanTypeFilter || loanTypeFilter === "ALL") return true;
    const normFilter = String(loanTypeFilter).trim().toLowerCase();
    const resolved = resolveCaseLoanType(c).toLowerCase();
    if (resolved === normFilter) return true;
    const rawLt = String((c && (c.loan_type || c.loan_facility)) || "").toLowerCase();
    return rawLt.includes(normFilter);
  }

  const HARDCODED_DEMO_CASE_IDS = new Set([
    "b901fc63-12a8-4e32-9c02-e20984cfb001",
    "c102ad74-23b9-4f43-ad13-f31095d0c002",
    "d203be85-34ca-4a54-be24-a42106e1d003",
    "e304cf96-45db-4b65-cf35-b53217f2e004",
    "f405da07-56ec-4c76-da46-c64328a3f005",
  ]);

  // Authoritative server-side visit telemetry map keyed by canonical UUID and uppercase case_no.
  // Populated synchronously whenever /api/v1/cases or /api/v1/cases/{id}/documents responds.
  const SERVER_CASE_VISIT_TELEMETRY = new Map();

  function recordServerCaseTelemetry(dc) {
    if (!dc || typeof dc !== "object") return;
    const idStr = dc.id ? String(dc.id).trim() : "";
    const cNoStr = dc.case_no ? String(dc.case_no).trim().toUpperCase() : "";
    if (!idStr && !cNoStr) return;
    const info = {
      site_photos_count: typeof dc.site_photos_count === "number" ? dc.site_photos_count : 0,
      has_agent_selfie: Boolean(dc.has_agent_selfie),
      status: dc.status ? String(dc.status).trim().toUpperCase() : null,
      capture_lat: dc.capture_lat != null ? dc.capture_lat : null,
      capture_lon: dc.capture_lon != null ? dc.capture_lon : null,
      distance_m: dc.distance_m != null ? dc.distance_m : null,
    };
    if (idStr) SERVER_CASE_VISIT_TELEMETRY.set(idStr, info);
    if (cNoStr) SERVER_CASE_VISIT_TELEMETRY.set(cNoStr, info);
  }

  // Hook window.fetch so every /api/v1/cases response records site_photos_count & has_agent_selfie
  // before loadDbCasesIntoRegistry() or buildMgmtEntriesFromApi() processes the returned JSON.
  if (typeof window.fetch === "function" && !window.fetch._visitTelemetryHooked) {
    const origFetch = window.fetch;
    const NON_SITE_PHOTO_DOC_TYPES = new Set([
      "AGENT_SELFIE",
      "AADHAAR_CARD",
      "PAN_CARD",
      "PAN_VERIFICATION_REPORT",
      "UTILITY_BILL",
      "SALARY_SLIP",
      "FORM_16",
      "ITR_ACKNOWLEDGEMENT",
      "COMPUTATION_OF_INCOME",
      "PROFIT_LOSS_BALANCE_SHEET",
      "PROPERTY_TITLE_DEED",
      "BANK_STATEMENT",
      "OTHER",
    ]);
    const hookedFetch = async function (input, init) {
      const res = await origFetch.apply(this, arguments);
      try {
        const urlStr = typeof input === "string" ? input : (input && input.url) || "";
        if (urlStr.includes("/api/v1/cases") && res && res.ok) {
          const origJson = res.json.bind(res);
          res.json = async function () {
            const data = await origJson();
            try {
              if (Array.isArray(data)) {
                // Check if this is /api/v1/cases/{id}/documents or /api/v1/cases list
                const docMatch = urlStr.match(/\/api\/v1\/cases\/([^/?#]+)\/documents/);
                if (docMatch) {
                  const cid = decodeURIComponent(docMatch[1]);
                  let livePhotos = 0;
                  let hasSelfie = false;
                  for (const d of data) {
                    if (!d || typeof d !== "object") continue;
                    const dt = String(d.doc_type || "").toUpperCase();
                    if (dt === "AGENT_SELFIE") {
                      hasSelfie = true;
                    } else if (
                      !(d.ocr_data && d.ocr_data.source === "pdf_ingest") &&
                      String(d.folder || "").toLowerCase() !== "kyc" &&
                      !NON_SITE_PHOTO_DOC_TYPES.has(dt)
                    ) {
                      livePhotos++;
                    }
                  }
                  const existingInfo = SERVER_CASE_VISIT_TELEMETRY.get(cid) || {};
                  const updatedInfo = Object.assign({}, existingInfo, {
                    site_photos_count: livePhotos,
                    has_agent_selfie: hasSelfie,
                  });
                  SERVER_CASE_VISIT_TELEMETRY.set(cid, updatedInfo);
                  if (typeof caseRegistry !== "undefined" && caseRegistry && caseRegistry[cid]) {
                    const cObj = caseRegistry[cid];
                    cObj.site_photos_count = livePhotos;
                    cObj.has_agent_selfie = hasSelfie;
                    if (cObj.case_no) {
                      SERVER_CASE_VISIT_TELEMETRY.set(String(cObj.case_no).trim().toUpperCase(), updatedInfo);
                    }
                    syncTelemetryOntoCaseEntry(cObj);
                  }
                } else {
                  data.forEach(recordServerCaseTelemetry);
                }
              } else if (data && typeof data === "object" && data.id && data.case_no) {
                recordServerCaseTelemetry(data);
              }
            } catch (_) {}
            return data;
          };
        }
      } catch (_) {}
      return res;
    };
    hookedFetch._visitTelemetryHooked = true;
    window.fetch = hookedFetch;
  }

  function syncTelemetryOntoCaseEntry(c) {
    if (!c || typeof c !== "object") return;
    const idKey = String(c.db_id || c.server_id || c.id || "").trim();
    const cNoKey = String(c.case_no || "").trim().toUpperCase();
    const info =
      (idKey && SERVER_CASE_VISIT_TELEMETRY.get(idKey)) ||
      (cNoKey && SERVER_CASE_VISIT_TELEMETRY.get(cNoKey)) ||
      null;
    if (info) {
      if (typeof info.site_photos_count === "number") {
        c.site_photos_count = info.site_photos_count;
      }
      if (typeof info.has_agent_selfie === "boolean") {
        c.has_agent_selfie = info.has_agent_selfie;
      }
      if (info.status) {
        c.status = info.status;
      }
      if (c.site_photos_count === 0 && !c.has_agent_selfie) {
        c.distance_m = null;
        c.capture_lat = "—";
        c.capture_lon = "—";
        const st = String(c.status || "").trim().toUpperCase();
        if (st === "IN_PROGRESS" || st === "PENDING_CA_REVIEW") {
          const agentStr = String(c.agent || "").trim().toLowerCase();
          const hasAgent =
            Boolean(c.assigned_agent_id) ||
            Boolean(agentStr && agentStr !== "not yet allotted" && agentStr !== "unassigned" && agentStr !== "—");
          c.status = hasAgent ? "ASSIGNED" : "DRAFT";
        }
      } else if (c.site_photos_count === 0 && c.has_agent_selfie) {
        const st = String(c.status || "").trim().toUpperCase();
        if (st === "PENDING_CA_REVIEW") {
          c.status = "IN_PROGRESS";
        }
      }
    }
  }

  function getCaseSitePhotosCount(c) {
    if (!c || typeof c !== "object") return 0;
    syncTelemetryOntoCaseEntry(c);
    const countLive = (arr) =>
      (arr || []).filter(
        (item) =>
          item &&
          item.is_live &&
          item.src &&
          !String(item.src).includes("photo_pending.svg") &&
          !String(item.src).includes("doc_pending.svg")
      ).length;
    const inMemoryLive =
      countLive(c.residence_photos) +
      countLive(c.work_photos) +
      countLive(c.co_work_photos) +
      (Array.isArray(c.residence_photos_extra) ? c.residence_photos_extra.length : 0) +
      (Array.isArray(c.work_photos_extra) ? c.work_photos_extra.length : 0) +
      (Array.isArray(c.co_work_photos_extra) ? c.co_work_photos_extra.length : 0);
    if (inMemoryLive > 0) return inMemoryLive;
    if (typeof c.site_photos_count === "number" && !isNaN(c.site_photos_count)) {
      return c.site_photos_count;
    }
    return 0;
  }

  function isFieldVisitCompleted(c) {
    if (!c) return false;
    syncTelemetryOntoCaseEntry(c);
    const st = String(c.status || "").trim().toUpperCase();
    // Already certified report with UDIN
    if (st === "CERTIFIED") return true;
    // For any non-certified case, the field visit is ONLY completed and ready for CA review
    // when actual site/office visit photographs have been uploaded (site_photos_count > 0).
    // Any case where photos are NOT uploaded (0 site photos) must NEVER come under
    // "Visit Done — Pending CA Review".
    return getCaseSitePhotosCount(c) > 0;
  }

  function isCaseNotHandedOverToAgent(c) {
    if (!c) return false;
    if (isFieldVisitCompleted(c)) return false;
    const st = String(c.status || "").trim().toUpperCase();
    const agentStr = String(c.agent || "").trim().toLowerCase();
    const hasNoAssignedAgent =
      !c.assigned_agent_id &&
      (!agentStr || agentStr === "not yet allotted" || agentStr === "unassigned" || agentStr === "—");
    return st === "DRAFT" || hasNoAssignedAgent;
  }

  function caseMatchesVisitStatusFilter(c, visitFilter) {
    if (!visitFilter || visitFilter === "ALL") return true;
    const st = String((c && c.status) || "").trim().toUpperCase();
    const done = isFieldVisitCompleted(c);
    const notHandedOver = isCaseNotHandedOverToAgent(c);
    if (visitFilter === "NOT_HANDED_OVER") return notHandedOver;
    if (visitFilter === "VISIT_COMPLETED") return done;
    if (visitFilter === "VISIT_NOT_COMPLETED") return !done && !notHandedOver;
    if (visitFilter === "READY_FOR_SCRUTINY") return done && st !== "CERTIFIED";
    if (visitFilter === "CERTIFIED_ONLY") return st === "CERTIFIED";
    return true;
  }

  // Update the options inside #filterVisitStatusSelect with live counts for the current Bank/Branch/LoanType
  function updateVisitStatusOptionCounts(entries, bankName, branchName, loanType) {
    const visitSel = document.getElementById("filterVisitStatusSelect");
    if (!visitSel) return;
    const normBank = (bankName || "ALL").trim().toLowerCase();
    const normBranch = (branchName || "ALL").trim().toLowerCase();
    let total = 0;
    let notHandedOverCount = 0;
    let visitPendingCount = 0;
    let readyForScrutiny = 0;
    let certified = 0;

    for (const [, c] of entries) {
      if (bankName !== "ALL" && (c.bank || "").trim().toLowerCase() !== normBank) continue;
      if (branchName !== "ALL" && (c.branch || "").trim().toLowerCase() !== normBranch) continue;
      if (!caseMatchesLoanTypeFilter(c, loanType)) continue;
      total++;
      const done = isFieldVisitCompleted(c);
      const st = String(c.status || "").trim().toUpperCase();
      if (done) {
        if (st === "CERTIFIED") certified++;
        else readyForScrutiny++;
      } else if (isCaseNotHandedOverToAgent(c)) {
        notHandedOverCount++;
      } else {
        visitPendingCount++;
      }
    }

    const labels = {
      ALL: `All Cases (${total})`,
      NOT_HANDED_OVER: `📋 Cases Not Handover to Agent (${notHandedOverCount})`,
      VISIT_NOT_COMPLETED: `⏳ Visit Not Completed — Pending Visit (${visitPendingCount})`,
      READY_FOR_SCRUTINY: `🔍 Visit Done — Pending CA Review (${readyForScrutiny})`,
      CERTIFIED_ONLY: `🏅 Report Certified — UDIN (${certified})`,
    };
    Array.from(visitSel.options).forEach((opt) => {
      if (labels[opt.value]) {
        opt.textContent = labels[opt.value];
      }
    });
  }

  // Returns each unique case once (keyed by canonical UUID db_id/id, NEVER both UUID and case_no alias).
  // Also strips out the 5 hardcoded demo seed cases once real database cases have loaded so fake
  // Mumbai/SBI/HDFC/ICICI demo cases never pollute real CA office filters.
  function getDeduplicatedRegistryEntries() {
    if (typeof caseRegistry === "undefined" || !caseRegistry) return [];
    const deletedSet = typeof getDeletedCasesSet === "function" ? getDeletedCasesSet() : new Set();
    const allEntries = Object.entries(caseRegistry);
    const hasRealDbCases = allEntries.some(([, c]) => c && c.db_id && !HARDCODED_DEMO_CASE_IDS.has(String(c.db_id)));

    const seenObjects = new Set();
    const seenCaseIds = new Set();
    const seenCaseNos = new Set();
    const result = [];

    for (const [key, c] of allEntries) {
      if (!c || typeof c !== "object") continue;
      const canonicalId = String(c.db_id || c.server_id || c.id || key).trim();
      if (hasRealDbCases && HARDCODED_DEMO_CASE_IDS.has(canonicalId) && !c.server_id && !c.db_id) {
        continue;
      }
      const cNo = String(c.case_no || "").trim().toUpperCase();
      if (
        deletedSet.has(canonicalId.toUpperCase()) ||
        deletedSet.has(String(key).toUpperCase()) ||
        (c.db_id && deletedSet.has(String(c.db_id).toUpperCase()))
      ) {
        continue;
      }
      // Skip alias key when key === c.case_no and canonical db_id key also exists in caseRegistry
      if (c.db_id && key !== c.db_id && caseRegistry[c.db_id]) {
        continue;
      }
      if (seenObjects.has(c) || seenCaseIds.has(canonicalId.toUpperCase()) || (cNo && seenCaseNos.has(cNo))) {
        continue;
      }
      seenObjects.add(c);
      seenCaseIds.add(canonicalId.toUpperCase());
      if (cNo) seenCaseNos.add(cNo);
      result.push([c.db_id || key, c]);
    }
    return result;
  }

  // Rebuild Branch dropdown options dynamically scoped to the currently selected Bank (or all banks if ALL)
  function updateBranchDropdownForSelectedBank(selectedBank) {
    const bankVal = selectedBank || (document.getElementById("filterBankSelect")?.value) || "ALL";
    const branchSel = document.getElementById("filterBranchSelect");
    if (!branchSel) return;
    const prevBranch = branchSel.value || "ALL";
    const seen = new Set();
    const branches = [];
    getDeduplicatedRegistryEntries().forEach(([, c]) => {
      if (bankVal !== "ALL" && (c.bank || "").trim().toLowerCase() !== bankVal.trim().toLowerCase()) {
        return;
      }
      const b = (c.branch || "").trim();
      if (b && !seen.has(b.toLowerCase())) {
        seen.add(b.toLowerCase());
        branches.push(b);
      }
    });
    branches.sort((a, b) => a.localeCompare(b));
    branchSel.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "ALL";
    allOpt.textContent = bankVal === "ALL" ? `All Branches (${branches.length})` : `All ${bankVal.includes("Union") ? "UBI" : "BOB"} Branches (${branches.length})`;
    branchSel.appendChild(allOpt);
    branches.forEach((b) => {
      const opt = document.createElement("option");
      opt.value = b;
      opt.textContent = b;
      branchSel.appendChild(opt);
    });
    const matchExisting = branches.find((b) => b.toLowerCase() === prevBranch.trim().toLowerCase());
    branchSel.value = matchExisting || "ALL";
  }

  // Unified combined filter for Scrutiny Desk top ribbon: Bank + Branch + Type of Loan + Visit Status (instant & deduplicated!)
  function applyScrutinyTopFilters(triggerSource, opts) {
    const options = opts || {};
    const bankName = document.getElementById("filterBankSelect")?.value || "ALL";
    if (triggerSource === "bank" || triggerSource === "dbRefresh" || triggerSource === "init") {
      updateBranchDropdownForSelectedBank(bankName);
    }
    const branchName = document.getElementById("filterBranchSelect")?.value || "ALL";
    const loanType = document.getElementById("filterLoanTypeSelect")?.value || "ALL";
    const visitStatus = document.getElementById("filterVisitStatusSelect")?.value || "ALL";

    const caseSelect = document.getElementById("caseSelectorSelect");
    if (!caseSelect) return;
    const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : caseSelect.value;

    const entries = getDeduplicatedRegistryEntries();
    // Update live counts inside the Visit Status dropdown options
    updateVisitStatusOptionCounts(entries, bankName, branchName, loanType);

    // Sort newest first so latest cases appear at the top of the dropdown
    entries.sort(([, a], [, b]) => {
      const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
      return tB - tA;
    });

    const normBank = bankName.trim().toLowerCase();
    const normBranch = branchName.trim().toLowerCase();
    let count = 0;
    let firstMatch = null;
    let stillHasPrev = false;

    const frag = document.createDocumentFragment();
    for (const [id, c] of entries) {
      if (bankName !== "ALL" && (c.bank || "").trim().toLowerCase() !== normBank) continue;
      if (branchName !== "ALL" && (c.branch || "").trim().toLowerCase() !== normBranch) continue;
      if (!caseMatchesLoanTypeFilter(c, loanType)) continue;
      if (!caseMatchesVisitStatusFilter(c, visitStatus)) continue;

      const opt = document.createElement("option");
      opt.value = id;
      const dateStr = c.created_at && typeof fmtCaseOptDate === "function" ? ` (${fmtCaseOptDate(c.created_at)})` : "";
      const ltLabel = resolveCaseLoanType(c);
      const ltShort = ltLabel && ltLabel !== "Others" ? ` • ${ltLabel}` : "";
      const visitTag = isFieldVisitCompleted(c)
        ? (String(c.status || "").toUpperCase() === "CERTIFIED" ? " [🏅 Certified]" : " [✓ Visit Done]")
        : (isCaseNotHandedOverToAgent(c) ? " [📋 Not Handover]" : " [⏳ Visit Pending]");
      opt.textContent = `[${c.case_no}] - ${c.applicant_name}${dateStr} | ${c.bank} (${c.branch})${ltShort}${visitTag}`;
      frag.appendChild(opt);
      if (!firstMatch) firstMatch = id;
      if (prevActiveId && id === prevActiveId) stillHasPrev = true;
      count++;
    }

    caseSelect.innerHTML = "";
    caseSelect.appendChild(frag);

    const totalEl = document.getElementById("totalCaseCount");
    if (totalEl) totalEl.textContent = count;

    const targetCaseId = stillHasPrev ? prevActiveId : firstMatch;
    if (targetCaseId) {
      caseSelect.value = targetCaseId;
      // Keep the displayed status badge on the Scrutiny Desk in sync if the open case's status was healed
      if (typeof caseRegistry !== "undefined" && caseRegistry && caseRegistry[targetCaseId]) {
        syncTelemetryOntoCaseEntry(caseRegistry[targetCaseId]);
        if (targetCaseId === prevActiveId) {
          const statusEl = document.getElementById("dispCaseStatus");
          if (statusEl && caseRegistry[targetCaseId].status) {
            statusEl.textContent = caseRegistry[targetCaseId].status;
          }
        }
      }
      // Whenever the active case actually changes (e.g. the previous case does not match the active filter),
      // load the newly selected firstMatch case onto the Scrutiny Desk so the desk always matches the dropdown!
      // When targetCaseId === prevActiveId (same case stays open), skip onCaseSelected so filtering is instant.
      if (targetCaseId !== prevActiveId && typeof onCaseSelected === "function") {
        onCaseSelected(targetCaseId);
      }
    } else {
      const emptyOpt = document.createElement("option");
      emptyOpt.value = "";
      emptyOpt.textContent = "— No cases match the selected Bank / Branch / Loan Type / Visit filter —";
      caseSelect.appendChild(emptyOpt);
    }
  }

  function enforceTwoEmpanelledBanks() {
    window.getDistinctCaseBanks = function () {
      return EMPANELLED_BANKS_ONLY.slice();
    };
    window.rebuildBankFilterOptions = function () {
      const banks = EMPANELLED_BANKS_ONLY.slice();
      if (typeof fillBranchSelect === "function") {
        fillBranchSelect("filterBankSelect", `All Empanelled Banks (${banks.length})`, banks);
        fillBranchSelect("mgmtFilterBank", "All Empanelled Banks (બધી બેંક)", banks);
      }
      // Every time loadDbCasesIntoRegistry() finishes (on initial load and every 45s poll),
      // it calls rebuildBankFilterOptions(). Re-apply the Scrutiny Desk top filters here
      // (with skipCaseLoad=true so the open case isn't interrupted) so any active Visit Status /
      // Bank / Branch / Loan Type filter stays 100% enforced and never gets wiped by newly arrived DB cases!
      applyScrutinyTopFilters("dbRefresh", { skipCaseLoad: true });
    };
    window.onBankFilterChanged = function () {
      applyScrutinyTopFilters("bank");
    };
    window.onBranchFilterChanged = function () {
      applyScrutinyTopFilters("branch");
    };
    window.onLoanTypeFilterChanged = function () {
      applyScrutinyTopFilters("loanType");
    };
    window.onVisitStatusFilterChanged = function () {
      applyScrutinyTopFilters("visitStatus");
    };

    // Directly bind native 'change' event listeners on all 4 Scrutiny Desk filter <select> elements
    // as a rock-solid guarantee that selecting any filter fires immediately with zero delay.
    [
      ["filterBankSelect", "bank"],
      ["filterBranchSelect", "branch"],
      ["filterLoanTypeSelect", "loanType"],
      ["filterVisitStatusSelect", "visitStatus"],
    ].forEach(([elId, src]) => {
      const el = document.getElementById(elId);
      if (el && !el._scrutinyFilterBound) {
        el._scrutinyFilterBound = true;
        el.onchange = function () {
          applyScrutinyTopFilters(src);
        };
      }
    });

    // Also enhance Management Portal filter & reset to support #mgmtFilterLoanType and NOT_HANDED_OVER / VISIT_NOT_COMPLETED
    if (typeof window.applyManagementFilters === "function" && !window.applyManagementFilters._loanTypeEnhanced) {
      const origApplyMgmt = window.applyManagementFilters;
      const wrappedApplyMgmt = function () {
        const statusSel = document.getElementById("mgmtFilterStatus");
        const specialVisitFilter =
          statusSel &&
          (statusSel.value === "NOT_HANDED_OVER" ||
            statusSel.value === "VISIT_COMPLETED" ||
            statusSel.value === "VISIT_NOT_COMPLETED")
            ? statusSel.value
            : null;
        if (specialVisitFilter && statusSel) {
          // Temporarily set to ALL so origApplyMgmt renders all rows matching Month/Bank/Branch/Staff/Search,
          // then filter rows by Handover / Visit Completed vs Not Completed + Loan Type below.
          statusSel.value = "ALL";
        }
        try {
          origApplyMgmt.apply(this, arguments);
        } finally {
          if (specialVisitFilter && statusSel) {
            statusSel.value = specialVisitFilter;
          }
        }
        try {
          const ltFilter = document.getElementById("mgmtFilterLoanType")?.value || "ALL";
          if (ltFilter === "ALL" && !specialVisitFilter) return;
          const tbody = document.getElementById("mgmtTableBody");
          if (!tbody) return;
          const rows = Array.from(tbody.querySelectorAll("tr"));
          let visibleCount = 0;
          rows.forEach((tr) => {
            const text = (tr.textContent || "").toLowerCase();
            if (text.includes("no case records match")) return;
            let matchesLt = true;
            if (ltFilter !== "ALL") {
              const normLt = ltFilter.trim().toLowerCase();
              const shortCode =
                normLt === "vehicle loan" ? "-vl-" :
                normLt === "home loan" ? "-hl-" :
                normLt === "education loan" ? "-el-" :
                normLt === "personal loan" ? "-pl-" : "";
              matchesLt = text.includes(normLt) || Boolean(shortCode && text.includes(shortCode));
            }
            let matchesVisit = true;
            if (specialVisitFilter) {
              const rowCaseNo = (tr.querySelector("td div")?.textContent || "").trim();
              const rowCaseObj =
                rowCaseNo && typeof caseRegistry !== "undefined" && caseRegistry
                  ? caseRegistry[rowCaseNo]
                  : null;
              let isRowVisitCompleted = false;
              let isRowNotHandedOver = false;
              if (rowCaseObj) {
                isRowVisitCompleted = isFieldVisitCompleted(rowCaseObj);
                isRowNotHandedOver = isCaseNotHandedOverToAgent(rowCaseObj);
              } else {
                isRowVisitCompleted = text.includes("certified (udin)");
                isRowNotHandedOver =
                  !isRowVisitCompleted &&
                  (text.includes("not yet started") || text.includes("not yet allotted"));
              }
              if (specialVisitFilter === "NOT_HANDED_OVER") {
                matchesVisit = isRowNotHandedOver;
              } else if (specialVisitFilter === "VISIT_NOT_COMPLETED") {
                matchesVisit = !isRowVisitCompleted && !isRowNotHandedOver;
              } else {
                matchesVisit = isRowVisitCompleted;
              }
            }
            const show = matchesLt && matchesVisit;
            tr.style.display = show ? "" : "none";
            if (show) visibleCount++;
          });
          const countBadge = document.getElementById("mgmtFilteredCount");
          if (countBadge) countBadge.textContent = `${visibleCount} Cases Found`;
        } catch (_) {}
      };
      wrappedApplyMgmt._loanTypeEnhanced = true;
      window.applyManagementFilters = wrappedApplyMgmt;
    }

    if (typeof window.resetManagementFilters === "function" && !window.resetManagementFilters._loanTypeEnhanced) {
      const origResetMgmt = window.resetManagementFilters;
      const wrappedResetMgmt = function () {
        const ltEl = document.getElementById("mgmtFilterLoanType");
        if (ltEl) ltEl.value = "ALL";
        const dfEl = document.getElementById("mgmtDateFrom");
        const dtEl = document.getElementById("mgmtDateTo");
        if (dfEl) dfEl.value = "";
        if (dtEl) dtEl.value = "";
        return origResetMgmt.apply(this, arguments);
      };
      wrappedResetMgmt._loanTypeEnhanced = true;
      window.resetManagementFilters = wrappedResetMgmt;
    }

    if (typeof window.rebuildBankFilterOptions === "function") {
      window.rebuildBankFilterOptions();
    }
    applyScrutinyTopFilters("init");
  }
  enforceTwoEmpanelledBanks();

  // ==========================================
  // WHATSAPP HANDOVER MESSAGE WITH APPLICANT/CO-APPLICANT MOBILES & CO-APPLICANT OFFICE ADDRESS
  // ==========================================
  window.generateHandoverMessage = function () {
    const c =
      typeof caseRegistry !== "undefined" &&
      typeof activeCaseId !== "undefined" &&
      caseRegistry[activeCaseId]
        ? caseRegistry[activeCaseId]
        : {};
    const caseNo = c.case_no || "CASE-2026-001";
    const applicant = c.applicant_name || "Applicant";
    const bank = c.bank || "Empanelled Bank";
    const branch = c.branch || "";
    const address = c.address || "";
    const officeAddress = c.office_address || "";
    const coApplicantAddress = c.co_applicant_address || "";
    let ffdObj = {};
    try {
      ffdObj =
        typeof c.field_form_data === "string"
          ? JSON.parse(c.field_form_data || "{}")
          : c.field_form_data || {};
    } catch (_) {
      ffdObj = {};
    }
    const offCoObj =
      ffdObj && typeof ffdObj.office_details_co === "object" && ffdObj.office_details_co
        ? ffdObj.office_details_co
        : {};
    const applicantPhone = String(
      c.phone || c.applicant_phone || ffdObj.contact_number || ""
    ).trim();
    const coApplicantPhone = String(
      c.co_applicant_phone || ffdObj.co_applicant_contact || offCoObj.contact_number || ""
    ).trim();
    const coApplicantOfficeAddress = String(
      c.co_applicant_office_address || offCoObj.address || offCoObj.firm_name || ""
    ).trim();
    const isMultiApplicant = Boolean(
      String(c.co_applicant_name || "").trim() || coApplicantAddress || coApplicantOfficeAddress
    );

    const user = document.getElementById("hoCredUser")
      ? document.getElementById("hoCredUser").textContent
      : "agent1";
    const pass = document.getElementById("hoCredPass")
      ? document.getElementById("hoCredPass").textContent
      : "agent1@123";
    const pwaLink = `${window.location.origin}/pwa?case=${encodeURIComponent(caseNo)}`;

    const applicantPhoneLine = applicantPhone
      ? `📞 *Applicant Mobile:* ${applicantPhone}\n`
      : "";
    const coLine = c.co_applicant_name
      ? `👥 *Co-Applicant:* ${c.co_applicant_name} (separate office verification required)\n`
      : "";
    const coPhoneLine =
      isMultiApplicant && coApplicantPhone
        ? `📞 *Co-Applicant Mobile:* ${coApplicantPhone}\n`
        : "";

    let extraCoApplicantsLines = "";
    let ffForHandover = {};
    try {
      ffForHandover = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : (c.field_form_data || {});
    } catch (_) {
      ffForHandover = {};
    }
    const extraOffMap = (ffForHandover && typeof ffForHandover.extra_office_visits === "object" && ffForHandover.extra_office_visits) || {};
    const extraCosArr = Array.isArray(ffForHandover && ffForHandover.extra_co_applicants) ? ffForHandover.extra_co_applicants : [];
    const incAppMap = (ffForHandover && ffForHandover.income_status && ffForHandover.income_status.applicants) || {};
    [3, 4, 5, 6, 7, 8].forEach((slotNum) => {
      const sName = String(c[`applicant_${slotNum}_name`] || "").trim();
      const sPhone = String(c[`applicant_${slotNum}_phone`] || "").trim();
      const sAddr = String(c[`applicant_${slotNum}_address`] || "").trim();
      const ecMatch = extraCosArr.find((x) => x && Number(x.slot) === slotNum) || {};
      const slotOffCfg = extraOffMap[String(slotNum)] || {};
      const incSlot = incAppMap[String(slotNum)] || {};
      const sOffAddr = String(
        slotOffCfg.address ||
        (ecMatch.office_details && ecMatch.office_details.address) ||
        (incSlot.has_income && incSlot.work_mode === "OFFICE" ? incSlot.office_address : "") ||
        ""
      ).trim();
      const sNeedsOff = Boolean(slotOffCfg.enabled || ecMatch.needs_office_visit || sOffAddr);
      if (sName) {
        extraCoApplicantsLines += `👥 *Co-Applicant ${slotNum - 1}:* ${sName}\n`;
        if (sPhone) {
          extraCoApplicantsLines += `📞 *Co-Applicant ${slotNum - 1} Mobile:* ${sPhone}\n`;
        }
        if (sAddr) {
          extraCoApplicantsLines += `🏠 *Co-Applicant ${slotNum - 1} Residence Address:* ${sAddr}\n`;
        }
        if (sOffAddr) {
          extraCoApplicantsLines += `🏢 *Co-Applicant ${slotNum - 1} Office / Workplace Address:* ${sOffAddr}\n`;
        } else if (sNeedsOff) {
          extraCoApplicantsLines += `🏢 *Co-Applicant ${slotNum - 1} Office Visit:* Required (check PWA)\n`;
        }
      }
    });

    const officeLine = officeAddress ? `🏢 *Office / Workplace Address:* ${officeAddress}\n` : "";
    const coResidenceLine = coApplicantAddress
      ? `🏠 *Co-Applicant Residence Address (separate from applicant):* ${coApplicantAddress}\n`
      : "";
    const coOfficeLine =
      isMultiApplicant && coApplicantOfficeAddress
        ? `🏢 *Co-Applicant Office / Workplace Address:* ${coApplicantOfficeAddress}\n`
        : "";

    return (
      `🏛️ *NAIMISH N. SHAH & CO. CHARTERED ACCOUNTANTS*\n*Contact Point Verification (CPV) Order*\n\n` +
      `📋 *Case No:* ${caseNo}\n` +
      `👤 *Borrower:* ${applicant}\n` +
      applicantPhoneLine +
      coLine +
      coPhoneLine +
      extraCoApplicantsLines +
      `🏦 *Bank:* ${bank} (${branch})\n` +
      `🏠 *Residence Address:* ${address}\n` +
      officeLine +
      coResidenceLine +
      coOfficeLine +
      `\n` +
      `📲 *Open Field Agent Mobile PWA Link:*\n${pwaLink}\n\n` +
      `🔑 *Agent Login Credentials:*\n` +
      `• *Username:* ${user}\n` +
      `• *Password:* ${pass}`
    );
  };

  // ==========================================
  // UNLOCK GENDER IN EDIT CASE MODAL & AUTO-SYNC WITH MR. / MRS. / MISS. SALUTATION
  // ==========================================
  function inferGenderFromApplicantName(nameStr, fallbackGender) {
    const clean = String(nameStr || "").trim();
    if (/^(?:mrs\.?|miss\.?|ms\.?|smt\.?|kum\.?|kumari\.?)\s+/i.test(clean)) {
      return "Female";
    }
    if (/^(?:mr\.?|shri\.?)\s+/i.test(clean)) {
      return "Male";
    }
    if (fallbackGender && /^(?:male|female)$/i.test(String(fallbackGender).trim())) {
      return String(fallbackGender).trim().toLowerCase() === "female" ? "Female" : "Male";
    }
    return "Male";
  }

  function installEditModalGenderEnhancements() {
    const origOpenEditCaseModal = window.openEditCaseModal;
    if (typeof origOpenEditCaseModal === "function" && !origOpenEditCaseModal._genderEnhanced) {
      const wrappedOpen = async function (caseId) {
        const res = await origOpenEditCaseModal.apply(this, arguments);
        try {
          const cId = caseId || (typeof activeCaseId !== "undefined" ? activeCaseId : null);
          const c = (typeof caseRegistry !== "undefined" && cId && caseRegistry[cId]) ? caseRegistry[cId] : {};
          let ffObj = {};
          try {
            ffObj = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : (c.field_form_data || {});
          } catch (_) {
            ffObj = {};
          }
          const genderEl = document.getElementById("ecGender");
          const nameEl = document.getElementById("ecApplicantName");
          if (genderEl) {
            genderEl.disabled = false;
            const savedGender = c.gender || ffObj.gender || ffObj.applicant_gender || null;
            const currentName = (nameEl && nameEl.value) || c.applicant_name || "";
            genderEl.value = inferGenderFromApplicantName(currentName, savedGender);
          }
          ["ecPan", "ecAadhaar", "ecDob"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.readOnly = false;
          });
        } catch (_) {}
        return res;
      };
      wrappedOpen._genderEnhanced = true;
      window.openEditCaseModal = wrappedOpen;
    }

    const origSetSalutation = window.setEditNameSalutation;
    if (typeof origSetSalutation === "function" && !origSetSalutation._genderEnhanced) {
      const wrappedSalutation = function (inputId, salutation) {
        const res = origSetSalutation.apply(this, arguments);
        try {
          if (inputId === "ecApplicantName") {
            const genderEl = document.getElementById("ecGender");
            if (genderEl) {
              genderEl.disabled = false;
              const sal = String(salutation || "").toLowerCase();
              if (sal.startsWith("mr.") || sal === "mr") {
                genderEl.value = "Male";
              } else if (sal.startsWith("mrs") || sal.startsWith("miss") || sal.startsWith("ms")) {
                genderEl.value = "Female";
              }
            }
          }
        } catch (_) {}
        return res;
      };
      wrappedSalutation._genderEnhanced = true;
      window.setEditNameSalutation = wrappedSalutation;
    }

    const origHandleSaveCaseEdit = window.handleSaveCaseEdit;
    if (typeof origHandleSaveCaseEdit === "function" && !origHandleSaveCaseEdit._genderEnhanced) {
      const wrappedSave = async function (e) {
        const cId = document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : null;
        const genderEl = document.getElementById("ecGender");
        const chosenGender = genderEl ? genderEl.value : null;
        const panEl = document.getElementById("ecPan");
        const aadhaarEl = document.getElementById("ecAadhaar");
        const dobEl = document.getElementById("ecDob");
        const chosenPan = panEl ? panEl.value.trim() : "";
        const chosenAadhaar = aadhaarEl ? aadhaarEl.value.trim() : "";
        const chosenDob = dobEl ? dobEl.value.trim() : "";

        const res = await origHandleSaveCaseEdit.apply(this, arguments);
        try {
          const c = (typeof caseRegistry !== "undefined" && cId && caseRegistry[cId]) ? caseRegistry[cId] : null;
          if (c) {
            if (chosenGender) c.gender = chosenGender;
            if (chosenPan) c.pan = chosenPan;
            if (chosenAadhaar) c.aadhaar_masked = chosenAadhaar;
            if (chosenDob) c.dob = chosenDob;
            const serverId = (typeof gfServerId === "function" && gfServerId(c)) || c.db_id || cId;
            if (serverId && chosenGender && typeof authHeaders === "function") {
              fetch(`/api/v1/cases/${encodeURIComponent(serverId)}/report-fields`, {
                method: "PATCH",
                headers: authHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ gender: chosenGender, applicant_gender: chosenGender }),
              }).catch(() => {});
            }
            if (typeof activeCaseId !== "undefined" && cId === activeCaseId && typeof onCaseSelected === "function") {
              onCaseSelected(cId);
            }
          }
        } catch (_) {}
        return res;
      };
      wrappedSave._genderEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }

    const nameInput = document.getElementById("ecApplicantName");
    if (nameInput && !nameInput._genderSyncBound) {
      nameInput._genderSyncBound = true;
      nameInput.addEventListener("input", () => {
        const genderEl = document.getElementById("ecGender");
        if (!genderEl) return;
        const val = nameInput.value.trim();
        if (/^(?:mrs\.?|miss\.?|ms\.?|smt\.?|kum\.?|kumari\.?)\s+/i.test(val)) {
          genderEl.value = "Female";
        } else if (/^(?:mr\.?|shri\.?)\s+/i.test(val)) {
          genderEl.value = "Male";
        }
      });
    }
  }
  installEditModalGenderEnhancements();

  // ==========================================
  // PURELY ADDITIVE: FIELD AGENT-WISE ACTIVITY, CASE, FORM & PHOTO TRACE
  // ==========================================
  let _agentTraceData = null; // { agents: [], cases_trace: [], agent_events: [] }
  let _alViewMode = "timeline"; // "timeline" | "agent_trace"
  let _rawTimelineEntries = [];

  const _escHtml = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function switchActivityLogViewMode(mode) {
    _alViewMode = mode === "agent_trace" ? "agent_trace" : "timeline";
    const timelineWrap = document.getElementById("alTimelineViewWrap");
    const traceWrap = document.getElementById("alAgentTraceViewWrap");
    const btnTimeline = document.getElementById("alViewBtnTimeline");
    const btnTrace = document.getElementById("alViewBtnAgentTrace");
    const actionFilter = document.getElementById("alActionFilter");

    if (timelineWrap) timelineWrap.style.display = _alViewMode === "timeline" ? "block" : "none";
    if (traceWrap) traceWrap.style.display = _alViewMode === "agent_trace" ? "block" : "none";
    if (actionFilter) actionFilter.style.display = _alViewMode === "timeline" ? "" : "none";

    if (btnTimeline) {
      btnTimeline.className =
        _alViewMode === "timeline"
          ? "px-2.5 py-1 rounded-md font-bold bg-primary-container text-white shadow-2xs transition-all cursor-pointer"
          : "px-2.5 py-1 rounded-md font-semibold text-on-surface-variant hover:text-on-surface transition-all cursor-pointer";
    }
    if (btnTrace) {
      btnTrace.className =
        _alViewMode === "agent_trace"
          ? "px-2.5 py-1 rounded-md font-bold bg-primary-container text-white shadow-2xs transition-all cursor-pointer"
          : "px-2.5 py-1 rounded-md font-semibold text-on-surface-variant hover:text-on-surface transition-all cursor-pointer";
    }

    if (_alViewMode === "agent_trace") {
      if (!_agentTraceData) {
        loadAgentWiseActivityTrace();
      } else {
        renderAlAgentTraceTable();
      }
    } else {
      renderFilteredTimelineRows();
    }
  }

  function selectFieldAgentInActivityLog(agentId) {
    const sel = document.getElementById("alAgentFilter");
    if (sel) {
      // Toggle back to ALL if clicking the already-selected agent card while in agent_trace mode
      if (sel.value === agentId && _alViewMode === "agent_trace") {
        sel.value = "ALL";
      } else {
        sel.value = agentId || "ALL";
      }
    }
    switchActivityLogViewMode("agent_trace");
    renderAgentSummaryCardsStrip();
    renderAlAgentTraceTable();
  }

  function selectFieldAgentInAalModal(agentId) {
    const sel = document.getElementById("aalAgentFilter");
    if (sel) {
      sel.value = sel.value === agentId ? "ALL" : (agentId || "ALL");
    }
    renderAalAgentCards();
    renderEnhancedAgentTraceInAal();
  }

  function openCaseFromActivityTrace(caseId) {
    if (!caseId) return;
    if (typeof closeActivityLog === "function") closeActivityLog();
    if (typeof closeAgentActivityLog === "function") closeAgentActivityLog();
    try {
      if (typeof activeCaseId !== "undefined") activeCaseId = caseId;
      if (typeof onCaseSelected === "function") onCaseSelected(caseId);
      if (typeof switchMainPortalView === "function") switchMainPortalView("scrutiny");
    } catch (_) {}
  }

  function _buildAgentCardHtml(ag, selectedAgentId, clickFnName) {
    const isSel = selectedAgentId && String(selectedAgentId) === String(ag.agent_id);
    const borderCls = isSel
      ? "border-2 border-primary-container bg-blue-50/90 ring-2 ring-primary-container/20 shadow-sm"
      : "border border-outline-variant bg-white hover:border-primary-container/60 hover:bg-surface-container-low/60 shadow-2xs";
    const onlineBadge = ag.is_online_now
      ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-mono text-[9px] font-bold"><span class="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-ping"></span>Online</span>`
      : `<span class="font-mono text-[9px] text-outline">${_escHtml(ag.username)}</span>`;
    return `
      <div onclick="${clickFnName}('${_escHtml(ag.agent_id)}')" class="p-2.5 rounded-xl ${borderCls} cursor-pointer transition-all space-y-1.5">
        <div class="flex items-center justify-between gap-1">
          <div class="font-headline font-bold text-xs text-on-surface truncate">👤 ${_escHtml(ag.agent_name)}</div>
          ${onlineBadge}
        </div>
        <div class="grid grid-cols-3 gap-1 text-center font-mono text-[10px]">
          <div class="p-1 rounded bg-slate-100 border border-slate-200">
            <div class="font-bold text-slate-900 text-xs">${ag.total_cases_taken || 0}</div>
            <div class="text-[8px] text-slate-600 uppercase">Cases Taken</div>
          </div>
          <div class="p-1 rounded bg-emerald-50 border border-emerald-200">
            <div class="font-bold text-emerald-800 text-xs">${ag.visits_completed || 0}</div>
            <div class="text-[8px] text-emerald-700 uppercase">Visit Done</div>
          </div>
          <div class="p-1 rounded bg-amber-50 border border-amber-200">
            <div class="font-bold text-amber-800 text-xs">${ag.visits_pending || 0}</div>
            <div class="text-[8px] text-amber-700 uppercase">Pending</div>
          </div>
        </div>
        <div class="flex items-center justify-between text-[10px] font-mono pt-0.5 border-t border-slate-200/80 text-slate-700">
          <span>📝 Forms: <strong>${ag.forms_submitted || 0}</strong></span>
          <span>📸 Photos: <strong>${ag.total_photos_uploaded || 0}</strong></span>
          <span>🤳 Selfies: <strong>${ag.total_selfies_uploaded || 0}</strong></span>
        </div>
        <div class="text-[9px] font-mono text-outline truncate">
          Last: <span class="text-on-surface font-semibold">${_escHtml(ag.last_active_ist)}</span>${ag.latest_case_no && ag.latest_case_no !== "—" ? ` • <span class="text-primary-container font-bold">${_escHtml(ag.latest_case_no)}</span>` : ""}
        </div>
      </div>`;
  }

  function renderAgentSummaryCardsStrip() {
    const strip = document.getElementById("alAgentCardsStrip");
    const totalsBadge = document.getElementById("alAgentSummaryTotalsBadge");
    const sel = document.getElementById("alAgentFilter");
    if (!strip || !_agentTraceData) return;
    const agents = _agentTraceData.agents || [];
    const selectedId = sel ? sel.value : "ALL";

    const totCases = agents.reduce((s, a) => s + (a.total_cases_taken || 0), 0);
    const totDone = agents.reduce((s, a) => s + (a.visits_completed || 0), 0);
    const totForms = agents.reduce((s, a) => s + (a.forms_submitted || 0), 0);
    const totPhotos = agents.reduce((s, a) => s + (a.total_photos_uploaded || 0), 0);
    if (totalsBadge) {
      totalsBadge.textContent = `${agents.length} Field Agents • ${totCases} Cases Allotted • ${totDone} Visits Done • ${totForms} Forms • ${totPhotos} Photos Uploaded`;
    }

    if (!agents.length) {
      strip.innerHTML = `<div class="col-span-4 text-center py-3 text-xs font-mono text-outline">No field agents registered.</div>`;
      return;
    }
    strip.innerHTML = agents.map((ag) => _buildAgentCardHtml(ag, selectedId, "selectFieldAgentInActivityLog")).join("");
  }

  function renderAalAgentCards() {
    const box = document.getElementById("aalAgentCardsContainer");
    const sel = document.getElementById("aalAgentFilter");
    if (!box || !_agentTraceData) return;
    const agents = _agentTraceData.agents || [];
    const selectedId = sel ? sel.value : "ALL";
    box.innerHTML = agents.map((ag) => _buildAgentCardHtml(ag, selectedId, "selectFieldAgentInAalModal")).join("");
  }

  function populateAlAgentFilterOptions() {
    if (!_agentTraceData) return;
    const agents = _agentTraceData.agents || [];
    const alSel = document.getElementById("alAgentFilter");
    if (alSel) {
      const prev = alSel.value || "ALL";
      alSel.innerHTML =
        `<option value="ALL">👤 All Users &amp; Field Agents</option>` +
        `<option value="ONLY_AGENTS">⚡ All Field Agents (PWA Activity)</option>` +
        agents
          .map(
            (a) =>
              `<option value="${_escHtml(a.agent_id)}">👤 ${_escHtml(a.agent_name)} (${a.total_cases_taken || 0} Cases • ${a.total_photos_uploaded || 0} Photos)</option>`
          )
          .join("");
      if (Array.from(alSel.options).some((o) => o.value === prev)) {
        alSel.value = prev;
      }
    }

    const aalSel = document.getElementById("aalAgentFilter");
    if (aalSel) {
      const prevAal = aalSel.value || "ALL";
      aalSel.innerHTML =
        `<option value="ALL">All Field Agents (${agents.length})</option>` +
        agents
          .map(
            (a) =>
              `<option value="${_escHtml(a.agent_id)}">👤 ${_escHtml(a.agent_name)} (${a.total_cases_taken || 0} Cases • ${a.visits_completed || 0} Done)</option>`
          )
          .join("") +
        `<option value="UNASSIGNED">📋 Cases Not Handover to Agent</option>`;
      if (Array.from(aalSel.options).some((o) => o.value === prevAal)) {
        aalSel.value = prevAal;
      }
    }
  }

  function _renderTraceTableRowsHtml(casesList) {
    if (!casesList || !casesList.length) {
      return `<tr><td colspan="7" class="py-8 text-center font-mono text-xs text-outline">No matching cases found for the selected Field Agent / filter.</td></tr>`;
    }
    return casesList
      .map((c) => {
        const selfie = c.selfie || {};
        const photos = c.photos || {};
        const form = c.form || {};

        // 1. Selfie Column HTML
        let selfieHtml = "";
        if (selfie.uploaded) {
          const distBadge =
            typeof selfie.distance_m === "number"
              ? `<div class="text-[10px] font-mono ${selfie.distance_m <= 150 ? "text-emerald-700" : "text-rose-700"} font-bold">● ${selfie.distance_m}m (${selfie.distance_m <= 150 ? "COMPLIANT" : "BREACH"})</div>`
              : "";
          selfieHtml = `
            <div class="flex items-start gap-2">
              <img src="${_escHtml(selfie.thumb_url || selfie.url)}" onclick="window.open('${_escHtml(selfie.url)}', '_blank')" class="w-10 h-10 rounded-lg object-cover border border-emerald-400 cursor-pointer shrink-0 shadow-2xs" title="Click to inspect full Attendance Selfie"/>
              <div class="min-w-0">
                <span class="inline-block px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono text-[9px] font-bold">✓ SELFIE UPLOADED</span>
                <div class="font-mono text-[10px] text-outline mt-0.5">${_escHtml(selfie.captured_at_ist || "")}</div>
                ${distBadge}
              </div>
            </div>`;
        } else {
          selfieHtml = `
            <span class="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 font-mono text-[9px] font-bold">⏳ NO SELFIE YET</span>
            <div class="font-mono text-[10px] text-outline mt-0.5">Not yet captured</div>`;
        }

        // 2. Photos Uploaded Column HTML
        const totPhotos = photos.total_site_photos || 0;
        const resSlots = photos.residence_slots || [];
        const workSlots = photos.work_slots || [];
        const coWorkSlots = photos.co_work_slots || [];
        const allSlots = [...resSlots, ...workSlots, ...coWorkSlots];

        let photosHtml = "";
        if (totPhotos > 0) {
          const resPills = [1, 2, 3, 4]
            .map((s) => {
              const found = resSlots.find((x) => x.slot === s);
              return found
                ? `<a href="${_escHtml(found.url)}" target="_blank" class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono text-[9px] font-bold hover:bg-emerald-200" title="Residence Slot ${s}: ${_escHtml(found.filename)} (${_escHtml(found.captured_at_ist)})">H${s}✓</a>`
                : `<span class="px-1 py-0.5 rounded bg-slate-100 text-slate-400 font-mono text-[9px]">H${s}</span>`;
            })
            .join(" ");
          const workPills =
            workSlots.length > 0
              ? `<div class="flex items-center gap-1 flex-wrap mt-1"><span class="font-mono text-[9px] text-outline">Office (${workSlots.length}/4):</span>` +
                [1, 2, 3, 4]
                  .map((s) => {
                    const found = workSlots.find((x) => x.slot === s);
                    return found
                      ? `<a href="${_escHtml(found.url)}" target="_blank" class="px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 border border-blue-300 font-mono text-[9px] font-bold hover:bg-blue-200" title="Office Slot ${s}: ${_escHtml(found.filename)} (${_escHtml(found.captured_at_ist)})">W${s}✓</a>`
                      : `<span class="px-1 py-0.5 rounded bg-slate-100 text-slate-400 font-mono text-[9px]">W${s}</span>`;
                  })
                  .join(" ") +
                `</div>`
              : "";
          const thumbsRow = allSlots
            .slice(0, 6)
            .map(
              (sl) =>
                `<img src="${_escHtml(sl.thumb_url || sl.url)}" onclick="window.open('${_escHtml(sl.url)}', '_blank')" class="w-8 h-8 rounded object-cover border border-outline-variant cursor-pointer hover:scale-105 transition-transform" title="${_escHtml(sl.folder)} Slot ${sl.slot} • ${_escHtml(sl.filename)} • ${_escHtml(sl.captured_at_ist)}"/>`
            )
            .join("");

          photosHtml = `
            <div class="space-y-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-1.5 py-0.5 rounded bg-emerald-700 text-white font-mono text-[9px] font-bold">📸 ${totPhotos} Photo${totPhotos === 1 ? "" : "s"} Uploaded</span>
                <span class="font-mono text-[9px] text-outline">Home: <b>${resSlots.length}/4</b>${workSlots.length ? ` • Office: <b>${workSlots.length}/4</b>` : ""}${coWorkSlots.length ? ` • Co-Off: <b>${coWorkSlots.length}/4</b>` : ""}</span>
              </div>
              <div class="flex items-center gap-1 flex-wrap"><span class="font-mono text-[9px] text-outline">Home:</span> ${resPills}</div>
              ${workPills}
              <div class="flex items-center gap-1 pt-0.5">${thumbsRow}</div>
              ${photos.latest_photo_at_ist ? `<div class="font-mono text-[9px] text-outline">Uploaded: ${_escHtml(photos.latest_photo_at_ist)}</div>` : ""}
            </div>`;
        } else {
          photosHtml = `
            <span class="inline-block px-1.5 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 font-mono text-[9px] font-bold">❌ 0 Photos Uploaded</span>
            <div class="font-mono text-[10px] text-outline mt-0.5">Home: 0/4 • Office: 0/4</div>`;
        }

        // 3. Form Submitted Column HTML
        let formHtml = "";
        if (form.submitted) {
          const stayOwn = [
            form.period_of_stay ? `${form.period_of_stay} stay` : "",
            form.ownership || "",
            form.building_type ? `(${form.building_type})` : "",
          ]
            .filter(Boolean)
            .join(" • ");
          const workInfo = [form.occupation, form.firm_name, form.designation].filter(Boolean).join(" — ");
          formHtml = `
            <div class="space-y-0.5 max-w-[250px]">
              <div class="flex items-center gap-1 flex-wrap">
                <span class="px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 border border-blue-300 font-mono text-[9px] font-bold">✓ FORM SUBMITTED</span>
                <span class="font-mono text-[9px] text-outline">${_escHtml(form.source || "PWA")}</span>
              </div>
              ${form.person_met ? `<div class="text-[11px] text-on-surface truncate" title="Person Met: ${_escHtml(form.person_met)}"><b>Met:</b> ${_escHtml(form.person_met)}</div>` : ""}
              ${stayOwn ? `<div class="text-[10px] font-mono text-on-surface-variant truncate" title="${_escHtml(stayOwn)}">${_escHtml(stayOwn)}</div>` : ""}
              ${form.neighbours ? `<div class="text-[10px] font-mono text-emerald-800 truncate" title="Neighbours: ${_escHtml(form.neighbours)}"><b>Neigh:</b> ${_escHtml(form.neighbours)}</div>` : ""}
              ${workInfo ? `<div class="text-[10px] font-mono text-indigo-800 truncate" title="Work: ${_escHtml(workInfo)}"><b>Work:</b> ${_escHtml(workInfo)}</div>` : ""}
              ${form.submitted_at_ist ? `<div class="font-mono text-[9px] text-outline">${_escHtml(form.submitted_at_ist)}</div>` : ""}
              <div class="pt-1 flex items-center gap-1">
                <button type="button" onclick="downloadCaseFieldFormPdf('${_escHtml(c.case_id)}', 1)" class="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-mono text-[9px] font-bold cursor-pointer shadow-2xs" title="Download PDF of the PWA Questionnaire Form filled by the Field Agent (Proof of Entry)">📥 Form PDF (Proof)</button>
                <button type="button" onclick="downloadCaseFieldFormPdf('${_escHtml(c.case_id)}', 0)" class="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 font-mono text-[9px] font-bold cursor-pointer" title="View Filled Form PDF in new tab">👁️ View</button>
              </div>
            </div>`;
        } else {
          formHtml = `
            <span class="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-300 font-mono text-[9px] font-bold">⏳ FORM NOT SUBMITTED</span>
            <div class="font-mono text-[10px] text-outline mt-0.5">Awaiting questionnaire</div>`;
        }

        const coLine = c.co_applicant_name
          ? `<div class="text-[10px] font-mono text-purple-700">Co-App: ${_escHtml(c.co_applicant_name)}</div>`
          : "";
        const visitStatusPill =
          c.status === "CERTIFIED"
            ? `<span class="px-2 py-0.5 rounded-full font-mono text-[9px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">🏅 CERTIFIED (UDIN)</span>`
            : totPhotos > 0
              ? `<span class="px-2 py-0.5 rounded-full font-mono text-[9px] font-bold bg-blue-100 text-primary-container border border-blue-300">✓ VISIT DONE (${totPhotos} PHOTOS)</span>`
              : !c.agent_id
                ? `<span class="px-2 py-0.5 rounded-full font-mono text-[9px] font-bold bg-slate-100 text-slate-700 border border-slate-300">📋 NOT HANDOVER</span>`
                : `<span class="px-2 py-0.5 rounded-full font-mono text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-300">⏳ VISIT PENDING</span>`;

        return `
          <tr class="hover:bg-surface-container-low/60 transition-colors align-top">
            <td class="py-2.5 px-3 whitespace-nowrap">
              <div class="font-headline font-bold text-xs text-on-surface">👤 ${_escHtml(c.agent_name)}</div>
              <div class="font-mono text-[10px] text-outline mt-0.5">Allotted: ${_escHtml(c.assigned_at_ist)}</div>
              <div class="font-mono text-[10px] text-primary-container font-semibold">Last Act: ${_escHtml(c.last_activity_ist)}</div>
            </td>
            <td class="py-2.5 px-3">
              <button type="button" onclick="openCaseFromActivityTrace('${_escHtml(c.case_id)}')" class="font-mono text-xs font-bold text-primary-container hover:underline cursor-pointer">${_escHtml(c.case_no)}</button>
              <div class="font-bold text-on-surface text-xs mt-0.5">${_escHtml(c.applicant_name)}</div>
              ${coLine}
              <div class="text-[10px] text-on-surface-variant font-medium mt-0.5">${_escHtml(c.bank_name)}${c.branch ? ` (${_escHtml(c.branch)})` : ""} • ${_escHtml(c.loan_type)}</div>
            </td>
            <td class="py-2.5 px-3">${selfieHtml}</td>
            <td class="py-2.5 px-3">${photosHtml}</td>
            <td class="py-2.5 px-3">${formHtml}</td>
            <td class="py-2.5 px-3 whitespace-nowrap">
              ${visitStatusPill}
              <div class="mt-1">${_renderStatusPill(c.status)}</div>
            </td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap">
              <button type="button" onclick="openCaseFromActivityTrace('${_escHtml(c.case_id)}')" class="px-2.5 py-1 rounded-lg bg-primary-container hover:bg-primary text-white font-mono text-[10px] font-bold cursor-pointer shadow-2xs">Open Case</button>
            </td>
          </tr>`;
      })
      .join("");
  }

  function renderAlAgentTraceTable() {
    const tbody = document.getElementById("alAgentTraceTableBody");
    const banner = document.getElementById("alAgentTraceBannerText");
    if (!tbody || !_agentTraceData) return;

    const agentSel = document.getElementById("alAgentFilter")?.value || "ALL";
    const statusSel = document.getElementById("alTraceStatusFilter")?.value || "ALL";
    const q = (document.getElementById("alSearchInput")?.value || "").toLowerCase().trim();

    let rows = (_agentTraceData.cases_trace || []).slice();
    if (agentSel === "ONLY_AGENTS") {
      rows = rows.filter((c) => Boolean(c.agent_id));
    } else if (agentSel !== "ALL") {
      rows = rows.filter((c) => String(c.agent_id) === String(agentSel));
    } else {
      // Default to showing agent-allotted cases first
      rows = rows.filter((c) => Boolean(c.agent_id) || (c.photos && c.photos.total_site_photos > 0) || (c.form && c.form.submitted));
    }

    if (statusSel === "PHOTOS_UPLOADED") {
      rows = rows.filter((c) => (c.photos && c.photos.total_site_photos > 0) || c.status === "CERTIFIED");
    } else if (statusSel === "FORM_SUBMITTED") {
      rows = rows.filter((c) => c.form && c.form.submitted);
    } else if (statusSel === "PENDING_PHOTOS") {
      rows = rows.filter((c) => (!c.photos || c.photos.total_site_photos === 0) && c.status !== "CERTIFIED");
    }

    if (q) {
      rows = rows.filter(
        (c) =>
          (c.case_no || "").toLowerCase().includes(q) ||
          (c.applicant_name || "").toLowerCase().includes(q) ||
          (c.co_applicant_name || "").toLowerCase().includes(q) ||
          (c.bank_name || "").toLowerCase().includes(q) ||
          (c.branch || "").toLowerCase().includes(q) ||
          (c.agent_name || "").toLowerCase().includes(q) ||
          (c.form && c.form.person_met || "").toLowerCase().includes(q) ||
          (c.form && c.form.firm_name || "").toLowerCase().includes(q)
      );
    }

    const doneCnt = rows.filter((c) => c.photos && c.photos.total_site_photos > 0).length;
    const formCnt = rows.filter((c) => c.form && c.form.submitted).length;
    const photoSum = rows.reduce((s, c) => s + ((c.photos && c.photos.total_site_photos) || 0), 0);
    const agObj = (_agentTraceData.agents || []).find((a) => String(a.agent_id) === String(agentSel));
    if (banner) {
      const whoText = agObj ? `Field Agent: ${agObj.agent_name}` : "All Field Agents";
      banner.innerHTML = `${_escHtml(whoText)} — <span class="text-primary-container">${rows.length} Case(s)</span> • <span class="text-emerald-700">${doneCnt} with Photos Uploaded (${photoSum} Photos)</span> • <span class="text-blue-800">${formCnt} Form(s) Submitted</span>`;
    }

    tbody.innerHTML = _renderTraceTableRowsHtml(rows);
  }

  function renderEnhancedAgentTraceInAal() {
    const tbody = document.getElementById("aalTableBody");
    const summary = document.getElementById("aalSummaryBar");
    if (!tbody || !_agentTraceData) return;

    const agentSel = document.getElementById("aalAgentFilter")?.value || "ALL";
    const visitSel = document.getElementById("aalVisitFilter")?.value || "ALL";
    const q = (document.getElementById("aalSearchInput")?.value || "").toLowerCase().trim();

    let rows = (_agentTraceData.cases_trace || []).slice();
    if (agentSel === "UNASSIGNED") {
      rows = rows.filter((c) => !c.agent_id);
    } else if (agentSel !== "ALL") {
      rows = rows.filter((c) => String(c.agent_id) === String(agentSel));
    }

    if (visitSel === "PHOTOS_UPLOADED") {
      rows = rows.filter((c) => (c.photos && c.photos.total_site_photos > 0) || c.status === "CERTIFIED");
    } else if (visitSel === "FORM_SUBMITTED") {
      rows = rows.filter((c) => c.form && c.form.submitted);
    } else if (visitSel === "PENDING_PHOTOS") {
      rows = rows.filter((c) => (!c.photos || c.photos.total_site_photos === 0) && c.status !== "CERTIFIED");
    }

    if (q) {
      rows = rows.filter(
        (c) =>
          (c.case_no || "").toLowerCase().includes(q) ||
          (c.applicant_name || "").toLowerCase().includes(q) ||
          (c.co_applicant_name || "").toLowerCase().includes(q) ||
          (c.bank_name || "").toLowerCase().includes(q) ||
          (c.branch || "").toLowerCase().includes(q) ||
          (c.agent_name || "").toLowerCase().includes(q)
      );
    }

    const doneCnt = rows.filter((c) => (c.photos && c.photos.total_site_photos > 0) || c.status === "CERTIFIED").length;
    const formCnt = rows.filter((c) => c.form && c.form.submitted).length;
    const photoSum = rows.reduce((s, c) => s + ((c.photos && c.photos.total_site_photos) || 0), 0);
    if (summary) {
      summary.classList.remove("hidden");
      summary.innerHTML = `<strong>${rows.length}</strong> case(s) shown · <strong class="text-emerald-700">${doneCnt}</strong> visits completed (<strong>${photoSum}</strong> photos uploaded) · <strong class="text-blue-800">${formCnt}</strong> forms submitted`;
    }

    tbody.innerHTML = _renderTraceTableRowsHtml(rows);
  }

  // Enhance the chronological timeline table (#alTableBody) so it can be filtered by Field Agent & Search
  // and resolves raw agent_id UUIDs to human-readable Field Agent names
  function renderFilteredTimelineRows() {
    const tbody = document.getElementById("alTableBody");
    if (!tbody || !_rawTimelineEntries.length) return;
    const agentSel = document.getElementById("alAgentFilter")?.value || "ALL";
    const q = (document.getElementById("alSearchInput")?.value || "").toLowerCase().trim();

    const agentMapById = new Map();
    const agentMapByAlias = new Map();
    if (_agentTraceData && Array.isArray(_agentTraceData.agents)) {
      _agentTraceData.agents.forEach((a) => {
        agentMapById.set(String(a.agent_id), a.agent_name);
        if (a.username) agentMapByAlias.set(String(a.username).toLowerCase(), a);
        if (a.agent_name) {
          agentMapByAlias.set(String(a.agent_name).toLowerCase(), a);
          agentMapByAlias.set(String(a.agent_name).split(/\s+/)[0].toLowerCase(), a);
        }
      });
    }
    const caseAgentMap = new Map();
    if (_agentTraceData && Array.isArray(_agentTraceData.cases_trace)) {
      _agentTraceData.cases_trace.forEach((ct) => {
        if (ct.case_no && ct.agent_id) {
          caseAgentMap.set(String(ct.case_no).toUpperCase(), {
            agent_id: String(ct.agent_id),
            agent_name: ct.agent_name,
            applicant_name: ct.applicant_name,
          });
        }
      });
    }

    const PWA_AGENT_ACTIONS = new Set([
      "CASE_ASSIGNED",
      "DOCUMENT_UPLOADED",
      "FIELD_FORM_SUBMITTED",
      "AGENT_CHECK_IN",
      "AGENT_CHECK_OUT",
    ]);

    const filtered = _rawTimelineEntries.filter((e) => {
      const m = e.extra_metadata || {};
      const cInfo = e.case_no ? caseAgentMap.get(String(e.case_no).toUpperCase()) : null;
      const metaAgentId = m.agent_id ? String(m.agent_id) : null;
      const metaAgentAlias = String(m.agent || m.agent_name || "").toLowerCase();
      const matchedAliasAg = metaAgentAlias ? agentMapByAlias.get(metaAgentAlias) : null;
      const resolvedAgId =
        (agentMapById.has(String(e.user_id)) ? String(e.user_id) : null) ||
        (metaAgentId && agentMapById.has(metaAgentId) ? metaAgentId : null) ||
        (matchedAliasAg ? String(matchedAliasAg.agent_id) : null) ||
        (cInfo ? cInfo.agent_id : null);

      if (agentSel === "ONLY_AGENTS") {
        if (!resolvedAgId && !PWA_AGENT_ACTIONS.has(e.action)) return false;
      } else if (agentSel !== "ALL") {
        if (String(resolvedAgId) !== String(agentSel)) return false;
      }

      if (q) {
        const hay = `${e.action || ""} ${e.user_name || ""} ${e.case_no || ""} ${cInfo ? cInfo.applicant_name : ""} ${JSON.stringify(m)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center py-6 text-on-surface-variant font-mono text-xs">No activity entries match the selected Field Agent / search filter.</td></tr>`;
      return;
    }

    const ACTION_LABELS =
      typeof ACTIVITY_ACTION_LABELS !== "undefined"
        ? ACTIVITY_ACTION_LABELS
        : {
            USER_LOGIN: "Logged in",
            CASE_CREATED: "Created case",
            CASE_UPDATED: "Edited case details",
            CASE_DELETED: "Deleted case",
            CASE_ASSIGNED: "Assigned case to agent",
            DOCUMENT_UPLOADED: "Uploaded a document (PWA)",
            FIELD_FORM_SUBMITTED: "Submitted field form (PWA)",
            AGENT_CHECK_IN: "Checked in on-site (PWA)",
            AGENT_CHECK_OUT: "Checked out on-site (PWA)",
          };

    tbody.innerHTML = filtered
      .map((e) => {
        const when = new Date(e.timestamp).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
        const label = ACTION_LABELS[e.action] || e.action;
        const who = _escHtml(e.user_name || "Unknown user");
        const cInfo = e.case_no ? caseAgentMap.get(String(e.case_no).toUpperCase()) : null;
        const caseCell = e.case_no
          ? `<button type="button" onclick="openCaseFromActivityTrace('${_escHtml(e.case_id || e.case_no)}')" class="font-mono text-[11px] font-bold text-primary-container hover:underline cursor-pointer">${_escHtml(e.case_no)}</button>${cInfo && cInfo.applicant_name ? `<div class="text-[10px] text-outline truncate max-w-[160px]">${_escHtml(cInfo.applicant_name)}</div>` : ""}`
          : "—";

        const m = e.extra_metadata || {};
        let detailsHtml = "";
        if (e.action === "CASE_ASSIGNED") {
          const aid = m.agent_id ? String(m.agent_id) : "";
          const agFull =
            (aid && agentMapById.get(aid)) ||
            (m.agent && agentMapByAlias.get(String(m.agent).toLowerCase())?.agent_name) ||
            m.agent ||
            "Field Agent";
          detailsHtml = `<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-900 border border-indigo-200 font-mono text-[10px] font-bold">👉 Allotted to Field Agent: ${_escHtml(agFull)}</span>`;
        } else if (e.action === "DOCUMENT_UPLOADED") {
          const fname = m.filename || "photo.jpg";
          const gps =
            m.lat != null && m.lon != null
              ? ` • GPS: ${Number(m.lat).toFixed(4)}°N, ${Number(m.lon).toFixed(4)}°E`
              : "";
          const dist = m.distance_m != null ? ` (${Math.round(Number(m.distance_m))}m)` : "";
          detailsHtml = `<span class="text-emerald-800 font-semibold">📸 Uploaded Photo:</span> <code class="bg-slate-100 px-1 rounded">${_escHtml(fname)}</code><span class="font-mono text-[10px] text-outline">${_escHtml(gps + dist)}</span>`;
        } else if (e.action === "FIELD_FORM_SUBMITTED" || e.action === "FIELD_FORM_PDF_INGESTED") {
          const agName = m.agent_name || e.user_name || "Field Agent";
          const targetId = e.case_id || e.case_no || "";
          const dlBtns = targetId
            ? ` <button type="button" onclick="downloadCaseFieldFormPdf('${_escHtml(targetId)}', 1)" class="ml-1.5 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-mono text-[9px] font-bold cursor-pointer">📥 Form PDF (Proof)</button>`
            : "";
          detailsHtml = `<span class="text-blue-800 font-semibold">📝 Due Diligence Form Submitted</span> by <b>${_escHtml(agName)}</b>${dlBtns}`;
        } else {
          const rawSum =
            typeof activityLogMetaSummary === "function"
              ? activityLogMetaSummary(e.action, m)
              : Object.keys(m)
                  .slice(0, 3)
                  .map((k) => `${k}: ${m[k]}`)
                  .join(" • ");
          detailsHtml = _escHtml(rawSum);
        }

        const isDelete = (e.action || "").includes("DELETED");
        return `
          <tr class="border-b border-outline-variant/50 hover:bg-surface-container-low/50 ${isDelete ? "bg-rose-50/50" : ""}">
            <td class="py-2 pr-3 font-mono text-[11px] whitespace-nowrap">${_escHtml(when)}</td>
            <td class="py-2 pr-3 font-semibold ${isDelete ? "text-rose-700" : "text-on-surface"}">${_escHtml(label)}</td>
            <td class="py-2 pr-3 font-medium">${who}</td>
            <td class="py-2 pr-3">${caseCell}</td>
            <td class="py-2 pr-3 text-on-surface-variant text-[11px]">${detailsHtml}</td>
          </tr>`;
      })
      .join("");
  }

  function buildFallbackAgentTraceFromRegistry() {
    const entries = getDeduplicatedRegistryEntries();
    const agentsList = Array.isArray(window.allAgents) ? window.allAgents : [];
    const agentStats = new Map();
    agentsList.forEach((a) => {
      if (!a || !a.id) return;
      agentStats.set(String(a.id), {
        agent_id: String(a.id),
        agent_name: a.full_name || "Field Agent",
        username: (a.email || "").split("@")[0] || "",
        designation: a.designation || "Field Verification Officer",
        is_online_now: false,
        total_cases_taken: 0,
        visits_completed: 0,
        visits_pending: 0,
        forms_submitted: 0,
        total_photos_uploaded: 0,
        total_selfies_uploaded: 0,
        last_active_ist: "—",
        latest_case_no: "—",
      });
    });

    const casesTrace = [];
    for (const [id, c] of entries) {
      if (!c) continue;
      const photosCount = getCaseSitePhotosCount(c);
      const hasSelfie = Boolean(c.has_agent_selfie || c.selfie_verified);
      let ff = {};
      try {
        ff = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : (c.field_form_data || {});
      } catch (_) {}
      const off = (ff && ff.office_details) || {};
      const hasForm = Boolean(
        (ff && (ff.person_met || ff.period_of_stay || ff.neighbour_1 || off.firm_name)) ||
        (c.person_met && c.person_met !== "Not yet visited")
      );
      const agId = c.assigned_agent_id ? String(c.assigned_agent_id) : null;
      const agObj = agId ? agentStats.get(agId) : null;
      const isDone = isFieldVisitCompleted(c);
      if (agObj) {
        agObj.total_cases_taken++;
        if (isDone) agObj.visits_completed++;
        else agObj.visits_pending++;
        if (hasForm) agObj.forms_submitted++;
        agObj.total_photos_uploaded += photosCount;
        if (hasSelfie) agObj.total_selfies_uploaded++;
        if (agObj.latest_case_no === "—") agObj.latest_case_no = c.case_no || "—";
      }
      const fmtDt = c.created_at && typeof fmtAalDate === "function" ? fmtAalDate(c.created_at) : "—";
      casesTrace.push({
        case_id: String(c.db_id || id),
        case_no: c.case_no || "—",
        applicant_name: c.applicant_name || "—",
        co_applicant_name: c.co_applicant_name || "",
        bank_name: c.bank || "—",
        branch: c.branch || "",
        loan_type: c.loan_type || "Loan",
        loan_amount: c.loan_amount,
        target_address: c.address || "",
        status: c.status || "DRAFT",
        is_visit_done: isDone,
        agent_id: agId,
        agent_name: agObj ? agObj.agent_name : (c.agent || "Not Yet Allotted"),
        assigned_at_ist: agId ? fmtDt : "Not Allotted",
        last_activity_ist: fmtDt,
        selfie: {
          uploaded: hasSelfie,
          url: c.agent_selfie || "/static/placeholders/photo_pending.svg",
          thumb_url: c.agent_selfie || "/static/placeholders/photo_pending.svg",
          captured_at_ist: c.visit_date && c.visit_date !== "Not yet visited" ? c.visit_date : null,
          distance_m: c.distance_m,
        },
        photos: {
          total_site_photos: photosCount,
          residence_count: photosCount,
          work_count: 0,
          co_work_count: 0,
          residence_slots: [],
          work_slots: [],
          co_work_slots: [],
          latest_photo_at_ist: null,
        },
        form: {
          submitted: hasForm,
          submitted_at_ist: null,
          source: "PWA Field Form",
          person_met: (ff && ff.person_met) || c.person_met || "",
          period_of_stay: (ff && ff.period_of_stay) || c.stay_period || "",
          ownership: (ff && ff.ownership) || c.ownership || "",
          building_type: (ff && ff.building_type) || "",
          neighbours: [ff && ff.neighbour_1, ff && ff.neighbour_2].filter(Boolean).join(" • "),
          occupation: (ff && ff.occupation) || off.occupation || "",
          firm_name: off.firm_name || "",
          designation: off.position || off.designation || "",
        },
        recent_events: [],
      });
    }
    return {
      agents: Array.from(agentStats.values()),
      cases_trace: casesTrace,
      agent_events: [],
    };
  }

  async function loadAgentWiseActivityTrace() {
    if (!_agentTraceData) {
      _agentTraceData = buildFallbackAgentTraceFromRegistry();
      populateAlAgentFilterOptions();
      renderAgentSummaryCardsStrip();
      renderAlAgentTraceTable();
      renderAalAgentCards();
      renderEnhancedAgentTraceInAal();
    }
    try {
      const res = await fetch("/api/v1/activity-log/agent-wise-trace", {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) return;
      _agentTraceData = await res.json();
      populateAlAgentFilterOptions();
      renderAgentSummaryCardsStrip();
      renderAlAgentTraceTable();
      renderAalAgentCards();
      renderEnhancedAgentTraceInAal();
      if (_rawTimelineEntries.length > 0 && _alViewMode === "timeline") {
        renderFilteredTimelineRows();
      }
    } catch (_) {}
  }

  function onActivityLogAgentOrSearchChanged() {
    renderAgentSummaryCardsStrip();
    if (_alViewMode === "agent_trace") {
      renderAlAgentTraceTable();
    } else {
      renderFilteredTimelineRows();
    }
  }

  async function refreshActivityLogAndAgentTrace() {
    await Promise.all([
      typeof window.loadActivityLog === "function" ? window.loadActivityLog() : Promise.resolve(),
      loadAgentWiseActivityTrace(),
    ]);
  }

  // Wrap loadActivityLog & openAgentActivityLog additively without modifying ca-portal.js
  if (typeof window.loadActivityLog === "function" && !window.loadActivityLog._agentTraceWrapped) {
    const origLoadAl = window.loadActivityLog;
    const wrappedLoadAl = async function () {
      const actionFilter = document.getElementById("alActionFilter");
      const qs = new URLSearchParams({ limit: "300" });
      if (actionFilter && actionFilter.value) qs.set("action", actionFilter.value);
      try {
        const loading = document.getElementById("alLoadingState");
        if (loading) loading.style.display = "flex";
        const [logRes] = await Promise.all([
          fetch(`/api/v1/activity-log?${qs.toString()}`, { headers: _getAuthHeaders() }),
          loadAgentWiseActivityTrace(),
        ]);
        if (loading) loading.style.display = "none";
        if (logRes && logRes.ok) {
          _rawTimelineEntries = await logRes.json();
          renderFilteredTimelineRows();
          return;
        }
      } catch (_) {}
      return origLoadAl.apply(this, arguments);
    };
    wrappedLoadAl._agentTraceWrapped = true;
    window.loadActivityLog = wrappedLoadAl;
  }

  if (typeof window.openActivityLog === "function" && !window.openActivityLog._agentTraceWrapped) {
    const origOpenAl = window.openActivityLog;
    const wrappedOpenAl = function () {
      const r = origOpenAl.apply(this, arguments);
      loadAgentWiseActivityTrace();
      return r;
    };
    wrappedOpenAl._agentTraceWrapped = true;
    window.openActivityLog = wrappedOpenAl;
  }

  if (typeof window.openAgentActivityLog === "function" && !window.openAgentActivityLog._agentTraceWrapped) {
    const origOpenAal = window.openAgentActivityLog;
    const wrappedOpenAal = async function () {
      const modal = document.getElementById("modalAgentActivityLog");
      const loading = document.getElementById("aalLoadingState");
      if (modal) modal.style.display = "flex";
      if (loading) loading.style.display = "flex";
      await loadAgentWiseActivityTrace();
      if (loading) loading.style.display = "none";
    };
    wrappedOpenAal._agentTraceWrapped = true;
    window.openAgentActivityLog = wrappedOpenAal;
  }

  if (typeof window.renderAgentActivityLog === "function" && !window.renderAgentActivityLog._agentTraceWrapped) {
    const wrappedRenderAal = function () {
      renderAalAgentCards();
      renderEnhancedAgentTraceInAal();
    };
    wrappedRenderAal._agentTraceWrapped = true;
    window.renderAgentActivityLog = wrappedRenderAal;
  }

  function downloadCaseFieldFormPdf(caseIdOrNo, downloadFlag = 1) {
    const target = String(caseIdOrNo || "").trim();
    if (!target) {
      alert("Please select a case first.");
      return;
    }
    const dl = Number(downloadFlag) === 0 ? 0 : 1;
    const url = `/api/v1/cases/${encodeURIComponent(target)}/field-form-pdf?download=${dl}&t=${Date.now()}`;
    window.open(url, "_blank", "noopener");
  }

  function downloadActiveCaseFieldFormPdf(downloadFlag = 1) {
    const cid =
      (typeof window.activeCaseId !== "undefined" && window.activeCaseId) ||
      document.getElementById("caseSelectorSelect")?.value ||
      "";
    let resolvedId = cid;
    if (typeof window.caseRegistry !== "undefined" && window.caseRegistry && cid && window.caseRegistry[cid]) {
      resolvedId = window.caseRegistry[cid].db_id || cid;
    }
    downloadCaseFieldFormPdf(resolvedId, downloadFlag);
  }

  // =========================================================================
  // WATERMARK-PRESERVING PHOTO ROTATION FOR SELFIE & HOME/OFFICE PHOTO SLOTS
  // Rotates the photo pixels (90° Left / 90° Right / Auto) on the server while
  // keeping the HOME/OFFICE ADDRESS + GPS watermark banner horizontally at the bottom.
  // =========================================================================
  function _resolveActiveServerCaseId() {
    const cid =
      (typeof window.activeCaseId !== "undefined" && window.activeCaseId) ||
      document.getElementById("caseSelectorSelect")?.value ||
      "";
    if (typeof window.caseRegistry !== "undefined" && window.caseRegistry && cid && window.caseRegistry[cid]) {
      return window.caseRegistry[cid].db_id || cid;
    }
    return cid;
  }

  async function rotateAttendanceSelfie(degOrMode = 90) {
    const serverCaseId = _resolveActiveServerCaseId();
    if (!serverCaseId) {
      alert("Please select an active case first.");
      return;
    }
    const selfieImg = document.getElementById("selfieModalImg") || document.getElementById("dispAgentSelfieCardImg");
    const activeSrc = (selfieImg && selfieImg.src) || "";
    const isAuto = String(degOrMode).toLowerCase() === "auto";
    const deg = isAuto ? "auto" : ((Number(degOrMode) % 360) + 360) % 360;

    const btnL = document.getElementById("btnSelfieRotateLeft");
    const btnR = document.getElementById("btnSelfieRotateRight");
    const statusTxt = document.getElementById("selfieRotateStatusText");
    if (btnL) btnL.disabled = true;
    if (btnR) btnR.disabled = true;
    if (statusTxt) {
      statusTxt.textContent = "Rotating...";
      statusTxt.classList.remove("hidden");
    }

    try {
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverCaseId)}/documents/rotate`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          doc_type: "AGENT_SELFIE",
          image_url: activeSrc && !activeSrc.includes("placeholders") && !activeSrc.startsWith("data:") ? activeSrc : "",
          degrees: deg,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const newUrl = data.image_url || `${activeSrc.split("?")[0]}?t=${Date.now()}`;

      // Clear any stale localStorage selfie cache so the rotated server image is authoritative
      try {
        if (typeof window.activeCaseId !== "undefined" && window.activeCaseId) {
          localStorage.removeItem("selfie_" + window.activeCaseId);
        }
        localStorage.removeItem("selfie_" + serverCaseId);
      } catch (_) {}

      ["selfieModalImg", "dispAgentSelfieCardImg", "dispAgentSelfieThumb"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.src = newUrl;
      });

      if (typeof window.caseRegistry !== "undefined" && window.caseRegistry) {
        const c = window.caseRegistry[window.activeCaseId] || window.caseRegistry[serverCaseId];
        if (c) c.agent_selfie = newUrl;
      }

      if (typeof window.fetchLiveCaseDocuments === "function" && window.activeCaseId) {
        await window.fetchLiveCaseDocuments(window.activeCaseId);
        // Re-apply cache-busted URL so browser doesn't show cached pre-rotation bitmap
        ["selfieModalImg", "dispAgentSelfieCardImg", "dispAgentSelfieThumb"].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.src = newUrl;
        });
      }

      if (statusTxt) {
        statusTxt.textContent = `Rotated ${data.rotated_degrees || deg}° ✓`;
        setTimeout(() => {
          if (statusTxt) statusTxt.classList.add("hidden");
        }, 2000);
      }
    } catch (e) {
      console.warn("rotateAttendanceSelfie error:", e);
      if (statusTxt) statusTxt.classList.add("hidden");
      alert("Could not rotate attendance selfie: " + (e.message || "Server error"));
    } finally {
      if (btnL) btnL.disabled = false;
      if (btnR) btnR.disabled = false;
    }
  }

  async function rotateSitePhotoSlot(slotIndex, degOrMode = 90) {
    const serverCaseId = _resolveActiveServerCaseId();
    if (!serverCaseId) {
      alert("Please select an active case first.");
      return;
    }
    const slotImg = document.getElementById(`imgPhoto${slotIndex}`);
    const activeSrc = (slotImg && slotImg.src) || "";
    if (!activeSrc || activeSrc.includes("placeholders")) {
      alert(`No uploaded photo in Slot ${slotIndex} to rotate yet.`);
      return;
    }

    const activeFolder =
      (typeof window.currentPhotoFolder !== "undefined" && window.currentPhotoFolder) || "residence";
    const c =
      typeof window.caseRegistry !== "undefined" && window.caseRegistry && window.activeCaseId
        ? window.caseRegistry[window.activeCaseId]
        : null;
    const folderList = c
      ? activeFolder === "residence"
        ? c.residence_photos
        : activeFolder === "co_work"
          ? c.co_work_photos
          : c.work_photos
      : null;
    const slotObj = Array.isArray(folderList) ? folderList[slotIndex - 1] : null;
    const docId = slotObj && slotObj.id && !String(slotObj.id).includes("_") ? slotObj.id : null;

    const isAuto = String(degOrMode).toLowerCase() === "auto";
    const deg = isAuto ? "auto" : ((Number(degOrMode) % 360) + 360) % 360;

    const statusBadge = document.getElementById(`statusPhoto${slotIndex}`);
    const prevStatusText = statusBadge ? statusBadge.textContent : "";
    if (statusBadge) statusBadge.textContent = "ROTATING...";

    try {
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverCaseId)}/documents/rotate`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          document_id: docId,
          slot_number: slotIndex,
          folder: activeFolder,
          image_url: activeSrc,
          degrees: deg,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const newUrl = data.image_url || `${activeSrc.split("?")[0]}?t=${Date.now()}`;

      if (slotImg) slotImg.src = newUrl;
      if (slotObj) slotObj.src = newUrl;
      if (statusBadge) statusBadge.textContent = "ROTATED ✓";

      if (typeof window.fetchLiveCaseDocuments === "function" && window.activeCaseId) {
        await window.fetchLiveCaseDocuments(window.activeCaseId);
        if (slotImg) slotImg.src = newUrl;
        if (slotObj) slotObj.src = newUrl;
      }
      setTimeout(() => {
        if (statusBadge && statusBadge.textContent === "ROTATED ✓") {
          statusBadge.textContent = prevStatusText || "MATCH";
        }
      }, 1800);
    } catch (e) {
      console.warn("rotateSitePhotoSlot error:", e);
      if (statusBadge) statusBadge.textContent = prevStatusText || "MATCH";
      alert(`Could not rotate Photo ${slotIndex}: ` + (e.message || "Server error"));
    }
  }

  // Enhance rotateDocModal so rotating a Residence/Office photo inside the full-page lightbox (#docZoomModal)
  // also refreshes the 4-slot grid cards (imgPhoto1..4) and live case documents with the cache-busted URL.
  if (typeof window.rotateDocModal === "function" && !window.rotateDocModal._wmSlotSyncWrapped) {
    const origRotateDocModal = window.rotateDocModal;
    const wrappedRotateDocModal = async function (degOrMode = 90) {
      const result = await origRotateDocModal.apply(this, arguments);
      try {
        const frontImg = document.getElementById("zoomFrontImg");
        const latestSrc = (frontImg && frontImg.src) || "";
        const cleanFile = latestSrc ? latestSrc.split("?")[0].split("/").pop() : "";
        if (cleanFile) {
          for (let s = 1; s <= 4; s++) {
            const slotEl = document.getElementById(`imgPhoto${s}`);
            if (slotEl && slotEl.src && slotEl.src.split("?")[0].endsWith(cleanFile)) {
              slotEl.src = latestSrc;
            }
          }
          ["selfieModalImg", "dispAgentSelfieCardImg", "dispAgentSelfieThumb"].forEach((id) => {
            const el = document.getElementById(id);
            if (el && el.src && el.src.split("?")[0].endsWith(cleanFile)) {
              el.src = latestSrc;
            }
          });
        }
      } catch (_) {}
      return result;
    };
    wrappedRotateDocModal._wmSlotSyncWrapped = true;
    window.rotateDocModal = wrappedRotateDocModal;
  }

  async function saveSelfieRotationToCase() {
    const serverCaseId = _resolveActiveServerCaseId();
    if (!serverCaseId) {
      alert("Please select an active case first.");
      return;
    }
    const selfieImg = document.getElementById("selfieModalImg") || document.getElementById("dispAgentSelfieCardImg");
    const activeSrc = (selfieImg && selfieImg.src) || "";
    const saveBtn = document.getElementById("btnSelfieSaveRotation");
    const saveTxt = document.getElementById("btnSelfieSaveRotationText");
    const statusTxt = document.getElementById("selfieRotateStatusText");
    if (saveBtn) saveBtn.disabled = true;
    if (saveTxt) saveTxt.textContent = "Saving...";

    try {
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverCaseId)}/documents/rotate`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          doc_type: "AGENT_SELFIE",
          image_url: activeSrc && !activeSrc.includes("placeholders") && !activeSrc.startsWith("data:") ? activeSrc : "",
          degrees: 0,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const newUrl = data.image_url || `${activeSrc.split("?")[0]}?v=${Date.now()}`;

      try {
        if (typeof window.activeCaseId !== "undefined" && window.activeCaseId) {
          localStorage.removeItem("selfie_" + window.activeCaseId);
        }
        localStorage.removeItem("selfie_" + serverCaseId);
      } catch (_) {}

      ["selfieModalImg", "dispAgentSelfieCardImg", "dispAgentSelfieThumb"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.src = newUrl;
      });

      if (typeof window.caseRegistry !== "undefined" && window.caseRegistry) {
        const c = window.caseRegistry[window.activeCaseId] || window.caseRegistry[serverCaseId];
        if (c) c.agent_selfie = newUrl;
      }

      if (typeof window.fetchLiveCaseDocuments === "function" && window.activeCaseId) {
        await window.fetchLiveCaseDocuments(window.activeCaseId);
        ["selfieModalImg", "dispAgentSelfieCardImg", "dispAgentSelfieThumb"].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.src = newUrl;
        });
      }

      if (saveTxt) saveTxt.textContent = "Saved ✓";
      if (statusTxt) {
        statusTxt.textContent = "✓ Saved to Case!";
        statusTxt.classList.remove("hidden");
        setTimeout(() => {
          if (statusTxt) statusTxt.classList.add("hidden");
        }, 2500);
      }
      if (typeof window.showToast === "function") {
        window.showToast("✓ Attendance Selfie rotation saved permanently to case!", 3500);
      }
      setTimeout(() => {
        if (saveTxt) saveTxt.textContent = "Save";
      }, 2200);
    } catch (e) {
      console.warn("saveSelfieRotationToCase error:", e);
      if (saveTxt) saveTxt.textContent = "Save";
      alert("Could not save attendance selfie rotation: " + (e.message || "Server error"));
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  async function saveSlotPhotoRotationToCase(slotIndex) {
    const serverCaseId = _resolveActiveServerCaseId();
    if (!serverCaseId) {
      alert("Please select an active case first.");
      return;
    }
    const slotImg = document.getElementById(`imgPhoto${slotIndex}`);
    const activeSrc = (slotImg && slotImg.src) || "";
    if (!activeSrc || activeSrc.includes("placeholders")) {
      alert(`No uploaded photo in Slot ${slotIndex} to save yet.`);
      return;
    }
    const activeFolder =
      (typeof window.currentPhotoFolder !== "undefined" && window.currentPhotoFolder) || "residence";
    const c =
      typeof window.caseRegistry !== "undefined" && window.caseRegistry && window.activeCaseId
        ? window.caseRegistry[window.activeCaseId]
        : null;
    const folderList = c
      ? activeFolder === "residence"
        ? c.residence_photos
        : activeFolder === "co_work"
          ? c.co_work_photos
          : c.work_photos
      : null;
    const slotObj = Array.isArray(folderList) ? folderList[slotIndex - 1] : null;
    const docId = slotObj && slotObj.id && !String(slotObj.id).includes("_") ? slotObj.id : null;

    const saveBtn = document.getElementById(`btnSavePhotoSlot${slotIndex}`);
    const statusBadge = document.getElementById(`statusPhoto${slotIndex}`);
    const prevStatusText = statusBadge ? statusBadge.textContent : "";
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "⏳";
    }
    if (statusBadge) statusBadge.textContent = "SAVING...";

    try {
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverCaseId)}/documents/rotate`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          document_id: docId,
          slot_number: slotIndex,
          folder: activeFolder,
          image_url: activeSrc,
          degrees: 0,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const newUrl = data.image_url || `${activeSrc.split("?")[0]}?v=${Date.now()}`;
      if (slotImg) slotImg.src = newUrl;
      if (slotObj) slotObj.src = newUrl;
      if (saveBtn) saveBtn.textContent = "✓ Saved";
      if (statusBadge) statusBadge.textContent = "SAVED ✓";

      if (typeof window.fetchLiveCaseDocuments === "function" && window.activeCaseId) {
        await window.fetchLiveCaseDocuments(window.activeCaseId);
        if (slotImg) slotImg.src = newUrl;
        if (slotObj) slotObj.src = newUrl;
      }
      if (typeof window.showToast === "function") {
        window.showToast(`✓ Photo Slot ${slotIndex} rotation saved permanently to case!`, 3500);
      }
      setTimeout(() => {
        if (saveBtn) saveBtn.textContent = "💾 Save";
        if (statusBadge && statusBadge.textContent === "SAVED ✓") {
          statusBadge.textContent = prevStatusText || "MATCH";
        }
      }, 2200);
    } catch (e) {
      console.warn("saveSlotPhotoRotationToCase error:", e);
      if (saveBtn) saveBtn.textContent = "💾 Save";
      if (statusBadge) statusBadge.textContent = prevStatusText || "MATCH";
      alert(`Could not save Photo ${slotIndex}: ` + (e.message || "Server error"));
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  async function saveViewerPhotoRotationToCase() {
    const serverCaseId = _resolveActiveServerCaseId();
    if (!serverCaseId) {
      alert("Please select an active case first.");
      return;
    }
    const d =
      typeof window.viewerDocList !== "undefined" &&
      Array.isArray(window.viewerDocList) &&
      typeof window.viewerCurrentIndex === "number"
        ? window.viewerDocList[window.viewerCurrentIndex]
        : null;
    const flipCard = document.getElementById("zoomFlipCard");
    const isFlipped = flipCard && flipCard.classList.contains("is-flipped");
    const frontImg = document.getElementById("zoomFrontImg");
    const backImg = document.getElementById("zoomBackImg");
    const activeImg = isFlipped ? backImg : frontImg;
    const activeSrc = (activeImg && activeImg.src) || (d && d.src) || "";
    if (!activeSrc || activeSrc.includes("placeholders")) {
      alert("No photo or document loaded to save.");
      return;
    }

    // If there is any pending CSS rotation in docZoomState, commit that rotation; else commit 0 (confirm saved state)
    const pendingCssDeg =
      typeof window.docZoomState !== "undefined" && window.docZoomState && Number(window.docZoomState.rotation)
        ? ((Number(window.docZoomState.rotation) % 360) + 360) % 360
        : 0;

    const btnTop = document.getElementById("btnViewerSaveRotation");
    const txtTop = document.getElementById("btnViewerSaveRotationText");
    const btnHud = document.getElementById("btnHudSaveRotation");
    const txtHud = document.getElementById("btnHudSaveRotationText");
    if (btnTop) btnTop.disabled = true;
    if (btnHud) btnHud.disabled = true;
    if (txtTop) txtTop.textContent = "Saving...";
    if (txtHud) txtHud.textContent = "Saving...";

    try {
      const docId = !isFlipped && d && d.id && !String(d.id).includes("_") ? d.id : null;
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverCaseId)}/documents/rotate`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          document_id: docId,
          image_url: activeSrc,
          degrees: pendingCssDeg,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const newUrl = data.image_url || `${activeSrc.split("?")[0]}?v=${Date.now()}`;

      if (typeof window.docZoomState !== "undefined" && window.docZoomState) {
        window.docZoomState.rotation = 0;
        if (typeof window.updateZoomTransform === "function") window.updateZoomTransform();
      }
      if (activeImg) activeImg.src = newUrl;
      if (d) {
        if (isFlipped && d.backSrc) d.backSrc = newUrl;
        else d.src = newUrl;
      }

      const cleanFile = newUrl.split("?")[0].split("/").pop();
      if (cleanFile) {
        for (let s = 1; s <= 4; s++) {
          const slotEl = document.getElementById(`imgPhoto${s}`);
          if (slotEl && slotEl.src && slotEl.src.split("?")[0].endsWith(cleanFile)) {
            slotEl.src = newUrl;
          }
        }
        ["selfieModalImg", "dispAgentSelfieCardImg", "dispAgentSelfieThumb"].forEach((id) => {
          const el = document.getElementById(id);
          if (el && el.src && el.src.split("?")[0].endsWith(cleanFile)) {
            el.src = newUrl;
          }
        });
      }

      if (typeof window.fetchLiveCaseDocuments === "function" && window.activeCaseId) {
        await window.fetchLiveCaseDocuments(window.activeCaseId);
      }

      if (txtTop) txtTop.textContent = "Saved ✓";
      if (txtHud) txtHud.textContent = "Saved ✓";
      if (typeof window.showToast === "function") {
        window.showToast("✓ Photo rotation saved permanently to case!", 3500);
      }
      setTimeout(() => {
        if (txtTop) txtTop.textContent = "Save";
        if (txtHud) txtHud.textContent = "Save";
      }, 2200);
    } catch (e) {
      console.warn("saveViewerPhotoRotationToCase error:", e);
      if (txtTop) txtTop.textContent = "Save";
      if (txtHud) txtHud.textContent = "Save";
      alert("Could not save rotation to case: " + (e.message || "Server error"));
    } finally {
      if (btnTop) btnTop.disabled = false;
      if (btnHud) btnHud.disabled = false;
    }
  }

  // ==========================================
  // OPTIONAL PREVIOUS LOAN DETAILS IN DASHBOARD EDIT CASE MODAL (CA OFFICE ONLY)
  // ==========================================
  function populateEditCasePrevLoanFields(caseId) {
    const cId =
      caseId ||
      (document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : "") ||
      (typeof activeCaseId !== "undefined" ? activeCaseId : "");
    const c =
      cId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[cId] : null;
    let ffObj = {};
    try {
      ffObj =
        c && typeof c.field_form_data === "string"
          ? JSON.parse(c.field_form_data || "{}")
          : (c && c.field_form_data) || {};
    } catch (_) {
      ffObj = {};
    }
    const pl =
      ffObj && typeof ffObj.previous_loan === "object" && ffObj.previous_loan
        ? ffObj.previous_loan
        : {};

    const typeEl = document.getElementById("ecPrevLoanType");
    const amtEl = document.getElementById("ecPrevLoanAmount");
    const bankEl = document.getElementById("ecPrevLoanBank");
    const dateEl = document.getElementById("ecPrevLoanDate");

    if (typeEl) {
      Array.from(typeEl.querySelectorAll('option[data-custom-prev-loan="1"]')).forEach((o) =>
        o.remove()
      );
      const lt = String(pl.loan_type || "").trim();
      if (!lt) {
        typeEl.value = "";
      } else {
        const ltLow = lt.toLowerCase();
        const matched = Array.from(typeEl.options).find(
          (o) =>
            o.value.trim().toLowerCase() === ltLow ||
            o.textContent.trim().toLowerCase() === ltLow
        );
        if (matched) {
          typeEl.value = matched.value;
        } else {
          const customOpt = document.createElement("option");
          customOpt.value = lt;
          customOpt.textContent = lt;
          customOpt.setAttribute("data-custom-prev-loan", "1");
          typeEl.appendChild(customOpt);
          typeEl.value = lt;
        }
      }
    }
    if (amtEl) amtEl.value = String(pl.amount || "").trim();
    if (bankEl) bankEl.value = String(pl.bank || "").trim();
    if (dateEl) dateEl.value = String(pl.date || "").trim();
  }

  function installEditCasePrevLoanHooks() {
    if (
      typeof window.openEditCaseModal === "function" &&
      !window.openEditCaseModal._prevLoanEnhanced
    ) {
      const origOpenEditCaseModal = window.openEditCaseModal;
      const wrappedOpenEditCaseModal = async function (caseId) {
        const result = await origOpenEditCaseModal.apply(this, arguments);
        try {
          populateEditCasePrevLoanFields(caseId);
        } catch (err) {
          console.warn("populateEditCasePrevLoanFields error:", err);
        }
        return result;
      };
      wrappedOpenEditCaseModal._prevLoanEnhanced = true;
      window.openEditCaseModal = wrappedOpenEditCaseModal;
    }

    if (
      typeof window.handleSaveCaseEdit === "function" &&
      !window.handleSaveCaseEdit._prevLoanEnhanced
    ) {
      const origHandleSaveCaseEdit = window.handleSaveCaseEdit;
      const wrappedHandleSaveCaseEdit = async function (e) {
        if (e) e.preventDefault();
        try {
          const typeEl = document.getElementById("ecPrevLoanType");
          const amtEl = document.getElementById("ecPrevLoanAmount");
          const bankEl = document.getElementById("ecPrevLoanBank");
          const dateEl = document.getElementById("ecPrevLoanDate");
          const cId = document.getElementById("ecCaseId")
            ? document.getElementById("ecCaseId").value
            : "";
          const c =
            cId && typeof caseRegistry !== "undefined" && caseRegistry
              ? caseRegistry[cId]
              : null;

          if (c && (typeEl || amtEl || bankEl || dateEl)) {
            const nextPl = {
              loan_type: typeEl ? typeEl.value.trim() : "",
              amount: amtEl ? amtEl.value.trim() : "",
              bank: bankEl ? bankEl.value.trim() : "",
              date: dateEl ? dateEl.value.trim() : "",
            };
            let ffObj = {};
            try {
              ffObj =
                typeof c.field_form_data === "string"
                  ? JSON.parse(c.field_form_data || "{}")
                  : c.field_form_data || {};
            } catch (_) {
              ffObj = {};
            }
            const prevPl =
              ffObj && typeof ffObj.previous_loan === "object" && ffObj.previous_loan
                ? ffObj.previous_loan
                : {};
            const hasChanged =
              nextPl.loan_type !== String(prevPl.loan_type || "").trim() ||
              nextPl.amount !== String(prevPl.amount || "").trim() ||
              nextPl.bank !== String(prevPl.bank || "").trim() ||
              nextPl.date !== String(prevPl.date || "").trim();

            if (hasChanged) {
              const serverId =
                (typeof window.gfServerId === "function" ? window.gfServerId(c) : null) ||
                c.db_id ||
                c.id ||
                cId;
              const hdrs =
                typeof window.authHeaders === "function"
                  ? window.authHeaders({ "Content-Type": "application/json" })
                  : { "Content-Type": "application/json" };
              const rfRes = await fetch(
                `/api/v1/cases/${encodeURIComponent(serverId)}/report-fields`,
                {
                  method: "PATCH",
                  headers: hdrs,
                  body: JSON.stringify({ previous_loan: nextPl }),
                }
              );
              if (rfRes.ok) {
                const rfData = await rfRes.json().catch(() => ({}));
                if (rfData && rfData.field_form) {
                  c.field_form_data = JSON.stringify(rfData.field_form);
                }
              }
            }
          }
        } catch (err) {
          console.warn("Saving optional previous_loan in Edit Case failed:", err);
        }
        return await origHandleSaveCaseEdit.apply(this, arguments);
      };
      wrappedHandleSaveCaseEdit._prevLoanEnhanced = true;
      window.handleSaveCaseEdit = wrappedHandleSaveCaseEdit;
    }
  }
  installEditCasePrevLoanHooks();

  // ───────────────────────────────────────────────────────────────────────────
  // CASE AGING FEATURE (First Column of Management Table + Scrutiny Ribbon)
  // Additive only — zero edits to ca-portal.js or agent-pwa.js.
  // Calculates pending days in IST from case creation date (c.created_at).
  // ───────────────────────────────────────────────────────────────────────────
  let _mgmtSortOldestFirst = false;

  function _parseCreatedDateUtcSafe(raw) {
    if (!raw) return null;
    try {
      let s = String(raw).trim();
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
        s += "Z";
      } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
        s = s.replace(" ", "T") + "Z";
      }
      const d = new Date(s);
      return isNaN(d.getTime()) ? null : d;
    } catch (_) {
      return null;
    }
  }

  function _getIstTodayYmd() {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    return ist.toISOString().slice(0, 10);
  }

  function _formatYmdDisplay(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return ymd || "";
    try {
      const parts = String(ymd).split("-").map(Number);
      const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
      return dt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
    } catch (_) {
      return String(ymd);
    }
  }

  function _computePresetDateRange(preset) {
    const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
    const y = istNow.getUTCFullYear();
    const m = istNow.getUTCMonth(); // 0-based
    const todayYmd = istNow.toISOString().slice(0, 10);
    const pad2 = (n) => String(n).padStart(2, "0");

    if (preset === "cycle25") {
      // 25th of previous month to 25th of current month (e.g., 25 Nov -> 25 Dec)
      const prevYear = m === 0 ? y - 1 : y;
      const prevMonth = m === 0 ? 12 : m;
      const curMonth = m + 1;
      return {
        from: `${prevYear}-${pad2(prevMonth)}-25`,
        to: `${y}-${pad2(curMonth)}-25`,
      };
    }
    if (preset === "last7") {
      const start = new Date(istNow.getTime() - 6 * 86400 * 1000);
      return { from: start.toISOString().slice(0, 10), to: todayYmd };
    }
    if (preset === "thisMonth") {
      return { from: `${y}-${pad2(m + 1)}-01`, to: todayYmd };
    }
    // default: last30
    const start = new Date(istNow.getTime() - 29 * 86400 * 1000);
    return { from: start.toISOString().slice(0, 10), to: todayYmd };
  }

  function _getCaseIstRecYmd(c) {
    if (!c) return "";
    // Check explicit billing_tracker.rec_date first (matches backend CRM summary & Monthly Bill export)
    try {
      const ffRaw = c.field_form_data;
      const ff = typeof ffRaw === "string" ? JSON.parse(ffRaw || "{}") : (ffRaw && typeof ffRaw === "object" ? ffRaw : null);
      const recOverride = ff && ff.billing_tracker && ff.billing_tracker.rec_date ? String(ff.billing_tracker.rec_date).trim() : "";
      if (recOverride) {
        if (/^\d{4}-\d{2}-\d{2}/.test(recOverride)) return recOverride.slice(0, 10);
        const dm = recOverride.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
        if (dm) {
          const yr = dm[3].length === 2 ? `20${dm[3]}` : dm[3];
          return `${yr}-${String(dm[2]).padStart(2, "0")}-${String(dm[1]).padStart(2, "0")}`;
        }
      }
    } catch (_) {}
    const d = _parseCreatedDateUtcSafe(c.created_at);
    if (!d) return "";
    const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
    return ist.toISOString().slice(0, 10);
  }

  function _computeCaseAgingInfo(c) {
    if (!c) return null;
    const d = _parseCreatedDateUtcSafe(c.created_at);
    if (!d) return null;
    const IST_OFFSET_MS = 5.5 * 3600 * 1000;
    const DAY_MS = 86400 * 1000;
    const createdIstDay = Math.floor((d.getTime() + IST_OFFSET_MS) / DAY_MS);
    const todayIstDay = Math.floor((Date.now() + IST_OFFSET_MS) / DAY_MS);
    const days = Math.max(0, todayIstDay - createdIstDay);

    let createdShort = "";
    let createdFull = "";
    try {
      createdShort = d.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      });
      createdFull = d.toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata",
      }) + " IST";
    } catch (_) {
      createdShort = d.toISOString().slice(0, 10);
      createdFull = createdShort;
    }

    const st = String(c.status || "").toUpperCase();
    const isCompleted = st === "CERTIFIED" || st === "APPROVED";

    if (isCompleted) {
      return {
        days,
        bucket: "completed",
        isCompleted: true,
        createdShort,
        createdFull,
        label: `Completed • ${days}d old`,
        pillText: `✓ Completed (${createdShort})`,
        bg: "#f1f5f9",
        color: "#475569",
        border: "#cbd5e1",
        bar: "#10b981",
      };
    }

    const dayLabel = days === 0 ? "Today (0d)" : days === 1 ? "1 Day Pending" : `${days} Days Pending`;
    if (days <= 2) {
      return {
        days,
        bucket: "fresh",
        isCompleted: false,
        createdShort,
        createdFull,
        label: dayLabel,
        pillText: `🟢 ${dayLabel}`,
        bg: "#ecfdf5",
        color: "#047857",
        border: "#6ee7b7",
        bar: "#10b981",
      };
    }
    if (days <= 5) {
      return {
        days,
        bucket: "attention",
        isCompleted: false,
        createdShort,
        createdFull,
        label: dayLabel,
        pillText: `🟡 ${dayLabel}`,
        bg: "#fffbeb",
        color: "#b45309",
        border: "#fcd34d",
        bar: "#f59e0b",
      };
    }
    if (days <= 10) {
      return {
        days,
        bucket: "delayed",
        isCompleted: false,
        createdShort,
        createdFull,
        label: dayLabel,
        pillText: `🟠 ${dayLabel}`,
        bg: "#fff7ed",
        color: "#c2410c",
        border: "#fdba74",
        bar: "#f97316",
      };
    }
    return {
      days,
      bucket: "overdue",
      isCompleted: false,
      createdShort,
      createdFull,
      label: dayLabel,
      pillText: `🔴 ${dayLabel}`,
      bg: "#fff1f2",
      color: "#be123c",
      border: "#fda4af",
      bar: "#e11d48",
    };
  }

  function _buildCaseLookupForAging() {
    const byId = new Map();
    const byCaseNo = new Map();
    const ingest = (list) => {
      if (!Array.isArray(list)) return;
      list.forEach((c) => {
        if (!c) return;
        const id = c.db_id || c.id;
        if (id) byId.set(String(id), c);
        if (c.case_no) byCaseNo.set(String(c.case_no).trim(), c);
      });
    };
    try {
      if (typeof mgmtActiveCases !== "undefined") ingest(mgmtActiveCases);
    } catch (_) {}
    try {
      if (typeof mgmtCompletedCases !== "undefined") ingest(mgmtCompletedCases);
    } catch (_) {}
    try {
      if (typeof caseRegistry !== "undefined" && caseRegistry) {
        Object.entries(caseRegistry).forEach(([k, c]) => {
          if (!c) return;
          if (!byId.has(String(k))) byId.set(String(k), c);
          if (c.db_id && !byId.has(String(c.db_id))) byId.set(String(c.db_id), c);
          if (c.case_no && !byCaseNo.has(String(c.case_no).trim())) {
            byCaseNo.set(String(c.case_no).trim(), c);
          }
        });
      }
    } catch (_) {}
    return { byId, byCaseNo };
  }

  function _updateScrutinyAgingPill(caseId) {
    try {
      const pill = document.getElementById("dispCaseAgingPill");
      if (!pill) return;
      const targetId = caseId || (typeof activeCaseId !== "undefined" ? activeCaseId : null);
      const { byId } = _buildCaseLookupForAging();
      const c = targetId ? byId.get(String(targetId)) : null;
      const info = _computeCaseAgingInfo(c);
      if (!info) {
        pill.classList.add("hidden");
        return;
      }
      pill.textContent = info.pillText;
      pill.title = `Case Created: ${info.createdFull} (${info.days} calendar day${info.days === 1 ? "" : "s"} ago)`;
      pill.style.background = info.bg;
      pill.style.color = info.color;
      pill.style.borderColor = info.border;
      pill.classList.remove("hidden");
    } catch (_) {}
  }

  function _enhanceManagementTableAging() {
    try {
      const tbody = document.getElementById("mgmtTableBody");
      if (!tbody) return;

      // Remove any prior aging-only empty-state row before processing
      tbody.querySelectorAll("tr[data-aging-empty='1']").forEach((el) => el.remove());

      const { byId, byCaseNo } = _buildCaseLookupForAging();
      const rows = Array.from(tbody.querySelectorAll("tr"));

      // Read optional Management Tab Custom Date Range (From - To, inclusive in IST)
      const rawDateFrom = (document.getElementById("mgmtDateFrom") ? document.getElementById("mgmtDateFrom").value : "").trim();
      const rawDateTo = (document.getElementById("mgmtDateTo") ? document.getElementById("mgmtDateTo").value : "").trim();
      let mgmtFrom = rawDateFrom;
      let mgmtTo = rawDateTo;
      if (mgmtFrom && mgmtTo && mgmtFrom > mgmtTo) {
        const tmp = mgmtFrom;
        mgmtFrom = mgmtTo;
        mgmtTo = tmp;
      }
      const hasMgmtDateRange = Boolean(mgmtFrom || mgmtTo);
      const dateRangeBadge = document.getElementById("mgmtDateRangeBadge");
      const clearDateBtn = document.getElementById("btnMgmtClearDateRange");
      const dateRangeLabel = hasMgmtDateRange
        ? `${mgmtFrom ? _formatYmdDisplay(mgmtFrom) : "Start"} – ${mgmtTo ? _formatYmdDisplay(mgmtTo) : "Today"}`
        : "";
      if (dateRangeBadge) {
        dateRangeBadge.textContent = dateRangeLabel;
        dateRangeBadge.classList.toggle("hidden", !hasMgmtDateRange);
      }
      if (clearDateBtn) {
        clearDateBtn.classList.toggle("hidden", !hasMgmtDateRange);
      }

      const counts = { fresh: 0, attention: 0, delayed: 0, overdue: 0 };
      const dataRows = [];

      rows.forEach((tr) => {
        // Skip empty-state row (single colspan td)
        if (!tr.cells || tr.cells.length < 2) return;
        const hiddenByPriorFilter = tr.style.display === "none";
        const td0 = tr.cells[0];
        let c = null;
        let rowDbId = null;

        const scrBtn = tr.querySelector('button[onclick*="onCaseSelected("]');
        if (scrBtn) {
          const m = (scrBtn.getAttribute("onclick") || "").match(/onCaseSelected\(['"]([^'"]+)['"]\)/);
          if (m && m[1]) {
            rowDbId = m[1];
            if (byId.has(m[1])) c = byId.get(m[1]);
          }
        }
        if (!c && td0 && td0.firstElementChild) {
          const refTxt = td0.firstElementChild.textContent.trim();
          if (byCaseNo.has(refTxt)) c = byCaseNo.get(refTxt);
        }
        if (!rowDbId && c) rowDbId = c.db_id || c.id || null;

        // Make the Case Ref text in Column 1 directly clickable to open the case for action
        if (td0 && td0.firstElementChild && (rowDbId || td0.firstElementChild.textContent.trim())) {
          const refEl = td0.firstElementChild;
          const targetIdOrNo = rowDbId || refEl.textContent.trim();
          refEl.style.cursor = "pointer";
          refEl.style.textDecoration = "underline";
          refEl.style.textDecorationStyle = "dotted";
          refEl.style.textUnderlineOffset = "2px";
          refEl.title = "Click to open case in Scrutiny Desk for action";
          refEl.dataset.clickableCaseId = targetIdOrNo;
          if (!refEl._caseClickBound) {
            refEl._caseClickBound = true;
            refEl.addEventListener("click", (ev) => {
              ev.stopPropagation();
              const idVal = refEl.dataset.clickableCaseId || refEl.textContent.trim();
              if (typeof window.openCaseByIdOrNo === "function") {
                window.openCaseByIdOrNo(idVal);
              }
            });
          }
        }

        const rowYmd = _getCaseIstRecYmd(c);
        const matchesDateRange =
          !hasMgmtDateRange ||
          (Boolean(rowYmd) && (!mgmtFrom || rowYmd >= mgmtFrom) && (!mgmtTo || rowYmd <= mgmtTo));
        tr.dataset.recYmd = rowYmd || "";
        tr.dataset.matchesDateRange = matchesDateRange ? "1" : "0";
        tr.dataset.hiddenByPriorFilter = hiddenByPriorFilter ? "1" : "0";

        const info = _computeCaseAgingInfo(c);
        td0.querySelectorAll(".case-aging-meta").forEach((el) => el.remove());

        if (info) {
          if (!hiddenByPriorFilter && matchesDateRange && !info.isCompleted && counts[info.bucket] !== undefined) {
            counts[info.bucket]++;
          }
          tr.dataset.agingDays = String(info.days);
          tr.dataset.agingBucket = info.bucket;
          td0.style.borderLeft = `3px solid ${info.bar}`;

          const meta = document.createElement("div");
          meta.className = "case-aging-meta mt-1 space-y-1";
          meta.innerHTML =
            `<div class="font-mono text-[10px] text-outline" title="Created: ${info.createdFull}">Created: ${info.createdShort}</div>` +
            `<div><span class="inline-flex items-center px-1.5 py-0.5 rounded-full font-mono text-[10px] font-bold border" ` +
            `style="background:${info.bg};color:${info.color};border-color:${info.border};" ` +
            `title="Created on ${info.createdFull} (${info.days} day${info.days === 1 ? "" : "s"} ago)">${info.pillText}</span></div>`;
          td0.appendChild(meta);
        } else {
          tr.dataset.agingDays = "-1";
          tr.dataset.agingBucket = "unknown";
          td0.style.borderLeft = "";
        }
        _renderMgmtRowDocChecklistBadge(tr, c, rowDbId);
        dataRows.push(tr);
      });

      // Update Aging Summary Bar counts and active chip highlight
      const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(val);
      };
      setTxt("agingCountFresh", counts.fresh);
      setTxt("agingCountAttention", counts.attention);
      setTxt("agingCountDelayed", counts.delayed);
      setTxt("agingCountOverdue", counts.overdue);

      const isCompletedTab = typeof mgmtViewMode !== "undefined" && mgmtViewMode === "completed";
      const summaryBar = document.getElementById("mgmtAgingSummaryBar");
      if (summaryBar) summaryBar.style.display = isCompletedTab ? "none" : "flex";

      const agingSel = document.getElementById("mgmtFilterAging");
      const activeAgingFilter = !isCompletedTab && agingSel ? agingSel.value : "ALL";

      document.querySelectorAll("[data-aging-chip]").forEach((btn) => {
        const b = btn.getAttribute("data-aging-chip");
        btn.style.boxShadow = activeAgingFilter === b ? "0 0 0 2px currentColor" : "none";
        btn.style.opacity = activeAgingFilter === "ALL" || activeAgingFilter === b ? "1" : "0.55";
      });

      // Apply Custom Date Range + Aging filters cleanly without overriding prior Loan Type / Visit filters
      let visibleCount = 0;
      const visibleRows = [];
      dataRows.forEach((tr) => {
        const priorHidden = tr.dataset.hiddenByPriorFilter === "1";
        const dateOk = tr.dataset.matchesDateRange !== "0";
        const agingOk = activeAgingFilter === "ALL" || tr.dataset.agingBucket === activeAgingFilter;
        const match = !priorHidden && dateOk && agingOk;
        tr.style.display = match ? "" : "none";
        if (match) {
          visibleCount++;
          visibleRows.push(tr);
        }
      });

      // Optional Oldest-First sort (reorders DOM rows cleanly)
      if (_mgmtSortOldestFirst && visibleRows.length > 1) {
        visibleRows
          .slice()
          .sort((a, b) => Number(b.dataset.agingDays || -1) - Number(a.dataset.agingDays || -1))
          .forEach((tr) => tbody.appendChild(tr));
      }

      if (activeAgingFilter !== "ALL" || hasMgmtDateRange) {
        const countBadge = document.getElementById("mgmtFilteredCount");
        const bucketNames = {
          fresh: "0–2 Days",
          attention: "3–5 Days",
          delayed: "6–10 Days",
          overdue: "11+ Days",
        };
        const suffixParts = [];
        if (hasMgmtDateRange) suffixParts.push(dateRangeLabel);
        if (activeAgingFilter !== "ALL") suffixParts.push(bucketNames[activeAgingFilter] || activeAgingFilter);
        if (countBadge) {
          countBadge.textContent = `${visibleCount} Cases Found (${suffixParts.join(" • ")})`;
        }
        if (visibleCount === 0 && dataRows.length > 0) {
          const emptyTr = document.createElement("tr");
          emptyTr.setAttribute("data-aging-empty", "1");
          emptyTr.innerHTML = `<td colspan="9" class="py-8 text-center text-outline font-mono text-xs">No cases match <strong>${suffixParts.join(" • ")}</strong>. Click <em>Clear Dates</em> or reset filters to view all.</td>`;
          tbody.appendChild(emptyTr);
        }
      }
    } catch (err) {
      console.warn("Case Aging enhancement warning:", err);
    }
  }

  function onMgmtDateRangeChanged() {
    const df = (document.getElementById("mgmtDateFrom") ? document.getElementById("mgmtDateFrom").value : "").trim();
    const dt = (document.getElementById("mgmtDateTo") ? document.getElementById("mgmtDateTo").value : "").trim();
    if (df || dt) {
      // Automatically switch Month dropdown to ALL so multi-month ranges (e.g. 25 Nov -> 25 Dec) aren't clipped
      const mSel = document.getElementById("mgmtFilterMonth");
      if (mSel && mSel.value !== "ALL") {
        mSel.value = "ALL";
      }
    }
    if (typeof window.applyManagementFilters === "function") {
      window.applyManagementFilters();
    } else {
      _enhanceManagementTableAging();
    }
  }

  function applyMgmtDatePreset(preset) {
    const rng = _computePresetDateRange(preset);
    const dfEl = document.getElementById("mgmtDateFrom");
    const dtEl = document.getElementById("mgmtDateTo");
    if (dfEl) dfEl.value = rng.from;
    if (dtEl) dtEl.value = rng.to;
    onMgmtDateRangeChanged();
  }

  function clearMgmtDateRange() {
    const dfEl = document.getElementById("mgmtDateFrom");
    const dtEl = document.getElementById("mgmtDateTo");
    if (dfEl) dfEl.value = "";
    if (dtEl) dtEl.value = "";
    if (typeof window.applyManagementFilters === "function") {
      window.applyManagementFilters();
    } else {
      _enhanceManagementTableAging();
    }
  }

  function onMgmtAgingControlChanged() {
    if (typeof window.applyManagementFilters === "function") {
      window.applyManagementFilters();
    } else {
      _enhanceManagementTableAging();
    }
  }

  function toggleMgmtAgingChip(bucket) {
    const sel = document.getElementById("mgmtFilterAging");
    if (!sel) return;
    sel.value = sel.value === bucket ? "ALL" : bucket;
    onMgmtAgingControlChanged();
  }

  function toggleMgmtSortOldestFirst() {
    _mgmtSortOldestFirst = !_mgmtSortOldestFirst;
    const btn = document.getElementById("btnMgmtSortOldest");
    const txt = document.getElementById("btnMgmtSortOldestText");
    if (btn) {
      btn.style.background = _mgmtSortOldestFirst ? "#fff7ed" : "";
      btn.style.color = _mgmtSortOldestFirst ? "#c2410c" : "";
      btn.style.borderColor = _mgmtSortOldestFirst ? "#fdba74" : "";
    }
    if (txt) txt.textContent = _mgmtSortOldestFirst ? "Oldest First ✓" : "Oldest First";
    onMgmtAgingControlChanged();
  }

  // ───────────────────────────────────────────────────────────────────────────
  // APPLICANT-WISE DOCUMENT CHECKLIST (4 Major Checkboxes per Applicant/Co-Applicant)
  // Additive only — zero edits to ca-portal.js or agent-pwa.js.
  // Stored cleanly under field_form_data.document_checklist via /report-fields.
  // ───────────────────────────────────────────────────────────────────────────
  const DOC_MAJOR_FIELDS = [
    { key: "kyc", label: "KYC", shortLabel: "KYC", tip: "PAN Card, Aadhaar Card, ITR/Form 16 (26-27/25-26/24-25), 1M Bank Statement" },
    { key: "residence", label: "Residence", shortLabel: "Res", tip: "Residence Electricity Bill / Rent Agreement" },
    { key: "office", label: "Office", shortLabel: "Off", tip: "Payslip (1M), GST Registration / Udyam, Office Electricity Bill / Rent Agreement" },
    { key: "bank_side", label: "Bank Side", shortLabel: "Bank", tip: "Bank Application Form, Mobile No." },
  ];

  const _docChecklistActiveCount = { tabNcDocChk: 1, ecDocChk: 1 };

  function _emptySlotDocChecklist() {
    return { kyc: false, residence: false, office: false, bank_side: false };
  }

  function _emptyDocChecklist(count) {
    const n = Math.max(1, Math.min(8, Number(count) || 1));
    const applicants = {};
    for (let i = 1; i <= 8; i++) {
      applicants[String(i)] = _emptySlotDocChecklist();
    }
    return { version: 2, applicant_count: n, applicants };
  }

  function _inferApplicantCountFromCase(c) {
    if (!c) return 1;
    try {
      if (typeof window.getApplicantCountForCase === "function") {
        return Math.max(1, Math.min(8, Number(window.getApplicantCountForCase(c)) || 1));
      }
    } catch (_) {}
    let n = 1;
    if (c.co_applicant_name && String(c.co_applicant_name).trim()) n = 2;
    if (c.applicant_3_name && String(c.applicant_3_name).trim()) n = 3;
    if (c.applicant_4_name && String(c.applicant_4_name).trim()) n = 4;
    if (c.applicant_5_name && String(c.applicant_5_name).trim()) n = 5;
    if (c.applicant_6_name && String(c.applicant_6_name).trim()) n = 6;
    if (c.applicant_7_name && String(c.applicant_7_name).trim()) n = 7;
    if (c.applicant_8_name && String(c.applicant_8_name).trim()) n = 8;
    return n;
  }

  function _applicantSlotLabel(slotIdx) {
    if (slotIdx === 1) return "Applicant 1";
    return `Co-Applicant ${slotIdx - 1} (App ${slotIdx})`;
  }

  function _applicantSlotShortTag(slotIdx) {
    return slotIdx === 1 ? "A1" : `C${slotIdx - 1}`;
  }

  function _getApplicantNamesForPrefix(prefix, c) {
    const names = {};
    if (prefix === "tabNcDocChk") {
      const ids = {
        1: "tabNcApplicantName",
        2: "tabNcCoApplicantName",
        3: "tabNcSlot3Name",
        4: "tabNcSlot4Name",
        5: "tabNcSlot5Name",
        6: "tabNcSlot6Name",
        7: "tabNcSlot7Name",
        8: "tabNcSlot8Name",
      };
      for (let i = 1; i <= 8; i++) {
        const el = document.getElementById(ids[i]);
        names[i] = el ? el.value.trim() : "";
      }
    } else if (prefix === "ecDocChk") {
      const ids = {
        1: "ecApplicantName",
        2: "ecCoApplicantName",
        3: "ecSlot3Name",
        4: "ecSlot4Name",
        5: "ecSlot5Name",
        6: "ecSlot6Name",
        7: "ecSlot7Name",
        8: "ecSlot8Name",
      };
      for (let i = 1; i <= 8; i++) {
        const el = document.getElementById(ids[i]);
        names[i] = el ? el.value.trim() : "";
      }
    }
    if (c) {
      if (!names[1] && c.applicant_name && c.applicant_name !== "Pending AI Identification") names[1] = String(c.applicant_name).trim();
      if (!names[2] && c.co_applicant_name) names[2] = String(c.co_applicant_name).trim();
      if (!names[3] && c.applicant_3_name) names[3] = String(c.applicant_3_name).trim();
      if (!names[4] && c.applicant_4_name) names[4] = String(c.applicant_4_name).trim();
      if (!names[5] && c.applicant_5_name) names[5] = String(c.applicant_5_name).trim();
      if (!names[6] && c.applicant_6_name) names[6] = String(c.applicant_6_name).trim();
      if (!names[7] && c.applicant_7_name) names[7] = String(c.applicant_7_name).trim();
      if (!names[8] && c.applicant_8_name) names[8] = String(c.applicant_8_name).trim();
    }
    return names;
  }

  function _parseDocChecklistFromCase(c) {
    if (!c) return null;
    try {
      let ff = c.field_form_data;
      if (typeof ff === "string") ff = JSON.parse(ff || "{}");
      const raw = ff && typeof ff === "object" ? ff.document_checklist : null;
      if (!raw || typeof raw !== "object") return null;

      const caseCount = _inferApplicantCountFromCase(c);
      const out = _emptyDocChecklist(Math.max(caseCount, Number(raw.applicant_count) || 1));

      if (raw.applicants && typeof raw.applicants === "object") {
        for (let i = 1; i <= 8; i++) {
          const s = raw.applicants[String(i)];
          if (s && typeof s === "object") {
            out.applicants[String(i)] = {
              kyc: Boolean(s.kyc),
              residence: Boolean(s.residence),
              office: Boolean(s.office),
              bank_side: Boolean(s.bank_side),
            };
          }
        }
        return out;
      }

      // Backward compatibility for earlier flat single-applicant format
      out.applicants["1"] = {
        kyc: Boolean(raw.kyc_complete || (raw.kyc_pan && raw.kyc_aadhaar)),
        residence: Boolean(raw.residence_complete || raw.residence_bill_rent),
        office: Boolean(raw.office_complete || raw.office_payslip_1m || raw.office_gst_udyam || raw.office_bill_rent),
        bank_side: Boolean(raw.bank_side_complete || raw.bank_app_form_mobile),
      };
      return out;
    } catch (_) {
      return null;
    }
  }

  function _docChecklistSummary(cl, activeCount) {
    const n = Math.max(1, Math.min(5, Number(activeCount) || (cl && cl.applicant_count) || 1));
    const data = cl || _emptyDocChecklist(n);
    const rows = [];
    let totalChecked = 0;
    let completeApplicants = 0;
    for (let i = 1; i <= n; i++) {
      const slot = (data.applicants && data.applicants[String(i)]) || _emptySlotDocChecklist();
      const kyc = Boolean(slot.kyc);
      const residence = Boolean(slot.residence);
      const office = Boolean(slot.office);
      const bank_side = Boolean(slot.bank_side);
      const cnt = (kyc ? 1 : 0) + (residence ? 1 : 0) + (office ? 1 : 0) + (bank_side ? 1 : 0);
      totalChecked += cnt;
      if (cnt === 4) completeApplicants++;
      rows.push({
        slot: i,
        tag: _applicantSlotShortTag(i),
        label: _applicantSlotLabel(i),
        kyc,
        residence,
        office,
        bank_side,
        doneCount: cnt,
        allDone: cnt === 4,
      });
    }
    const totalBoxes = n * 4;
    return {
      applicantCount: n,
      rows,
      totalChecked,
      totalBoxes,
      completeApplicants,
      allComplete: completeApplicants === n && n > 0,
      anyChecked: totalChecked > 0,
    };
  }

  function _renderDocChecklistHtml(prefix) {
    const rowsHtml = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((slot) => {
        const hiddenStyle = slot > 1 ? ' style="display:none;"' : "";
        const cells = DOC_MAJOR_FIELDS.map(
          (f) =>
            `<td class="px-2 py-2 text-center border-l border-slate-200">` +
            `<label class="inline-flex items-center justify-center p-1 rounded hover:bg-emerald-50 cursor-pointer" title="${_applicantSlotLabel(slot)} — ${f.label}: ${f.tip}">` +
            `<input type="checkbox" id="${prefix}_${slot}_${f.key}" data-dc-prefix="${prefix}" data-dc-slot="${slot}" data-dc-field="${f.key}" onchange="onDocChecklistBoxChanged('${prefix}')" class="w-4 h-4 rounded border-slate-400 text-emerald-700 focus:ring-emerald-500 cursor-pointer"/>` +
            `</label>` +
            `</td>`
        ).join("");
        return `
          <tr id="${prefix}_row_${slot}" data-dc-row-slot="${slot}" class="border-b border-slate-200 last:border-b-0 hover:bg-slate-50/70"${hiddenStyle}>
            <td class="px-2.5 py-2 align-middle bg-slate-50/80">
              <div class="font-mono text-[10px] font-extrabold text-slate-900 leading-tight">${_applicantSlotLabel(slot)}</div>
              <div id="${prefix}_name_${slot}" class="text-[10px] text-slate-500 truncate max-w-[140px]"></div>
            </td>
            ${cells}
          </tr>`;
      })
      .join("");

    return `
      <div class="rounded-xl border border-slate-300 overflow-hidden bg-white shadow-2xs" data-dc-root="${prefix}">
        <div class="px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300" style="background:#b9cde5;">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="material-symbols-outlined text-[16px] text-slate-900">fact_check</span>
            <span class="font-headline font-extrabold text-xs text-slate-900 tracking-wide uppercase">DOCUMENT CHECKLIST</span>
            <span id="${prefix}_summaryPill" class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold bg-white/90 text-slate-800 border border-slate-400">0/4 Checked</span>
          </div>
          <div class="flex items-center gap-1.5 font-mono text-[10px]">
            <button type="button" onclick="setAllDocChecklist('${prefix}', true)" class="px-2 py-0.5 rounded bg-white/90 hover:bg-white text-emerald-800 border border-emerald-400 font-bold cursor-pointer">All ✓</button>
            <button type="button" onclick="setAllDocChecklist('${prefix}', false)" class="px-2 py-0.5 rounded bg-white/90 hover:bg-white text-slate-700 border border-slate-400 font-bold cursor-pointer">Clear</button>
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-[11px]">
            <thead>
              <tr class="border-b border-slate-300 bg-slate-100/90 font-mono text-[10px] text-slate-800 uppercase">
                <th class="px-2.5 py-1.5 text-left font-bold">Applicant / Co-Applicant</th>
                <th class="px-2 py-1.5 text-center font-bold border-l border-slate-200" title="PAN Card, Aadhaar Card, ITR/Form 16 (26-27/25-26/24-25), 1M Bank Statement">KYC</th>
                <th class="px-2 py-1.5 text-center font-bold border-l border-slate-200" title="Electricity Bill / Rent Agreement">Residence</th>
                <th class="px-2 py-1.5 text-center font-bold border-l border-slate-200" title="Payslip (1M), GST / Udyam, Office Electricity Bill / Rent Agreement">Office</th>
                <th class="px-2 py-1.5 text-center font-bold border-l border-slate-200" title="Application Form, Mobile No.">Bank Side</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>

        <div class="px-2.5 py-1.5 bg-slate-50 border-t border-slate-200 font-mono text-[9px] text-slate-500 leading-relaxed">
          <strong>KYC:</strong> PAN, Aadhaar, ITR/Form 16 (26-27/25-26/24-25), 1M Bank Stmt &nbsp;•&nbsp;
          <strong>Residence:</strong> Light Bill/Rent &nbsp;•&nbsp;
          <strong>Office:</strong> Payslip/GST/Udyam/Bill &nbsp;•&nbsp;
          <strong>Bank Side:</strong> App Form, Mobile
        </div>
      </div>`;
  }

  function _setDocChecklistApplicantCount(prefix, count, caseObj) {
    const n = Math.max(1, Math.min(8, Number(count) || 1));
    _docChecklistActiveCount[prefix] = n;
    const names = _getApplicantNamesForPrefix(prefix, caseObj);
    for (let i = 1; i <= 8; i++) {
      const tr = document.getElementById(`${prefix}_row_${i}`);
      if (tr) tr.style.display = i <= n ? "" : "none";
      const nmEl = document.getElementById(`${prefix}_name_${i}`);
      if (nmEl) nmEl.textContent = names[i] || "";
    }
    _refreshDocChecklistSummaryUi(prefix);
  }

  function _readDocChecklistFromDom(prefix) {
    const n = _docChecklistActiveCount[prefix] || 1;
    const out = _emptyDocChecklist(n);
    for (let i = 1; i <= 8; i++) {
      DOC_MAJOR_FIELDS.forEach((f) => {
        const el = document.getElementById(`${prefix}_${i}_${f.key}`);
        out.applicants[String(i)][f.key] = Boolean(el && el.checked);
      });
    }
    return out;
  }

  function _writeDocChecklistToDom(prefix, cl, count, caseObj) {
    const n = Math.max(1, Math.min(8, Number(count) || (cl && cl.applicant_count) || 1));
    const data = cl || _emptyDocChecklist(n);
    for (let i = 1; i <= 8; i++) {
      const slot = (data.applicants && data.applicants[String(i)]) || _emptySlotDocChecklist();
      DOC_MAJOR_FIELDS.forEach((f) => {
        const el = document.getElementById(`${prefix}_${i}_${f.key}`);
        if (el) el.checked = Boolean(slot[f.key]);
      });
    }
    _setDocChecklistApplicantCount(prefix, n, caseObj);
  }

  function _refreshDocChecklistSummaryUi(prefix) {
    const n = _docChecklistActiveCount[prefix] || 1;
    const data = _readDocChecklistFromDom(prefix);
    const sum = _docChecklistSummary(data, n);
    const pill = document.getElementById(`${prefix}_summaryPill`);
    if (pill) {
      if (sum.allComplete) {
        pill.textContent = n === 1 ? "✓ Complete (4/4)" : `✓ All ${n} Applicants Complete`;
        pill.style.background = "#ecfdf5";
        pill.style.color = "#047857";
        pill.style.borderColor = "#6ee7b7";
      } else {
        pill.textContent = n === 1
          ? `${sum.totalChecked}/4 Checked`
          : `${sum.completeApplicants}/${n} Applicants Complete (${sum.totalChecked}/${sum.totalBoxes})`;
        pill.style.background = sum.anyChecked ? "#fffbeb" : "#ffffff";
        pill.style.color = sum.anyChecked ? "#b45309" : "#1e293b";
        pill.style.borderColor = sum.anyChecked ? "#fcd34d" : "#94a3b8";
      }
    }
  }

  function onDocChecklistBoxChanged(prefix) {
    _refreshDocChecklistSummaryUi(prefix);
  }

  function setAllDocChecklist(prefix, val) {
    const n = _docChecklistActiveCount[prefix] || 1;
    for (let i = 1; i <= n; i++) {
      DOC_MAJOR_FIELDS.forEach((f) => {
        const el = document.getElementById(`${prefix}_${i}_${f.key}`);
        if (el) el.checked = Boolean(val);
      });
    }
    _refreshDocChecklistSummaryUi(prefix);
  }

  function _mountDocChecklistContainers() {
    const tabContainer = document.getElementById("tabNcDocChecklistContainer");
    if (tabContainer && !tabContainer.querySelector("[data-dc-root='tabNcDocChk']")) {
      tabContainer.innerHTML = _renderDocChecklistHtml("tabNcDocChk");
      _setDocChecklistApplicantCount("tabNcDocChk", _docChecklistActiveCount.tabNcDocChk || 1);
      ["tabNcApplicantName", "tabNcCoApplicantName", "tabNcSlot3Name", "tabNcSlot4Name", "tabNcSlot5Name", "tabNcSlot6Name", "tabNcSlot7Name", "tabNcSlot8Name"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el._dcNameBound) {
          el.addEventListener("input", () => _setDocChecklistApplicantCount("tabNcDocChk", _docChecklistActiveCount.tabNcDocChk || 1));
          el._dcNameBound = true;
        }
      });
    }
    const ecContainer = document.getElementById("ecDocChecklistContainer");
    if (ecContainer && !ecContainer.querySelector("[data-dc-root='ecDocChk']")) {
      ecContainer.innerHTML = _renderDocChecklistHtml("ecDocChk");
      _setDocChecklistApplicantCount("ecDocChk", _docChecklistActiveCount.ecDocChk || 1);
      ["ecApplicantName", "ecCoApplicantName", "ecSlot3Name", "ecSlot4Name", "ecSlot5Name", "ecSlot6Name", "ecSlot7Name", "ecSlot8Name"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el._dcNameBound) {
          el.addEventListener("input", () => _setDocChecklistApplicantCount("ecDocChk", _docChecklistActiveCount.ecDocChk || 1));
          el._dcNameBound = true;
        }
      });
    }
  }

  function _updateScrutinyDocChecklistPill(caseId) {
    try {
      const pill = document.getElementById("dispCaseDocChecklistPill");
      if (!pill) return;
      const targetId = caseId || (typeof activeCaseId !== "undefined" ? activeCaseId : null);
      const { byId } = _buildCaseLookupForAging();
      const c = targetId ? byId.get(String(targetId)) : null;
      if (!c) {
        pill.classList.add("hidden");
        return;
      }
      const n = _inferApplicantCountFromCase(c);
      const cl = _parseDocChecklistFromCase(c);
      const sum = _docChecklistSummary(cl, n);

      if (sum.allComplete) {
        pill.textContent = n === 1 ? "📋 Docs: 4/4 ✓" : `📋 Docs: All ${n} ✓`;
        pill.style.background = "#ecfdf5";
        pill.style.color = "#047857";
        pill.style.borderColor = "#6ee7b7";
      } else if (sum.anyChecked) {
        if (n === 1) {
          const r = sum.rows[0];
          pill.textContent = `📋 KYC${r.kyc ? "✓" : "✗"} Res${r.residence ? "✓" : "✗"} Off${r.office ? "✓" : "✗"} Bank${r.bank_side ? "✓" : "✗"}`;
        } else {
          pill.textContent = "📋 " + sum.rows.map((r) => `${r.tag}:${r.doneCount}/4`).join(" · ");
        }
        pill.style.background = "#fffbeb";
        pill.style.color = "#b45309";
        pill.style.borderColor = "#fcd34d";
      } else {
        pill.textContent = n === 1 ? "📋 Docs: 0/4" : `📋 Docs: 0/${n * 4}`;
        pill.style.background = "#f8fafc";
        pill.style.color = "#64748b";
        pill.style.borderColor = "#cbd5e1";
      }
      pill.title = sum.rows
        .map((r) => `${r.label}: KYC ${r.kyc ? "✓" : "✗"} | Res ${r.residence ? "✓" : "✗"} | Off ${r.office ? "✓" : "✗"} | Bank ${r.bank_side ? "✓" : "✗"}`)
        .join("\n") + "\n(Click to update)";
      pill.classList.remove("hidden");
    } catch (_) {}
  }

  function _renderMgmtRowDocChecklistBadge(tr, c, dbId) {
    try {
      if (!tr || !tr.cells || tr.cells.length < 8) return;
      const statusCell = tr.cells[7];
      if (!statusCell) return;
      statusCell.querySelectorAll(".case-doc-checklist-strip").forEach((el) => el.remove());

      let richCase = c;
      try {
        if (dbId && typeof caseRegistry !== "undefined" && caseRegistry && caseRegistry[dbId]) {
          richCase = caseRegistry[dbId];
        }
      } catch (_) {}

      const n = _inferApplicantCountFromCase(richCase || c);
      const cl = _parseDocChecklistFromCase(richCase);
      const sum = _docChecklistSummary(cl, n);
      const safeId = String(dbId || (richCase && (richCase.db_id || richCase.id)) || "").replace(/'/g, "");

      const chip = (shortLabel, ok) => {
        const st = ok
          ? "background:#ecfdf5;color:#047857;border-color:#6ee7b7;"
          : "background:#f8fafc;color:#64748b;border-color:#cbd5e1;";
        return `<span class="px-1 py-0.5 rounded font-mono text-[9px] font-bold border" style="${st}">${shortLabel}${ok ? "✓" : "✗"}</span>`;
      };

      const rowsHtml = sum.rows
        .map((r) => {
          const prefixTag = n > 1 ? `<span class="font-mono text-[9px] font-extrabold text-slate-700 mr-0.5">${r.tag}:</span>` : "";
          return (
            `<div class="flex items-center flex-wrap gap-0.5">` +
            prefixTag +
            chip("KYC", r.kyc) +
            chip("Res", r.residence) +
            chip("Off", r.office) +
            chip("Bank", r.bank_side) +
            `</div>`
          );
        })
        .join("");

      const overallLabel = sum.allComplete
        ? `<span class="text-emerald-700 font-bold">Docs Complete ✓</span>`
        : sum.anyChecked
          ? `<span class="text-amber-700 font-bold">Docs ${sum.totalChecked}/${sum.totalBoxes}</span>`
          : `<span class="text-slate-500 font-semibold">Docs 0/${sum.totalBoxes}</span>`;

      const wrap = document.createElement("div");
      wrap.className = "case-doc-checklist-strip mt-1.5";
      wrap.innerHTML =
        `<button type="button" onclick="openCaseDocChecklist('${safeId}')" class="text-left group cursor-pointer block space-y-0.5" title="Click to view / update Applicant-wise Document Checklist">` +
        `<div class="font-mono text-[9px] flex items-center gap-1">${overallLabel}<span class="text-[9px] text-primary-container opacity-0 group-hover:opacity-100 underline">Edit</span></div>` +
        rowsHtml +
        `</button>`;
      statusCell.appendChild(wrap);
    } catch (_) {}
  }

  async function _saveDocChecklistToServer(caseId, checklistObj) {
    if (!caseId || !checklistObj) return false;
    try {
      const c = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
      const serverId =
        (c && typeof window.gfServerId === "function" ? window.gfServerId(c) : null) ||
        (c && (c.db_id || c.id)) ||
        caseId;
      const hdrs = _getAuthHeaders({ "Content-Type": "application/json" });
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverId)}/report-fields`, {
        method: "PATCH",
        headers: hdrs,
        body: JSON.stringify({ document_checklist: checklistObj }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data && data.field_form && c) {
          c.field_form_data = JSON.stringify(data.field_form);
          if (c.case_no && typeof caseRegistry !== "undefined" && caseRegistry[c.case_no]) {
            caseRegistry[c.case_no].field_form_data = c.field_form_data;
          }
        }
        return true;
      }
    } catch (err) {
      console.warn("Saving document_checklist failed:", err);
    }
    return false;
  }

  async function openCaseDocChecklist(caseId) {
    if (!caseId) return;
    if (typeof window.openEditCaseModal === "function") {
      await window.openEditCaseModal(caseId);
      setTimeout(() => {
        const el = document.getElementById("ecDocChecklistWrapper");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 150);
    }
  }

  function installCaseDocChecklistHooks() {
    _mountDocChecklistContainers();

    // 0. Sync applicant count rows when Case Type stepper changes (1..5 Applicants)
    if (
      typeof window.setTabNcApplicantMode === "function" &&
      !window.setTabNcApplicantMode._docChecklistEnhanced
    ) {
      const origTabMode = window.setTabNcApplicantMode;
      const wrappedTabMode = function (count) {
        const res = origTabMode.apply(this, arguments);
        try {
          _mountDocChecklistContainers();
          _setDocChecklistApplicantCount("tabNcDocChk", count);
        } catch (_) {}
        return res;
      };
      wrappedTabMode._docChecklistEnhanced = true;
      window.setTabNcApplicantMode = wrappedTabMode;
    }

    if (
      typeof window.setEcApplicantMode === "function" &&
      !window.setEcApplicantMode._docChecklistEnhanced
    ) {
      const origEcMode = window.setEcApplicantMode;
      const wrappedEcMode = function (count) {
        const res = origEcMode.apply(this, arguments);
        try {
          _mountDocChecklistContainers();
          _setDocChecklistApplicantCount("ecDocChk", count);
        } catch (_) {}
        return res;
      };
      wrappedEcMode._docChecklistEnhanced = true;
      window.setEcApplicantMode = wrappedEcMode;
    }

    // 1. Hook New Case Creation (+ Add New Case tab)
    if (
      typeof window.executeNewCaseCreationAndAiScan === "function" &&
      !window.executeNewCaseCreationAndAiScan._docChecklistEnhanced
    ) {
      const origCreate = window.executeNewCaseCreationAndAiScan;
      const wrappedCreate = async function () {
        const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
        const snap = _readDocChecklistFromDom("tabNcDocChk");
        const snapSummary = _docChecklistSummary(snap, snap.applicant_count);
        const result = await origCreate.apply(this, arguments);
        try {
          const newId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
          if (newId && newId !== prevActiveId) {
            if (snapSummary.anyChecked) {
              await _saveDocChecklistToServer(newId, snap);
            }
            _writeDocChecklistToDom("tabNcDocChk", _emptyDocChecklist(1), 1);
            _updateScrutinyDocChecklistPill(newId);
          }
        } catch (err) {
          console.warn("New case document_checklist save warning:", err);
        }
        return result;
      };
      wrappedCreate._docChecklistEnhanced = true;
      window.executeNewCaseCreationAndAiScan = wrappedCreate;
    }

    // 2. Hook Edit Case Modal Open (populate saved Applicant-Wise Document Checklist)
    if (
      typeof window.openEditCaseModal === "function" &&
      !window.openEditCaseModal._docChecklistEnhanced
    ) {
      const origOpen = window.openEditCaseModal;
      const wrappedOpen = async function (caseId) {
        const res = await origOpen.apply(this, arguments);
        try {
          _mountDocChecklistContainers();
          const c = caseId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
          let cl = _parseDocChecklistFromCase(c);
          if (!cl && caseId) {
            try {
              const r = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}`, { headers: _getAuthHeaders() });
              if (r.ok) {
                const fresh = await r.json();
                if (fresh && fresh.field_form_data && c) {
                  c.field_form_data = fresh.field_form_data;
                }
                cl = _parseDocChecklistFromCase(fresh);
              }
            } catch (_) {}
          }
          const appCount = _inferApplicantCountFromCase(c);
          _writeDocChecklistToDom("ecDocChk", cl || _emptyDocChecklist(appCount), appCount, c);
        } catch (err) {
          console.warn("Populating Edit Case document_checklist warning:", err);
        }
        return res;
      };
      wrappedOpen._docChecklistEnhanced = true;
      window.openEditCaseModal = wrappedOpen;
    }

    // 3. Hook Edit Case Save (persist updated Applicant-Wise Document Checklist)
    if (
      typeof window.handleSaveCaseEdit === "function" &&
      !window.handleSaveCaseEdit._docChecklistEnhanced
    ) {
      const origSave = window.handleSaveCaseEdit;
      const wrappedSave = async function (e) {
        if (e) e.preventDefault();
        const cId = document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : "";
        const nextCl = _readDocChecklistFromDom("ecDocChk");
        try {
          if (cId) {
            const c = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[cId] : null;
            const prevCl = _parseDocChecklistFromCase(c) || _emptyDocChecklist(nextCl.applicant_count);
            const changed = JSON.stringify(nextCl.applicants) !== JSON.stringify(prevCl.applicants) ||
              nextCl.applicant_count !== prevCl.applicant_count;
            if (changed) {
              await _saveDocChecklistToServer(cId, nextCl);
            }
          }
        } catch (err) {
          console.warn("Saving Edit Case document_checklist warning:", err);
        }
        const out = await origSave.apply(this, arguments);
        try {
          _updateScrutinyDocChecklistPill(cId);
          _enhanceManagementTableAging();
        } catch (_) {}
        return out;
      };
      wrappedSave._docChecklistEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }
  }

  function installCaseAgingHooks() {
    if (typeof window.applyManagementFilters === "function" && !window.applyManagementFilters._agingEnhanced) {
      const origApply = window.applyManagementFilters;
      const wrappedApply = function () {
        const res = origApply.apply(this, arguments);
        _enhanceManagementTableAging();
        return res;
      };
      wrappedApply._agingEnhanced = true;
      window.applyManagementFilters = wrappedApply;
    }
    const mgmtMonthSel = document.getElementById("mgmtFilterMonth");
    if (mgmtMonthSel && !mgmtMonthSel._dateRangeSyncBound) {
      mgmtMonthSel._dateRangeSyncBound = true;
      mgmtMonthSel.addEventListener("change", () => {
        if (mgmtMonthSel.value && mgmtMonthSel.value !== "ALL") {
          const dfEl = document.getElementById("mgmtDateFrom");
          const dtEl = document.getElementById("mgmtDateTo");
          if (dfEl) dfEl.value = "";
          if (dtEl) dtEl.value = "";
        }
      });
    }
    if (typeof window.onCaseSelected === "function" && !window.onCaseSelected._agingEnhanced) {
      const origSelect = window.onCaseSelected;
      const wrappedSelect = function (caseId) {
        const res = origSelect.apply(this, arguments);
        _updateScrutinyAgingPill(caseId);
        _updateScrutinyDocChecklistPill(caseId);
        return res;
      };
      wrappedSelect._agingEnhanced = true;
      window.onCaseSelected = wrappedSelect;
    }
  }
  installCaseAgingHooks();
  installCaseDocChecklistHooks();

  // ───────────────────────────────────────────────────────────────────────────
  // REPORT REVIEW & EDIT STAGE (Side-by-Side Document Viewer + Editable Report)
  // Inserted cleanly between Report Generation and PDF/DOCX Download.
  // Additive only — zero edits to ca-portal.js or agent-pwa.js.
  // ───────────────────────────────────────────────────────────────────────────
  let _rreCaseId = null;
  let _rreDocs = [];
  let _rreActiveDocCat = "ALL";
  let _rreActiveDocIdx = -1;
  let _rreZoom = 1;
  let _rreActiveSection = "ALL";
  let _rreSuppressAutoOpen = false;

  const RRE_SECTIONS = [
    {
      id: "cover",
      title: "1. Cover & Case Details",
      icon: "badge",
      fields: [
        { key: "applicant_name", label: "Applicant Full Name", type: "text" },
        { key: "applicant_phone", label: "Applicant Phone / Mobile", type: "text" },
        { key: "bank_name", label: "Bank Name", type: "text" },
        { key: "branch", label: "Branch Name", type: "text" },
        { key: "loan_type", label: "Loan Facility / Type", type: "text" },
        { key: "loan_amount", label: "Loan Amount (₹ in Rupees)", type: "text" },
        { key: "overall_status", label: "Overall Verification Status", type: "select", options: ["POSITIVE", "NEGATIVE", "REFER TO BANK"] },
        { key: "ca_dealing_clerk", label: "Verifier Executive 1 (CA Dealing Clerk)", type: "text" },
        { key: "verifier_agent_name", label: "Verifier Executive 2 (Field Agent)", type: "text" },
        { key: "file_allotted_by", label: "File Allotted By", type: "text" },
        { key: "udin", label: "UDIN", type: "text" },
        { key: "report_date", label: "Report Date (YYYY-MM-DD)", type: "date" },
      ],
    },
    {
      id: "kyc",
      title: "2. Applicant 1 — KYC, Personal & Banking / ITR",
      icon: "fingerprint",
      fields: [
        { key: "pan", label: "PAN Number", type: "text" },
        { key: "aadhaar", label: "Aadhaar Number", type: "text" },
        { key: "dob", label: "Date of Birth", type: "text" },
        { key: "age", label: "Age", type: "text" },
        { key: "gender", label: "Gender", type: "text" },
        { key: "marital_status", label: "Marital Status", type: "text" },
        { key: "community", label: "Community / Religion", type: "text" },
        { key: "qualification", label: "Qualification", type: "text" },
        { key: "occupation", label: "Occupation", type: "text" },
        { key: "bank_account_status", label: "Bank Account Status", type: "text" },
        { key: "itr_acknowledgement_no", label: "ITR Acknowledgement No.", type: "text" },
        { key: "itr_filing_date", label: "ITR Filing Date", type: "text" },
      ],
    },
    {
      id: "residence",
      title: "3. Residence Verification Details",
      icon: "home",
      fields: [
        { key: "target_address", label: "Verified Residence Address", type: "textarea", span: 2 },
        { key: "aadhaar_address", label: "Address as per Aadhaar", type: "textarea", span: 2 },
        { key: "landmark", label: "Nearest Landmark", type: "text" },
        { key: "building_type", label: "Type of Residence / Building", type: "text" },
        { key: "floor", label: "Floor", type: "text" },
        { key: "period_of_stay", label: "Period of Stay", type: "text" },
        { key: "ownership", label: "Ownership (Owned / Rented / Family)", type: "text" },
        { key: "owner_name", label: "Owner Name & Relation", type: "text" },
        { key: "nameboard_visible", label: "Nameboard Visible", type: "text" },
        { key: "person_met", label: "Person Met at Site (Name - Phone (Relation))", type: "text" },
        { key: "neighbour_1", label: "Neighbour Reference 1", type: "text" },
        { key: "neighbour_2", label: "Neighbour Reference 2", type: "text" },
        { key: "building_nature", label: "Nature of Building", type: "text" },
        { key: "general_appearance", label: "General Appearance", type: "text" },
        { key: "locality", label: "Locality", type: "text" },
        { key: "surroundings", label: "Surroundings", type: "text" },
        { key: "residence_evidence_obtained", label: "Evidence Supporting Residence Proof", type: "text" },
        { key: "assets_observed", label: "Assets Observed at Residence", type: "text" },
      ],
    },
    {
      id: "office",
      title: "4. Office / Workplace Verification (Applicant 1)",
      icon: "apartment",
      fields: [
        { key: "office_firm_name", label: "Employer / Firm / Business Name", type: "text" },
        { key: "office_position", label: "Designation / Position", type: "text" },
        { key: "office_address", label: "Office / Workplace Address", type: "textarea", span: 2 },
        { key: "office_established_since", label: "Established / Working Since", type: "text" },
        { key: "office_who_meet", label: "Person Met at Office", type: "text" },
        { key: "office_employees", label: "Number of Employees", type: "text" },
        { key: "office_reg_no", label: "GST / UDYAM / Employee ID / Reg. No.", type: "text" },
        { key: "office_reference_1", label: "Office Reference 1", type: "text" },
        { key: "office_reference_2", label: "Office Reference 2", type: "text" },
      ],
    },
    {
      id: "coapp",
      title: "5. Co-Applicant KYC & Office Details",
      icon: "group",
      fields: [
        { key: "co_applicant_name", label: "Co-Applicant Full Name", type: "text" },
        { key: "co_applicant_relation", label: "Relation to Primary Applicant", type: "text" },
        { key: "co_applicant_phone", label: "Co-Applicant Phone", type: "text" },
        { key: "co_pan", label: "Co-Applicant PAN", type: "text" },
        { key: "co_aadhaar", label: "Co-Applicant Aadhaar", type: "text" },
        { key: "co_dob", label: "Co-Applicant DOB", type: "text" },
        { key: "co_age", label: "Co-Applicant Age", type: "text" },
        { key: "co_gender", label: "Co-Applicant Gender", type: "text" },
        { key: "co_marital_status", label: "Co-Applicant Marital Status", type: "text" },
        { key: "co_qualification", label: "Co-Applicant Qualification", type: "text" },
        { key: "co_occupation", label: "Co-Applicant Occupation", type: "text" },
        { key: "bank_account_status_co", label: "Co-Applicant Bank Account Status", type: "text" },
        { key: "co_applicant_address", label: "Co-Applicant Residence Address (if separate)", type: "textarea", span: 2 },
        { key: "co_office_firm_name", label: "Co-Applicant Employer / Firm Name", type: "text" },
        { key: "co_office_position", label: "Co-Applicant Designation / Position", type: "text" },
        { key: "co_applicant_office_address", label: "Co-Applicant Office Address", type: "textarea", span: 2 },
        { key: "co_office_established_since", label: "Co-Applicant Working / Est. Since", type: "text" },
        { key: "co_office_who_meet", label: "Person Met at Co-Applicant Office", type: "text" },
        { key: "co_office_employees", label: "Co-Applicant Office Employees", type: "text" },
        { key: "co_office_reg_no", label: "Co-Applicant Reg. No. / Emp ID", type: "text" },
      ],
    },
    {
      id: "narrative",
      title: "6. Previous Loan & Report Narrative / Remarks (English Only)",
      icon: "article",
      fields: [
        { key: "prev_loan_type", label: "Previous Loan Type (Optional)", type: "text" },
        { key: "prev_loan_amount", label: "Previous Loan Amount", type: "text" },
        { key: "prev_loan_bank", label: "Previous Loan Bank / NBFC", type: "text" },
        { key: "prev_loan_date", label: "Previous Loan Date", type: "text" },
        { key: "narrative_res", label: "Residence Verification Narrative (Summary Page)", type: "textarea", rows: 3, span: 2 },
        { key: "narrative_work", label: "Office / Employment Narrative (Summary Page)", type: "textarea", rows: 3, span: 2 },
        { key: "narrative_itr", label: "ITR / Form 16 Narrative (Summary Page)", type: "textarea", rows: 2, span: 2 },
        { key: "narrative_kyc", label: "KYC Narrative (Summary Page)", type: "textarea", rows: 2, span: 2 },
        { key: "ca_remarks", label: "CA Final Remarks / Observation", type: "textarea", rows: 2, span: 2 },
      ],
    },
  ];

  function _escHtmlRre(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function _setRreStatus(msg, tone) {
    const el = document.getElementById("rreStatusMessage");
    if (!el) return;
    const colors = {
      info: { icon: "info", cls: "text-slate-600", icls: "text-indigo-600" },
      working: { icon: "autorenew", cls: "text-indigo-800 font-bold", icls: "text-indigo-600 animate-spin" },
      ok: { icon: "check_circle", cls: "text-emerald-800 font-bold", icls: "text-emerald-600" },
      err: { icon: "error", cls: "text-rose-700 font-bold", icls: "text-rose-600" },
    };
    const c = colors[tone || "info"] || colors.info;
    el.className = `font-mono text-xs flex items-center gap-1.5 ${c.cls}`;
    el.innerHTML = `<span class="material-symbols-outlined text-[16px] ${c.icls}">${c.icon}</span><span>${msg}</span>`;
  }

  function _updateRreDownloadLinks(reportInfo, applicantName) {
    const pdfBtn = document.getElementById("rreDownloadPdfLink");
    const pdfTxt = document.getElementById("rreDownloadPdfText");
    const docxBtn = document.getElementById("rreDownloadDocxLink");
    if (!pdfBtn || !docxBtn) return;
    if (!reportInfo || !reportInfo.id) {
      pdfBtn.classList.add("hidden");
      docxBtn.classList.add("hidden");
      return;
    }
    const cleanName = String(applicantName || "Applicant")
      .replace(/^(mr|mrs|ms|dr|shri|smt)\.?\s+/i, "")
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "Applicant";
    const bust = `?t=${Date.now()}`;
    pdfBtn.href = `/api/v1/reports/${encodeURIComponent(reportInfo.id)}/download${bust}`;
    pdfBtn.setAttribute("download", `${cleanName}_Report.pdf`);
    if (pdfTxt) pdfTxt.textContent = reportInfo.page_count ? `Download PDF (${reportInfo.page_count}p)` : "Download PDF";
    docxBtn.href = `/api/v1/reports/${encodeURIComponent(reportInfo.id)}/download-docx${bust}`;
    docxBtn.setAttribute("download", `${cleanName}_Report.docx`);
    pdfBtn.classList.remove("hidden");
    docxBtn.classList.remove("hidden");
  }

  function _renderRreForm(fields, hasCoApp) {
    const container = document.getElementById("rreFormContainer");
    if (!container) return;
    const html = RRE_SECTIONS.map((sec) => {
      const dimCo = sec.id === "coapp" && !hasCoApp;
      const inputsHtml = sec.fields
        .map((fld) => {
          const val = fields && fields[fld.key] != null ? String(fields[fld.key]) : "";
          const spanCls = fld.span === 2 ? "sm:col-span-2" : "";
          let ctrl = "";
          if (fld.type === "select") {
            const opts = (fld.options || [])
              .map((o) => `<option value="${_escHtmlRre(o)}"${o.toUpperCase() === val.toUpperCase() ? " selected" : ""}>${_escHtmlRre(o)}</option>`)
              .join("");
            ctrl = `<select data-rre-field="${fld.key}" class="w-full text-xs font-bold bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 focus:ring-2 focus:ring-indigo-500">${opts}</select>`;
          } else if (fld.type === "textarea") {
            const rows = fld.rows || 2;
            ctrl = `<textarea data-rre-field="${fld.key}" rows="${rows}" class="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 focus:ring-2 focus:ring-indigo-500">${_escHtmlRre(val)}</textarea>`;
          } else {
            ctrl = `<input type="${fld.type || "text"}" data-rre-field="${fld.key}" value="${_escHtmlRre(val)}" class="w-full text-xs font-semibold bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 focus:ring-2 focus:ring-indigo-500"/>`;
          }
          return (
            `<div class="${spanCls}" data-rre-field-wrap="${fld.key}" data-rre-label="${_escHtmlRre((fld.label + " " + fld.key).toLowerCase())}">` +
            `<label class="block font-mono text-[10px] font-bold text-slate-600 uppercase mb-1">${_escHtmlRre(fld.label)}</label>` +
            ctrl +
            `</div>`
          );
        })
        .join("");

      return `
        <div class="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden" data-rre-section-card="${sec.id}">
          <div class="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[16px] text-indigo-700">${sec.icon}</span>
              <h3 class="font-headline font-bold text-xs text-slate-900">${_escHtmlRre(sec.title)}</h3>
            </div>
            ${dimCo ? `<span class="font-mono text-[10px] text-slate-500">Single-applicant case (optional)</span>` : ""}
          </div>
          <div class="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${inputsHtml}
          </div>
        </div>`;
    }).join("");
    container.innerHTML = html;
    filterRreSections(_rreActiveSection || "ALL");
  }

  function _renderRreThumbStrip() {
    const strip = document.getElementById("rreDocThumbStrip");
    const countBadge = document.getElementById("rreDocCountBadge");
    if (!strip) return;
    const filtered = _rreActiveDocCat === "ALL"
      ? _rreDocs
      : _rreDocs.filter((d) => d.category === _rreActiveDocCat);
    if (countBadge) countBadge.textContent = `${filtered.length} doc${filtered.length === 1 ? "" : "s"}`;

    if (!filtered.length) {
      strip.innerHTML = `<div class="w-full text-center font-mono text-[11px] text-slate-400">No documents in this category</div>`;
      const img = document.getElementById("rrePreviewImg");
      const empty = document.getElementById("rrePreviewEmpty");
      if (img) img.classList.add("hidden");
      if (empty) {
        empty.textContent = "No documents available in this category";
        empty.classList.remove("hidden");
      }
      return;
    }

    strip.innerHTML = filtered
      .map((d, idx) => {
        const isActive = idx === _rreActiveDocIdx;
        const borderStyle = isActive
          ? "border: 2px solid #f59e0b; box-shadow: 0 0 0 2px rgba(245,158,11,0.5); background: #1e293b;"
          : "border: 2px solid #475569; background: #1e293b;";
        const tag = d.page_no ? `P${d.page_no} ` : "";
        return (
          `<button type="button" onclick="selectRreDocument(${idx})" style="${borderStyle}" class="shrink-0 w-24 h-24 rounded-lg overflow-hidden relative flex flex-col cursor-pointer text-left">` +
          `<img src="${_escHtmlRre(d.thumb_url)}" alt="${_escHtmlRre(d.label)}" loading="lazy" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${_escHtmlRre(d.url)}';}" style="background:#020617;" class="w-full h-16 object-cover"/>` +
          `<div style="background:#0f172a;color:#e2e8f0;" class="px-1 py-0.5 font-mono text-[9px] truncate w-full">${_escHtmlRre(tag + d.label)}</div>` +
          `</button>`
        );
      })
      .join("");
  }

  function selectRreDocument(filteredIdx) {
    const filtered = _rreActiveDocCat === "ALL"
      ? _rreDocs
      : _rreDocs.filter((d) => d.category === _rreActiveDocCat);
    if (!filtered.length) return;
    const idx = Math.max(0, Math.min(filtered.length - 1, Number(filteredIdx) || 0));
    _rreActiveDocIdx = idx;
    const doc = filtered[idx];
    const img = document.getElementById("rrePreviewImg");
    const empty = document.getElementById("rrePreviewEmpty");
    const titleEl = document.getElementById("rreActiveDocTitle");
    const fullLink = document.getElementById("rreOpenFullDocLink");
    _rreZoom = 1;
    if (img) {
      img.src = doc.url;
      img.style.transform = "scale(1)";
      img.classList.remove("hidden");
    }
    if (empty) empty.classList.add("hidden");
    if (titleEl) {
      const pg = doc.page_no ? ` (Page ${doc.page_no})` : "";
      const person = doc.person ? ` — ${doc.person}` : "";
      titleEl.textContent = `${doc.label}${pg}${person}`;
    }
    if (fullLink) fullLink.href = doc.url;
    _renderRreThumbStrip();
  }

  function filterRreDocuments(cat) {
    _rreActiveDocCat = cat || "ALL";
    _rreActiveDocIdx = 0;
    document.querySelectorAll("[data-rre-cat]").forEach((btn) => {
      const active = btn.getAttribute("data-rre-cat") === _rreActiveDocCat;
      btn.style.background = active ? "#4338ca" : "#334155";
      btn.style.color = active ? "#ffffff" : "#e2e8f0";
      btn.style.fontWeight = active ? "700" : "600";
    });
    _renderRreThumbStrip();
    selectRreDocument(0);
  }

  function adjustRreZoom(delta) {
    const img = document.getElementById("rrePreviewImg");
    if (!img) return;
    if (delta === 0) _rreZoom = 1;
    else _rreZoom = Math.max(0.5, Math.min(3.0, Number((_rreZoom + delta).toFixed(2))));
    img.style.transform = `scale(${_rreZoom})`;
  }

  function filterRreSections(secId) {
    _rreActiveSection = secId || "ALL";
    document.querySelectorAll("[data-rre-sec]").forEach((btn) => {
      const active = btn.getAttribute("data-rre-sec") === _rreActiveSection;
      btn.style.background = active ? "#4338ca" : "#f1f5f9";
      btn.style.color = active ? "#ffffff" : "#334155";
    });
    document.querySelectorAll("[data-rre-section-card]").forEach((card) => {
      const id = card.getAttribute("data-rre-section-card");
      card.style.display = _rreActiveSection === "ALL" || _rreActiveSection === id ? "" : "none";
    });
  }

  if (!window._rreEscBound) {
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        const modal = document.getElementById("reportReviewEditModal");
        if (modal && !modal.classList.contains("hidden")) closeReportReviewEditStage();
      }
    });
    window._rreEscBound = true;
  }

  function filterRreFieldsBySearch(q) {
    const needle = String(q || "").trim().toLowerCase();
    if (needle) filterRreSections("ALL");
    document.querySelectorAll("[data-rre-field-wrap]").forEach((wrap) => {
      const lbl = wrap.getAttribute("data-rre-label") || "";
      wrap.style.display = !needle || lbl.includes(needle) ? "" : "none";
    });
  }

  async function openReportReviewEditStage(opts) {
    const modal = document.getElementById("reportReviewEditModal");
    if (!modal) return;
    const targetCaseId = (opts && opts.caseId) || (typeof activeCaseId !== "undefined" ? activeCaseId : null);
    if (!targetCaseId) {
      alert("Please select a case first.");
      return;
    }
    _rreCaseId = targetCaseId;
    _rreActiveDocCat = "ALL";
    _rreActiveSection = "ALL";
    _rreZoom = 1;

    const searchEl = document.getElementById("rreFieldSearch");
    if (searchEl) searchEl.value = "";
    const subEl = document.getElementById("rreCaseSubtitle");
    const cLocal = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[targetCaseId] : null;
    if (subEl) {
      subEl.textContent = cLocal ? `[${cLocal.case_no}] ${cLocal.applicant_name} — Loading...` : "Loading case report content...";
    }
    const formEl = document.getElementById("rreFormContainer");
    if (formEl) formEl.innerHTML = `<div class="py-12 text-center font-mono text-xs text-slate-500">Loading all report fields &amp; case documents...</div>`;
    _setRreStatus("Loading live report content and scanned documents...", "working");
    modal.classList.remove("hidden");

    try {
      const serverId = (cLocal && typeof window.gfServerId === "function" ? window.gfServerId(cLocal) : null) || targetCaseId;
      const res = await fetch(`/api/v1/reports/case/${encodeURIComponent(serverId)}/editable-content`, {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      if (subEl) {
        subEl.textContent = `[${data.case_no}] ${data.fields.applicant_name || ""} • ${data.fields.bank_name || ""} (${data.fields.branch || ""})`;
      }
      _rreDocs = Array.isArray(data.documents) ? data.documents : [];
      _renderRreForm(data.fields || {}, Boolean(data.has_co_applicant));
      filterRreDocuments("ALL");

      const repInfo = (opts && opts.reportId)
        ? { id: opts.reportId, udin: opts.udin, page_count: opts.pageCount }
        : data.latest_report;
      _updateRreDownloadLinks(repInfo, data.fields && data.fields.applicant_name);

      if (opts && opts.fromGenerate) {
        _setRreStatus("Report generated! Review documents & edit any field if needed, or click Download PDF / DOCX.", "ok");
      } else {
        _setRreStatus("Review documents on the left & edit any report field on the right, then click Save & Regenerate.", "info");
      }
    } catch (err) {
      if (formEl) formEl.innerHTML = `<div class="py-10 text-center font-mono text-xs text-rose-700">Failed to load report content: ${_escHtmlRre(err.message)}</div>`;
      _setRreStatus(`Error loading report editor: ${err.message}`, "err");
    }
  }

  function closeReportReviewEditStage() {
    const modal = document.getElementById("reportReviewEditModal");
    if (modal) modal.classList.add("hidden");
  }

  async function saveRreEditsAndRegenerate() {
    if (!_rreCaseId) return;
    const btn = document.getElementById("btnRreSaveRegen");
    const btnTxt = document.getElementById("btnRreSaveRegenText");
    const fields = {};
    document.querySelectorAll("#rreFormContainer [data-rre-field]").forEach((el) => {
      const k = el.getAttribute("data-rre-field");
      if (k) fields[k] = el.value != null ? String(el.value).trim() : "";
    });

    if (btn) {
      btn.disabled = true;
      btn.classList.add("opacity-60", "cursor-not-allowed");
    }
    if (btnTxt) btnTxt.textContent = "Saving & Regenerating PDF + DOCX...";
    _setRreStatus("Saving edits to database and regenerating both PDF & DOCX...", "working");

    try {
      const cLocal = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[_rreCaseId] : null;
      const serverId = (cLocal && typeof window.gfServerId === "function" ? window.gfServerId(cLocal) : null) || _rreCaseId;
      const res = await fetch(`/api/v1/reports/case/${encodeURIComponent(serverId)}/save-and-regenerate`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ fields }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();

      // Update Download buttons inside modal
      _updateRreDownloadLinks(
        { id: data.report_id, udin: data.udin, page_count: data.page_count },
        fields.applicant_name || (cLocal && cLocal.applicant_name)
      );

      // Keep local caseRegistry & Scrutiny Desk card in sync
      if (cLocal) {
        if (fields.applicant_name) cLocal.applicant_name = fields.applicant_name;
        if (fields.applicant_phone) cLocal.phone = fields.applicant_phone;
        if (fields.target_address) cLocal.address = fields.target_address;
        if (fields.office_address !== undefined) cLocal.office_address = fields.office_address;
        if (fields.co_applicant_name !== undefined) cLocal.co_applicant_name = fields.co_applicant_name;
        cLocal.status = "CERTIFIED";
      }
      if (typeof window.showPdfSuccess === "function") {
        _rreSuppressAutoOpen = true;
        try {
          window.showPdfSuccess(data.report_id, data.file_hash_sha256, data.udin, data.page_count);
        } finally {
          _rreSuppressAutoOpen = false;
        }
      }
      if (typeof window.renderManagementPortal === "function") {
        try { window.renderManagementPortal(); } catch (_) {}
      }

      _setRreStatus(
        `Saved & Regenerated (${data.page_count ? data.page_count + " pages" : "PDF + DOCX ready"})! Download your updated PDF or DOCX now.`,
        "ok"
      );
    } catch (err) {
      _setRreStatus(`Save / Regeneration failed: ${err.message}`, "err");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("opacity-60", "cursor-not-allowed");
      }
      if (btnTxt) btnTxt.textContent = "Save Changes & Regenerate PDF + DOCX";
    }
  }

  function installReportReviewStageHook() {
    if (typeof window.showPdfSuccess === "function" && !window.showPdfSuccess._rreEnhanced) {
      const origShow = window.showPdfSuccess;
      const wrappedShow = function (reportId, hash, udin, pageCount) {
        const res = origShow.apply(this, arguments);
        if (!_rreSuppressAutoOpen && reportId && typeof activeCaseId !== "undefined" && activeCaseId) {
          setTimeout(() => {
            openReportReviewEditStage({
              fromGenerate: true,
              caseId: activeCaseId,
              reportId,
              hash,
              udin,
              pageCount,
            });
          }, 250);
        }
        return res;
      };
      wrappedShow._rreEnhanced = true;
      window.showPdfSuccess = wrappedShow;
    }
  }
  installReportReviewStageHook();

  window.openReportReviewEditStage = openReportReviewEditStage;
  window.closeReportReviewEditStage = closeReportReviewEditStage;
  window.filterRreDocuments = filterRreDocuments;
  window.selectRreDocument = selectRreDocument;
  window.adjustRreZoom = adjustRreZoom;
  // ───────────────────────────────────────────────────────────────────────────
  // APPLICANT-WISE OCCUPATION (RADIO BUTTONS) & POST / DESIGNATION
  // Entered by CA office during Case Creation & Edit Case -> Auto-syncs to Mobile PWA
  // Additive only — zero edits to ca-portal.js or agent-pwa.js.
  // ───────────────────────────────────────────────────────────────────────────
  const CA_OCCUPATION_OPTIONS = [
    { value: "Job", label: "Job / Salaried" },
    { value: "Business", label: "Business" },
    { value: "Retired", label: "Pensioner / Retired" },
    { value: "House Wife", label: "Housewife" },
    { value: "Student", label: "Student" },
  ];

  const _occPostActiveCount = { tabNcOcc: 1, ecOcc: 1 };

  function _normOccValue(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (!s) return "";
    if (s.includes("business") || s.includes("self") || s.includes("shop") || s.includes("trade") || s.includes("proprietor")) return "Business";
    if (s.includes("retire") || s.includes("pension")) return "Retired";
    if (s.includes("house") || s.includes("home maker") || s.includes("homemaker")) return "House Wife";
    if (s.includes("student")) return "Student";
    if (s.includes("job") || s.includes("salar") || s.includes("employ") || s.includes("service") || s.includes("teach")) return "Job";
    return "Job";
  }

  function _renderOccPostHtml(prefix) {
    const rowsHtml = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((slot) => {
        const hiddenStyle = slot > 1 ? ' style="display:none;"' : "";
        const radiosHtml = CA_OCCUPATION_OPTIONS.map(
          (opt) =>
            `<label id="${prefix}_lbl_${slot}_${opt.value.replace(/\s+/g, "_")}" ` +
            `style="background:#ffffff;color:#334155;border:1px solid #cbd5e1;" ` +
            `class="inline-flex items-center gap-1 px-2 py-1 rounded-full font-mono text-[10px] font-bold cursor-pointer select-none transition-all">` +
            `<input type="radio" name="${prefix}_occ_${slot}" value="${opt.value}" onchange="onCaOccRadioChanged('${prefix}', ${slot})" class="w-3 h-3 cursor-pointer"/>` +
            `<span>${opt.label}</span>` +
            `</label>`
        ).join("");
        return `
          <div id="${prefix}_slot_${slot}" class="p-2.5 border-b border-slate-200 last:border-b-0 space-y-2 bg-white"${hiddenStyle}>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-1.5">
                <span class="font-mono text-[10px] font-extrabold text-slate-900 uppercase">${_applicantSlotLabel(slot)}</span>
                <span id="${prefix}_name_${slot}" class="text-[10px] text-slate-500 font-semibold"></span>
              </div>
              <span class="font-mono text-[9px] text-emerald-700 font-bold">Auto-syncs to Mobile PWA</span>
            </div>
            <div class="flex flex-wrap gap-1.5">${radiosHtml}</div>
            <div>
              <label class="block font-mono text-[9px] font-bold text-slate-600 uppercase mb-0.5">Post / Designation / Nature of Business (હોદ્દો / ધંધો)</label>
              <input id="${prefix}_post_${slot}" type="text" autocomplete="off" placeholder="e.g. Teacher, Bank Clerk, Manager, Kirana Store Owner..." class="w-full text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 focus:ring-2 focus:ring-blue-500"/>
            </div>
          </div>`;
      })
      .join("");

    return `
      <div class="rounded-xl border border-blue-300 overflow-hidden bg-white shadow-2xs" data-occ-root="${prefix}">
        <div class="px-3 py-2 flex items-center justify-between gap-2 border-b border-blue-200" style="background:#dbeafe;">
          <div class="flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px] text-blue-900">work</span>
            <span class="font-headline font-extrabold text-xs text-blue-950 uppercase tracking-wide">Occupation &amp; Post (Applicant-Wise)</span>
          </div>
          <span class="font-mono text-[9px] px-2 py-0.5 rounded-full font-bold bg-white text-blue-900 border border-blue-300">Reflects in PWA App</span>
        </div>
        <div>${rowsHtml}</div>
      </div>`;
  }

  function _styleOccRadiosForSlot(prefix, slot) {
    const selected = document.querySelector(`input[name="${prefix}_occ_${slot}"]:checked`);
    const selVal = selected ? selected.value : "";
    CA_OCCUPATION_OPTIONS.forEach((opt) => {
      const lbl = document.getElementById(`${prefix}_lbl_${slot}_${opt.value.replace(/\s+/g, "_")}`);
      if (!lbl) return;
      const isSel = selVal === opt.value;
      lbl.style.background = isSel ? "#1d4ed8" : "#ffffff";
      lbl.style.color = isSel ? "#ffffff" : "#334155";
      lbl.style.borderColor = isSel ? "#1e40af" : "#cbd5e1";
    });
    const postEl = document.getElementById(`${prefix}_post_${slot}`);
    if (postEl) {
      if (selVal === "House Wife") postEl.placeholder = "Optional (Housewife / Home Maker)";
      else if (selVal === "Retired") postEl.placeholder = "e.g. Retired Govt. Teacher, Retired Bank Officer...";
      else if (selVal === "Business") postEl.placeholder = "e.g. Proprietor — Kirana Store, Furniture Retailer...";
      else if (selVal === "Student") postEl.placeholder = "e.g. B.Tech Student, MBA Student...";
      else postEl.placeholder = "e.g. Teacher, Clerk, Manager, Software Engineer...";
    }
  }

  function onCaOccRadioChanged(prefix, slot) {
    _styleOccRadiosForSlot(prefix, slot);
  }

  function _setOccPostApplicantCount(prefix, count, caseObj) {
    const n = Math.max(1, Math.min(8, Number(count) || 1));
    _occPostActiveCount[prefix] = n;
    const names = _getApplicantNamesForPrefix(prefix === "tabNcOcc" ? "tabNcDocChk" : "ecDocChk", caseObj);
    for (let i = 1; i <= 8; i++) {
      const row = document.getElementById(`${prefix}_slot_${i}`);
      if (row) row.style.display = i <= n ? "" : "none";
      const nmEl = document.getElementById(`${prefix}_name_${i}`);
      if (nmEl) nmEl.textContent = names[i] ? `— ${names[i]}` : "";
      _styleOccRadiosForSlot(prefix, i);
    }
  }

  function _readOccPostFromDom(prefix) {
    const n = _occPostActiveCount[prefix] || 1;
    const slots = {};
    let anyFilled = false;
    for (let i = 1; i <= n; i++) {
      const checked = document.querySelector(`input[name="${prefix}_occ_${i}"]:checked`);
      const occ = checked ? checked.value : "";
      const postEl = document.getElementById(`${prefix}_post_${i}`);
      const post = postEl ? postEl.value.trim() : "";
      if (occ || post) anyFilled = true;
      slots[i] = { occupation: occ, post };
    }
    return { count: n, slots, anyFilled };
  }

  function _writeOccPostToDom(prefix, c, count) {
    const n = Math.max(1, Math.min(8, Number(count) || _inferApplicantCountFromCase(c) || 1));
    let ff = {};
    if (c && c.field_form_data) {
      try {
        ff = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : (c.field_form_data || {});
      } catch (_) {
        ff = {};
      }
    }
    const off1 = ff.office_details && typeof ff.office_details === "object" ? ff.office_details : {};
    const off2 = ff.office_details_co && typeof ff.office_details_co === "object" ? ff.office_details_co : {};
    const extras = Array.isArray(ff.extra_co_applicants) ? ff.extra_co_applicants : [];

    const slotValues = {
      1: {
        occ: _normOccValue(ff.occupation || off1.occupation || ""),
        post: String(off1.position || off1.designation || "").trim(),
      },
      2: {
        occ: _normOccValue(ff.co_applicant_occupation || off2.occupation || ""),
        post: String(off2.position || off2.designation || "").trim(),
      },
    };
    [3, 4, 5, 6, 7, 8].forEach((s) => {
      const ec = extras.find((x) => x && Number(x.slot) === s) || extras[s - 3] || null;
      const ecOff = ec && ec.office_details && typeof ec.office_details === "object" ? ec.office_details : {};
      slotValues[s] = {
        occ: _normOccValue((ec && ec.occupation) || ecOff.occupation || ""),
        post: String(ecOff.position || ecOff.designation || "").trim(),
      };
    });

    for (let i = 1; i <= 8; i++) {
      const sv = slotValues[i] || { occ: "", post: "" };
      document.querySelectorAll(`input[name="${prefix}_occ_${i}"]`).forEach((r) => {
        r.checked = Boolean(sv.occ && r.value === sv.occ);
      });
      const postEl = document.getElementById(`${prefix}_post_${i}`);
      if (postEl) postEl.value = sv.post;
      _styleOccRadiosForSlot(prefix, i);
    }
    _setOccPostApplicantCount(prefix, n, c);
  }

  function _resetOccPostDom(prefix) {
    for (let i = 1; i <= 8; i++) {
      document.querySelectorAll(`input[name="${prefix}_occ_${i}"]`).forEach((r) => { r.checked = false; });
      const postEl = document.getElementById(`${prefix}_post_${i}`);
      if (postEl) postEl.value = "";
      _styleOccRadiosForSlot(prefix, i);
    }
    _setOccPostApplicantCount(prefix, 1);
  }

  function _buildOccPostReportFieldsPatch(snap, caseObj, prefix) {
    if (!snap || !snap.anyFilled) return null;
    const patch = {};
    const names = _getApplicantNamesForPrefix(prefix === "tabNcOcc" ? "tabNcDocChk" : "ecDocChk", caseObj);

    const s1 = snap.slots[1] || {};
    if (s1.occupation) {
      patch.occupation = s1.occupation;
      patch.office_details = Object.assign(patch.office_details || {}, {
        occupation: s1.occupation,
        work_from_home: s1.occupation === "House Wife" ? "NA" : "No",
      });
    }
    if (s1.post) {
      patch.office_details = Object.assign(patch.office_details || {}, {
        position: s1.post,
        designation: s1.post,
      });
    }

    if (snap.count >= 2) {
      const s2 = snap.slots[2] || {};
      if (s2.occupation) {
        patch.co_applicant_occupation = s2.occupation;
        patch.office_details_co = Object.assign(patch.office_details_co || {}, {
          occupation: s2.occupation,
          work_from_home: s2.occupation === "House Wife" ? "NA" : "No",
        });
      }
      if (s2.post) {
        patch.office_details_co = Object.assign(patch.office_details_co || {}, {
          position: s2.post,
          designation: s2.post,
        });
      }
    }

    if (snap.count >= 3) {
      // Preserve any existing extra_co_applicants entries and merge occupation + post for slots 3..5
      let existingExtras = [];
      try {
        let ff = caseObj && caseObj.field_form_data;
        if (typeof ff === "string") ff = JSON.parse(ff || "{}");
        if (ff && Array.isArray(ff.extra_co_applicants)) {
          existingExtras = JSON.parse(JSON.stringify(ff.extra_co_applicants));
        }
      } catch (_) {}

      const mergedExtras = [];
      for (let s = 3; s <= snap.count; s++) {
        const ss = snap.slots[s] || {};
        const prev = existingExtras.find((x) => x && Number(x.slot) === s) || {};
        const prevOff = prev.office_details && typeof prev.office_details === "object" ? prev.office_details : {};
        const nextOff = Object.assign({}, prevOff);
        if (ss.occupation) {
          nextOff.occupation = ss.occupation;
          nextOff.work_from_home = ss.occupation === "House Wife" ? "NA" : "No";
        }
        if (ss.post) {
          nextOff.position = ss.post;
          nextOff.designation = ss.post;
        }
        const phoneId = prefix === "tabNcOcc" ? `tabNcSlot${s}Phone` : `ecSlot${s}Phone`;
        const phoneEl = document.getElementById(phoneId);
        const slotPhone = (phoneEl && phoneEl.value.trim()) || prev.contact_number || (caseObj && caseObj[`applicant_${s}_phone`]) || "";
        const slotName = names[s] || prev.name || (caseObj && caseObj[`applicant_${s}_name`]) || `Applicant ${s}`;
        mergedExtras.push(
          Object.assign({}, prev, {
            slot: s,
            name: slotName,
            contact_number: slotPhone,
            occupation: ss.occupation || prev.occupation || "Job",
            office_details: nextOff,
          })
        );
      }
      if (mergedExtras.length > 0) {
        patch.extra_co_applicants = mergedExtras;
      }
    }

    return Object.keys(patch).length > 0 ? patch : null;
  }

  async function _saveOccPostToServer(caseId, patchObj) {
    if (!caseId || !patchObj) return false;
    try {
      const c = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
      const serverId =
        (c && typeof window.gfServerId === "function" ? window.gfServerId(c) : null) ||
        (c && (c.db_id || c.id)) ||
        caseId;
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(serverId)}/report-fields`, {
        method: "PATCH",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(patchObj),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data && data.field_form && c) {
          c.field_form_data = JSON.stringify(data.field_form);
          if (c.case_no && typeof caseRegistry !== "undefined" && caseRegistry[c.case_no]) {
            caseRegistry[c.case_no].field_form_data = c.field_form_data;
          }
        }
        return true;
      }
    } catch (err) {
      console.warn("Saving occupation/post failed:", err);
    }
    return false;
  }

  function _mountOccPostContainers() {
    const tabC = document.getElementById("tabNcOccPostContainer");
    if (tabC && !tabC.querySelector("[data-occ-root='tabNcOcc']")) {
      tabC.innerHTML = _renderOccPostHtml("tabNcOcc");
      _setOccPostApplicantCount("tabNcOcc", _occPostActiveCount.tabNcOcc || 1);
      ["tabNcApplicantName", "tabNcCoApplicantName", "tabNcSlot3Name", "tabNcSlot4Name", "tabNcSlot5Name", "tabNcSlot6Name", "tabNcSlot7Name", "tabNcSlot8Name"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el._occNameBound) {
          el.addEventListener("input", () => _setOccPostApplicantCount("tabNcOcc", _occPostActiveCount.tabNcOcc || 1));
          el._occNameBound = true;
        }
      });
    }
    const ecC = document.getElementById("ecOccPostContainer");
    if (ecC && !ecC.querySelector("[data-occ-root='ecOcc']")) {
      ecC.innerHTML = _renderOccPostHtml("ecOcc");
      _setOccPostApplicantCount("ecOcc", _occPostActiveCount.ecOcc || 1);
      ["ecApplicantName", "ecCoApplicantName", "ecSlot3Name", "ecSlot4Name", "ecSlot5Name", "ecSlot6Name", "ecSlot7Name", "ecSlot8Name"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el._occNameBound) {
          el.addEventListener("input", () => _setOccPostApplicantCount("ecOcc", _occPostActiveCount.ecOcc || 1));
          el._occNameBound = true;
        }
      });
    }
  }

  function installCaseOccPostHooks() {
    _mountOccPostContainers();

    if (typeof window.setTabNcApplicantMode === "function" && !window.setTabNcApplicantMode._occPostEnhanced) {
      const orig = window.setTabNcApplicantMode;
      const wrapped = function (count) {
        const r = orig.apply(this, arguments);
        try {
          _mountOccPostContainers();
          _setOccPostApplicantCount("tabNcOcc", count);
        } catch (_) {}
        return r;
      };
      wrapped._occPostEnhanced = true;
      window.setTabNcApplicantMode = wrapped;
    }

    if (typeof window.setEcApplicantMode === "function" && !window.setEcApplicantMode._occPostEnhanced) {
      const orig = window.setEcApplicantMode;
      const wrapped = function (count) {
        const r = orig.apply(this, arguments);
        try {
          _mountOccPostContainers();
          _setOccPostApplicantCount("ecOcc", count);
        } catch (_) {}
        return r;
      };
      wrapped._occPostEnhanced = true;
      window.setEcApplicantMode = wrapped;
    }

    if (typeof window.executeNewCaseCreationAndAiScan === "function" && !window.executeNewCaseCreationAndAiScan._occPostEnhanced) {
      const origCreate = window.executeNewCaseCreationAndAiScan;
      const wrappedCreate = async function () {
        const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
        const snap = _readOccPostFromDom("tabNcOcc");
        const result = await origCreate.apply(this, arguments);
        try {
          const newId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
          if (newId && newId !== prevActiveId) {
            const cObj = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[newId] : null;
            const patchObj = _buildOccPostReportFieldsPatch(snap, cObj, "tabNcOcc");
            if (patchObj) {
              await _saveOccPostToServer(newId, patchObj);
            }
            _resetOccPostDom("tabNcOcc");
          }
        } catch (err) {
          console.warn("Saving new case occupation/post warning:", err);
        }
        return result;
      };
      wrappedCreate._occPostEnhanced = true;
      window.executeNewCaseCreationAndAiScan = wrappedCreate;
    }

    if (typeof window.openEditCaseModal === "function" && !window.openEditCaseModal._occPostEnhanced) {
      const origOpen = window.openEditCaseModal;
      const wrappedOpen = async function (caseId) {
        const r = await origOpen.apply(this, arguments);
        try {
          _mountOccPostContainers();
          let c = caseId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
          if ((!c || !c.field_form_data) && caseId) {
            try {
              const resp = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}`, { headers: _getAuthHeaders() });
              if (resp.ok) {
                const fresh = await resp.json();
                if (fresh && fresh.field_form_data && c) c.field_form_data = fresh.field_form_data;
                if (!c) c = fresh;
              }
            } catch (_) {}
          }
          _writeOccPostToDom("ecOcc", c, _inferApplicantCountFromCase(c));
        } catch (err) {
          console.warn("Populating Edit Case occupation/post warning:", err);
        }
        return r;
      };
      wrappedOpen._occPostEnhanced = true;
      window.openEditCaseModal = wrappedOpen;
    }

    if (typeof window.handleSaveCaseEdit === "function" && !window.handleSaveCaseEdit._occPostEnhanced) {
      const origSave = window.handleSaveCaseEdit;
      const wrappedSave = async function (e) {
        if (e) e.preventDefault();
        const cId = document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : "";
        const snap = _readOccPostFromDom("ecOcc");
        try {
          if (cId && snap.anyFilled) {
            const cObj = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[cId] : null;
            const patchObj = _buildOccPostReportFieldsPatch(snap, cObj, "ecOcc");
            if (patchObj) {
              await _saveOccPostToServer(cId, patchObj);
            }
          }
        } catch (err) {
          console.warn("Saving Edit Case occupation/post warning:", err);
        }
        return await origSave.apply(this, arguments);
      };
      wrappedSave._occPostEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }
  }
  installCaseOccPostHooks();

  // ───────────────────────────────────────────────────────────────────────────
  // APPLICANT-WISE INCOME / EARNING CHECKBOX + OFFICE VISIT / WFH
  // Placed at the end of Case Creation & in Edit Case Details -> Visible in Mobile PWA
  // Additive only — zero edits to ca-portal.js or agent-pwa.js.
  // ───────────────────────────────────────────────────────────────────────────
  const _incActiveCount = { tabNcInc: 1, ecInc: 1 };

  function _renderIncomeCheckHtml(prefix) {
    const rowsHtml = [1, 2, 3, 4, 5, 6, 7, 8]
      .map((slot) => {
        const hiddenStyle = slot > 1 ? ' style="display:none;"' : "";
        return `
          <div id="${prefix}_slot_${slot}" class="p-2.5 border-b border-emerald-200/80 last:border-b-0 space-y-2 bg-white"${hiddenStyle}>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <label class="inline-flex items-center gap-2 cursor-pointer select-none">
                <input type="checkbox" id="${prefix}_has_${slot}" onchange="onCaIncomeToggleChanged('${prefix}', ${slot})" class="w-4 h-4 rounded border-emerald-500 text-emerald-700 focus:ring-emerald-500 cursor-pointer"/>
                <span class="font-mono text-[11px] font-extrabold text-slate-900">${_applicantSlotLabel(slot)}</span>
                <span id="${prefix}_name_${slot}" class="text-[10px] text-slate-500 font-semibold"></span>
              </label>
              <span id="${prefix}_badge_${slot}" style="background:#f1f5f9;color:#64748b;border:1px solid #cbd5e1;" class="px-2 py-0.5 rounded-full font-mono text-[9px] font-bold">Non-Earning / No Income</span>
            </div>

            <div id="${prefix}_details_${slot}" style="display:none;" class="pl-6 space-y-2">
              <div class="flex flex-wrap items-center gap-2">
                <label id="${prefix}_mode_lbl_${slot}_OFFICE" style="background:#047857;color:#ffffff;border:1px solid #065f46;" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[10px] font-bold cursor-pointer select-none">
                  <input type="radio" name="${prefix}_mode_${slot}" value="OFFICE" checked onchange="onCaIncomeModeChanged('${prefix}', ${slot})" class="w-3 h-3 cursor-pointer"/>
                  <span>🏢 Office Visit</span>
                </label>
                <label id="${prefix}_mode_lbl_${slot}_WFH" style="background:#ffffff;color:#334155;border:1px solid #cbd5e1;" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[10px] font-bold cursor-pointer select-none">
                  <input type="radio" name="${prefix}_mode_${slot}" value="WFH" onchange="onCaIncomeModeChanged('${prefix}', ${slot})" class="w-3 h-3 cursor-pointer"/>
                  <span>🏠 Work From Home (WFH)</span>
                </label>
              </div>
              <div id="${prefix}_addr_wrap_${slot}">
                <label class="block font-mono text-[9px] font-bold text-slate-600 uppercase mb-0.5">Office / Workplace Address (Auto-synced to PWA)</label>
                <input id="${prefix}_addr_${slot}" type="text" autocomplete="off" placeholder="Enter office / shop / workplace address (if different from above)..." class="w-full text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 focus:ring-2 focus:ring-emerald-500"/>
              </div>
            </div>
          </div>`;
      })
      .join("");

    return `
      <div class="rounded-xl border border-emerald-300 overflow-hidden bg-white shadow-2xs" data-inc-root="${prefix}">
        <div class="px-3 py-2 flex items-center justify-between gap-2 border-b border-emerald-200" style="background:#d1fae5;">
          <div class="flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px] text-emerald-900">payments</span>
            <span class="font-headline font-extrabold text-xs text-emerald-950 uppercase tracking-wide">Income / Earning Checkbox (Office or WFH)</span>
          </div>
          <span class="font-mono text-[9px] px-2 py-0.5 rounded-full font-bold bg-white text-emerald-900 border border-emerald-300">Visible in PWA</span>
        </div>
        <div>${rowsHtml}</div>
      </div>`;
  }

  function _syncIncomeRowUi(prefix, slot) {
    const chk = document.getElementById(`${prefix}_has_${slot}`);
    const det = document.getElementById(`${prefix}_details_${slot}`);
    const badge = document.getElementById(`${prefix}_badge_${slot}`);
    const addrWrap = document.getElementById(`${prefix}_addr_wrap_${slot}`);
    const hasInc = Boolean(chk && chk.checked);
    const selModeEl = document.querySelector(`input[name="${prefix}_mode_${slot}"]:checked`);
    const mode = selModeEl ? selModeEl.value : "OFFICE";

    if (det) det.style.display = hasInc ? "block" : "none";
    if (addrWrap) addrWrap.style.display = hasInc && mode === "OFFICE" ? "block" : "none";

    ["OFFICE", "WFH"].forEach((m) => {
      const lbl = document.getElementById(`${prefix}_mode_lbl_${slot}_${m}`);
      if (!lbl) return;
      const active = mode === m;
      lbl.style.background = active ? "#047857" : "#ffffff";
      lbl.style.color = active ? "#ffffff" : "#334155";
      lbl.style.borderColor = active ? "#065f46" : "#cbd5e1";
    });

    if (badge) {
      if (!hasInc) {
        badge.textContent = "Non-Earning / No Income";
        badge.style.background = "#f1f5f9";
        badge.style.color = "#64748b";
        badge.style.borderColor = "#cbd5e1";
      } else if (mode === "WFH") {
        badge.textContent = "✓ Earning • Work From Home";
        badge.style.background = "#eff6ff";
        badge.style.color = "#1d4ed8";
        badge.style.borderColor = "#93c5fd";
      } else {
        badge.textContent = "✓ Earning • Office Visit";
        badge.style.background = "#ecfdf5";
        badge.style.color = "#047857";
        badge.style.borderColor = "#6ee7b7";
      }
    }

    // Convenience: if slot 1 or 2 has office address typed above in the main intake/edit box, pre-fill when empty
    if (hasInc && mode === "OFFICE") {
      const addrInp = document.getElementById(`${prefix}_addr_${slot}`);
      if (addrInp && !addrInp.value.trim()) {
        const srcId =
          prefix === "tabNcInc"
            ? slot === 1 ? "tabNcOfficeAddress" : slot === 2 ? "tabNcCoApplicantOfficeAddress" : null
            : slot === 1 ? "ecOfficeAddress" : slot === 2 ? "ecCoApplicantOfficeAddress" : null;
        const srcEl = srcId ? document.getElementById(srcId) : null;
        if (srcEl && srcEl.value.trim()) {
          addrInp.value = srcEl.value.trim();
        }
      }
    }
  }

  function onCaIncomeToggleChanged(prefix, slot) {
    _syncIncomeRowUi(prefix, slot);
  }

  function onCaIncomeModeChanged(prefix, slot) {
    _syncIncomeRowUi(prefix, slot);
  }

  function _setIncomeApplicantCount(prefix, count, caseObj) {
    const n = Math.max(1, Math.min(8, Number(count) || 1));
    _incActiveCount[prefix] = n;
    const names = _getApplicantNamesForPrefix(prefix === "tabNcInc" ? "tabNcDocChk" : "ecDocChk", caseObj);
    for (let i = 1; i <= 8; i++) {
      const row = document.getElementById(`${prefix}_slot_${i}`);
      if (row) row.style.display = i <= n ? "" : "none";
      const nmEl = document.getElementById(`${prefix}_name_${i}`);
      if (nmEl) nmEl.textContent = names[i] ? `— ${names[i]}` : "";
      _syncIncomeRowUi(prefix, i);
    }
  }

  function toggleExtraSlotOfficeAddress(formPrefix, slot) {
    const chk = document.getElementById(`${formPrefix}Slot${slot}NeedsOffice`);
    const wrap = document.getElementById(`${formPrefix}Slot${slot}OfficeAddressWrap`);
    const ta = document.getElementById(`${formPrefix}Slot${slot}OfficeAddress`);
    const enabled = Boolean(chk && chk.checked);
    if (wrap) wrap.classList.toggle("hidden", !enabled);
    const incPrefix = formPrefix === "tabNc" ? "tabNcInc" : "ecInc";
    const incChk = document.getElementById(`${incPrefix}_has_${slot}`);
    const incAddr = document.getElementById(`${incPrefix}_addr_${slot}`);
    if (enabled) {
      if (incChk && !incChk.checked) incChk.checked = true;
      document.querySelectorAll(`input[name="${incPrefix}_mode_${slot}"]`).forEach((r) => {
        r.checked = r.value === "OFFICE";
      });
      if (incAddr && ta && ta.value.trim() && !incAddr.value.trim()) {
        incAddr.value = ta.value.trim();
      }
      _syncIncomeRowUi(incPrefix, slot);
    }
  }

  function syncExtraSlotOfficeAddressToIncome(formPrefix, slot) {
    const ta = document.getElementById(`${formPrefix}Slot${slot}OfficeAddress`);
    const incPrefix = formPrefix === "tabNc" ? "tabNcInc" : "ecInc";
    const incAddr = document.getElementById(`${incPrefix}_addr_${slot}`);
    if (ta && incAddr) {
      incAddr.value = ta.value;
    }
  }

  window.toggleExtraSlotOfficeAddress = toggleExtraSlotOfficeAddress;
  window.syncExtraSlotOfficeAddressToIncome = syncExtraSlotOfficeAddressToIncome;

  function _readIncomeFromDom(prefix) {
    const n = _incActiveCount[prefix] || 1;
    const formPrefix = prefix === "tabNcInc" ? "tabNc" : "ec";
    const applicants = {};
    const extraOfficeVisits = {};
    let anyEarning = false;
    for (let i = 1; i <= n; i++) {
      const chk = document.getElementById(`${prefix}_has_${i}`);
      let hasInc = Boolean(chk && chk.checked);
      const modeEl = document.querySelector(`input[name="${prefix}_mode_${i}"]:checked`);
      let workMode = hasInc ? (modeEl ? modeEl.value : "OFFICE") : "NONE";
      const addrEl = document.getElementById(`${prefix}_addr_${i}`);
      let officeAddress = hasInc && workMode === "OFFICE" && addrEl ? addrEl.value.trim() : "";

      if (i >= 3) {
        const slotChk = document.getElementById(`${formPrefix}Slot${i}NeedsOffice`);
        const slotTa = document.getElementById(`${formPrefix}Slot${i}OfficeAddress`);
        const slotChecked = Boolean(slotChk && slotChk.checked);
        const slotOffAddr = slotTa ? slotTa.value.trim() : "";
        const enabled = Boolean(slotChecked || slotOffAddr || (hasInc && workMode === "OFFICE"));
        const effectiveOffAddr = slotOffAddr || officeAddress;
        if (enabled) {
          hasInc = true;
          workMode = "OFFICE";
          officeAddress = effectiveOffAddr;
        }
        extraOfficeVisits[String(i)] = {
          enabled,
          address: effectiveOffAddr,
        };
      }

      if (hasInc) anyEarning = true;
      applicants[String(i)] = {
        has_income: hasInc,
        work_mode: workMode,
        office_address: officeAddress,
      };
    }
    return { applicant_count: n, applicants, extraOfficeVisits, anyEarning };
  }

  function _writeIncomeToDom(prefix, c, count) {
    const n = Math.max(1, Math.min(8, Number(count) || _inferApplicantCountFromCase(c) || 1));
    const formPrefix = prefix === "tabNcInc" ? "tabNc" : "ec";
    let ff = {};
    if (c && c.field_form_data) {
      try {
        ff = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : (c.field_form_data || {});
      } catch (_) {
        ff = {};
      }
    }
    const inc = ff && typeof ff.income_status === "object" && ff.income_status && ff.income_status.applicants
      ? ff.income_status.applicants
      : null;
    const extraOffMap = (ff && typeof ff.extra_office_visits === "object" && ff.extra_office_visits) || {};
    const extraCos = Array.isArray(ff && ff.extra_co_applicants) ? ff.extra_co_applicants : [];

    for (let i = 1; i <= 8; i++) {
      const saved = inc && inc[String(i)] ? inc[String(i)] : null;
      const chk = document.getElementById(`${prefix}_has_${i}`);
      const addrEl = document.getElementById(`${prefix}_addr_${i}`);
      if (chk) chk.checked = Boolean(saved && saved.has_income);
      const targetMode = saved && saved.work_mode === "WFH" ? "WFH" : "OFFICE";
      document.querySelectorAll(`input[name="${prefix}_mode_${i}"]`).forEach((r) => {
        r.checked = r.value === targetMode;
      });
      if (addrEl) addrEl.value = (saved && saved.office_address) || "";
      _syncIncomeRowUi(prefix, i);

      if (i >= 3) {
        const slotChk = document.getElementById(`${formPrefix}Slot${i}NeedsOffice`);
        const slotWrap = document.getElementById(`${formPrefix}Slot${i}OfficeAddressWrap`);
        const slotTa = document.getElementById(`${formPrefix}Slot${i}OfficeAddress`);
        const ecRow = extraCos.find((x) => x && Number(x.slot) === i) || {};
        const offCfg = extraOffMap[String(i)] || {};
        const savedOffAddr = String(
          offCfg.address ||
          (ecRow.office_details && ecRow.office_details.address) ||
          (saved && saved.work_mode === "OFFICE" ? saved.office_address : "") ||
          ""
        ).trim();
        const isEnabled = Boolean(
          offCfg.enabled ||
          ecRow.needs_office_visit ||
          savedOffAddr ||
          (saved && saved.has_income && saved.work_mode === "OFFICE")
        );
        if (slotChk) slotChk.checked = isEnabled;
        if (slotWrap) slotWrap.classList.toggle("hidden", !isEnabled);
        if (slotTa) slotTa.value = savedOffAddr;
      }
    }
    _setIncomeApplicantCount(prefix, n, c);
  }

  function _resetIncomeDom(prefix) {
    const formPrefix = prefix === "tabNcInc" ? "tabNc" : "ec";
    for (let i = 1; i <= 8; i++) {
      const chk = document.getElementById(`${prefix}_has_${i}`);
      if (chk) chk.checked = false;
      document.querySelectorAll(`input[name="${prefix}_mode_${i}"]`).forEach((r) => {
        r.checked = r.value === "OFFICE";
      });
      const addrEl = document.getElementById(`${prefix}_addr_${i}`);
      if (addrEl) addrEl.value = "";
      _syncIncomeRowUi(prefix, i);
      if (i >= 3) {
        const slotChk = document.getElementById(`${formPrefix}Slot${i}NeedsOffice`);
        const slotWrap = document.getElementById(`${formPrefix}Slot${i}OfficeAddressWrap`);
        const slotTa = document.getElementById(`${formPrefix}Slot${i}OfficeAddress`);
        if (slotChk) slotChk.checked = false;
        if (slotWrap) slotWrap.classList.add("hidden");
        if (slotTa) slotTa.value = "";
      }
    }
    _setIncomeApplicantCount(prefix, 1);
  }

  function _buildIncomeReportFieldsPatch(snap, caseObj, prefix) {
    if (!snap || !snap.applicants) return null;
    const patch = {
      income_status: {
        applicant_count: snap.applicant_count,
        applicants: snap.applicants,
      },
    };
    const names = _getApplicantNamesForPrefix(prefix === "tabNcInc" ? "tabNcDocChk" : "ecDocChk", caseObj);

    const a1 = snap.applicants["1"];
    if (a1) {
      const wfh1 = !a1.has_income ? "NA" : a1.work_mode === "WFH" ? "Yes" : "No";
      const off1 = { work_from_home: wfh1 };
      if (a1.has_income && a1.work_mode === "OFFICE" && a1.office_address) {
        off1.address = a1.office_address;
      }
      patch.office_details = off1;
    }

    if (snap.applicant_count >= 2 && snap.applicants["2"]) {
      const a2 = snap.applicants["2"];
      const wfh2 = !a2.has_income ? "NA" : a2.work_mode === "WFH" ? "Yes" : "No";
      const off2 = { work_from_home: wfh2 };
      if (a2.has_income && a2.work_mode === "OFFICE" && a2.office_address) {
        off2.address = a2.office_address;
      }
      patch.office_details_co = off2;
    }

    if (snap.applicant_count >= 3) {
      let existingExtras = [];
      try {
        let ff = caseObj && caseObj.field_form_data;
        if (typeof ff === "string") ff = JSON.parse(ff || "{}");
        if (ff && Array.isArray(ff.extra_co_applicants)) {
          existingExtras = JSON.parse(JSON.stringify(ff.extra_co_applicants));
        }
      } catch (_) {}

      const mergedExtras = [];
      const extraOffVisitsPatch = {};
      for (let s = 3; s <= snap.applicant_count; s++) {
        const as = snap.applicants[String(s)] || { has_income: false, work_mode: "NONE", office_address: "" };
        const eo = (snap.extraOfficeVisits && snap.extraOfficeVisits[String(s)]) || { enabled: false, address: "" };
        const needsOff = Boolean(eo.enabled || (as.has_income && as.work_mode === "OFFICE"));
        const effOffAddr = String(eo.address || as.office_address || "").trim();
        extraOffVisitsPatch[String(s)] = { enabled: needsOff, address: effOffAddr };

        const prev = existingExtras.find((x) => x && Number(x.slot) === s) || {};
        const prevOff = prev.office_details && typeof prev.office_details === "object" ? prev.office_details : {};
        const nextOff = Object.assign({}, prevOff, {
          work_from_home: !as.has_income ? "NA" : as.work_mode === "WFH" ? "Yes" : "No",
        });
        if (needsOff && effOffAddr) {
          nextOff.address = effOffAddr;
        }
        const phoneId = prefix === "tabNcInc" ? `tabNcSlot${s}Phone` : `ecSlot${s}Phone`;
        const phoneEl = document.getElementById(phoneId);
        const slotPhone = (phoneEl && phoneEl.value.trim()) || prev.contact_number || (caseObj && caseObj[`applicant_${s}_phone`]) || "";
        const slotName = names[s] || prev.name || (caseObj && caseObj[`applicant_${s}_name`]) || `Applicant ${s}`;
        mergedExtras.push(
          Object.assign({}, prev, {
            slot: s,
            name: slotName,
            contact_number: slotPhone,
            has_income: Boolean(as.has_income || needsOff),
            earning: (as.has_income || needsOff) ? "Yes" : "No",
            needs_office_visit: needsOff,
            office_details: nextOff,
          })
        );
      }
      if (mergedExtras.length > 0) {
        patch.extra_co_applicants = mergedExtras;
        patch.extra_office_visits = extraOffVisitsPatch;
      }
    }

    return patch;
  }

  function _mountIncomeCheckContainers() {
    const tabC = document.getElementById("tabNcIncomeCheckContainer");
    if (tabC && !tabC.querySelector("[data-inc-root='tabNcInc']")) {
      tabC.innerHTML = _renderIncomeCheckHtml("tabNcInc");
      _setIncomeApplicantCount("tabNcInc", _incActiveCount.tabNcInc || 1);
      ["tabNcApplicantName", "tabNcCoApplicantName", "tabNcSlot3Name", "tabNcSlot4Name", "tabNcSlot5Name", "tabNcSlot6Name", "tabNcSlot7Name", "tabNcSlot8Name"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el._incNameBound) {
          el.addEventListener("input", () => _setIncomeApplicantCount("tabNcInc", _incActiveCount.tabNcInc || 1));
          el._incNameBound = true;
        }
      });
    }
    const ecC = document.getElementById("ecIncomeCheckContainer");
    if (ecC && !ecC.querySelector("[data-inc-root='ecInc']")) {
      ecC.innerHTML = _renderIncomeCheckHtml("ecInc");
      _setIncomeApplicantCount("ecInc", _incActiveCount.ecInc || 1);
      ["ecApplicantName", "ecCoApplicantName", "ecSlot3Name", "ecSlot4Name", "ecSlot5Name", "ecSlot6Name", "ecSlot7Name", "ecSlot8Name"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el._incNameBound) {
          el.addEventListener("input", () => _setIncomeApplicantCount("ecInc", _incActiveCount.ecInc || 1));
          el._incNameBound = true;
        }
      });
    }
  }

  function installCaseIncomeHooks() {
    _mountIncomeCheckContainers();

    if (typeof window.setTabNcApplicantMode === "function" && !window.setTabNcApplicantMode._incomeEnhanced) {
      const orig = window.setTabNcApplicantMode;
      const wrapped = function (count) {
        const r = orig.apply(this, arguments);
        try {
          _mountIncomeCheckContainers();
          _setIncomeApplicantCount("tabNcInc", count);
        } catch (_) {}
        return r;
      };
      wrapped._incomeEnhanced = true;
      window.setTabNcApplicantMode = wrapped;
    }

    if (typeof window.setEcApplicantMode === "function" && !window.setEcApplicantMode._incomeEnhanced) {
      const orig = window.setEcApplicantMode;
      const wrapped = function (count) {
        const r = orig.apply(this, arguments);
        try {
          _mountIncomeCheckContainers();
          _setIncomeApplicantCount("ecInc", count);
        } catch (_) {}
        return r;
      };
      wrapped._incomeEnhanced = true;
      window.setEcApplicantMode = wrapped;
    }

    if (typeof window.executeNewCaseCreationAndAiScan === "function" && !window.executeNewCaseCreationAndAiScan._incomeEnhanced) {
      const origCreate = window.executeNewCaseCreationAndAiScan;
      const wrappedCreate = async function () {
        const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
        const snap = _readIncomeFromDom("tabNcInc");
        const result = await origCreate.apply(this, arguments);
        try {
          const newId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
          if (newId && newId !== prevActiveId) {
            const cObj = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[newId] : null;
            const patchObj = _buildIncomeReportFieldsPatch(snap, cObj, "tabNcInc");
            if (patchObj) {
              await _saveOccPostToServer(newId, patchObj);
            }
            _resetIncomeDom("tabNcInc");
          }
        } catch (err) {
          console.warn("Saving new case income_status warning:", err);
        }
        return result;
      };
      wrappedCreate._incomeEnhanced = true;
      window.executeNewCaseCreationAndAiScan = wrappedCreate;
    }

    if (typeof window.openEditCaseModal === "function" && !window.openEditCaseModal._incomeEnhanced) {
      const origOpen = window.openEditCaseModal;
      const wrappedOpen = async function (caseId) {
        const r = await origOpen.apply(this, arguments);
        try {
          _mountIncomeCheckContainers();
          let c = caseId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
          if ((!c || !c.field_form_data) && caseId) {
            try {
              const resp = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}`, { headers: _getAuthHeaders() });
              if (resp.ok) {
                const fresh = await resp.json();
                if (fresh && fresh.field_form_data && c) c.field_form_data = fresh.field_form_data;
                if (!c) c = fresh;
              }
            } catch (_) {}
          }
          _writeIncomeToDom("ecInc", c, _inferApplicantCountFromCase(c));
        } catch (err) {
          console.warn("Populating Edit Case income_status warning:", err);
        }
        return r;
      };
      wrappedOpen._incomeEnhanced = true;
      window.openEditCaseModal = wrappedOpen;
    }

    if (typeof window.handleSaveCaseEdit === "function" && !window.handleSaveCaseEdit._incomeEnhanced) {
      const origSave = window.handleSaveCaseEdit;
      const wrappedSave = async function (e) {
        if (e) e.preventDefault();
        const cId = document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : "";
        const snap = _readIncomeFromDom("ecInc");
        try {
          if (cId) {
            const cObj = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[cId] : null;
            const patchObj = _buildIncomeReportFieldsPatch(snap, cObj, "ecInc");
            if (patchObj) {
              await _saveOccPostToServer(cId, patchObj);
            }
          }
        } catch (err) {
          console.warn("Saving Edit Case income_status warning:", err);
        }
        return await origSave.apply(this, arguments);
      };
      wrappedSave._incomeEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }
  }
  installCaseIncomeHooks();

  // ───────────────────────────────────────────────────────────────────────────
  // FILE ALLOTTED BY (SIR / MA'AM) & CA DEALING CLERK AT CASE CREATION
  // Saves directly into field_form_data.file_allotted_by / allotted_by / ca_dealing_clerk
  // so it reflects immediately in Edit Case, Report Editor, PDF Report, and DOCX Report.
  // Additive only — zero edits to ca-portal.js or agent-pwa.js.
  // ───────────────────────────────────────────────────────────────────────────
  function appendTabNcAllottedBySuffix(suffix) {
    const inp = document.getElementById("tabNcFileAllottedBy");
    if (!inp) return;
    const cur = inp.value.trim();
    if (!cur) {
      inp.focus();
      return;
    }
    const cleaned = cur.replace(/\s+(?:sir|ma'am|maam|madam)\.?$/i, "").trim();
    inp.value = `${cleaned} ${suffix}`.trim();
    inp.focus();
  }

  function _refreshAllottedByDatalist() {
    try {
      const dl = document.getElementById("tabNcFileAllottedByList");
      if (!dl) return;
      const seen = new Set();
      Array.from(dl.querySelectorAll("option")).forEach((o) => {
        if (o.value) seen.add(o.value.trim().toLowerCase());
      });
      if (typeof caseRegistry !== "undefined" && caseRegistry) {
        Object.values(caseRegistry).forEach((c) => {
          if (!c) return;
          let ff = null;
          try {
            ff = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : c.field_form_data;
          } catch (_) {}
          const cand = (ff && (ff.file_allotted_by || ff.allotted_by)) || "";
          const clean = String(cand || "").trim();
          if (clean && clean.length >= 2 && !seen.has(clean.toLowerCase())) {
            seen.add(clean.toLowerCase());
            const opt = document.createElement("option");
            opt.value = clean;
            dl.appendChild(opt);
          }
        });
      }
    } catch (_) {}
  }

  function installCaseAllottedByHooks() {
    _refreshAllottedByDatalist();
    if (
      typeof window.executeNewCaseCreationAndAiScan === "function" &&
      !window.executeNewCaseCreationAndAiScan._allottedByEnhanced
    ) {
      const origCreate = window.executeNewCaseCreationAndAiScan;
      const wrappedCreate = async function () {
        const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
        const allottedInp = document.getElementById("tabNcFileAllottedBy");
        const clerkInp = document.getElementById("tabNcCaDealingClerk");
        const allottedVal = allottedInp ? allottedInp.value.trim() : "";
        const clerkVal = clerkInp ? clerkInp.value.trim() : "";

        const result = await origCreate.apply(this, arguments);
        try {
          const newId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
          if (newId && newId !== prevActiveId) {
            const patch = {};
            if (allottedVal) {
              patch.file_allotted_by = allottedVal;
              patch.allotted_by = allottedVal;
            }
            if (clerkVal) {
              patch.ca_dealing_clerk = clerkVal;
              patch.dealing_clerk = clerkVal;
            }
            if (Object.keys(patch).length > 0) {
              await _saveOccPostToServer(newId, patch);
              const cObj = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[newId] : null;
              if (cObj && allottedVal) {
                cObj.allotted_by = allottedVal;
              }
            }
            if (allottedInp) allottedInp.value = "";
            if (clerkInp) clerkInp.value = "";
            _refreshAllottedByDatalist();
          }
        } catch (err) {
          console.warn("Saving new case file_allotted_by warning:", err);
        }
        return result;
      };
      wrappedCreate._allottedByEnhanced = true;
      window.executeNewCaseCreationAndAiScan = wrappedCreate;
    }
  }
  installCaseAllottedByHooks();

  // ───────────────────────────────────────────────────────────────────────────
  // MONTHLY BILL & EXCEL REGISTER EXTRA COLUMNS (1:1 MATCH WITH DEC26 MONTHLY BILL.xlsx)
  // Captures optional extra billing/register columns during Case Creation & Edit Case,
  // stores under field_form_data.billing_tracker, and powers both Export Excel (.xlsx)
  // and Export CSV (exact 29-column Monthly Bill format). Zero edits to ca-portal.js.
  // ───────────────────────────────────────────────────────────────────────────
  const BT_FIELD_KEYS = [
    "bill_status",
    "rec_date",
    "documents_note",
    "visit_allotted_date",
    "visit_date",
    "date_of_submission",
    "billed_branch",
    "bill_amt",
    "conveyance",
    "print_status",
    "invoice_no",
    "dispatch",
    "query",
    "draft_by",
  ];

  function _btId(prefix, key) {
    return `${prefix}_${key}`;
  }

  function _renderBillingTrackerHtml(prefix, collapsible) {
    const bodyId = `${prefix}_body`;
    const chevId = `${prefix}_chev`;
    const bodyHidden = collapsible ? " hidden" : "";
    const toggleAttr = collapsible
      ? `onclick="(function(){var b=document.getElementById('${bodyId}');var c=document.getElementById('${chevId}');if(b){b.classList.toggle('hidden');if(c)c.textContent=b.classList.contains('hidden')?'expand_more':'expand_less';}})()" style="cursor:pointer;background:#f0fdf4;border-bottom:1px solid #bbf7d0;"`
      : `style="background:#f0fdf4;border-bottom:1px solid #bbf7d0;"`;
    return `
      <div class="rounded-xl overflow-hidden" data-bt-root="${prefix}" style="border:1px solid #86efac;background:#ffffff;">
        <div class="px-3 py-2 flex items-center justify-between gap-2" ${toggleAttr}>
          <div class="flex items-center gap-1.5">
            <span class="material-symbols-outlined text-[16px]" style="color:#047857;">table_view</span>
            <div>
              <div class="font-headline font-bold text-xs" style="color:#064e3b;">Monthly Bill &amp; Excel Register Fields (Optional)</div>
              <div class="font-mono text-[9px]" style="color:#047857;">Matches CA Monthly Bill Excel/CSV columns 1:1 (Billed Branch, Bill Amt, Conveyance, Invoice, Dispatch, Query...)</div>
            </div>
          </div>
          ${
            collapsible
              ? `<span class="material-symbols-outlined text-[18px]" id="${chevId}" style="color:#047857;">expand_more</span>`
              : `<span class="font-mono text-[9px] px-2 py-0.5 rounded-full font-bold" style="background:#dcfce7;color:#065f46;border:1px solid #86efac;">29-Col Excel Sync</span>`
          }
        </div>
        <div id="${bodyId}" class="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs${bodyHidden}">
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Status (Excel Override)</label>
            <select id="${_btId(prefix, "bill_status")}" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5">
              <option value="">Auto (from Case Status)</option>
              <option value="REPORT DONE">REPORT DONE</option>
              <option value="REPORT PENDING">REPORT PENDING</option>
              <option value="VISIT PENDING">VISIT PENDING</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Rec Date (Optional Override)</label>
            <input id="${_btId(prefix, "rec_date")}" type="date" class="w-full text-xs font-mono bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Visit Allotted Date</label>
            <input id="${_btId(prefix, "visit_allotted_date")}" type="date" class="w-full text-xs font-mono bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Visit Date (Date or Note)</label>
            <input id="${_btId(prefix, "visit_date")}" type="text" autocomplete="off" placeholder="YYYY-MM-DD or e.g. ALREADY DONE IN SEP" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Date of Submission</label>
            <input id="${_btId(prefix, "date_of_submission")}" type="date" class="w-full text-xs font-mono bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Billed Branch</label>
            <input id="${_btId(prefix, "billed_branch")}" type="text" list="btBilledBranchList" autocomplete="off" placeholder="e.g. GRLP, BODAKDEV, Ahmedabad RLP" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Bill Amt (₹)</label>
            <input id="${_btId(prefix, "bill_amt")}" type="number" min="0" step="any" placeholder="e.g. 900" class="w-full text-xs font-mono font-bold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Conveyance (₹)</label>
            <input id="${_btId(prefix, "conveyance")}" type="number" min="0" step="any" placeholder="e.g. 400 or 0" class="w-full text-xs font-mono font-bold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Print Status</label>
            <select id="${_btId(prefix, "print_status")}" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5">
              <option value="">-- Select --</option>
              <option value="REPORT DONE">REPORT DONE</option>
              <option value="PRINTED">PRINTED</option>
              <option value="PENDING">PENDING</option>
              <option value="SIGNED">SIGNED</option>
            </select>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Invoice No.</label>
            <input id="${_btId(prefix, "invoice_no")}" type="text" autocomplete="off" placeholder="e.g. INV-DEC-001" class="w-full text-xs font-mono font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Dispatch</label>
            <input id="${_btId(prefix, "dispatch")}" type="text" list="btDispatchList" autocomplete="off" placeholder="e.g. Dispatched, Hand Delivery, Pending" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div>
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Draft By (CA Staff)</label>
            <input id="${_btId(prefix, "draft_by")}" type="text" autocomplete="off" placeholder="e.g. NILESH" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div class="sm:col-span-2">
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Documents Column Note (Optional — auto-uses Document Checklist if blank)</label>
            <input id="${_btId(prefix, "documents_note")}" type="text" autocomplete="off" placeholder="Leave blank to auto-fill from Document Checklist, or type custom status" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
          <div class="sm:col-span-2">
            <label class="block font-mono text-[9px] font-bold uppercase mb-1" style="color:#334155;">Query / Remarks</label>
            <input id="${_btId(prefix, "query")}" type="text" autocomplete="off" placeholder="e.g. NIL, ONLY RESIDENCE, DOC PENDING CONTACT WITH CUSTOMER" class="w-full text-xs font-semibold bg-surface-container-low border border-outline-variant rounded-lg p-1.5"/>
          </div>
        </div>
      </div>
    `;
  }

  function _ensureBillingTrackerDatalists() {
    if (!document.getElementById("btBilledBranchList")) {
      const dl = document.createElement("datalist");
      dl.id = "btBilledBranchList";
      ["GRLP", "Ahmedabad RLP", "BODAKDEV", "Sector-17", "Chandkheda", "Sabarmati", "Zundal", "Dudheshwar", "Bopal", "Gota", "Navrangpura", "Shela"].forEach((b) => {
        const o = document.createElement("option");
        o.value = b;
        dl.appendChild(o);
      });
      document.body.appendChild(dl);
    }
    if (!document.getElementById("btDispatchList")) {
      const dl = document.createElement("datalist");
      dl.id = "btDispatchList";
      ["Pending", "Dispatched", "Hand Delivery", "Email Sent", "Courier"].forEach((d) => {
        const o = document.createElement("option");
        o.value = d;
        dl.appendChild(o);
      });
      document.body.appendChild(dl);
    }
  }

  function _mountBillingTrackerContainers() {
    _ensureBillingTrackerDatalists();
    const tabC = document.getElementById("tabNcBillingTrackerContainer");
    if (tabC && !tabC.querySelector("[data-bt-root='tabNcBt']")) {
      tabC.innerHTML = _renderBillingTrackerHtml("tabNcBt", true);
    }
    const ecC = document.getElementById("ecBillingTrackerContainer");
    if (ecC && !ecC.querySelector("[data-bt-root='ecBt']")) {
      ecC.innerHTML = _renderBillingTrackerHtml("ecBt", false);
    }
  }

  function _readBillingTrackerFromDom(prefix) {
    const out = {};
    let hasAny = false;
    BT_FIELD_KEYS.forEach((k) => {
      const el = document.getElementById(_btId(prefix, k));
      const v = el ? String(el.value || "").trim() : "";
      out[k] = v;
      if (v) hasAny = true;
    });
    return { data: out, hasAny };
  }

  function _writeBillingTrackerToDom(prefix, c) {
    let ff = {};
    if (c && c.field_form_data) {
      try {
        ff = typeof c.field_form_data === "string" ? JSON.parse(c.field_form_data || "{}") : c.field_form_data;
      } catch (_) {}
    }
    const bt = ff && typeof ff.billing_tracker === "object" && ff.billing_tracker ? ff.billing_tracker : {};
    BT_FIELD_KEYS.forEach((k) => {
      const el = document.getElementById(_btId(prefix, k));
      if (!el) return;
      let val = bt[k] != null ? String(bt[k]) : "";
      if (k === "draft_by" && !val) {
        val = String((ff && (ff.ca_dealing_clerk || ff.dealing_clerk)) || "");
      }
      el.value = val;
    });
  }

  function _resetBillingTrackerDom(prefix) {
    BT_FIELD_KEYS.forEach((k) => {
      const el = document.getElementById(_btId(prefix, k));
      if (el) el.value = "";
    });
  }

  async function exportMonthlyBillFile(fmt) {
    const format = fmt === "csv" ? "csv" : "xlsx";
    const btn = document.getElementById("btnExportMonthlyBillXlsx");
    const origHtml = btn && format === "xlsx" ? btn.innerHTML : null;
    if (btn && format === "xlsx") {
      btn.disabled = true;
      btn.innerHTML = `<span class="material-symbols-outlined text-[15px] animate-spin">autorenew</span><span>Exporting...</span>`;
    }
    try {
      const params = new URLSearchParams();
      params.set("format", format);

      const bankSel = document.getElementById("mgmtFilterBank");
      const branchSel = document.getElementById("mgmtFilterBranch");
      const ltSel = document.getElementById("mgmtFilterLoanType");
      const agentSel = document.getElementById("mgmtFilterAgent");
      const statusSel = document.getElementById("mgmtFilterStatus");
      const searchInp = document.getElementById("mgmtSearchInput");
      const agingSel = document.getElementById("mgmtFilterAging");
      const dateFromInp = document.getElementById("mgmtDateFrom");
      const dateToInp = document.getElementById("mgmtDateTo");

      const bankVal = bankSel ? bankSel.value : "ALL";
      const branchVal = branchSel ? branchSel.value : "ALL";
      const ltVal = ltSel ? ltSel.value : "ALL";
      const agentVal = agentSel ? agentSel.value : "ALL";
      const statusVal = statusSel ? statusSel.value : "ALL";
      const searchVal = searchInp ? searchInp.value.trim() : "";
      const agingVal = agingSel ? agingSel.value : "ALL";
      const dateFromVal = dateFromInp ? dateFromInp.value.trim() : "";
      const dateToVal = dateToInp ? dateToInp.value.trim() : "";

      // If an aging filter is explicitly active, export the exact visible filtered case IDs shown in the table
      if (agingVal && agingVal !== "ALL") {
        const visibleIds = [];
        document.querySelectorAll("#mgmtTableBody tr").forEach((tr) => {
          if (tr.style.display === "none") return;
          const cid = tr.getAttribute("data-case-id");
          if (cid) {
            visibleIds.push(cid);
          } else {
            const btn = tr.querySelector("button[onclick*='openEditCaseModal']");
            const m = btn ? String(btn.getAttribute("onclick") || "").match(/openEditCaseModal\(['"]([^'"]+)['"]\)/) : null;
            if (m && m[1]) visibleIds.push(m[1]);
          }
        });
        if (visibleIds.length > 0) {
          params.set("case_ids", Array.from(new Set(visibleIds)).join(","));
        }
      } else {
        const tabComp = document.getElementById("mgmtTabCompleted");
        const isCompletedTab = tabComp && tabComp.className.includes("bg-primary-container");
        // On Completed tab export Completed; on Active tab export ALL (Active + Completed) when Status=ALL
        // so CA Office gets their complete Monthly Bill sheet in 1 click (matching DEC26 MONTHLY BILL.xlsx)
        params.set("view_mode", isCompletedTab ? "completed" : "all");
        if (bankVal && bankVal !== "ALL") params.set("bank", bankVal);
        if (branchVal && branchVal !== "ALL") params.set("branch", branchVal);
        if (ltVal && ltVal !== "ALL") params.set("loan_type", ltVal);
        if (agentVal && agentVal !== "ALL") params.set("agent_id", agentVal);
        if (statusVal && statusVal !== "ALL") params.set("status", statusVal);
        if (searchVal) params.set("search", searchVal);
        if (dateFromVal) params.set("date_from", dateFromVal);
        if (dateToVal) params.set("date_to", dateToVal);
      }

      const res = await fetch(`/api/v1/cases/export-monthly-bill?${params.toString()}`, {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const fnMatch = cd.match(/filename="?([^"]+)"?/i);
      const today = new Date().toISOString().slice(0, 10);
      const filename = (fnMatch && fnMatch[1]) || `MONTHLY_BILL_${today}.${format}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (err) {
      alert(`Export failed: ${err.message}`);
    } finally {
      if (btn && origHtml !== null) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  function installCaseBillingTrackerHooks() {
    _mountBillingTrackerContainers();

    // Upgrade Export CSV button to download the exact 29-column Monthly Bill CSV format
    if (typeof window.exportManagementCsv === "function" && !window.exportManagementCsv._monthlyBillEnhanced) {
      const wrappedCsv = function () {
        return exportMonthlyBillFile("csv");
      };
      wrappedCsv._monthlyBillEnhanced = true;
      window.exportManagementCsv = wrappedCsv;
    }

    if (
      typeof window.executeNewCaseCreationAndAiScan === "function" &&
      !window.executeNewCaseCreationAndAiScan._billingTrackerEnhanced
    ) {
      const origCreate = window.executeNewCaseCreationAndAiScan;
      const wrappedCreate = async function () {
        const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
        const snap = _readBillingTrackerFromDom("tabNcBt");
        const clerkInp = document.getElementById("tabNcCaDealingClerk");
        if (!snap.data.draft_by && clerkInp && clerkInp.value.trim()) {
          snap.data.draft_by = clerkInp.value.trim();
          snap.hasAny = true;
        }
        const result = await origCreate.apply(this, arguments);
        try {
          const newId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
          if (newId && newId !== prevActiveId) {
            if (snap.hasAny) {
              await _saveOccPostToServer(newId, { billing_tracker: snap.data });
            }
            _resetBillingTrackerDom("tabNcBt");
          }
        } catch (err) {
          console.warn("Saving new case billing_tracker warning:", err);
        }
        return result;
      };
      wrappedCreate._billingTrackerEnhanced = true;
      window.executeNewCaseCreationAndAiScan = wrappedCreate;
    }

    if (typeof window.openEditCaseModal === "function" && !window.openEditCaseModal._billingTrackerEnhanced) {
      const origOpen = window.openEditCaseModal;
      const wrappedOpen = async function (caseId) {
        const r = await origOpen.apply(this, arguments);
        try {
          _mountBillingTrackerContainers();
          let c = caseId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
          if ((!c || !c.field_form_data) && caseId) {
            try {
              const resp = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}`, { headers: _getAuthHeaders() });
              if (resp.ok) {
                const fresh = await resp.json();
                if (fresh && fresh.field_form_data && c) c.field_form_data = fresh.field_form_data;
                if (!c) c = fresh;
              }
            } catch (_) {}
          }
          _writeBillingTrackerToDom("ecBt", c);
        } catch (err) {
          console.warn("Populating Edit Case billing_tracker warning:", err);
        }
        return r;
      };
      wrappedOpen._billingTrackerEnhanced = true;
      window.openEditCaseModal = wrappedOpen;
    }

    if (typeof window.handleSaveCaseEdit === "function" && !window.handleSaveCaseEdit._billingTrackerEnhanced) {
      const origSave = window.handleSaveCaseEdit;
      const wrappedSave = async function (e) {
        if (e) e.preventDefault();
        const cId = document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : "";
        const snap = _readBillingTrackerFromDom("ecBt");
        try {
          if (cId) {
            await _saveOccPostToServer(cId, { billing_tracker: snap.data });
          }
        } catch (err) {
          console.warn("Saving Edit Case billing_tracker warning:", err);
        }
        return await origSave.apply(this, arguments);
      };
      wrappedSave._billingTrackerEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }
  }
  installCaseBillingTrackerHooks();

  window.exportMonthlyBillFile = exportMonthlyBillFile;
  window.appendTabNcAllottedBySuffix = appendTabNcAllottedBySuffix;
  // ───────────────────────────────────────────────────────────────────────────
  // CA OFFICE CRM DASHBOARD (7 CLICKABLE STATUS TILES + MONTH SLIDER + CANCEL/RESTORE)
  // Default entry view on /portal with 0 edits to ca-portal.js.
  // Clicking any tile opens a dedicated full-page case list with a "Back to Dashboard" button,
  // and every other view (Scrutiny, + New Case, Management, Archive, Vault) also displays a
  // prominent "Back to Dashboard" button.
  // ───────────────────────────────────────────────────────────────────────────
  const CRM_BUCKET_META = {
    not_allotted: { label: "File Not Allotted", color: "#dc2626" },
    visit_pending: { label: "Visit Pending", color: "#7c3aed" },
    report_pending: { label: "Report Pending", color: "#0284c7" },
    completed: { label: "Completed / Submitted", color: "#059669" },
    document_pending: { label: "Document Pending", color: "#2563eb" },
    dispatched: { label: "Dispatched", color: "#0d9488" },
    cancelled: { label: "Cancelled", color: "#475569" },
    all: { label: "Total Cases", color: "#1e3a8a" },
  };

  const CA_CANCEL_REASONS = [
    "Applicant Does Not Want Loan / Refused Visit",
    "Cancelled by Bank / Branch",
    "Applicant Not Reachable / Wrong Contact",
    "Address Not Traceable / Applicant Shifted",
    "Duplicate Case Entry",
    "Other",
  ];

  const _crmState = {
    scope: "month",
    selectedMonth: "",
    currentMonth: "",
    dateFrom: "",
    dateTo: "",
    periodLabel: "",
    includeCarryForward: true,
    availableMonths: [],
    counts: {},
    cases: [],
    activeBucket: null,
    lastBucket: null,
    userNavigatedManually: false,
    loadedOnce: false,
    selectedCancelReason: CA_CANCEL_REASONS[0],
  };

  function _escCrm(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function _formatLacsCrm(amt) {
    const n = Number(amt || 0);
    if (!n || n <= 0) return "";
    const lacs = n / 100000;
    return `₹${Math.abs(lacs - Math.round(lacs)) < 0.005 ? Math.round(lacs) : lacs.toFixed(2)} Lacs`;
  }

  function _renderCrmMonthSliderAndDropdown() {
    const months = _crmState.availableMonths || [];
    const selEl = document.getElementById("crmMonthSelect");
    const pillsEl = document.getElementById("crmMonthSliderPills");
    const dropWrap = document.getElementById("crmMonthDropdownWrap");
    const customWrap = document.getElementById("crmCustomDateWrap");
    const sliderBar = document.getElementById("crmMonthSliderBar");
    const presetsBar = document.getElementById("crmCustomDatePresets");
    const cfBtn = document.getElementById("crmCarryForwardBtn");
    const periodBadge = document.getElementById("crmActivePeriodBadge");

    const isMonth = _crmState.scope === "month";
    const isCustom = _crmState.scope === "custom";
    if (dropWrap) dropWrap.classList.toggle("hidden", !isMonth);
    if (sliderBar) sliderBar.classList.toggle("hidden", !isMonth);
    if (customWrap) customWrap.classList.toggle("hidden", !isCustom);
    if (presetsBar) presetsBar.classList.toggle("hidden", !isCustom);

    const dfEl = document.getElementById("crmDateFrom");
    const dtEl = document.getElementById("crmDateTo");
    if (dfEl && _crmState.dateFrom && dfEl.value !== _crmState.dateFrom) dfEl.value = _crmState.dateFrom;
    if (dtEl && _crmState.dateTo && dtEl.value !== _crmState.dateTo) dtEl.value = _crmState.dateTo;

    if (cfBtn) {
      cfBtn.classList.toggle("hidden", !(isMonth || isCustom));
      if (_crmState.includeCarryForward) {
        cfBtn.style.background = "#ecfdf5";
        cfBtn.style.color = "#065f46";
        cfBtn.style.border = "1px solid #6ee7b7";
        cfBtn.innerHTML = `<span class="material-symbols-outlined text-[14px]">check_box</span><span>+ Pending Carry-Forward</span>`;
      } else {
        cfBtn.style.background = "#f8fafc";
        cfBtn.style.color = "#475569";
        cfBtn.style.border = "1px solid #cbd5e1";
        cfBtn.innerHTML = `<span class="material-symbols-outlined text-[14px]">check_box_outline_blank</span><span>${isCustom ? "Selected Dates Only" : "Month Only (Strict)"}</span>`;
      }
    }

    if (selEl) {
      selEl.innerHTML = months
        .map((m) => {
          const tag = m.ym === _crmState.currentMonth ? " (Current)" : "";
          const cfTag = m.carry_forward_pending ? ` + ${m.carry_forward_pending} pend` : "";
          return `<option value="${_escCrm(m.ym)}"${m.ym === _crmState.selectedMonth ? " selected" : ""}>${_escCrm(m.label)}${tag} — ${m.month_cases}${cfTag}</option>`;
        })
        .join("");
    }

    if (pillsEl) {
      pillsEl.innerHTML = months
        .map((m) => {
          const active = m.ym === _crmState.selectedMonth;
          const isCur = m.ym === _crmState.currentMonth;
          const sty = active
            ? "background:#1e40af;color:#ffffff;border:1px solid #1e3a8a;"
            : "background:#f8fafc;color:#334155;border:1px solid #cbd5e1;";
          const sub = _crmState.includeCarryForward && m.carry_forward_pending > 0
            ? `${m.month_cases}+${m.carry_forward_pending}p`
            : `${m.month_cases}`;
          return (
            `<button type="button" onclick="onCrmMonthSelected('${_escCrm(m.ym)}')" style="${sty}" class="px-2.5 py-1 rounded-lg font-mono text-[10px] font-bold whitespace-nowrap cursor-pointer transition-all">` +
            `${_escCrm(m.label)}${isCur ? " ★" : ""} <span style="opacity:0.85;">(${sub})</span>` +
            `</button>`
          );
        })
        .join("");
    }

    if (periodBadge) {
      if (isCustom) {
        const lbl =
          _crmState.periodLabel ||
          `${_crmState.dateFrom ? _formatYmdDisplay(_crmState.dateFrom) : "Start"} – ${_crmState.dateTo ? _formatYmdDisplay(_crmState.dateTo) : "Today"}`;
        periodBadge.textContent = _crmState.includeCarryForward
          ? `${lbl} + Carry-Forward`
          : `${lbl}`;
      } else if (!isMonth) {
        periodBadge.textContent = "Overall (All Months)";
      } else {
        const curObj = months.find((m) => m.ym === _crmState.selectedMonth);
        const lbl = curObj ? curObj.label : _crmState.selectedMonth;
        periodBadge.textContent = _crmState.includeCarryForward
          ? `${lbl} + Carry-Forward Pending`
          : `${lbl} (Month Only)`;
      }
    }
  }

  function _renderCrmTiles() {
    const c = _crmState.counts || {};
    ["not_allotted", "visit_pending", "report_pending", "completed", "document_pending", "dispatched", "cancelled", "total"].forEach((k) => {
      const el = document.getElementById(`crmCount_${k}`);
      if (el) el.textContent = c[k] != null ? String(c[k]) : "0";
    });
    const cfSub = document.getElementById("crmCarryForwardSubtitle");
    if (cfSub) {
      if ((_crmState.scope === "month" || _crmState.scope === "custom") && _crmState.includeCarryForward && Number(c.carry_forward_count || 0) > 0) {
        cfSub.textContent = `Includes ${c.carry_forward_count} carry-forward pending from earlier period →`;
      } else {
        cfSub.textContent = "All unique cases in selected period →";
      }
    }
  }

  function _getCrmBucketCases(bucketKey) {
    const all = _crmState.cases || [];
    if (!bucketKey || bucketKey === "all") return all.slice();
    return all.filter((c) => Array.isArray(c.buckets) && c.buckets.includes(bucketKey));
  }

  function _populateCrmBucketFilters(bucketCases) {
    const fillSel = (id, vals, allLabel) => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prev = sel.value || "ALL";
      const uniq = Array.from(new Set(vals.filter(Boolean))).sort((a, b) => a.localeCompare(b));
      sel.innerHTML = `<option value="ALL">${allLabel}</option>` + uniq.map((v) => `<option value="${_escCrm(v)}">${_escCrm(v)}</option>`).join("");
      sel.value = uniq.includes(prev) ? prev : "ALL";
    };
    fillSel("crmBucketBranchFilter", bucketCases.map((c) => c.branch), "All Branches");
    fillSel("crmBucketLoanFilter", bucketCases.map((c) => c.loan_type), "All Loan Types");
    fillSel("crmBucketAgentFilter", bucketCases.map((c) => c.assigned_agent_name), "All Field Staff");
  }

  function _getFilteredCrmBucketCases() {
    const base = _getCrmBucketCases(_crmState.activeBucket || "all");
    const q = (document.getElementById("crmBucketSearchInput") ? document.getElementById("crmBucketSearchInput").value : "").trim().toLowerCase();
    const br = document.getElementById("crmBucketBranchFilter") ? document.getElementById("crmBucketBranchFilter").value : "ALL";
    const lt = document.getElementById("crmBucketLoanFilter") ? document.getElementById("crmBucketLoanFilter").value : "ALL";
    const ag = document.getElementById("crmBucketAgentFilter") ? document.getElementById("crmBucketAgentFilter").value : "ALL";

    return base.filter((c) => {
      if (br !== "ALL" && c.branch !== br) return false;
      if (lt !== "ALL" && c.loan_type !== lt) return false;
      if (ag !== "ALL" && c.assigned_agent_name !== ag) return false;
      if (q) {
        const hay = `${c.case_no} ${c.applicant_name} ${c.co_applicant_name} ${c.applicant_phone} ${c.branch} ${c.bank_name} ${c.loan_type} ${c.assigned_agent_name} ${c.file_allotted_by} ${c.query}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function _agingBadgeHtmlCrm(days, isOpen) {
    if (!isOpen) return "";
    const d = Number(days || 0);
    let sty = "background:#ecfdf5;color:#047857;border:1px solid #6ee7b7;";
    if (d >= 11) sty = "background:#fff1f2;color:#be123c;border:1px solid #fda4af;";
    else if (d >= 6) sty = "background:#fff7ed;color:#c2410c;border:1px solid #fdba74;";
    else if (d >= 3) sty = "background:#fffbeb;color:#b45309;border:1px solid #fcd34d;";
    return `<span style="${sty}" class="inline-block px-1.5 py-0.5 rounded-full font-mono text-[10px] font-bold">${d}d Pending</span>`;
  }

  function renderCrmBucketTable() {
    const tbody = document.getElementById("crmBucketTableBody");
    const metaEl = document.getElementById("crmBucketPageMeta");
    if (!tbody) return;
    const rows = _getFilteredCrmBucketCases();
    const totalInBucket = _getCrmBucketCases(_crmState.activeBucket || "all").length;
    if (metaEl) {
      const pTxt = document.getElementById("crmActivePeriodBadge") ? document.getElementById("crmActivePeriodBadge").textContent : "";
      metaEl.textContent = `Showing ${rows.length} of ${totalInBucket} case${totalInBucket === 1 ? "" : "s"} • ${pTxt}`;
    }

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-12 text-center font-mono text-xs" style="color:#64748b;">No cases found in this category for the selected period / filters.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((c) => {
        const isCancelled = c.status === "CANCELLED";
        const isCompleted = Array.isArray(c.buckets) && c.buckets.includes("completed");
        const canHandover = !isCancelled && !isCompleted;

        let stSty = "background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;";
        let stLbl = c.status;
        if (isCancelled) {
          stSty = "background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;";
          stLbl = "CANCELLED";
        } else if (isCompleted) {
          stSty = "background:#dcfce7;color:#166534;border:1px solid #86efac;";
          stLbl = "COMPLETED / CERTIFIED";
        } else if (c.status === "PENDING_CA_REVIEW") {
          stSty = "background:#e0f2fe;color:#075985;border:1px solid #7dd3fc;";
          stLbl = "REPORT PENDING";
        } else if (!c.assigned_agent_id) {
          stSty = "background:#fef2f2;color:#b91c1c;border:1px solid #fca5a5;";
          stLbl = "NOT ALLOTTED";
        } else {
          stSty = "background:#f3e8ff;color:#6b21a8;border:1px solid #d8b4fe;";
          stLbl = "VISIT PENDING";
        }

        const cancNote =
          isCancelled && c.cancellation && c.cancellation.reason
            ? `<div class="mt-1 text-[10px] font-mono" style="color:#991b1b;">Reason: ${_escCrm(c.cancellation.reason)}${c.cancellation.cancelled_by ? ` (${_escCrm(c.cancellation.cancelled_by)})` : ""}</div>`
            : "";

        const cfTag = c.is_carry_forward
          ? `<span style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;" class="inline-block px-1.5 py-0.5 rounded font-mono text-[9px] font-bold">Carry-Forward</span>`
          : "";

        const docTag = c.doc_checklist_summary
          ? `<div class="text-[10px] font-mono mt-0.5" style="color:#334155;">Docs: ${_escCrm(c.doc_checklist_summary)}</div>`
          : `<div class="text-[10px] font-mono mt-0.5" style="color:#64748b;">Scanned Pages: ${c.scanned_docs_count || 0}</div>`;

        const dispTag = c.dispatch
          ? `<div class="text-[10px] font-mono mt-0.5 font-bold" style="color:#0f766e;">Dispatch: ${_escCrm(c.dispatch)}</div>`
          : "";

        const amtStr = _formatLacsCrm(c.loan_amount);
        return `
          <tr class="hover:bg-slate-50 transition-colors">
            <td class="py-2.5 px-3 align-top">
              <button type="button" onclick="openCaseFromCrmForScrutiny('${_escCrm(c.id)}')" style="color:#1e40af;background:transparent;border:0;padding:0;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;" class="font-mono font-bold text-xs text-left cursor-pointer inline-flex items-center gap-1 hover:opacity-80" title="Click to open ${_escCrm(c.case_no)} for Scrutiny &amp; Action">
                <span>${_escCrm(c.case_no)}</span>
                <span class="material-symbols-outlined text-[13px]" style="opacity:0.75;">open_in_new</span>
              </button>
              <div class="font-mono text-[10px] mt-0.5" style="color:#64748b;">${_escCrm(c.rec_date_disp)}</div>
              <div class="flex items-center gap-1 flex-wrap mt-1">${_agingBadgeHtmlCrm(c.aging_days, c.is_open_pending)} ${cfTag}</div>
            </td>
            <td class="py-2.5 px-3 align-top">
              <div class="font-bold text-xs" style="color:#0f172a;">${_escCrm(c.applicant_name || "—")}</div>
              <div class="font-mono text-[10px]" style="color:#475569;">${_escCrm(c.applicant_phone || "")}</div>
              ${c.co_applicant_name ? `<div class="text-[10px] mt-0.5" style="color:#6d28d9;">Co-App: ${_escCrm(c.co_applicant_name)}</div>` : ""}
            </td>
            <td class="py-2.5 px-3 align-top">
              <div class="font-semibold text-xs" style="color:#0f172a;">${_escCrm(c.branch || "—")}</div>
              <div class="text-[11px]" style="color:#334155;">${_escCrm(c.loan_type || "—")}${amtStr ? ` • <strong style="color:#047857;">${amtStr}</strong>` : ""}</div>
            </td>
            <td class="py-2.5 px-3 align-top">
              <div class="font-semibold text-xs" style="color:#0f172a;">${_escCrm(c.assigned_agent_name || "Not Allotted")}</div>
              ${c.file_allotted_by ? `<div class="font-mono text-[10px] mt-0.5" style="color:#475569;">By: ${_escCrm(c.file_allotted_by)}</div>` : ""}
            </td>
            <td class="py-2.5 px-3 align-top">
              <span style="${stSty}" class="inline-block px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">${stLbl}</span>
              ${docTag}
              ${dispTag}
              ${cancNote}
            </td>
            <td class="py-2.5 px-3 align-top text-right">
              <div class="flex items-center justify-end gap-1.5 flex-wrap">
                <button type="button" onclick="openCaseFromCrmForScrutiny('${_escCrm(c.id)}')" style="background:#1e40af;color:#ffffff;" class="px-2.5 py-1.5 rounded-lg font-headline font-bold text-[11px] shadow-2xs hover:opacity-90 cursor-pointer" title="Open Case in Scrutiny Desk &amp; Generate Report">
                  Scrutiny / Report
                </button>
                <button type="button" onclick="openEditFromCrm('${_escCrm(c.id)}')" style="background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;" class="px-2 py-1.5 rounded-lg font-mono font-bold text-[11px] hover:opacity-90 cursor-pointer" title="Edit Case Details &amp; Billing">
                  Edit
                </button>
                ${
                  canHandover
                    ? `<button type="button" onclick="openHandoverFromCrm('${_escCrm(c.id)}')" style="background:#ecfdf5;color:#047857;border:1px solid #6ee7b7;" class="px-2 py-1.5 rounded-lg font-mono font-bold text-[11px] hover:opacity-90 cursor-pointer" title="Allot / Handover to Field Staff">Allot</button>`
                    : ""
                }
                ${
                  isCancelled
                    ? `<button type="button" onclick="restoreCancelledCase('${_escCrm(c.id)}')" style="background:#dcfce7;color:#166534;border:1px solid #4ade80;" class="px-2 py-1.5 rounded-lg font-mono font-bold text-[11px] hover:opacity-90 cursor-pointer" title="Restore Cancelled Case back to Active">Restore</button>`
                    : `<button type="button" onclick="openCaCancelCaseModal('${_escCrm(c.id)}')" style="background:#fff1f2;color:#be123c;border:1px solid #fda4af;" class="px-2 py-1.5 rounded-lg font-mono font-bold text-[11px] hover:opacity-90 cursor-pointer" title="Mark Case as Cancelled">Cancel</button>`
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  async function loadCrmDashboardData(forceRefresh) {
    const refreshBtn = document.getElementById("btnCrmRefresh");
    if (refreshBtn) refreshBtn.style.opacity = "0.7";
    try {
      const params = new URLSearchParams();
      params.set("scope", _crmState.scope || "month");
      if (_crmState.selectedMonth) params.set("month", _crmState.selectedMonth);
      if (_crmState.scope === "custom") {
        if (_crmState.dateFrom) params.set("date_from", _crmState.dateFrom);
        if (_crmState.dateTo) params.set("date_to", _crmState.dateTo);
      }
      params.set("include_carry_forward", _crmState.includeCarryForward ? "true" : "false");
      const preChk = document.getElementById("crmIncludePreNov16");
      params.set("include_pre_nov16", preChk && preChk.checked ? "true" : "false");

      const res = await fetch(`/api/v1/cases/crm-summary?${params.toString()}`, {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      _crmState.scope = data.scope || "month";
      _crmState.selectedMonth = data.selected_month || data.current_month || "";
      _crmState.currentMonth = data.current_month || "";
      if (data.date_from) _crmState.dateFrom = data.date_from;
      if (data.date_to) _crmState.dateTo = data.date_to;
      _crmState.periodLabel = data.period_label || "";
      _crmState.availableMonths = Array.isArray(data.available_months) ? data.available_months : [];
      _crmState.counts = data.counts || {};
      _crmState.cases = Array.isArray(data.cases) ? data.cases : [];
      _crmState.loadedOnce = true;

      const scopeSel = document.getElementById("crmScopeSelect");
      if (scopeSel) scopeSel.value = _crmState.scope;
      const refEl = document.getElementById("crmLastRefreshedText");
      if (refEl) refEl.textContent = data.refreshed_at_ist || "Just now";

      _renderCrmMonthSliderAndDropdown();
      _renderCrmTiles();
      if (_crmState.activeBucket) {
        _populateCrmBucketFilters(_getCrmBucketCases(_crmState.activeBucket));
        renderCrmBucketTable();
      }
    } catch (err) {
      console.warn("CRM Dashboard load warning:", err);
    } finally {
      if (refreshBtn) refreshBtn.style.opacity = "1";
    }
  }

  function onCrmScopeDropdownChanged(val) {
    if (val === "custom") {
      _crmState.scope = "custom";
      if (!_crmState.dateFrom && !_crmState.dateTo) {
        const rng = _computePresetDateRange("cycle25");
        _crmState.dateFrom = rng.from;
        _crmState.dateTo = rng.to;
      }
      // Custom billing/review windows default to exact selected date range (toggleable via Carry-Forward button)
      _crmState.includeCarryForward = false;
      const dfEl = document.getElementById("crmDateFrom");
      const dtEl = document.getElementById("crmDateTo");
      if (dfEl) dfEl.value = _crmState.dateFrom;
      if (dtEl) dtEl.value = _crmState.dateTo;
      _renderCrmMonthSliderAndDropdown();
      loadCrmDashboardData(true);
      return;
    }
    if (val === "overall") {
      _crmState.scope = "overall";
      loadCrmDashboardData(true);
      return;
    }
    _crmState.scope = "month";
    _crmState.includeCarryForward = true;
    loadCrmDashboardData(true);
  }

  function onCrmCustomDateChanged() {
    const dfEl = document.getElementById("crmDateFrom");
    const dtEl = document.getElementById("crmDateTo");
    _crmState.dateFrom = dfEl ? dfEl.value.trim() : "";
    _crmState.dateTo = dtEl ? dtEl.value.trim() : "";
    if (_crmState.dateFrom && _crmState.dateTo) {
      applyCrmCustomDateRange();
    }
  }

  function applyCrmCustomDateRange() {
    const dfEl = document.getElementById("crmDateFrom");
    const dtEl = document.getElementById("crmDateTo");
    let df = dfEl ? dfEl.value.trim() : "";
    let dt = dtEl ? dtEl.value.trim() : "";
    if (df && dt && df > dt) {
      const tmp = df;
      df = dt;
      dt = tmp;
      if (dfEl) dfEl.value = df;
      if (dtEl) dtEl.value = dt;
    }
    _crmState.scope = "custom";
    _crmState.dateFrom = df;
    _crmState.dateTo = dt;
    const scopeSel = document.getElementById("crmScopeSelect");
    if (scopeSel) scopeSel.value = "custom";
    loadCrmDashboardData(true);
  }

  function applyCrmDatePreset(preset) {
    const rng = _computePresetDateRange(preset);
    const dfEl = document.getElementById("crmDateFrom");
    const dtEl = document.getElementById("crmDateTo");
    if (dfEl) dfEl.value = rng.from;
    if (dtEl) dtEl.value = rng.to;
    applyCrmCustomDateRange();
  }

  function onCrmMonthSelected(ym) {
    if (!ym) return;
    _crmState.scope = "month";
    _crmState.selectedMonth = ym;
    const scopeSel = document.getElementById("crmScopeSelect");
    if (scopeSel) scopeSel.value = "month";
    loadCrmDashboardData(true);
  }

  function stepCrmMonthSlider(delta) {
    const months = _crmState.availableMonths || [];
    if (!months.length) return;
    const idx = months.findIndex((m) => m.ym === _crmState.selectedMonth);
    const nextIdx = Math.max(0, Math.min(months.length - 1, (idx < 0 ? 0 : idx) + delta));
    if (months[nextIdx]) onCrmMonthSelected(months[nextIdx].ym);
  }

  function toggleCrmCarryForward() {
    _crmState.includeCarryForward = !_crmState.includeCarryForward;
    loadCrmDashboardData(true);
  }

  function openCrmBucketPage(bucketKey) {
    _crmState.activeBucket = bucketKey || "all";
    _crmState.lastBucket = _crmState.activeBucket;
    const homeEl = document.getElementById("crmTilesHomeView");
    const pageEl = document.getElementById("crmBucketPageView");
    if (homeEl) homeEl.classList.add("hidden");
    if (pageEl) pageEl.classList.remove("hidden");

    const meta = CRM_BUCKET_META[_crmState.activeBucket] || CRM_BUCKET_META.all;
    const pill = document.getElementById("crmBucketPagePill");
    if (pill) {
      pill.textContent = meta.label;
      pill.style.background = meta.color;
      pill.style.color = "#ffffff";
    }
    const searchInp = document.getElementById("crmBucketSearchInput");
    if (searchInp) searchInp.value = "";
    _populateCrmBucketFilters(_getCrmBucketCases(_crmState.activeBucket));
    renderCrmBucketTable();
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (_) {}
  }

  function backToCrmDashboardHome() {
    _crmState.activeBucket = null;
    const homeEl = document.getElementById("crmTilesHomeView");
    const pageEl = document.getElementById("crmBucketPageView");
    if (pageEl) pageEl.classList.add("hidden");
    if (homeEl) homeEl.classList.remove("hidden");
    loadCrmDashboardData(true);
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (_) {}
  }

  function returnToLastCrmBucketPage() {
    switchMainPortalView("crm");
    if (_crmState.lastBucket) {
      openCrmBucketPage(_crmState.lastBucket);
    }
  }

  async function _ensureCaseInRegistryForCrm(caseId) {
    if (!caseId) return null;
    if (typeof caseRegistry !== "undefined" && caseRegistry && caseRegistry[caseId]) {
      return caseRegistry[caseId];
    }
    try {
      const resp = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}`, { headers: _getAuthHeaders() });
      if (!resp.ok) return null;
      const dc = await resp.json();
      if (dc && typeof window.buildCaseEntry === "function" && typeof caseRegistry !== "undefined") {
        const entry = window.buildCaseEntry({
          case_no: dc.case_no,
          bank: dc.bank_name,
          branch: dc.branch,
          applicant_name: dc.applicant_name,
          created_at: dc.created_at,
          phone: dc.applicant_phone,
          co_applicant_name: dc.co_applicant_name,
          co_applicant_phone: dc.co_applicant_phone,
          co_applicant_address: dc.co_applicant_address,
          co_applicant_office_address: dc.co_applicant_office_address,
          applicant_3_name: dc.applicant_3_name,
          applicant_3_phone: dc.applicant_3_phone,
          applicant_4_name: dc.applicant_4_name,
          applicant_4_phone: dc.applicant_4_phone,
          applicant_5_name: dc.applicant_5_name,
          applicant_5_phone: dc.applicant_5_phone,
          applicant_6_name: dc.applicant_6_name,
          applicant_6_phone: dc.applicant_6_phone,
          applicant_7_name: dc.applicant_7_name,
          applicant_7_phone: dc.applicant_7_phone,
          applicant_8_name: dc.applicant_8_name,
          applicant_8_phone: dc.applicant_8_phone,
          applicant_home_sharing: dc.applicant_home_sharing,
          applicant_3_address: dc.applicant_3_address,
          applicant_4_address: dc.applicant_4_address,
          applicant_5_address: dc.applicant_5_address,
          applicant_6_address: dc.applicant_6_address,
          applicant_7_address: dc.applicant_7_address,
          applicant_8_address: dc.applicant_8_address,
          loan_type: dc.loan_type,
          loan_amount: dc.loan_amount,
          address: dc.target_address,
          office_address: dc.office_address,
          benchmark_lat: dc.target_lat,
          benchmark_lon: dc.target_lon,
          status: dc.status,
          db_id: dc.id,
          agent: typeof window.resolveAgentName === "function" ? window.resolveAgentName(dc.assigned_agent_id) : "",
          assigned_agent_id: dc.assigned_agent_id,
          capture_lat: dc.capture_lat,
          capture_lon: dc.capture_lon,
          distance_m: dc.distance_m,
          field_form_data: dc.field_form_data,
        });
        entry.field_form_data = dc.field_form_data;
        caseRegistry[dc.id] = entry;
        const sel = document.getElementById("caseSelectorSelect");
        if (sel && !Array.from(sel.options).some((o) => o.value === dc.id)) {
          const opt = document.createElement("option");
          opt.value = dc.id;
          opt.textContent = `[${dc.case_no}] - ${dc.applicant_name} | ${dc.bank_name} (${dc.branch || ""})`;
          sel.appendChild(opt);
        }
        return entry;
      }
    } catch (err) {
      console.warn("Ensuring case in registry failed:", err);
    }
    return null;
  }

  async function openCaseFromCrmForScrutiny(caseId) {
    await _ensureCaseInRegistryForCrm(caseId);
    switchMainPortalView("scrutiny");
    const sel = document.getElementById("caseSelectorSelect");
    if (sel) sel.value = caseId;
    if (typeof window.onCaseSelected === "function") {
      try { await window.onCaseSelected(caseId); } catch (_) {}
    }
  }

  async function openEditFromCrm(caseId) {
    await _ensureCaseInRegistryForCrm(caseId);
    if (typeof window.openEditCaseModal === "function") {
      window.openEditCaseModal(caseId);
    }
  }

  async function openHandoverFromCrm(caseId) {
    if (!caseId) return;
    const entry = await _ensureCaseInRegistryForCrm(caseId);
    // Keep caseRegistry[caseId] 100% synced with latest CRM case fields (name/branch/case_no)
    const crmMatch = (_crmState.cases || []).find((x) => x.id === caseId);
    if (entry && crmMatch) {
      if (crmMatch.case_no) entry.case_no = crmMatch.case_no;
      if (crmMatch.applicant_name) entry.applicant_name = crmMatch.applicant_name;
      if (crmMatch.bank_name) entry.bank = crmMatch.bank_name;
      if (crmMatch.branch) entry.branch = crmMatch.branch;
      if (crmMatch.co_applicant_name !== undefined) entry.co_applicant_name = crmMatch.co_applicant_name;
    }
    // CRITICAL: openHandoverModal(), generateHandoverMessage(), and markCaseAsAssigned() in
    // ca-portal.js all read global `activeCaseId`. Set it explicitly BEFORE opening the modal
    // so the Handover modal, WhatsApp message, and server assignment ALWAYS target this exact case.
    try {
      if (typeof activeCaseId !== "undefined") {
        activeCaseId = caseId;
      }
    } catch (_) {}
    const sel = document.getElementById("caseSelectorSelect");
    if (sel && Array.from(sel.options).some((o) => o.value === caseId)) {
      sel.value = caseId;
    }
    if (typeof window.openHandoverModal === "function") {
      window.openHandoverModal(caseId);
    }
  }

  async function exportCrmBucketExcel() {
    const filtered = _getFilteredCrmBucketCases();
    if (!filtered.length) {
      alert("No cases in this list to export.");
      return;
    }
    try {
      const params = new URLSearchParams();
      params.set("format", "xlsx");
      params.set("case_ids", filtered.map((c) => c.id).join(","));
      const res = await fetch(`/api/v1/cases/export-monthly-bill?${params.toString()}`, {
        headers: _getAuthHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const meta = CRM_BUCKET_META[_crmState.activeBucket || "all"] || CRM_BUCKET_META.all;
      const slug = meta.label.replace(/[^a-zA-Z0-9]+/g, "_");
      const dateTag =
        _crmState.scope === "custom" && (_crmState.dateFrom || _crmState.dateTo)
          ? `${_crmState.dateFrom || "START"}_to_${_crmState.dateTo || "TODAY"}`
          : new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `CRM_${slug}_${dateTag}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (err) {
      alert(`Export failed: ${err.message}`);
    }
  }

  // CA OFFICE CANCEL / RESTORE CASE MODAL
  function _renderCaCancelReasonChips() {
    const wrap = document.getElementById("caCancelReasonChips");
    if (!wrap) return;
    wrap.innerHTML = CA_CANCEL_REASONS.map((r) => {
      const sel = _crmState.selectedCancelReason === r;
      const sty = sel
        ? "background:#fee2e2;color:#991b1b;border:1.5px solid #ef4444;font-weight:700;"
        : "background:#f8fafc;color:#334155;border:1px solid #cbd5e1;font-weight:500;";
      return `<button type="button" onclick="selectCaCancelReason('${_escCrm(r)}')" style="${sty}" class="px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer">${sel ? "✓ " : ""}${_escCrm(r)}</button>`;
    }).join("");
  }

  function selectCaCancelReason(r) {
    _crmState.selectedCancelReason = r;
    _renderCaCancelReasonChips();
  }

  function openCaCancelCaseModal(caseId) {
    if (!caseId) {
      alert("Please select a case first.");
      return;
    }
    const modal = document.getElementById("caCancelCaseModal");
    if (!modal) return;
    const idInp = document.getElementById("caCancelCaseId");
    const subEl = document.getElementById("caCancelCaseSubtitle");
    const remEl = document.getElementById("caCancelRemarks");
    if (idInp) idInp.value = caseId;
    if (remEl) remEl.value = "";
    _crmState.selectedCancelReason = CA_CANCEL_REASONS[0];
    _renderCaCancelReasonChips();

    const fromCrm = (_crmState.cases || []).find((x) => x.id === caseId);
    const fromReg = typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
    const cNo = (fromCrm && fromCrm.case_no) || (fromReg && fromReg.case_no) || "";
    const appNm = (fromCrm && fromCrm.applicant_name) || (fromReg && fromReg.applicant_name) || "";
    if (subEl) subEl.textContent = cNo ? `[${cNo}] ${appNm}` : "Confirm cancellation";
    modal.classList.remove("hidden");
  }

  function closeCaCancelCaseModal() {
    const modal = document.getElementById("caCancelCaseModal");
    if (modal) modal.classList.add("hidden");
  }

  async function confirmCaCancelCase() {
    const caseId = document.getElementById("caCancelCaseId") ? document.getElementById("caCancelCaseId").value : "";
    if (!caseId) return;
    const btn = document.getElementById("btnConfirmCaCancel");
    const remarks = document.getElementById("caCancelRemarks") ? document.getElementById("caCancelRemarks").value.trim() : "";
    if (btn) btn.disabled = true;
    try {
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}/cancel`, {
        method: "POST",
        headers: _getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ reason: _crmState.selectedCancelReason, remarks }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      if (typeof caseRegistry !== "undefined" && caseRegistry && caseRegistry[caseId]) {
        caseRegistry[caseId].status = "REJECTED";
      }
      closeCaCancelCaseModal();
      await loadCrmDashboardData(true);
      if (typeof window.renderManagementPortal === "function") {
        try { window.renderManagementPortal(); } catch (_) {}
      }
    } catch (err) {
      alert(`Could not cancel case: ${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function restoreCancelledCase(caseId) {
    if (!caseId) return;
    if (!confirm("Restore this cancelled case back to active workflow?")) return;
    try {
      const res = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}/restore`, {
        method: "POST",
        headers: _getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      if (typeof caseRegistry !== "undefined" && caseRegistry && caseRegistry[caseId]) {
        caseRegistry[caseId].status = data.status || "ASSIGNED";
      }
      await loadCrmDashboardData(true);
      if (typeof window.renderManagementPortal === "function") {
        try { window.renderManagementPortal(); } catch (_) {}
      }
    } catch (err) {
      alert(`Could not restore case: ${err.message}`);
    }
  }

  // COLLAPSIBLE ACTIVE CASE & SCRUTINY MODE RIBBON (Hidden by default on Dashboard so all 8 tiles fit without scrolling)
  function _syncDossierRibbonToggleUi() {
    const ribbon = document.getElementById("dossierSubHeaderRibbon");
    const txt = document.getElementById("btnToggleDossierRibbonText");
    const ico = document.getElementById("btnToggleDossierRibbonIcon");
    const mini = document.getElementById("dossierToggleMiniSummary");
    if (!ribbon) return;
    const isHidden = ribbon.classList.contains("hidden");
    if (txt) txt.textContent = isHidden ? "Show Case Bar" : "Hide Case Bar";
    if (ico) ico.textContent = isHidden ? "expand_more" : "expand_less";
    if (mini) {
      const ref = (document.getElementById("dispCaseRef") || {}).textContent || "";
      const app = (document.getElementById("dispApplicantName") || {}).textContent || "";
      const st = (document.getElementById("dispCaseStatus") || {}).textContent || "";
      mini.textContent = ref ? `${ref.trim()} • ${app.trim()} (${st.trim()})` : "Click to expand case details & scrutiny mode";
    }
  }

  function setDossierRibbonExpanded(expanded) {
    const ribbon = document.getElementById("dossierSubHeaderRibbon");
    if (!ribbon) return;
    ribbon.classList.toggle("hidden", !expanded);
    _syncDossierRibbonToggleUi();
  }

  function toggleDossierRibbonBar() {
    const ribbon = document.getElementById("dossierSubHeaderRibbon");
    if (!ribbon) return;
    ribbon.classList.toggle("hidden");
    _syncDossierRibbonToggleUi();
  }

  function _updateGlobalBackBarForView(view) {
    setDossierRibbonExpanded(view === "scrutiny");
    const bar = document.getElementById("globalBackToCrmBar");
    const ctxEl = document.getElementById("globalBackToCrmContext");
    const bucketBtn = document.getElementById("btnBackToCrmBucketFromView");
    const bucketTxt = document.getElementById("btnBackToCrmBucketText");
    const cancelBtn = document.getElementById("btnGlobalCancelActiveCase");
    if (!bar) return;

    if (view === "crm") {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    const viewNames = {
      scrutiny: "Scrutiny Desk & Report Generation",
      newcase: "Add New Case & AI Document Scan",
      management: "Case Management & Portfolio Records",
      archive: "Monthly Archive & Backup",
      vault: "Case Document Vault",
    };
    if (ctxEl) ctxEl.textContent = viewNames[view] || "";
    if (cancelBtn) cancelBtn.classList.toggle("hidden", view !== "scrutiny");
    if (bucketBtn) {
      if (view === "scrutiny" && _crmState.lastBucket && CRM_BUCKET_META[_crmState.lastBucket]) {
        bucketBtn.classList.remove("hidden");
        if (bucketTxt) bucketTxt.textContent = `Back to ${CRM_BUCKET_META[_crmState.lastBucket].label}`;
      } else {
        bucketBtn.classList.add("hidden");
      }
    }
  }

  function installCrmDashboardHooks() {
    if (typeof window.switchMainPortalView === "function" && !window.switchMainPortalView._crmEnhanced) {
      const origSwitch = window.switchMainPortalView;
      const wrappedSwitch = function (view) {
        if (view !== "crm") _crmState.userNavigatedManually = true;
        const crmView = document.getElementById("viewCrmDashboard");
        const crmTab = document.getElementById("navTabCrmDashboard");

        if (view === "crm") {
          ["viewScrutinyDesk", "viewManagementPortal", "viewDocumentVault", "viewNewCaseIntake", "viewMonthlyArchive"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.classList.add("hidden");
          });
          if (crmView) crmView.classList.remove("hidden");
          // Reset CRM sub-view to Home Tiles when clicking Dashboard tab / Back to Dashboard
          const homeEl = document.getElementById("crmTilesHomeView");
          const pageEl = document.getElementById("crmBucketPageView");
          if (homeEl) homeEl.classList.remove("hidden");
          if (pageEl) pageEl.classList.add("hidden");
          _crmState.activeBucket = null;

          if (crmTab) {
            crmTab.style.background = "#1e40af";
            crmTab.style.color = "#ffffff";
            crmTab.style.border = "none";
          }
          const inactiveCls = "px-2.5 py-1.5 rounded-lg text-xs font-headline font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container flex items-center gap-1 transition-all whitespace-nowrap";
          ["navTabScrutiny", "navTabManagement", "navTabVault"].forEach((id) => {
            const t = document.getElementById(id);
            if (t) t.className = inactiveCls;
          });
          const tNew = document.getElementById("navTabNewCase");
          if (tNew) tNew.className = "px-2.5 py-1.5 rounded-lg text-xs font-headline font-medium text-emerald-800 hover:text-emerald-950 hover:bg-emerald-50 border border-emerald-200 flex items-center gap-1 transition-all whitespace-nowrap";
          const tArch = document.getElementById("navTabArchive");
          if (tArch) tArch.className = "px-2.5 py-1.5 rounded-lg text-xs font-headline font-medium text-amber-900 hover:text-amber-950 hover:bg-amber-50 border border-amber-300 flex items-center gap-1 transition-all whitespace-nowrap";

          _updateGlobalBackBarForView("crm");
          loadCrmDashboardData(false);
          return;
        }

        if (crmView) crmView.classList.add("hidden");
        if (crmTab) {
          crmTab.style.background = "#f1f5f9";
          crmTab.style.color = "#334155";
          crmTab.style.border = "1px solid #cbd5e1";
        }
        const res = origSwitch.apply(this, arguments);
        _updateGlobalBackBarForView(view);
        return res;
      };
      wrappedSwitch._crmEnhanced = true;
      window.switchMainPortalView = wrappedSwitch;
    }

    // Wrap openHandoverModal so ANY caller passing a caseId ALWAYS syncs activeCaseId + modal + WhatsApp preview
    if (typeof window.openHandoverModal === "function" && !window.openHandoverModal._crmSafeWrapped) {
      const origHo = window.openHandoverModal;
      const wrappedHo = function (explicitCaseId) {
        try {
          if (explicitCaseId && typeof activeCaseId !== "undefined") {
            activeCaseId = explicitCaseId;
          }
        } catch (_) {}
        const res = origHo.apply(this, arguments);
        try {
          const targetId = explicitCaseId || (typeof activeCaseId !== "undefined" ? activeCaseId : null);
          const c = targetId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[targetId] : null;
          if (c) {
            const elNo = document.getElementById("hoCaseNo");
            const elBb = document.getElementById("hoBankBranch");
            const elNm = document.getElementById("hoApplicantName");
            const elAd = document.getElementById("hoPropertyAddress");
            if (elNo) elNo.textContent = c.case_no || "";
            if (elBb) elBb.textContent = `${c.bank || ""} (${c.branch || ""})`;
            if (elNm) elNm.textContent = c.applicant_name || "";
            if (elAd) elAd.textContent = c.address || "";
          }
          if (typeof window.updateHandoverPreview === "function") {
            window.updateHandoverPreview();
          }
        } catch (_) {}
        return res;
      };
      wrappedHo._crmSafeWrapped = true;
      window.openHandoverModal = wrappedHo;
    }

    // Auto-refresh CRM Dashboard counts right after assigning a case via Handover modal
    if (typeof window.markCaseAsAssigned === "function" && !window.markCaseAsAssigned._crmRefreshWrapped) {
      const origAssign = window.markCaseAsAssigned;
      const wrappedAssign = async function () {
        const res = await origAssign.apply(this, arguments);
        setTimeout(() => {
          if (_crmState.loadedOnce) loadCrmDashboardData(true);
        }, 400);
        return res;
      };
      wrappedAssign._crmRefreshWrapped = true;
      window.markCaseAsAssigned = wrappedAssign;
    }

    // Auto-refresh CRM counts after Edit Case saves
    if (typeof window.handleSaveCaseEdit === "function" && !window.handleSaveCaseEdit._crmRefreshEnhanced) {
      const origSave = window.handleSaveCaseEdit;
      const wrappedSave = async function () {
        const r = await origSave.apply(this, arguments);
        setTimeout(() => { if (_crmState.loadedOnce) loadCrmDashboardData(true); }, 500);
        return r;
      };
      wrappedSave._crmRefreshEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }
  }
  installCrmDashboardHooks();

  // ───────────────────────────────────────────────────────────────────────────
  // UNIVERSAL CLICKABLE CASE ID / CASE REF ACROSS ALL PORTAL PAGES & MODALS
  // Makes every Case Ref (e.g. UBI-GRLP-VL-2) shown on CRM Dashboard, Management,
  // Monthly Archive, Document Vault, Activity Log, Agent Activity Log, and Date-Wise
  // Report clickable to immediately open that case in Scrutiny Desk for action.
  // ───────────────────────────────────────────────────────────────────────────
  const CASE_REF_REGEX = /^[A-Z]{2,5}-[A-Z0-9][A-Z0-9-]{1,36}-\d+[A-Z]?$/;

  function _closeOpenPortalModalsForCaseNav() {
    [
      "modalActivityLog",
      "agentActivityModal",
      "dateWiseCaseReportModal",
      "caCancelCaseModal",
      "editCaseModal",
      "selfieModal",
    ].forEach((mid) => {
      const m = document.getElementById(mid);
      if (m) {
        m.classList.add("hidden");
        if (m.style && m.style.display === "flex") m.style.display = "none";
      }
    });
  }

  async function openCaseByIdOrNo(idOrCaseNo) {
    const raw = String(idOrCaseNo || "").trim();
    if (!raw) return;
    _closeOpenPortalModalsForCaseNav();

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
    if (isUuid) {
      await openCaseFromCrmForScrutiny(raw);
      return;
    }

    const upper = raw.toUpperCase();
    // 1. Search caseRegistry
    if (typeof caseRegistry !== "undefined" && caseRegistry) {
      for (const [k, c] of Object.entries(caseRegistry)) {
        if (c && String(c.case_no || "").trim().toUpperCase() === upper) {
          await openCaseFromCrmForScrutiny(c.db_id || c.id || k);
          return;
        }
      }
    }
    // 2. Search loaded CRM cases
    const inCrm = (_crmState.cases || []).find((c) => String(c.case_no || "").trim().toUpperCase() === upper);
    if (inCrm && inCrm.id) {
      await openCaseFromCrmForScrutiny(inCrm.id);
      return;
    }
    // 3. Fallback: resolve via overall CRM summary (includes older/certified/archive cases)
    try {
      const res = await fetch(`/api/v1/cases/crm-summary?scope=overall&include_pre_nov16=true`, {
        headers: _getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        const found = (data.cases || []).find((c) => String(c.case_no || "").trim().toUpperCase() === upper);
        if (found && found.id) {
          await openCaseFromCrmForScrutiny(found.id);
          return;
        }
      }
    } catch (_) {}
  }

  function _decorateClickableCaseRefsIn(root) {
    if (!root || !root.querySelectorAll) return;
    const candidates = root.querySelectorAll("td, div, span, strong, code, b");
    candidates.forEach((el) => {
      if (el.dataset.clickableCaseBound === "1") return;
      if (el.children.length > 0) return;
      if (el.closest("button, a, input, select, option, textarea")) return;
      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 42 || !CASE_REF_REGEX.test(txt)) return;

      el.dataset.clickableCaseBound = "1";
      el.dataset.clickableCaseRef = txt;
      el.style.cursor = "pointer";
      el.style.textDecoration = "underline";
      el.style.textDecorationStyle = "dotted";
      el.style.textUnderlineOffset = "2px";
      if (!el.style.color) el.style.color = "#1e40af";
      el.title = `Click to open ${txt} in Scrutiny Desk for action`;
      el.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openCaseByIdOrNo(el.dataset.clickableCaseRef || txt);
      });
    });
  }

  function installGlobalClickableCaseIds() {
    if (window._globalClickableCaseIdsInstalled) return;
    window._globalClickableCaseIdsInstalled = true;

    const watchIds = [
      "mgmtTableBody",
      "viewMonthlyArchive",
      "viewDocumentVault",
      "modalActivityLog",
      "agentActivityModal",
      "dateWiseCaseReportModal",
    ];
    const runScan = () => {
      watchIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) _decorateClickableCaseRefsIn(el);
      });
    };
    runScan();

    let scanTimer = null;
    const obs = new MutationObserver(() => {
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = setTimeout(runScan, 180);
    });
    watchIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) obs.observe(el, { childList: true, subtree: true });
    });
  }

  window.toggleDossierRibbonBar = toggleDossierRibbonBar;
  window.setDossierRibbonExpanded = setDossierRibbonExpanded;
  window.openCaseByIdOrNo = openCaseByIdOrNo;
  // ───────────────────────────────────────────────────────────────────────────
  // BRANCH DIRECTORY & COMMUNICATION EMAIL (67 UBI BRANCHES & RLPs)
  // Populates master dropdown in + Add New Case, Edit Details & Legacy Modal,
  // auto-fills Branch Code & Communication Email ID (stored in field_form_data),
  // and displays 1-click Copy / Mailto pill in Scrutiny Ribbon.
  // Data-only for branch communication — ZERO changes to report format or PWA.
  // ───────────────────────────────────────────────────────────────────────────
  let _branchDirList = [];
  let _branchDirByNorm = {};
  let _branchDirByCode = {};
  let _branchDirLoading = false;

  function _escBranchHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function _normBranchKey(raw) {
    let s = String(raw || "").trim().toUpperCase();
    if (!s) return "";
    s = s.replace(/\bBRANCH\b/g, " ");
    s = s.replace(/[^A-Z0-9]+/g, " ").trim();
    return s;
  }

  function _lookupBranchMaster(rawValue) {
    const raw = String(rawValue || "").trim();
    if (!raw || !_branchDirList.length) return null;
    const upper = raw.toUpperCase();
    for (let i = 0; i < _branchDirList.length; i++) {
      if (String(_branchDirList[i].branch_name || "").trim().toUpperCase() === upper) {
        return _branchDirList[i];
      }
    }
    if (/^\d{6}$/.test(raw) && _branchDirByCode[raw]) {
      return _branchDirByCode[raw];
    }
    const norm = _normBranchKey(raw);
    if (norm && _branchDirByNorm[norm]) {
      return _branchDirByNorm[norm];
    }
    return null;
  }

  function _mergeBranchesIntoDatalist() {
    const dl = document.getElementById("existingBranchesList");
    if (!dl || !_branchDirList.length) return;
    const seen = new Set();
    Array.from(dl.querySelectorAll("option")).forEach((opt) => {
      const v = String(opt.value || "").trim().toUpperCase();
      if (v) seen.add(v);
    });
    _branchDirList.forEach((b) => {
      const name = String(b.branch_name || "").trim();
      if (!name) return;
      const key = name.toUpperCase();
      if (!seen.has(key)) {
        seen.add(key);
        const opt = document.createElement("option");
        opt.value = name;
        opt.label = b.branch_code && b.branch_code !== "-" ? `${name} (${b.branch_code})` : name;
        dl.appendChild(opt);
      }
    });
  }

  function _populateBranchMasterDropdowns() {
    if (!_branchDirList.length) return;
    ["tabNcBranchSelect", "ecBranchSelect", "ncBranchSelect"].forEach((selId) => {
      const sel = document.getElementById(selId);
      if (!sel) return;
      const prevVal = sel.value;
      const frag = document.createDocumentFragment();
      const defOpt = document.createElement("option");
      defOpt.value = "";
      defOpt.textContent = `-- Select UBI Branch / RLP (${_branchDirList.length} Master List) --`;
      frag.appendChild(defOpt);
      _branchDirList.forEach((b) => {
        const opt = document.createElement("option");
        opt.value = b.branch_name;
        const codeTag = b.branch_code && b.branch_code !== "-" ? ` [${b.branch_code}]` : " [RLP/ULP]";
        opt.textContent = `${b.branch_name}${codeTag} — ${b.email}`;
        frag.appendChild(opt);
      });
      sel.innerHTML = "";
      sel.appendChild(frag);
      if (prevVal) sel.value = prevVal;
    });
    _mergeBranchesIntoDatalist();
  }

  async function _loadBranchDirectory(force) {
    if (_branchDirLoading) return _branchDirList;
    if (!force && _branchDirList.length > 0) {
      _populateBranchMasterDropdowns();
      return _branchDirList;
    }
    _branchDirLoading = true;
    try {
      const resp = await fetch("/api/v1/cases/branch-directory", { headers: _getAuthHeaders() });
      if (resp.ok) {
        const payload = await resp.json();
        const rawRows = Array.isArray(payload && payload.branches) ? payload.branches : [];
        const rows = rawRows
          .map((r) => ({
            bank: String((r && r.bank) || "Union Bank of India").trim(),
            branch_name: String((r && (r.branch_name || r.name)) || "").trim(),
            branch_code: String((r && (r.branch_code || r.code)) || "").trim(),
            email: String((r && r.email) || "").trim(),
          }))
          .filter((r) => r.branch_name);
        if (rows.length > 0) {
          _branchDirList = rows;
          _branchDirByNorm = {};
          _branchDirByCode = {};
          rows.forEach((b) => {
            const norm = _normBranchKey(b.branch_name);
            if (norm) _branchDirByNorm[norm] = b;
            const code = String(b.branch_code || "").trim();
            if (code && code !== "-") _branchDirByCode[code] = b;
          });
          _populateBranchMasterDropdowns();
          _updateScrutinyBranchEmailPill();
        }
      }
    } catch (err) {
      console.warn("Branch directory load warning:", err);
    } finally {
      _branchDirLoading = false;
    }
    return _branchDirList;
  }

  function onBranchMasterSelected(prefix) {
    const sel = document.getElementById(`${prefix}BranchSelect`);
    const inp = document.getElementById(`${prefix}Branch`);
    const codeInp = document.getElementById(`${prefix}BranchCode`);
    const emailInp = document.getElementById(`${prefix}BranchEmail`);
    if (!sel) return;
    const chosen = String(sel.value || "").trim();
    if (!chosen) return;
    const match = _lookupBranchMaster(chosen);
    if (inp) inp.value = match ? match.branch_name : chosen;
    if (codeInp) codeInp.value = match ? String(match.branch_code || "") : "";
    if (emailInp) emailInp.value = match ? String(match.email || "") : "";
    if (prefix === "tabNc" && typeof window.autoGenTabCaseNo === "function") {
      try {
        window.autoGenTabCaseNo();
      } catch (_) {}
    }
  }

  function _bindBranchAutoMatchInput(prefix) {
    const inp = document.getElementById(`${prefix}Branch`);
    if (!inp || inp._branchAutoMatchBound) return;
    const syncFromTyped = () => {
      const sel = document.getElementById(`${prefix}BranchSelect`);
      const codeInp = document.getElementById(`${prefix}BranchCode`);
      const emailInp = document.getElementById(`${prefix}BranchEmail`);
      const match = _lookupBranchMaster(inp.value);
      if (match) {
        if (sel) sel.value = match.branch_name;
        if (codeInp) codeInp.value = String(match.branch_code || "");
        if (emailInp) emailInp.value = String(match.email || "");
      } else if (sel) {
        sel.value = "";
      }
    };
    inp.addEventListener("change", syncFromTyped);
    inp.addEventListener("input", syncFromTyped);
    inp._branchAutoMatchBound = true;
  }

  function _showBranchToast(msg) {
    try {
      let toast = document.getElementById("branchCommToast");
      if (!toast) {
        toast = document.createElement("div");
        toast.id = "branchCommToast";
        toast.style.cssText =
          "position:fixed;bottom:20px;right:20px;z-index:10050;background:#1e1b4b;color:#ffffff;padding:8px 14px;border-radius:10px;font-family:monospace;font-size:11px;font-weight:700;box-shadow:0 8px 24px rgba(15,23,42,0.35);transition:opacity 0.2s;";
        document.body.appendChild(toast);
      }
      toast.textContent = msg;
      toast.style.opacity = "1";
      toast.style.display = "block";
      clearTimeout(toast._t);
      toast._t = setTimeout(() => {
        toast.style.opacity = "0";
        setTimeout(() => {
          toast.style.display = "none";
        }, 220);
      }, 2200);
    } catch (_) {}
  }

  function _resolveBranchEmailArg(inputIdOrEmail) {
    const raw = String(inputIdOrEmail || "").trim();
    if (!raw) return "";
    const el = document.getElementById(raw);
    if (el && "value" in el) return String(el.value || "").trim();
    return raw;
  }

  async function copyBranchCommEmail(inputIdOrEmail) {
    const email = _resolveBranchEmailArg(inputIdOrEmail);
    if (!email) {
      _showBranchToast("No branch email set yet — select a branch first.");
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(email);
      } else {
        const ta = document.createElement("textarea");
        ta.value = email;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      _showBranchToast(`Copied Branch Email: ${email}`);
    } catch (_) {
      window.prompt("Copy Branch Email ID:", email);
    }
  }

  function openBranchCommMailto(inputIdOrEmail, caseNoIdOrText) {
    const email = _resolveBranchEmailArg(inputIdOrEmail);
    if (!email) {
      _showBranchToast("No branch email set yet — select a branch first.");
      return;
    }
    let caseRef = "";
    if (caseNoIdOrText) {
      const cEl = document.getElementById(caseNoIdOrText);
      caseRef = cEl && "value" in cEl ? String(cEl.value || "").trim() : String(caseNoIdOrText || "").trim();
    }
    const subj = caseRef ? `CPV Due Diligence Update - ${caseRef}` : "CPV Due Diligence Communication";
    window.location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subj)}`;
  }

  function _getCaseBranchCommInfo(c) {
    if (!c) return { code: "", email: "" };
    let ff = c.field_form_data;
    if (typeof ff === "string") {
      try {
        ff = JSON.parse(ff || "{}");
      } catch (_) {
        ff = {};
      }
    }
    ff = ff && typeof ff === "object" ? ff : {};
    let code = String(ff.branch_code || "").trim();
    let email = String(ff.branch_email || "").trim();
    if (!email || !code) {
      const match = _lookupBranchMaster(c.branch || "");
      if (match) {
        if (!code) code = String(match.branch_code || "").trim();
        if (!email) email = String(match.email || "").trim();
      }
    }
    return { code, email };
  }

  function _updateScrutinyBranchEmailPill() {
    const pill = document.getElementById("dispCaseBranchEmailPill");
    if (!pill) return;
    const cid = typeof activeCaseId !== "undefined" ? activeCaseId : null;
    const c = cid && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[cid] : null;
    if (!c) {
      pill.classList.add("hidden");
      pill.innerHTML = "";
      return;
    }
    const info = _getCaseBranchCommInfo(c);
    if (!info.email && !info.code) {
      pill.classList.add("hidden");
      pill.innerHTML = "";
      return;
    }
    const codeHtml =
      info.code && info.code !== "-"
        ? `<span class="px-1 rounded bg-indigo-100 text-indigo-900 font-bold">${_escBranchHtml(info.code)}</span>`
        : "";
    const emailEsc = _escBranchHtml(info.email || "");
    const safeEmailAttr = String(info.email || "").replace(/'/g, "\\'");
    const safeCaseRefAttr = String(c.case_no || "").replace(/'/g, "\\'");
    pill.innerHTML = info.email
      ? `${codeHtml}<button type="button" onclick="copyBranchCommEmail('${safeEmailAttr}')" class="hover:underline cursor-pointer text-indigo-900 font-semibold" title="Click to copy Branch Communication Email">${emailEsc}</button><button type="button" onclick="openBranchCommMailto('${safeEmailAttr}', '${safeCaseRefAttr}')" class="ml-0.5 px-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer" title="Send email to branch">✉</button>`
      : `${codeHtml}`;
    pill.classList.remove("hidden");
  }

  function installBranchDirectoryHooks() {
    _bindBranchAutoMatchInput("tabNc");
    _bindBranchAutoMatchInput("ec");
    _bindBranchAutoMatchInput("nc");
    _loadBranchDirectory(false);

    if (typeof window.loadCases === "function" && !window.loadCases._branchDirEnhanced) {
      const origLoadCases = window.loadCases;
      const wrappedLoadCases = async function () {
        const r = await origLoadCases.apply(this, arguments);
        try {
          if (_branchDirList.length === 0) {
            await _loadBranchDirectory(true);
          } else {
            _mergeBranchesIntoDatalist();
          }
          _updateScrutinyBranchEmailPill();
        } catch (_) {}
        return r;
      };
      wrappedLoadCases._branchDirEnhanced = true;
      window.loadCases = wrappedLoadCases;
    }

    if (typeof window.onCaseSelected === "function" && !window.onCaseSelected._branchDirEnhanced) {
      const origSel = window.onCaseSelected;
      const wrappedSel = async function () {
        const r = await origSel.apply(this, arguments);
        try {
          _updateScrutinyBranchEmailPill();
        } catch (_) {}
        return r;
      };
      wrappedSel._branchDirEnhanced = true;
      window.onCaseSelected = wrappedSel;
    }

    if (
      typeof window.executeNewCaseCreationAndAiScan === "function" &&
      !window.executeNewCaseCreationAndAiScan._branchDirEnhanced
    ) {
      const origCreate = window.executeNewCaseCreationAndAiScan;
      const wrappedCreate = async function () {
        const prevActiveId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
        const branchEl = document.getElementById("tabNcBranch");
        const codeEl = document.getElementById("tabNcBranchCode");
        const emailEl = document.getElementById("tabNcBranchEmail");
        let bCode = codeEl ? String(codeEl.value || "").trim() : "";
        let bEmail = emailEl ? String(emailEl.value || "").trim() : "";
        if ((!bCode || !bEmail) && branchEl && branchEl.value.trim()) {
          const m = _lookupBranchMaster(branchEl.value.trim());
          if (m) {
            if (!bCode) bCode = String(m.branch_code || "").trim();
            if (!bEmail) bEmail = String(m.email || "").trim();
          }
        }
        const result = await origCreate.apply(this, arguments);
        try {
          const newId = typeof activeCaseId !== "undefined" ? activeCaseId : null;
          if (newId && newId !== prevActiveId) {
            if (bCode || bEmail) {
              await _saveOccPostToServer(newId, { branch_code: bCode, branch_email: bEmail });
            }
            const sel = document.getElementById("tabNcBranchSelect");
            if (sel) sel.value = "";
            if (codeEl) codeEl.value = "";
            if (emailEl) emailEl.value = "";
            _updateScrutinyBranchEmailPill();
          }
        } catch (err) {
          console.warn("Saving new case branch_code/branch_email warning:", err);
        }
        return result;
      };
      wrappedCreate._branchDirEnhanced = true;
      window.executeNewCaseCreationAndAiScan = wrappedCreate;
    }

    if (typeof window.openEditCaseModal === "function" && !window.openEditCaseModal._branchDirEnhanced) {
      const origOpen = window.openEditCaseModal;
      const wrappedOpen = async function (caseId) {
        const r = await origOpen.apply(this, arguments);
        try {
          if (_branchDirList.length === 0) await _loadBranchDirectory(true);
          let c = caseId && typeof caseRegistry !== "undefined" && caseRegistry ? caseRegistry[caseId] : null;
          const info = _getCaseBranchCommInfo(c);
          const sel = document.getElementById("ecBranchSelect");
          const codeEl = document.getElementById("ecBranchCode");
          const emailEl = document.getElementById("ecBranchEmail");
          const match = c && c.branch ? _lookupBranchMaster(c.branch) : null;
          if (sel) sel.value = match ? match.branch_name : "";
          if (codeEl) codeEl.value = info.code || "";
          if (emailEl) emailEl.value = info.email || "";
        } catch (err) {
          console.warn("Populating Edit Case branch comm info warning:", err);
        }
        return r;
      };
      wrappedOpen._branchDirEnhanced = true;
      window.openEditCaseModal = wrappedOpen;
    }

    if (typeof window.handleSaveCaseEdit === "function" && !window.handleSaveCaseEdit._branchDirEnhanced) {
      const origSave = window.handleSaveCaseEdit;
      const wrappedSave = async function (e) {
        if (e) e.preventDefault();
        const cId = document.getElementById("ecCaseId") ? document.getElementById("ecCaseId").value : "";
        const branchEl = document.getElementById("ecBranch");
        const codeEl = document.getElementById("ecBranchCode");
        const emailEl = document.getElementById("ecBranchEmail");
        let bCode = codeEl ? String(codeEl.value || "").trim() : "";
        let bEmail = emailEl ? String(emailEl.value || "").trim() : "";
        if ((!bCode || !bEmail) && branchEl && branchEl.value.trim()) {
          const m = _lookupBranchMaster(branchEl.value.trim());
          if (m) {
            if (!bCode) bCode = String(m.branch_code || "").trim();
            if (!bEmail) bEmail = String(m.email || "").trim();
          }
        }
        try {
          if (cId) {
            await _saveOccPostToServer(cId, { branch_code: bCode, branch_email: bEmail });
          }
        } catch (err) {
          console.warn("Saving Edit Case branch_code/branch_email warning:", err);
        }
        const res = await origSave.apply(this, arguments);
        try {
          _updateScrutinyBranchEmailPill();
        } catch (_) {}
        return res;
      };
      wrappedSave._branchDirEnhanced = true;
      window.handleSaveCaseEdit = wrappedSave;
    }
  }

  window.onBranchMasterSelected = onBranchMasterSelected;
  window.copyBranchCommEmail = copyBranchCommEmail;
  window.openBranchCommMailto = openBranchCommMailto;

  // ───────────────────────────────────────────────────────────────────────────
  // INTERNAL CA OFFICE DESK WORK TRACKER (admin vs user1 / user2 / user3)
  // 100% internal audit/management view — NEVER alters Bank Client Reports or PWA.
  // ───────────────────────────────────────────────────────────────────────────
  let _dwrCache = null;
  let _dwrInitialized = false;

  function _dwrIstYmd(offsetDays) {
    const ms = Date.now() + 5.5 * 3600 * 1000 + (offsetDays || 0) * 86400 * 1000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  function _dwrBadgeStyle(userKey) {
    const k = String(userKey || "").toLowerCase();
    if (k === "admin") return "background:#dbeafe;color:#1e3a8a;border:1px solid #93c5fd;";
    if (k === "user1") return "background:#ede9fe;color:#5b21b6;border:1px solid #c4b5fd;";
    if (k === "user2") return "background:#ccfbf1;color:#115e59;border:1px solid #5eead4;";
    if (k === "user3") return "background:#fef3c7;color:#92400e;border:1px solid #fcd34d;";
    return "background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;";
  }

  function openDeskWorkReportModal(defaultUser) {
    const modal = document.getElementById("modalDeskWorkReport");
    if (!modal) return;
    modal.classList.remove("hidden");
    if (!_dwrInitialized) {
      _dwrInitialized = true;
      // Default to current month so CA Office immediately sees this month's admin vs user1 work
      const today = _dwrIstYmd(0);
      const fromEl = document.getElementById("dwrDateFrom");
      const toEl = document.getElementById("dwrDateTo");
      if (fromEl && !fromEl.value) fromEl.value = today.slice(0, 8) + "01";
      if (toEl && !toEl.value) toEl.value = today;
    }
    if (defaultUser) {
      const sel = document.getElementById("dwrUserFilter");
      if (sel) sel.value = String(defaultUser).toLowerCase();
    }
    loadDeskWorkReport();
  }

  function closeDeskWorkReportModal() {
    const modal = document.getElementById("modalDeskWorkReport");
    if (modal) modal.classList.add("hidden");
  }

  function applyDwrDatePreset(preset) {
    const fromEl = document.getElementById("dwrDateFrom");
    const toEl = document.getElementById("dwrDateTo");
    const today = _dwrIstYmd(0);
    if (preset === "all") {
      if (fromEl) fromEl.value = "";
      if (toEl) toEl.value = "";
    } else if (preset === "this_month") {
      if (fromEl) fromEl.value = today.slice(0, 8) + "01";
      if (toEl) toEl.value = today;
    } else if (preset === "last_7") {
      if (fromEl) fromEl.value = _dwrIstYmd(-6);
      if (toEl) toEl.value = today;
    } else if (preset === "today") {
      if (fromEl) fromEl.value = today;
      if (toEl) toEl.value = today;
    }
    loadDeskWorkReport();
  }

  function selectDwrUserCard(userKey) {
    const sel = document.getElementById("dwrUserFilter");
    if (!sel) return;
    const target = String(userKey || "all").toLowerCase();
    sel.value = sel.value === target ? "all" : target;
    loadDeskWorkReport();
  }

  function openCaseFromDeskWork(caseId) {
    if (!caseId) return;
    closeDeskWorkReportModal();
    if (typeof window.openCaseFromCrmForScrutiny === "function") {
      window.openCaseFromCrmForScrutiny(caseId);
    } else if (typeof window.onCaseSelected === "function") {
      const sel = document.getElementById("caseSelector");
      if (sel) sel.value = caseId;
      window.onCaseSelected();
    }
  }

  function _dwrBuildQueryParams() {
    const fromVal = (document.getElementById("dwrDateFrom") || {}).value || "";
    const toVal = (document.getElementById("dwrDateTo") || {}).value || "";
    const userVal = (document.getElementById("dwrUserFilter") || {}).value || "all";
    const inclPartial = Boolean((document.getElementById("dwrIncludePartial") || {}).checked);
    const qs = new URLSearchParams();
    if (fromVal) qs.set("date_from", fromVal);
    if (toVal) qs.set("date_to", toVal);
    qs.set("user_filter", userVal);
    qs.set("include_partial", inclPartial ? "true" : "false");
    return qs.toString();
  }

  function renderDeskWorkTableFromCache() {
    const tbody = document.getElementById("dwrCaseTableBody");
    const cntEl = document.getElementById("dwrTableCount");
    if (!tbody || !_dwrCache) return;
    const q = String((document.getElementById("dwrSearchInput") || {}).value || "").trim().toLowerCase();
    const allRows = Array.isArray(_dwrCache.cases) ? _dwrCache.cases : [];
    const rows = q
      ? allRows.filter((r) => {
          const hay = `${r.case_no} ${r.applicant_name} ${r.branch} ${r.loan_type} ${r.certified_by} ${(r.also_worked_by || []).join(" ")}`.toLowerCase();
          return hay.includes(q);
        })
      : allRows;

    if (cntEl) cntEl.textContent = `${rows.length} case${rows.length === 1 ? "" : "s"}`;
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="px-4 py-8 text-center font-mono text-xs text-slate-500">No cases found for the selected desk user &amp; date range.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((r, i) => {
        const isCert = r.work_type === "CERTIFIED";
        const certBadge =
          r.certified_by && r.certified_by !== "-"
            ? `<span style="${_dwrBadgeStyle(r.certified_by)}" class="inline-block px-2 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase">${_escBranchHtml(r.certified_by)}</span>`
            : `<span style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;" class="inline-block px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">Pending / Partial</span>`;
        const alsoHtml =
          Array.isArray(r.also_worked_by) && r.also_worked_by.length
            ? r.also_worked_by
                .map(
                  (u) =>
                    `<span style="${_dwrBadgeStyle(u)}" class="inline-block px-1.5 py-0.5 rounded font-mono text-[9px] font-bold mr-1">${_escBranchHtml(u)}</span>`
                )
                .join("")
            : `<span class="font-mono text-[10px] text-slate-400">—</span>`;
        const safeCid = String(r.case_id || "").replace(/'/g, "\\'");
        return `
          <tr class="hover:bg-indigo-50/40 transition-colors">
            <td class="px-3 py-2 font-mono text-[11px] text-slate-500">${i + 1}</td>
            <td class="px-3 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">${_escBranchHtml(r.completed_at_ist || "-")}</td>
            <td class="px-3 py-2 font-mono text-xs font-bold whitespace-nowrap">
              <button type="button" onclick="openCaseFromDeskWork('${safeCid}')" class="text-indigo-700 hover:text-indigo-950 hover:underline cursor-pointer">${_escBranchHtml(r.case_no)}</button>
            </td>
            <td class="px-3 py-2 font-semibold text-slate-900">${_escBranchHtml(r.applicant_name)}</td>
            <td class="px-3 py-2 text-slate-700">
              <div class="font-semibold text-[11px]">${_escBranchHtml(r.branch)}</div>
              <div class="font-mono text-[10px] text-slate-500">${_escBranchHtml(r.loan_type)}</div>
            </td>
            <td class="px-3 py-2 whitespace-nowrap">
              ${certBadge}
              ${!isCert && r.certified_by !== "-" ? '<div class="font-mono text-[9px] text-amber-700 mt-0.5">Partial scan/edit only</div>' : ""}
            </td>
            <td class="px-3 py-2 whitespace-nowrap">${alsoHtml}</td>
            <td class="px-3 py-2 font-mono text-[10px] text-slate-600">${_escBranchHtml(r.actions_summary || "—")}</td>
          </tr>
        `;
      })
      .join("");
  }

  async function loadDeskWorkReport() {
    const cardsEl = document.getElementById("dwrUserCards");
    const tbody = document.getElementById("dwrCaseTableBody");
    const subEl = document.getElementById("dwrSubtitle");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="px-4 py-8 text-center font-mono text-xs text-indigo-700">Loading internal desk work report...</td></tr>`;
    }
    try {
      const resp = await fetch(`/api/v1/activity-log/desk-work-report?${_dwrBuildQueryParams()}`, {
        headers: _getAuthHeaders(),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      _dwrCache = data;

      const periodStr = data.date_from || data.date_to ? `${data.date_from || "Start"} to ${data.date_to || "Today"}` : "All Time";
      if (subEl) {
        subEl.textContent = `Period: ${periodStr} • Total Unique Certified: ${data.total_certified_unique || 0} • Updated: ${data.generated_at_ist || ""}`;
      }

      // Render Per-User KPI cards
      const activeFilter = String(data.user_filter || "all").toLowerCase();
      const users = Array.isArray(data.desk_users) ? data.desk_users : [];
      if (cardsEl) {
        cardsEl.innerHTML = users
          .map((u) => {
            const isSel = activeFilter === String(u.user_key || "").toLowerCase();
            const borderStyle = isSel ? "border:2px solid #4338ca;background:#eef2ff;" : "border:1px solid #cbd5e1;background:#ffffff;";
            const safeKey = String(u.user_key || "").replace(/'/g, "\\'");
            return `
              <div onclick="selectDwrUserCard('${safeKey}')" style="${borderStyle}" class="rounded-xl p-3 cursor-pointer hover:shadow-sm transition-all">
                <div class="flex items-center justify-between gap-2 mb-1">
                  <span style="${_dwrBadgeStyle(u.user_key)}" class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase">${_escBranchHtml(u.user_key)}</span>
                  <span class="font-mono text-[10px] text-slate-500">${isSel ? "✓ Filtered" : "Click to filter"}</span>
                </div>
                <div class="font-headline font-bold text-xs text-slate-800 truncate">${_escBranchHtml(u.full_name)}</div>
                <div class="mt-2 flex items-baseline gap-2">
                  <span class="font-headline font-bold text-2xl text-indigo-900">${u.cases_certified}</span>
                  <span class="font-mono text-[10px] font-bold text-emerald-700">Reports Certified</span>
                </div>
                <div class="mt-1.5 pt-1.5 border-t border-slate-100 grid grid-cols-3 gap-1 font-mono text-[9px] text-slate-600">
                  <div>Created: <b>${u.cases_created}</b></div>
                  <div>Partial: <b>${u.partial_only_cases}</b></div>
                  <div>Scans: <b>${u.pdf_scans}</b></div>
                </div>
              </div>
            `;
          })
          .join("");
      }

      // Render Date-Wise Comparison Table
      const dwHead = document.getElementById("dwrDateWiseHead");
      const dwBody = document.getElementById("dwrDateWiseRows");
      if (dwHead && dwBody) {
        const uKeys = users.map((u) => u.user_key);
        dwHead.innerHTML = `<tr><th class="px-3 py-1.5">Date</th>${uKeys
          .map((k) => `<th class="px-3 py-1.5 text-center">${_escBranchHtml(k.toUpperCase())}</th>`)
          .join("")}<th class="px-3 py-1.5 text-center">Total</th></tr>`;
        const dwRows = Array.isArray(data.date_wise) ? data.date_wise : [];
        dwBody.innerHTML = dwRows.length
          ? dwRows
              .map(
                (r) =>
                  `<tr class="hover:bg-slate-50"><td class="px-3 py-1.5 font-bold text-slate-800">${_escBranchHtml(r.date)}</td>${uKeys
                    .map((k) => `<td class="px-3 py-1.5 text-center font-bold ${(r.by_user && r.by_user[k]) ? "text-indigo-800" : "text-slate-300"}">${(r.by_user && r.by_user[k]) || 0}</td>`)
                    .join("")}<td class="px-3 py-1.5 text-center font-bold text-emerald-800">${r.total}</td></tr>`
              )
              .join("")
          : `<tr><td colspan="${uKeys.length + 2}" class="px-3 py-4 text-center text-slate-400">No certified reports in this date range.</td></tr>`;
      }

      renderDeskWorkTableFromCache();
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="8" class="px-4 py-6 text-center font-mono text-xs text-rose-600">Failed to load Desk Work Report: ${_escBranchHtml(err.message)}</td></tr>`;
      }
    }
  }

  async function exportDeskWorkExcel() {
    try {
      const resp = await fetch(`/api/v1/activity-log/desk-work-report/export?${_dwrBuildQueryParams()}`, {
        headers: _getAuthHeaders(),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const cd = resp.headers.get("Content-Disposition") || "";
      const m = cd.match(/filename="([^"]+)"/);
      const fname = m ? m[1] : `CA_Desk_Work_Report_${_dwrIstYmd(0)}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      _showBranchToast(`Downloaded Excel: ${fname}`);
    } catch (err) {
      alert(`Could not export Desk Work Excel: ${err.message}`);
    }
  }

  async function copyDeskWorkTextReport() {
    if (!_dwrCache) {
      await loadDeskWorkReport();
    }
    if (!_dwrCache) return;
    const d = _dwrCache;
    const period = d.date_from || d.date_to ? `${d.date_from || "Start"} to ${d.date_to || "Today"}` : "All Time";
    const lines = [
      "DUE DILIGENCE PORTAL — CA OFFICE DESK WORK REPORT (admin vs user1)",
      `Period : ${period} | Filter: ${String(d.user_filter || "all").toUpperCase()}`,
      `As of  : ${d.generated_at_ist || ""}`,
      "--------------------------------------------------------------------------",
      "DESK USER SUMMARY",
    ];
    (d.desk_users || []).forEach((u) => {
      lines.push(
        `- ${u.user_key.padEnd(7)} (${u.full_name}): ${u.cases_certified} Reports Certified | ${u.cases_created} Created | ${u.partial_only_cases} Partial Only | ${u.pdf_scans} Scans`
      );
    });
    lines.push("--------------------------------------------------------------------------");
    lines.push(`CASE-WISE LIST (${(d.cases || []).length} cases)`);
    (d.cases || []).forEach((r, idx) => {
      const also = r.also_worked_by && r.also_worked_by.length ? ` | Also: ${r.also_worked_by.join(",")}` : "";
      lines.push(
        `${String(idx + 1).padStart(2)}. ${r.completed_at_ist} | ${r.case_no} | ${r.applicant_name} | ${r.branch} | Certified By: ${r.certified_by}${also}`
      );
    });
    lines.push("--------------------------------------------------------------------------");
    const txt = lines.join("\n");
    try {
      await navigator.clipboard.writeText(txt);
      _showBranchToast("Copied Desk Work Report to clipboard!");
    } catch (_) {
      window.prompt("Copy Desk Work Report:", txt);
    }
  }

  window.openDeskWorkReportModal = openDeskWorkReportModal;
  window.closeDeskWorkReportModal = closeDeskWorkReportModal;
  window.applyDwrDatePreset = applyDwrDatePreset;
  window.selectDwrUserCard = selectDwrUserCard;
  window.openCaseFromDeskWork = openCaseFromDeskWork;
  window.loadDeskWorkReport = loadDeskWorkReport;
  window.renderDeskWorkTableFromCache = renderDeskWorkTableFromCache;
  window.exportDeskWorkExcel = exportDeskWorkExcel;
  window.copyDeskWorkTextReport = copyDeskWorkTextReport;

  window.loadCrmDashboardData = loadCrmDashboardData;
  window.onCrmScopeDropdownChanged = onCrmScopeDropdownChanged;
  window.onCrmCustomDateChanged = onCrmCustomDateChanged;
  window.applyCrmCustomDateRange = applyCrmCustomDateRange;
  window.applyCrmDatePreset = applyCrmDatePreset;
  window.onMgmtDateRangeChanged = onMgmtDateRangeChanged;
  window.applyMgmtDatePreset = applyMgmtDatePreset;
  window.clearMgmtDateRange = clearMgmtDateRange;
  window.onCrmMonthSelected = onCrmMonthSelected;
  window.stepCrmMonthSlider = stepCrmMonthSlider;
  window.toggleCrmCarryForward = toggleCrmCarryForward;
  window.openCrmBucketPage = openCrmBucketPage;
  window.backToCrmDashboardHome = backToCrmDashboardHome;
  window.returnToLastCrmBucketPage = returnToLastCrmBucketPage;
  window.renderCrmBucketTable = renderCrmBucketTable;
  window.openCaseFromCrmForScrutiny = openCaseFromCrmForScrutiny;
  window.openEditFromCrm = openEditFromCrm;
  window.openHandoverFromCrm = openHandoverFromCrm;
  window.exportCrmBucketExcel = exportCrmBucketExcel;
  window.openCaCancelCaseModal = openCaCancelCaseModal;
  window.closeCaCancelCaseModal = closeCaCancelCaseModal;
  window.selectCaCancelReason = selectCaCancelReason;
  window.confirmCaCancelCase = confirmCaCancelCase;
  window.restoreCancelledCase = restoreCancelledCase;

  window.onCaIncomeToggleChanged = onCaIncomeToggleChanged;
  window.onCaIncomeModeChanged = onCaIncomeModeChanged;
  window.onCaOccRadioChanged = onCaOccRadioChanged;
  window.filterRreSections = filterRreSections;
  window.filterRreFieldsBySearch = filterRreFieldsBySearch;
  window.saveRreEditsAndRegenerate = saveRreEditsAndRegenerate;
  window.onDocChecklistBoxChanged = onDocChecklistBoxChanged;
  window.setAllDocChecklist = setAllDocChecklist;
  window.openCaseDocChecklist = openCaseDocChecklist;
  window.onMgmtAgingControlChanged = onMgmtAgingControlChanged;
  window.toggleMgmtAgingChip = toggleMgmtAgingChip;
  window.toggleMgmtSortOldestFirst = toggleMgmtSortOldestFirst;
  window.rotateAttendanceSelfie = rotateAttendanceSelfie;
  window.rotateSitePhotoSlot = rotateSitePhotoSlot;
  window.saveSelfieRotationToCase = saveSelfieRotationToCase;
  window.saveSlotPhotoRotationToCase = saveSlotPhotoRotationToCase;
  window.saveViewerPhotoRotationToCase = saveViewerPhotoRotationToCase;
  window.downloadCaseFieldFormPdf = downloadCaseFieldFormPdf;
  window.downloadActiveCaseFieldFormPdf = downloadActiveCaseFieldFormPdf;
  window.switchActivityLogViewMode = switchActivityLogViewMode;
  window.selectFieldAgentInActivityLog = selectFieldAgentInActivityLog;
  window.selectFieldAgentInAalModal = selectFieldAgentInAalModal;
  window.openCaseFromActivityTrace = openCaseFromActivityTrace;
  window.renderAlAgentTraceTable = renderAlAgentTraceTable;
  window.renderEnhancedAgentTraceInAal = renderEnhancedAgentTraceInAal;
  window.onActivityLogAgentOrSearchChanged = onActivityLogAgentOrSearchChanged;
  window.refreshActivityLogAndAgentTrace = refreshActivityLogAndAgentTrace;

  setTimeout(() => {
    enforceTwoEmpanelledBanks();
    installEditCasePrevLoanHooks();
    installCaseAgingHooks();
    installCaseDocChecklistHooks();
    installCaseOccPostHooks();
    installCaseIncomeHooks();
    installCaseAllottedByHooks();
    installCaseBillingTrackerHooks();
    installBranchDirectoryHooks();
    installCrmDashboardHooks();
    installGlobalClickableCaseIds();
    _syncDossierRibbonToggleUi();
    installReportReviewStageHook();
    if (!_crmState.userNavigatedManually && typeof window.switchMainPortalView === "function") {
      try {
        window.switchMainPortalView("crm");
      } catch (_) {}
    }
    _updateScrutinyAgingPill();
    _updateScrutinyDocChecklistPill();
    _enhanceManagementTableAging();
    const bannerDateInp = document.getElementById("mgmtDailyReportDateInput");
    if (bannerDateInp && !bannerDateInp.value) {
      try {
        const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
        bannerDateInp.value = istNow.toISOString().slice(0, 10);
      } catch (_) {}
    }
    sendDashboardSessionHeartbeat();
    loadActiveSessionsTable();
  }, 1000);
  setInterval(() => {
    sendDashboardSessionHeartbeat();
    const modal = document.getElementById("modalActivityLog");
    const drawer = document.getElementById("liveSessionsDrawerPanel");
    if ((modal && modal.style.display === "flex") || (drawer && drawer.style.display === "block")) {
      loadActiveSessionsTable();
    }
  }, 25000);
})();
