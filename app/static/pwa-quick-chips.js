/**
 * Additive One-Tap Tickmark / Radio Chip Selectors for PWA Residence Property Observations:
 *   1. Nature of Building (formBuildingNature)
 *   2. General Appearance of Property (formGeneralAppearance)
 *   3. Locality (formLocality)
 *   4. Surroundings (formSurroundings)
 *
 * Binds cleanly to the existing <input> elements in agent-pwa.html so agent-pwa.js
 * reads, saves, auto-saves, and restores values with ZERO changes to agent-pwa.js.
 */
(function () {
  if (window._pwaQuickChipsInit) return;
  window._pwaQuickChipsInit = true;

  const FIELD_CONFIGS = [
    {
      inputId: "formBuildingNature",
      containerId: "pwaChipsBuildingNature",
      options: [
        { value: "Fully Residential", gu: "સંપૂર્ણ રહેણાંક" },
        { value: "Commercial-cum-Residential", gu: "વ્યાપારી + રહેણાંક" },
        { value: "Residential Society / Flat", gu: "સોસાયટી / ફ્લેટ" },
        { value: "Independent Bungalow / Row House", gu: "બંગલો / રો-હાઉસ" },
        { value: "Chawl / Tenament", gu: "ચાલી / ટેનામેન્ટ" },
      ],
    },
    {
      inputId: "formGeneralAppearance",
      containerId: "pwaChipsGeneralAppearance",
      options: [
        { value: "Good", gu: "સારું" },
        { value: "Average", gu: "સામાન્ય" },
        { value: "Poor", gu: "નબળું" },
        { value: "Well Maintained", gu: "સારી રીતે જાળવેલ" },
        { value: "Under Construction", gu: "બાંધકામ ચાલુ" },
      ],
    },
    {
      inputId: "formLocality",
      containerId: "pwaChipsLocality",
      options: [
        { value: "Middle Class", gu: "મધ્યમ વર્ગ" },
        { value: "Upper Middle Class", gu: "ઉચ્ચ મધ્યમ વર્ગ" },
        { value: "Posh", gu: "પોશ" },
        { value: "Developing", gu: "વિકાસશીલ" },
        { value: "Lower Middle Class", gu: "નિમ્ન મધ્યમ વર્ગ" },
        { value: "Rural / Village", gu: "ગ્રામ્ય" },
      ],
    },
    {
      inputId: "formSurroundings",
      containerId: "pwaChipsSurroundings",
      options: [
        { value: "Developed", gu: "વિકસિત" },
        { value: "Under Development", gu: "વિકાસ હેઠળ" },
        { value: "Residential Area", gu: "રહેણાંક વિસ્તાર" },
        { value: "Commercial / Market Area", gu: "વ્યાપારી / બજાર" },
        { value: "Industrial Area", gu: "ઔદ્યોગિક વિસ્તાર" },
        { value: "Semi-Urban / Rural", gu: "અર્ધ-શહેરી / ગ્રામ્ય" },
      ],
    },
  ];

  // Track whether user explicitly tapped "Other" for each field so input stays visible while empty
  const _otherOpenState = {};

  function _norm(s) {
    return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function _notifyAutoSave(inputEl) {
    try {
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (_) {}
    if (typeof window.schedulePwaFormAutoSave === "function") {
      try {
        window.schedulePwaFormAutoSave();
      } catch (_) {}
    }
  }

  function _applyChipButtonStyle(btn, isSelected) {
    if (isSelected) {
      btn.className =
        "px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-950 border border-emerald-400 font-bold flex items-center gap-1 shadow-2xs active:scale-95 transition-all text-left cursor-pointer";
      btn.setAttribute("aria-pressed", "true");
    } else {
      btn.className =
        "px-2.5 py-1.5 rounded-lg bg-white text-on-surface-variant border border-outline-variant hover:bg-surface-container font-medium flex items-center gap-1 shadow-2xs active:scale-95 transition-all text-left cursor-pointer";
      btn.setAttribute("aria-pressed", "false");
    }
  }

  function renderFieldChips(cfg) {
    const inputEl = document.getElementById(cfg.inputId);
    const container = document.getElementById(cfg.containerId);
    if (!inputEl || !container) return;

    const rawVal = (inputEl.value || "").trim();
    const normVal = _norm(rawVal);
    const matchedOpt = cfg.options.find((o) => _norm(o.value) === normVal) || null;
    const isCustomVal = Boolean(rawVal && !matchedOpt);
    const isOtherSelected = isCustomVal || Boolean(_otherOpenState[cfg.inputId]);

    container.innerHTML = "";

    cfg.options.forEach((opt) => {
      const selected = Boolean(matchedOpt && matchedOpt.value === opt.value && !_otherOpenState[cfg.inputId]);
      const btn = document.createElement("button");
      btn.type = "button";
      _applyChipButtonStyle(btn, selected);

      const iconName = selected ? "check_box" : "check_box_outline_blank";
      const iconColor = selected ? "text-emerald-700" : "text-outline";
      btn.innerHTML =
        `<span class="material-symbols-outlined text-[16px] ${iconColor}" style="${selected ? "font-variation-settings:'FILL' 1;" : ""}">${iconName}</span>` +
        `<span class="text-[11px] leading-tight">${opt.value} <span class="text-[10px] opacity-75">(${opt.gu})</span></span>`;

      btn.addEventListener("click", () => {
        _otherOpenState[cfg.inputId] = false;
        if (selected) {
          // Tap again to untick
          inputEl.value = "";
        } else {
          inputEl.value = opt.value;
        }
        renderFieldChips(cfg);
        _notifyAutoSave(inputEl);
      });
      container.appendChild(btn);
    });

    // "Other (અન્ય)" chip to allow manual typing whenever needed
    const otherBtn = document.createElement("button");
    otherBtn.type = "button";
    _applyChipButtonStyle(otherBtn, isOtherSelected);
    const otherIcon = isOtherSelected ? "check_box" : "check_box_outline_blank";
    const otherColor = isOtherSelected ? "text-emerald-700" : "text-outline";
    otherBtn.innerHTML =
      `<span class="material-symbols-outlined text-[16px] ${otherColor}" style="${isOtherSelected ? "font-variation-settings:'FILL' 1;" : ""}">${otherIcon}</span>` +
      `<span class="text-[11px] leading-tight">Other <span class="text-[10px] opacity-75">(અન્ય)</span></span>`;

    otherBtn.addEventListener("click", () => {
      if (isOtherSelected && !rawVal) {
        _otherOpenState[cfg.inputId] = false;
        renderFieldChips(cfg);
        return;
      }
      _otherOpenState[cfg.inputId] = true;
      if (matchedOpt) {
        inputEl.value = "";
      }
      renderFieldChips(cfg);
      setTimeout(() => {
        try {
          inputEl.focus();
        } catch (_) {}
      }, 20);
    });
    container.appendChild(otherBtn);

    // Keep text input cleanly hidden when a preset chip is picked, visible when "Other" or custom value is active
    if (isOtherSelected) {
      inputEl.classList.remove("hidden");
    } else {
      inputEl.classList.add("hidden");
    }
  }

  function syncAllPwaPropertyObservationChips() {
    FIELD_CONFIGS.forEach((cfg) => {
      const inputEl = document.getElementById(cfg.inputId);
      if (inputEl) {
        const normVal = _norm(inputEl.value);
        if (cfg.options.some((o) => _norm(o.value) === normVal) || !normVal) {
          _otherOpenState[cfg.inputId] = false;
        }
      }
      renderFieldChips(cfg);
    });
    if (typeof syncAllOfficeAssetChips === "function") {
      syncAllOfficeAssetChips();
    }
    if (typeof syncCaEnteredOccupationInPwa === "function") {
      syncCaEnteredOccupationInPwa();
    }
  }

  // Bind input listeners so manual edits inside "Other" keep state in sync
  function bindListeners() {
    FIELD_CONFIGS.forEach((cfg) => {
      const inputEl = document.getElementById(cfg.inputId);
      if (inputEl && !inputEl._pwaChipBound) {
        inputEl._pwaChipBound = true;
        inputEl.addEventListener("input", () => {
          const normVal = _norm(inputEl.value);
          if (cfg.options.some((o) => _norm(o.value) === normVal)) {
            _otherOpenState[cfg.inputId] = false;
            renderFieldChips(cfg);
          }
        });
      }
    });

    // Wrap window.syncPillRadioStyle (called by agent-pwa.js right after restoring the 4 inputs)
    if (typeof window.syncPillRadioStyle === "function" && !window.syncPillRadioStyle._quickChipsWrapped) {
      const origSync = window.syncPillRadioStyle;
      const wrappedSync = function (groupName) {
        const res = origSync.apply(this, arguments);
        if (groupName === "pwaResEvidenceRadio" || !groupName) {
          syncAllPwaPropertyObservationChips();
        }
        return res;
      };
      wrappedSync._quickChipsWrapped = true;
      window.syncPillRadioStyle = wrappedSync;
    }

    const caseSel = document.getElementById("pwaCaseSelector");
    if (caseSel && !caseSel._pwaChipCaseBound) {
      caseSel._pwaChipCaseBound = true;
      caseSel.addEventListener("change", () => {
        setTimeout(syncAllPwaPropertyObservationChips, 120);
        setTimeout(syncAllPwaPropertyObservationChips, 600);
      });
    }
  }

  // ==========================================
  // ONEPLUS / ANDROID NATIVE CAMERA FALLBACK FIX
  // ==========================================
  // When in-app getUserMedia() is denied/unavailable (e.g. OnePlus Nord / OxygenOS with
  // Chrome camera permission blocked), fallbackToNativeCameraInput() clicks #selfieInput or
  // #cameraInput. Keeping capture="user" / capture="environment" on automatic fallbacks forces
  // Android to launch the Phone Camera directly instead of jumping into the Photo Gallery,
  // while explicitly tapping the "Gallery / App" button inside the camera modal temporarily
  // clears `capture` so Gallery selection continues working unchanged for all agents.
  let _explicitGalleryClickTs = 0;

  function installNativeCameraFallbackFix() {
    const galleryBtn = document.querySelector(
      '#pwaLiveCameraModal button[onclick*="fallbackToNativeCameraInput"]'
    );
    if (galleryBtn && !galleryBtn._pwaGalleryBound) {
      galleryBtn._pwaGalleryBound = true;
      galleryBtn.addEventListener(
        "click",
        () => {
          _explicitGalleryClickTs = Date.now();
        },
        true
      );
    }

    if (
      typeof window.openPwaLiveCamera === "function" &&
      !window.openPwaLiveCamera._directGalleryWrapped
    ) {
      const origOpenLive = window.openPwaLiveCamera;
      const wrappedOpenLive = async function (mode, facing, titleText) {
        if (window._pwaDirectGalleryMode) {
          window._pwaDirectGalleryMode = false;
          const sInp = document.getElementById("selfieInput");
          const cInp = document.getElementById("cameraInput");
          const targetInp = mode === "selfie" ? sInp : cInp;
          if (targetInp) {
            targetInp.removeAttribute("capture");
            targetInp.click();
            setTimeout(() => {
              if (sInp) sInp.setAttribute("capture", "user");
              if (cInp) cInp.setAttribute("capture", "environment");
            }, 1500);
          }
          return;
        }
        return await origOpenLive.apply(this, arguments);
      };
      wrappedOpenLive._directGalleryWrapped = true;
      window.openPwaLiveCamera = wrappedOpenLive;
    }

    if (
      typeof window.fallbackToNativeCameraInput === "function" &&
      !window.fallbackToNativeCameraInput._nativeCameraWrapped
    ) {
      const origFallback = window.fallbackToNativeCameraInput;
      const wrappedFallback = function () {
        const isExplicitGallery = Date.now() - _explicitGalleryClickTs < 1500;
        _explicitGalleryClickTs = 0;
        const sInp = document.getElementById("selfieInput");
        const cInp = document.getElementById("cameraInput");
        if (isExplicitGallery) {
          if (sInp) sInp.removeAttribute("capture");
          if (cInp) cInp.removeAttribute("capture");
          const res = origFallback.apply(this, arguments);
          setTimeout(() => {
            if (sInp) sInp.setAttribute("capture", "user");
            if (cInp) cInp.setAttribute("capture", "environment");
          }, 1500);
          return res;
        }
        if (sInp) sInp.setAttribute("capture", "user");
        if (cInp) cInp.setAttribute("capture", "environment");
        return origFallback.apply(this, arguments);
      };
      wrappedFallback._nativeCameraWrapped = true;
      window.fallbackToNativeCameraInput = wrappedFallback;
    }
  }

  // Inject compact optional "Gallery" buttons directly beside Selfie & Photo Slot Capture buttons
  // so field agents can optionally upload missed photos from Gallery anytime (even if browser
  // camera permission is blocked), reusing 100% of agent-pwa.js's existing slot/watermark pipeline.
  function injectOuterGalleryButtons() {
    const makeGalleryBtn = (primaryBtn, compact) => {
      const gBtn = document.createElement("button");
      gBtn.type = "button";
      gBtn.setAttribute("data-pwa-outer-gallery", "1");
      gBtn.title = "Optional: Upload photo from Phone Gallery";
      gBtn.className = compact
        ? "cursor-pointer shrink-0 px-2.5 py-2 rounded-lg bg-white border border-outline-variant hover:bg-surface-container-low text-on-surface font-headline text-xs font-bold shadow-2xs flex items-center justify-center gap-1 active:scale-95 transition-all"
        : "cursor-pointer px-2.5 py-2 rounded-lg bg-white border border-outline-variant hover:bg-surface-container-low text-on-surface font-headline text-xs font-bold shadow-2xs flex items-center justify-center gap-1 active:scale-95 transition-all";
      gBtn.innerHTML =
        '<span class="material-symbols-outlined text-[16px] text-primary-container">photo_library</span>' +
        "<span>Gallery</span>";
      gBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        window._pwaDirectGalleryMode = true;
        try {
          primaryBtn.click();
        } finally {
          window._pwaDirectGalleryMode = false;
        }
      });
      return gBtn;
    };

    // 1. Selfie Card: append right beside "Capture Own Selfie" & "Rotate 90°"
    const selfieBtn = document.querySelector('button[onclick*="openPwaSelfieCamera("]');
    if (selfieBtn && selfieBtn.parentElement && !selfieBtn.parentElement.querySelector('[data-pwa-outer-gallery="1"]')) {
      const rotateBtn = selfieBtn.parentElement.querySelector('button[onclick*="rotatePwaSelfie90"]');
      const gBtn = makeGalleryBtn(selfieBtn, false);
      if (rotateBtn && rotateBtn.nextSibling) {
        selfieBtn.parentElement.insertBefore(gBtn, rotateBtn.nextSibling);
      } else {
        selfieBtn.parentElement.appendChild(gBtn);
      }
    }

    // 2. All Photo Slot Capture & Additional Photo buttons across Residence / Office / Co-Applicant / Extra Applicants
    const slotButtons = document.querySelectorAll(
      'button[onclick^="triggerSlotCapture("], button[onclick^="triggerExtraPhotoCapture("]'
    );
    slotButtons.forEach((btn) => {
      const parent = btn.parentElement;
      if (!parent) return;
      // Skip the top 3-column Quick Site Actions grid ("Take Geotagged Photo") to keep grid balanced
      if (parent.tagName === "SECTION" && parent.className.includes("grid-cols-1")) return;
      if (parent.getAttribute("data-pwa-btn-row") === "1") return;
      if (parent.querySelector('[data-pwa-outer-gallery="1"]')) return;

      const wrap = document.createElement("div");
      wrap.setAttribute("data-pwa-btn-row", "1");
      wrap.className = "flex items-center gap-1.5 w-full sm:w-auto shrink-0";
      parent.insertBefore(wrap, btn);
      btn.classList.remove("w-full", "sm:w-auto");
      btn.classList.add("flex-1", "sm:flex-initial");
      wrap.appendChild(btn);
      wrap.appendChild(makeGalleryBtn(btn, true));
    });
  }

  // Show a non-intrusive helper banner ONLY when Chrome camera permission is explicitly "denied"
  function checkAndShowCameraPermissionBanner() {
    if (!navigator.permissions || typeof navigator.permissions.query !== "function") return;
    navigator.permissions
      .query({ name: "camera" })
      .then((perm) => {
        const updateBanner = () => {
          const existing = document.getElementById("pwaCamPermDeniedBanner");
          if (perm.state !== "denied") {
            if (existing) existing.remove();
            return;
          }
          if (existing) return;
          const anchor = document.getElementById("uploadAlert");
          if (!anchor || !anchor.parentElement) return;
          const banner = document.createElement("div");
          banner.id = "pwaCamPermDeniedBanner";
          banner.className =
            "p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2 shadow-2xs";
          banner.innerHTML =
            '<span class="material-symbols-outlined text-[18px] text-amber-700 shrink-0 mt-0.5">videocam_off</span>' +
            '<div class="space-y-0.5">' +
            '<p class="font-headline font-bold text-xs">Browser Camera Permission is Blocked on This Phone</p>' +
            '<p class="text-[11px] leading-snug">To use the In-App Live Camera: tap the <b>Settings / Lock icon</b> left of the Chrome address bar → <b>Permissions → Camera → Allow</b>, then reload. Meanwhile, you can use the Phone Camera or the optional <b>Gallery</b> button.</p>' +
            "</div>";
          anchor.parentElement.insertBefore(banner, anchor);
        };
        updateBanner();
        try {
          perm.onchange = updateBanner;
        } catch (_) {}
      })
      .catch(() => {});
  }

  // ==========================================
  // MULTI-SELECT OFFICE ASSETS QUICK BUTTONS
  // (AC, Fan, Light, PC, Stock) for Applicant 1, Co-Applicant (App 2), and any future OfficeAssets input
  // ==========================================
  const OFFICE_ASSET_OPTIONS = [
    { value: "AC", gu: "એસી" },
    { value: "Fan", gu: "પંખો" },
    { value: "Light", gu: "લાઈટ" },
    { value: "PC", gu: "કોમ્પ્યુટર" },
    { value: "Stock", gu: "સ્ટોક" },
  ];

  const OFFICE_ASSET_FIELDS = [
    { inputId: "formOfficeAssets", containerId: "pwaChipsOfficeAssets" },
    { inputId: "formCoOfficeAssets", containerId: "pwaChipsCoOfficeAssets" },
  ];

  function _parseCommaTokens(raw) {
    return String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function renderOfficeAssetChips(inputEl, container) {
    if (!inputEl || !container) return;
    const tokens = _parseCommaTokens(inputEl.value);
    const normTokens = new Set(tokens.map(_norm));

    container.innerHTML = "";
    OFFICE_ASSET_OPTIONS.forEach((opt) => {
      const selected = normTokens.has(_norm(opt.value));
      const btn = document.createElement("button");
      btn.type = "button";
      _applyChipButtonStyle(btn, selected);

      const iconName = selected ? "check_box" : "check_box_outline_blank";
      const iconColor = selected ? "text-emerald-700" : "text-outline";
      btn.innerHTML =
        `<span class="material-symbols-outlined text-[16px] ${iconColor}" style="${selected ? "font-variation-settings:'FILL' 1;" : ""}">${iconName}</span>` +
        `<span class="text-[11px] leading-tight">${opt.value} <span class="text-[10px] opacity-75">(${opt.gu})</span></span>`;

      btn.addEventListener("click", () => {
        const curTokens = _parseCommaTokens(inputEl.value);
        const optNorm = _norm(opt.value);
        const existsIdx = curTokens.findIndex((t) => _norm(t) === optNorm);
        if (existsIdx >= 0) {
          curTokens.splice(existsIdx, 1);
        } else {
          curTokens.push(opt.value);
        }
        inputEl.value = curTokens.join(", ");
        renderOfficeAssetChips(inputEl, container);
        _notifyAutoSave(inputEl);
      });

      container.appendChild(btn);
    });
  }

  function syncAllOfficeAssetChips() {
    const handledInputs = new Set();

    OFFICE_ASSET_FIELDS.forEach(({ inputId, containerId }) => {
      const inputEl = document.getElementById(inputId);
      const container = document.getElementById(containerId);
      if (!inputEl || !container) return;
      handledInputs.add(inputEl);
      if (!inputEl._pwaOfficeAssetsBound) {
        inputEl._pwaOfficeAssetsBound = true;
        inputEl.addEventListener("input", () => renderOfficeAssetChips(inputEl, container));
      }
      renderOfficeAssetChips(inputEl, container);
    });

    // Future-proof: also auto-attach to any extra Applicant 3-5 OfficeAssets input if ever present
    document.querySelectorAll('input[id*="OfficeAssets"]').forEach((inputEl) => {
      if (handledInputs.has(inputEl)) return;
      let container = inputEl.previousElementSibling;
      if (!container || !container.dataset || container.dataset.pwaOfficeAssetsChips !== "1") {
        container = document.createElement("div");
        container.dataset.pwaOfficeAssetsChips = "1";
        container.className = "flex flex-wrap gap-1.5 mb-1.5";
        inputEl.parentNode.insertBefore(container, inputEl);
      }
      if (!inputEl._pwaOfficeAssetsBound) {
        inputEl._pwaOfficeAssetsBound = true;
        inputEl.addEventListener("input", () => renderOfficeAssetChips(inputEl, container));
      }
      renderOfficeAssetChips(inputEl, container);
    });
  }

  const _pwaIncomeCache = {};

  function _escPwaHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function _renderPwaIncomeBannerAndAutofill(incomeStatus, caseEntry) {
    const card = document.getElementById("pwaCaIncomeSummaryCard");
    if (!card) return;
    if (!incomeStatus || typeof incomeStatus !== "object" || !incomeStatus.applicants) {
      card.classList.add("hidden");
      card.innerHTML = "";
      return;
    }

    const n = Math.max(1, Math.min(8, Number(incomeStatus.applicant_count) || 1));
    const slotNames = {
      1: (caseEntry && caseEntry.applicant) || "Applicant 1",
      2: (caseEntry && caseEntry.co_applicant_name) || "Co-Applicant 1",
      3: (caseEntry && caseEntry.applicant_3_name) || "Co-Applicant 2",
      4: (caseEntry && caseEntry.applicant_4_name) || "Co-Applicant 3",
      5: (caseEntry && caseEntry.applicant_5_name) || "Co-Applicant 4",
      6: (caseEntry && caseEntry.applicant_6_name) || "Co-Applicant 5",
      7: (caseEntry && caseEntry.applicant_7_name) || "Co-Applicant 6",
      8: (caseEntry && caseEntry.applicant_8_name) || "Co-Applicant 7",
    };

    const rowsHtml = [];
    for (let i = 1; i <= n; i++) {
      const a = incomeStatus.applicants[String(i)];
      if (!a) continue;
      const lbl = i === 1 ? "Applicant 1" : `Co-Applicant ${i - 1}`;
      const nm = slotNames[i] && slotNames[i] !== lbl ? ` (${_escPwaHtml(slotNames[i])})` : "";
      let pill = "";
      let addrLine = "";
      if (!a.has_income) {
        pill = `<span style="background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;" class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">○ Non-Earning (No Office Visit)</span>`;
      } else if (a.work_mode === "WFH") {
        pill = `<span style="background:#eff6ff;color:#1d4ed8;border:1px solid #93c5fd;" class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">✅ Earning • 🏠 Work From Home</span>`;
      } else {
        pill = `<span style="background:#ecfdf5;color:#047857;border:1px solid #6ee7b7;" class="px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">✅ Earning • 🏢 Office Visit</span>`;
        if (a.office_address) {
          addrLine = `<div class="text-[11px] text-slate-700 mt-1 pl-1"><b>Office Address:</b> ${_escPwaHtml(a.office_address)}</div>`;
        }
      }
      rowsHtml.push(
        `<div class="p-2 rounded-lg bg-white border border-emerald-200">` +
        `<div class="flex items-center justify-between gap-2 flex-wrap">` +
        `<span class="font-mono text-[11px] font-bold text-slate-900">${lbl}${nm}</span>` +
        pill +
        `</div>` +
        addrLine +
        `</div>`
      );
    }

    if (!rowsHtml.length) {
      card.classList.add("hidden");
      return;
    }

    card.innerHTML =
      `<div class="flex items-center justify-between gap-2">` +
      `<div class="flex items-center gap-1.5 font-headline font-bold text-xs text-emerald-950">` +
      `<span class="material-symbols-outlined text-[16px] text-emerald-700">payments</span>` +
      `<span>CA Office — Applicant Income &amp; Workplace Instructions</span>` +
      `</div>` +
      `<span class="font-mono text-[9px] px-1.5 py-0.5 rounded bg-white text-emerald-800 border border-emerald-300 font-bold">Auto-Filled</span>` +
      `</div>` +
      `<div class="space-y-1.5">${rowsHtml.join("")}</div>`;
    card.classList.remove("hidden");

    // Auto-fill WFH & Office Address fields for Applicant 1 and Co-Applicant 1
    const a1 = incomeStatus.applicants["1"];
    if (a1) {
      const wfh1 = document.getElementById("formWorkFromHome");
      if (wfh1) wfh1.value = !a1.has_income ? "NA" : a1.work_mode === "WFH" ? "Yes" : "No";
      const addr1 = document.getElementById("formOfficeAddress");
      if (addr1 && a1.has_income && a1.work_mode === "OFFICE" && a1.office_address && !addr1.value.trim()) {
        addr1.value = a1.office_address;
      }
    }
    const a2 = incomeStatus.applicants["2"];
    if (a2) {
      const wfh2 = document.getElementById("formCoWorkFromHome");
      if (wfh2) wfh2.value = !a2.has_income ? "NA" : a2.work_mode === "WFH" ? "Yes" : "No";
      const addr2 = document.getElementById("formCoOfficeAddress");
      if (addr2 && a2.has_income && a2.work_mode === "OFFICE" && a2.office_address && !addr2.value.trim()) {
        addr2.value = a2.office_address;
      }
    }
  }

  const _pwaPublicMetaCache = {};

  function syncCaEnteredIncomeInPwa() {
    try {
      const c = _getActivePwaCaseEntry();
      if (!c || !c.id) {
        _renderPwaIncomeBannerAndAutofill(null, null);
        syncBuilderTieUpUiForCase(c, null);
        syncQuotationVerificationUiForCase(c, null);
        return;
      }
      const cacheKey = String(c.id);
      if (Object.prototype.hasOwnProperty.call(_pwaIncomeCache, cacheKey)) {
        _renderPwaIncomeBannerAndAutofill(_pwaIncomeCache[cacheKey], c);
        syncBuilderTieUpUiForCase(c, _pwaPublicMetaCache[cacheKey] || null);
        syncQuotationVerificationUiForCase(c, _pwaPublicMetaCache[cacheKey] || null);
        syncPwaCancelBanner(c, _pwaPublicMetaCache[cacheKey] || null);
        syncCurrentAddressFieldsInPwa(c, _pwaPublicMetaCache[cacheKey] || null);
        syncExtraApplicantOfficeUiInPwa(c, _pwaPublicMetaCache[cacheKey] || null);
        return;
      }
      // Show Builder Tie Up / Quotation Verification UI immediately if caseRegistryPwa already knows loan_type
      syncBuilderTieUpUiForCase(c, null);
      syncQuotationVerificationUiForCase(c, null);
      syncPwaCancelBanner(c, null);
      syncCurrentAddressFieldsInPwa(c, null);
      syncExtraApplicantOfficeUiInPwa(c, null);
      fetch(`/api/v1/cases/public/${encodeURIComponent(c.id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          let inc = null;
          let btu = null;
          let qv = null;
          let canc = null;
          let currRes = "";
          let currOff = "";
          let origRes = "";
          let extraOffVisits = null;
          let extraCos = null;
          if (data && data.field_form_data) {
            const ff = typeof data.field_form_data === "string" ? JSON.parse(data.field_form_data || "{}") : data.field_form_data;
            if (ff && ff.income_status && typeof ff.income_status === "object") {
              inc = ff.income_status;
            }
            if (ff && ff.builder_tie_up && typeof ff.builder_tie_up === "object") {
              btu = ff.builder_tie_up;
            }
            if (ff && ff.quotation_verification && typeof ff.quotation_verification === "object") {
              qv = ff.quotation_verification;
            }
            if (ff && ff.cancellation && typeof ff.cancellation === "object") {
              canc = ff.cancellation;
            }
            if (ff && ff.extra_office_visits && typeof ff.extra_office_visits === "object") {
              extraOffVisits = ff.extra_office_visits;
            }
            if (ff && Array.isArray(ff.extra_co_applicants)) {
              extraCos = ff.extra_co_applicants;
            }
            if (ff) {
              currRes = String(ff.current_residence_address || ff.amended_target_address || "").trim();
              currOff = String(ff.current_office_address || (ff.office_details && ff.office_details.address) || "").trim();
              origRes = String(ff.original_target_address || "").trim();
            }
          }
          _pwaIncomeCache[cacheKey] = inc;
          _pwaPublicMetaCache[cacheKey] = {
            loan_type: (data && data.loan_type) || "",
            target_address: (data && data.target_address) || "",
            office_address: (data && data.office_address) || "",
            status: (data && data.status) || "",
            builder_tie_up: btu,
            quotation_verification: qv,
            cancellation: canc,
            current_residence_address: currRes,
            current_office_address: currOff,
            original_target_address: origRes,
            extra_office_visits: extraOffVisits,
            extra_co_applicants: extraCos,
            income_status: inc,
          };
          // Only render if this case is still the selected one
          const curC = _getActivePwaCaseEntry();
          if (curC && String(curC.id) === cacheKey) {
            _renderPwaIncomeBannerAndAutofill(inc, curC);
            syncBuilderTieUpUiForCase(curC, _pwaPublicMetaCache[cacheKey]);
            syncQuotationVerificationUiForCase(curC, _pwaPublicMetaCache[cacheKey]);
            syncPwaCancelBanner(curC, _pwaPublicMetaCache[cacheKey]);
            syncCurrentAddressFieldsInPwa(curC, _pwaPublicMetaCache[cacheKey]);
            syncExtraApplicantOfficeUiInPwa(curC, _pwaPublicMetaCache[cacheKey]);
          }
        })
        .catch(() => {});
    } catch (_) {}
  }

  // ==========================================
  // BUILDER TIE-UP SPECIAL OFFICE / SITE VERIFICATION QUESTIONNAIRE
  // Shown ONLY when Loan Facility is "Builder Tie Up" (or case ref contains -BTIE-).
  // Uses maximum one-tap radio chips, multi-select checkboxes, and dropdowns.
  // ==========================================
  const BTU_RADIO_CONFIGS = [
    {
      key: "person_met_role",
      inputId: "btuPersonMetRole",
      containerId: "btuChipsPersonMetRole",
      options: [
        { value: "Sales Executive", gu: "સેલ્સ એક્ઝિક્યુટિવ" },
        { value: "Site Engineer", gu: "સાઇટ એન્જિનિયર" },
        { value: "Project Manager", gu: "પ્રોજેક્ટ મેનેજર" },
        { value: "Site Supervisor", gu: "સુપરવાઇઝર" },
        { value: "GM", gu: "જી.એમ." },
        { value: "Partner / Director", gu: "પાર્ટનર / ડિરેક્ટર" },
        { value: "Accountant", gu: "એકાઉન્ટન્ટ" },
        { value: "Admin / Receptionist", gu: "એડમિન" },
      ],
    },
    {
      key: "firm_type",
      inputId: "btuFirmType",
      containerId: "btuChipsFirmType",
      options: [
        { value: "LLP", gu: "એલએલપી" },
        { value: "Partnership", gu: "ભાગીદારી" },
        { value: "Private Limited", gu: "પ્રા. લિ." },
        { value: "Proprietorship", gu: "માલિકી" },
        { value: "Public Limited", gu: "પબ્લિક લિ." },
      ],
    },
    {
      key: "last_project_working",
      inputId: "btuLastProjectWorking",
      containerId: "btuChipsLastProjectWorking",
      options: [
        { value: "Less than 1 Year", gu: "< ૧ વર્ષ" },
        { value: "1 Year", gu: "૧ વર્ષ" },
        { value: "2 Years", gu: "૨ વર્ષ" },
        { value: "3 Years", gu: "૩ વર્ષ" },
        { value: "4 Years", gu: "૪ વર્ષ" },
        { value: "5 Years", gu: "૫ વર્ષ" },
        { value: "5+ Years", gu: "૫+ વર્ષ" },
        { value: "10+ Years", gu: "૧૦+ વર્ષ" },
      ],
    },
    {
      key: "labour_count",
      inputId: "btuLabourCount",
      containerId: "btuChipsLabourCount",
      options: [
        { value: "10 Plus", gu: "૧૦+" },
        { value: "20 Plus", gu: "૨૦+" },
        { value: "30 Plus", gu: "૩૦+" },
        { value: "50 Plus", gu: "૫૦+" },
        { value: "75 Plus", gu: "૭૫+" },
        { value: "100 Plus", gu: "૧૦૦+" },
        { value: "150 Plus", gu: "૧૫૦+" },
        { value: "200 Plus", gu: "૨૦૦+" },
      ],
    },
    {
      key: "office_staff_count",
      inputId: "btuOfficeStaff",
      containerId: "btuChipsOfficeStaff",
      options: [
        { value: "1-5", gu: "૧-૫" },
        { value: "5 Plus", gu: "૫+" },
        { value: "10 Plus", gu: "૧૦+" },
        { value: "15 Plus", gu: "૧૫+" },
        { value: "20 Plus", gu: "૨૦+" },
        { value: "25 Plus", gu: "૨૫+" },
        { value: "30 Plus", gu: "૩૦+" },
        { value: "50 Plus", gu: "૫૦+" },
      ],
    },
  ];

  const BTU_SITE_TYPE_OPTIONS = [
    { value: "Residential", gu: "રહેણાંક" },
    { value: "Commercial", gu: "વ્યાપારી" },
    { value: "Plotting / Bungalows", gu: "પ્લોટિંગ / બંગલો" },
  ];

  const BTU_RES_BHK_OPTIONS = [
    { value: "1 BHK", gu: "૧ BHK" },
    { value: "2 BHK", gu: "૨ BHK" },
    { value: "3 BHK", gu: "૩ BHK" },
    { value: "4 BHK", gu: "૪ BHK" },
    { value: "5 BHK", gu: "૫ BHK" },
    { value: "Penthouse", gu: "પેન્ટહાઉસ" },
    { value: "Bungalow / Villa", gu: "બંગલો / વિલા" },
    { value: "Duplex", gu: "ડુપ્લેક્સ" },
  ];

  const BTU_COMM_TYPE_OPTIONS = [
    { value: "Shops", gu: "દુકાનો" },
    { value: "Offices", gu: "ઓફીસ" },
    { value: "Showrooms", gu: "શોરૂમ" },
    { value: "Warehouse / Shed", gu: "ગોડાઉન / શેડ" },
  ];

  const _btuOtherOpen = {};
  let _btuSiteTypes = [];
  let _btuResBhks = [];
  let _btuCommTypes = [];
  let _btuHydratedCaseKey = null;
  let _btuHydratedFromServer = false;
  let _btuStdOfficeExpanded = false;

  function _isBuilderTieUpCase(c, publicMeta) {
    const parts = [
      c && c.loan_type,
      publicMeta && publicMeta.loan_type,
      c && c.case_no,
      (document.getElementById("loanTypeDisplay") || {}).textContent,
    ]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase());
    return parts.some(
      (s) =>
        s.includes("builder") ||
        s.includes("tie up") ||
        s.includes("tie-up") ||
        s.includes("tie_up") ||
        s.includes("-btie-")
    );
  }

  function _applyBtuChipStyle(btn, selected) {
    if (selected) {
      btn.className =
        "px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 shadow-2xs active:scale-95 transition-all text-left cursor-pointer";
      btn.style.background = "#d1fae5";
      btn.style.color = "#064e3b";
      btn.style.border = "1px solid #34d399";
      btn.setAttribute("aria-pressed", "true");
    } else {
      btn.className =
        "px-2.5 py-1.5 rounded-lg font-medium flex items-center gap-1 shadow-2xs active:scale-95 transition-all text-left cursor-pointer";
      btn.style.background = "#ffffff";
      btn.style.color = "#334155";
      btn.style.border = "1px solid #cbd5e1";
      btn.setAttribute("aria-pressed", "false");
    }
  }

  function _renderBtuRadioGroup(cfg) {
    const inputEl = document.getElementById(cfg.inputId);
    const container = document.getElementById(cfg.containerId);
    if (!inputEl || !container) return;

    const rawVal = (inputEl.value || "").trim();
    const normVal = _norm(rawVal);
    const matched = cfg.options.find((o) => _norm(o.value) === normVal) || null;
    const isCustom = Boolean(rawVal && !matched);
    const isOtherOpen = isCustom || Boolean(_btuOtherOpen[cfg.inputId]);

    container.innerHTML = "";
    cfg.options.forEach((opt) => {
      const selected = Boolean(matched && matched.value === opt.value && !_btuOtherOpen[cfg.inputId]);
      const btn = document.createElement("button");
      btn.type = "button";
      _applyBtuChipStyle(btn, selected);
      btn.innerHTML =
        `<span class="material-symbols-outlined text-[15px]" style="color:${selected ? "#047857" : "#64748b"};${selected ? "font-variation-settings:'FILL' 1;" : ""}">${selected ? "radio_button_checked" : "radio_button_unchecked"}</span>` +
        `<span class="text-[11px] leading-tight">${opt.value} <span class="text-[10px] opacity-75">(${opt.gu})</span></span>`;
      btn.addEventListener("click", () => {
        _btuOtherOpen[cfg.inputId] = false;
        inputEl.value = selected ? "" : opt.value;
        _renderBtuRadioGroup(cfg);
        _onBuilderTieUpChanged();
      });
      container.appendChild(btn);
    });

    const otherBtn = document.createElement("button");
    otherBtn.type = "button";
    _applyBtuChipStyle(otherBtn, isOtherOpen);
    otherBtn.innerHTML =
      `<span class="material-symbols-outlined text-[15px]" style="color:${isOtherOpen ? "#047857" : "#64748b"};${isOtherOpen ? "font-variation-settings:'FILL' 1;" : ""}">${isOtherOpen ? "radio_button_checked" : "radio_button_unchecked"}</span>` +
      `<span class="text-[11px] leading-tight">Other <span class="text-[10px] opacity-75">(અન્ય)</span></span>`;
    otherBtn.addEventListener("click", () => {
      if (isOtherOpen && !rawVal) {
        _btuOtherOpen[cfg.inputId] = false;
        _renderBtuRadioGroup(cfg);
        return;
      }
      _btuOtherOpen[cfg.inputId] = true;
      if (matched) inputEl.value = "";
      _renderBtuRadioGroup(cfg);
      setTimeout(() => { try { inputEl.focus(); } catch (_) {} }, 20);
    });
    container.appendChild(otherBtn);

    if (isOtherOpen) inputEl.classList.remove("hidden");
    else inputEl.classList.add("hidden");
  }

  function _renderBtuMultiCheckboxGroup(containerId, options, selectedArr, onToggle) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const normSet = new Set((selectedArr || []).map(_norm));
    container.innerHTML = "";
    options.forEach((opt) => {
      const selected = normSet.has(_norm(opt.value));
      const btn = document.createElement("button");
      btn.type = "button";
      _applyBtuChipStyle(btn, selected);
      btn.innerHTML =
        `<span class="material-symbols-outlined text-[15px]" style="color:${selected ? "#047857" : "#64748b"};${selected ? "font-variation-settings:'FILL' 1;" : ""}">${selected ? "check_box" : "check_box_outline_blank"}</span>` +
        `<span class="text-[11px] leading-tight">${opt.value} <span class="text-[10px] opacity-75">(${opt.gu})</span></span>`;
      btn.addEventListener("click", () => {
        onToggle(opt.value);
      });
      container.appendChild(btn);
    });
  }

  function _renderAllBtuMultiChips() {
    _renderBtuMultiCheckboxGroup("btuChipsSiteType", BTU_SITE_TYPE_OPTIONS, _btuSiteTypes, (val) => {
      const idx = _btuSiteTypes.findIndex((x) => _norm(x) === _norm(val));
      if (idx >= 0) _btuSiteTypes.splice(idx, 1);
      else _btuSiteTypes.push(val);
      _renderAllBtuMultiChips();
      _onBuilderTieUpChanged();
    });
    _renderBtuMultiCheckboxGroup("btuChipsResBhk", BTU_RES_BHK_OPTIONS, _btuResBhks, (val) => {
      const idx = _btuResBhks.findIndex((x) => _norm(x) === _norm(val));
      if (idx >= 0) _btuResBhks.splice(idx, 1);
      else _btuResBhks.push(val);
      _renderAllBtuMultiChips();
      _onBuilderTieUpChanged();
    });
    _renderBtuMultiCheckboxGroup("btuChipsCommType", BTU_COMM_TYPE_OPTIONS, _btuCommTypes, (val) => {
      const idx = _btuCommTypes.findIndex((x) => _norm(x) === _norm(val));
      if (idx >= 0) _btuCommTypes.splice(idx, 1);
      else _btuCommTypes.push(val);
      _renderAllBtuMultiChips();
      _onBuilderTieUpChanged();
    });

    const hasRes = _btuSiteTypes.some((x) => _norm(x) === "residential");
    const hasComm = _btuSiteTypes.some((x) => _norm(x) === "commercial");
    const resPanel = document.getElementById("btuResSubPanel");
    const commPanel = document.getElementById("btuCommSubPanel");
    if (resPanel) resPanel.classList.toggle("hidden", !hasRes);
    if (commPanel) commPanel.classList.toggle("hidden", !hasComm);
  }

  function _getSelectWithOther(selId, otherId) {
    const sel = document.getElementById(selId);
    const oth = document.getElementById(otherId);
    if (!sel) return "";
    if (sel.value === "__other__") return oth ? oth.value.trim() : "";
    return (sel.value || "").trim();
  }

  function _setSelectWithOther(selId, otherId, val) {
    const sel = document.getElementById(selId);
    const oth = document.getElementById(otherId);
    if (!sel) return;
    const v = String(val == null ? "" : val).trim();
    if (!v) {
      sel.value = "";
      if (oth) { oth.value = ""; oth.classList.add("hidden"); }
      return;
    }
    const opts = Array.from(sel.options).map((o) => o.value);
    const matched = opts.find((ov) => ov && ov !== "__other__" && _norm(ov) === _norm(v));
    if (matched) {
      sel.value = matched;
      if (oth) { oth.value = ""; oth.classList.add("hidden"); }
    } else {
      sel.value = "__other__";
      if (oth) { oth.value = v; oth.classList.remove("hidden"); }
    }
  }

  function _updateBtuSummaries() {
    const comp = _getSelectWithOther("btuProjectsCompleted", "btuProjectsCompletedOther");
    const work = _getSelectWithOther("btuProjectsWorking", "btuProjectsWorkingOther");
    const projPill = document.getElementById("btuProjectsSummaryPill");
    if (projPill) {
      const parts = [];
      if (comp) parts.push(`${comp} Completed`);
      if (work) parts.push(`${work} Working`);
      if (parts.length) {
        projPill.textContent = parts.join(" & ");
        projPill.classList.remove("hidden");
      } else {
        projPill.textContent = "";
        projPill.classList.add("hidden");
      }
    }

    const resUnits = (document.getElementById("btuResUnits") || {}).value ? String(document.getElementById("btuResUnits").value).trim() : "";
    const commUnits = (document.getElementById("btuCommUnits") || {}).value ? String(document.getElementById("btuCommUnits").value).trim() : "";
    const totalUnits = (document.getElementById("btuTotalUnits") || {}).value ? String(document.getElementById("btuTotalUnits").value).trim() : "";
    const summaryEl = document.getElementById("btuUnitsSummaryPreview");
    if (summaryEl) {
      const parts = [];
      if (_btuSiteTypes.length) parts.push(`${_btuSiteTypes.join(" & ")} Site`);
      if (totalUnits) parts.push(`Total Units: ${totalUnits}`);
      if (resUnits || _btuResBhks.length) {
        const bhkStr = _btuResBhks.length ? ` (${_btuResBhks.join(", ")})` : "";
        parts.push(`Residential: ${resUnits || "-"}${bhkStr}`);
      }
      if (commUnits || _btuCommTypes.length) {
        const ctStr = _btuCommTypes.length ? ` (${_btuCommTypes.join(", ")})` : "";
        parts.push(`Commercial: ${commUnits || "-"}${ctStr}`);
      }
      if (parts.length) {
        summaryEl.textContent = parts.join(" | ");
        summaryEl.classList.remove("hidden");
      } else {
        summaryEl.textContent = "";
        summaryEl.classList.add("hidden");
      }
    }
  }

  function collectBuilderTieUpData() {
    const val = (id) => {
      const el = document.getElementById(id);
      return el ? String(el.value || "").trim() : "";
    };
    const pName = val("btuPersonMetName");
    const pPhone = val("btuPersonMetPhone");
    const pRole = val("btuPersonMetRole");
    const personMetFormatted = [pName, pPhone, pRole].filter(Boolean).join(" - ");

    const firmName = val("btuFirmName");
    const firmType = val("btuFirmType");
    const siteName = val("btuSiteName");
    const siteAddress = val("btuSiteAddress");
    const lastProjectWorking = val("btuLastProjectWorking");

    const projCompleted = _getSelectWithOther("btuProjectsCompleted", "btuProjectsCompletedOther");
    const projWorking = _getSelectWithOther("btuProjectsWorking", "btuProjectsWorkingOther");
    const projParts = [];
    if (projCompleted) projParts.push(`${projCompleted} Completed`);
    if (projWorking) projParts.push(`${projWorking} Working`);
    const projectsSummary = projParts.join(" & ");

    const labourCount = val("btuLabourCount");
    const officeStaffCount = val("btuOfficeStaff");

    const ref1Name = val("btuRef1Name");
    const ref1Role = _getSelectWithOther("btuRef1Role", "btuRef1RoleOther");
    const ref1Formatted = ref1Name ? (ref1Role ? `${ref1Name} - ${ref1Role}` : ref1Name) : "";

    const ref2Name = val("btuRef2Name");
    const ref2Role = _getSelectWithOther("btuRef2Role", "btuRef2RoleOther");
    const ref2Formatted = ref2Name ? (ref2Role ? `${ref2Name} - ${ref2Role}` : ref2Name) : "";

    const siteTypes = _btuSiteTypes.slice();
    const resUnits = val("btuResUnits");
    const resBhk = _btuResBhks.slice();
    const commUnits = val("btuCommUnits");
    const commTypes = _btuCommTypes.slice();
    const totalUnits = val("btuTotalUnits");

    const unitParts = [];
    if (siteTypes.length) unitParts.push(`${siteTypes.join(" & ")} Site`);
    if (totalUnits) unitParts.push(`Total Units: ${totalUnits}`);
    if (resUnits || resBhk.length) {
      unitParts.push(`Residential: ${resUnits || "-"}${resBhk.length ? ` (${resBhk.join(", ")})` : ""}`);
    }
    if (commUnits || commTypes.length) {
      unitParts.push(`Commercial: ${commUnits || "-"}${commTypes.length ? ` (${commTypes.join(", ")})` : ""}`);
    }
    const siteUnitsSummary = unitParts.join(" | ");

    return {
      person_met_name: pName,
      person_met_phone: pPhone,
      person_met_role: pRole,
      person_met_formatted: personMetFormatted,
      firm_name: firmName,
      firm_type: firmType,
      site_name: siteName,
      site_address: siteAddress,
      last_project_working: lastProjectWorking,
      projects_completed: projCompleted,
      projects_working: projWorking,
      projects_summary: projectsSummary,
      labour_count: labourCount,
      office_staff_count: officeStaffCount,
      ref1_name: ref1Name,
      ref1_role: ref1Role,
      ref1_formatted: ref1Formatted,
      ref2_name: ref2Name,
      ref2_role: ref2Role,
      ref2_formatted: ref2Formatted,
      site_types: siteTypes,
      residential_units: resUnits,
      residential_bhk: resBhk,
      commercial_units: commUnits,
      commercial_types: commTypes,
      total_units: totalUnits,
      site_units_summary: siteUnitsSummary,
    };
  }

  function _hasAnyBuilderTieUpAnswer(b) {
    if (!b || typeof b !== "object") return false;
    return Boolean(
      b.person_met_name ||
      b.person_met_phone ||
      b.person_met_role ||
      b.firm_name ||
      b.site_name ||
      b.last_project_working ||
      b.projects_completed ||
      b.projects_working ||
      b.labour_count ||
      b.office_staff_count ||
      b.ref1_name ||
      b.ref2_name ||
      b.total_units ||
      b.residential_units ||
      b.commercial_units ||
      (Array.isArray(b.site_types) && b.site_types.length)
    );
  }

  function _mirrorBuilderTieUpToStandardOffice() {
    const b = collectBuilderTieUpData();
    const fOcc = document.getElementById("formOccupation");
    if (fOcc && (fOcc.value === "Job" || !fOcc.value)) {
      fOcc.value = "Business";
    }
    const fWfh = document.getElementById("formWorkFromHome");
    if (fWfh) fWfh.value = "No";

    const fDesig = document.getElementById("formDesignation");
    if (fDesig && !fDesig.value.trim()) fDesig.value = "Builder / Developer";

    const fFirm = document.getElementById("formFirmName");
    if (fFirm && b.firm_name) fFirm.value = b.firm_name;

    const fFirmType = document.getElementById("formFirmType");
    if (fFirmType && b.firm_type) {
      const match = Array.from(fFirmType.options).find((o) => _norm(o.value) === _norm(b.firm_type));
      fFirmType.value = match ? match.value : "Other";
    }

    const fAddr = document.getElementById("formOfficeAddress");
    if (fAddr && b.site_address) fAddr.value = b.site_address;

    const fEst = document.getElementById("formEstablishedSince");
    if (fEst && b.last_project_working) fEst.value = b.last_project_working;

    const fWorkers = document.getElementById("formNumWorkers");
    if (fWorkers && (b.labour_count || b.office_staff_count)) {
      const wp = [];
      if (b.labour_count) wp.push(`Labour: ${b.labour_count}`);
      if (b.office_staff_count) wp.push(`Office Staff: ${b.office_staff_count}`);
      fWorkers.value = wp.join(", ");
    }

    const fWho = document.getElementById("formOfficeWhoMeet");
    if (fWho && b.person_met_formatted) fWho.value = b.person_met_formatted;

    const fRefs = document.getElementById("formOfficeReferences");
    if (fRefs && (b.ref1_formatted || b.ref2_formatted)) {
      fRefs.value = [b.ref1_formatted, b.ref2_formatted].filter(Boolean).join(", ");
    }
  }

  function _onBuilderTieUpChanged() {
    _updateBtuSummaries();
    _mirrorBuilderTieUpToStandardOffice();
    if (typeof window.schedulePwaFormAutoSave === "function") {
      try { window.schedulePwaFormAutoSave(); } catch (_) {}
    }
  }

  function _hydrateBuilderTieUpFields(btu, c, publicMeta) {
    const b = btu && typeof btu === "object" ? btu : {};
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v != null ? String(v) : "";
    };
    Object.keys(_btuOtherOpen).forEach((k) => { _btuOtherOpen[k] = false; });

    setVal("btuPersonMetName", b.person_met_name || "");
    setVal("btuPersonMetPhone", b.person_met_phone || "");
    setVal("btuPersonMetRole", b.person_met_role || "");
    setVal("btuFirmName", b.firm_name || (document.getElementById("formFirmName") || {}).value || "");
    setVal("btuFirmType", b.firm_type || (document.getElementById("formFirmType") || {}).value || "");
    setVal("btuSiteName", b.site_name || "");
    setVal(
      "btuSiteAddress",
      b.site_address ||
        (document.getElementById("formOfficeAddress") || {}).value ||
        (publicMeta && publicMeta.office_address) ||
        (c && c.office_address) ||
        ""
    );
    setVal("btuLastProjectWorking", b.last_project_working || "");
    _setSelectWithOther("btuProjectsCompleted", "btuProjectsCompletedOther", b.projects_completed || "");
    _setSelectWithOther("btuProjectsWorking", "btuProjectsWorkingOther", b.projects_working || "");
    setVal("btuLabourCount", b.labour_count || "");
    setVal("btuOfficeStaff", b.office_staff_count || "");
    setVal("btuRef1Name", b.ref1_name || "");
    _setSelectWithOther("btuRef1Role", "btuRef1RoleOther", b.ref1_role || "");
    setVal("btuRef2Name", b.ref2_name || "");
    _setSelectWithOther("btuRef2Role", "btuRef2RoleOther", b.ref2_role || "");

    _btuSiteTypes = Array.isArray(b.site_types) ? b.site_types.slice() : [];
    _btuResBhks = Array.isArray(b.residential_bhk) ? b.residential_bhk.slice() : [];
    _btuCommTypes = Array.isArray(b.commercial_types) ? b.commercial_types.slice() : [];
    setVal("btuResUnits", b.residential_units || "");
    setVal("btuCommUnits", b.commercial_units || "");
    setVal("btuTotalUnits", b.total_units || "");

    BTU_RADIO_CONFIGS.forEach(_renderBtuRadioGroup);
    _renderAllBtuMultiChips();
    _updateBtuSummaries();
  }

  function _bindBuilderTieUpListeners() {
    const sec = document.getElementById("builderTieUpOfficeSection");
    if (!sec || sec._btuBound) return;
    sec._btuBound = true;

    const textIds = [
      "btuPersonMetName",
      "btuPersonMetPhone",
      "btuPersonMetRole",
      "btuFirmName",
      "btuFirmType",
      "btuSiteName",
      "btuSiteAddress",
      "btuLastProjectWorking",
      "btuProjectsCompletedOther",
      "btuProjectsWorkingOther",
      "btuLabourCount",
      "btuOfficeStaff",
      "btuRef1Name",
      "btuRef1RoleOther",
      "btuRef2Name",
      "btuRef2RoleOther",
      "btuTotalUnits",
    ];
    textIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("input", _onBuilderTieUpChanged);
    });

    const autoSumTotal = () => {
      const rVal = parseInt((document.getElementById("btuResUnits") || {}).value || "", 10);
      const cVal = parseInt((document.getElementById("btuCommUnits") || {}).value || "", 10);
      const totEl = document.getElementById("btuTotalUnits");
      if (totEl && (!isNaN(rVal) || !isNaN(cVal))) {
        totEl.value = String((isNaN(rVal) ? 0 : rVal) + (isNaN(cVal) ? 0 : cVal));
      }
      _onBuilderTieUpChanged();
    };
    const rEl = document.getElementById("btuResUnits");
    const cEl = document.getElementById("btuCommUnits");
    if (rEl) rEl.addEventListener("input", autoSumTotal);
    if (cEl) cEl.addEventListener("input", autoSumTotal);

    const selPairs = [
      ["btuProjectsCompleted", "btuProjectsCompletedOther"],
      ["btuProjectsWorking", "btuProjectsWorkingOther"],
      ["btuRef1Role", "btuRef1RoleOther"],
      ["btuRef2Role", "btuRef2RoleOther"],
    ];
    selPairs.forEach(([sid, oid]) => {
      const sel = document.getElementById(sid);
      const oth = document.getElementById(oid);
      if (sel) {
        sel.addEventListener("change", () => {
          if (oth) {
            if (sel.value === "__other__") {
              oth.classList.remove("hidden");
              setTimeout(() => { try { oth.focus(); } catch (_) {} }, 20);
            } else {
              oth.classList.add("hidden");
            }
          }
          _onBuilderTieUpChanged();
        });
      }
    });

    const toggleBtn = document.getElementById("btuToggleStdOfficeBtn");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        _btuStdOfficeExpanded = !_btuStdOfficeExpanded;
        const stdWrap = document.getElementById("officeFieldsWrap");
        const lbl = document.getElementById("btuToggleStdOfficeLabel");
        if (stdWrap) stdWrap.classList.toggle("hidden", !_btuStdOfficeExpanded);
        if (lbl) {
          lbl.textContent = _btuStdOfficeExpanded
            ? "Hide Extra Standard Office Fields ▴"
            : "Show Extra Standard Office Fields (Landmark / Ownership / Assets / Remarks) ▾";
        }
      });
    }
  }

  function syncBuilderTieUpUiForCase(c, publicMeta) {
    _bindBuilderTieUpListeners();
    const sec = document.getElementById("builderTieUpOfficeSection");
    const stdWrap = document.getElementById("officeFieldsWrap");
    const resCard = document.getElementById("pwaResidenceModuleCard");
    const btuNotice = document.getElementById("btuNoHomeVisitNotice");
    const tabRes = document.getElementById("pwaTabResidence");
    const tabOff = document.getElementById("pwaTabOffice");
    if (!sec) return;

    const isBtu = _isBuilderTieUpCase(c, publicMeta);
    const isQv = typeof _isQuotationVerificationCase === "function" ? _isQuotationVerificationCase(c, publicMeta) : false;
    if (!isBtu) {
      sec.classList.add("hidden");
      if (btuNotice) btuNotice.classList.add("hidden");
      if (!isQv) {
        if (resCard) resCard.classList.remove("hidden");
        if (tabRes) tabRes.classList.remove("hidden");
        if (tabOff) {
          const sp = tabOff.querySelector("span:last-child");
          if (sp && sp.textContent.includes("Builder Site")) {
            sp.textContent = "Office Evidence (ઓફીસ / શાળા - 4)";
          }
        }
      }
      _btuHydratedCaseKey = null;
      _btuHydratedFromServer = false;
      // Restore standard officeFieldsWrap visibility per normal Occupation setting
      if (stdWrap && !isQv) {
        const fOcc = document.getElementById("formOccupation");
        const isHw = fOcc && fOcc.value === "House Wife";
        stdWrap.classList.toggle("hidden", Boolean(isHw));
      }
      return;
    }

    // Builder Tie-Up active: hide irrelevant Residence questionnaire & Residence photo tab,
    // show Builder Tie-Up Site & Office Verification form right at the top and switch photo tab to Office/Site!
    sec.classList.remove("hidden");
    if (btuNotice) btuNotice.classList.remove("hidden");
    if (resCard) resCard.classList.add("hidden");
    if (tabRes) tabRes.classList.add("hidden");
    if (tabOff) {
      tabOff.classList.remove("hidden");
      const sp = tabOff.querySelector("span:last-child");
      if (sp) sp.textContent = "Builder Site / Office Photos (4)";
    }
    if (typeof currentPwaFolder !== "undefined" && currentPwaFolder === "residence" && typeof window.switchPwaPhotoFolder === "function") {
      window.switchPwaPhotoFolder("office");
    }
    const caseKey = c ? String(c.id || c.case_no || "") : "";
    const isNewCase = caseKey !== _btuHydratedCaseKey;
    const serverBtu = publicMeta && publicMeta.builder_tie_up ? publicMeta.builder_tie_up : null;

    if (isNewCase) {
      _btuHydratedCaseKey = caseKey;
      _btuHydratedFromServer = Boolean(publicMeta);
      _btuStdOfficeExpanded = false;
      // Check local draft first so offline/unsaved edits survive reloads
      let localBtu = null;
      if (c && typeof window.loadPwaFormDraftLocally === "function") {
        try {
          const ld = window.loadPwaFormDraftLocally(c.id, c.case_no);
          if (ld && ld.builder_tie_up && _hasAnyBuilderTieUpAnswer(ld.builder_tie_up)) {
            localBtu = ld.builder_tie_up;
          }
        } catch (_) {}
      }
      _hydrateBuilderTieUpFields(localBtu || serverBtu || {}, c, publicMeta);
      const lbl = document.getElementById("btuToggleStdOfficeLabel");
      if (lbl) {
        lbl.textContent = "Show Extra Standard Office Fields (Landmark / Ownership / Assets / Remarks) ▾";
      }
    } else if (publicMeta && !_btuHydratedFromServer) {
      _btuHydratedFromServer = true;
      // Only hydrate from server if agent hasn't already started typing locally
      if (!_hasAnyBuilderTieUpAnswer(collectBuilderTieUpData()) && serverBtu) {
        _hydrateBuilderTieUpFields(serverBtu, c, publicMeta);
      } else if (publicMeta.office_address) {
        const sa = document.getElementById("btuSiteAddress");
        if (sa && !sa.value.trim()) sa.value = publicMeta.office_address;
      }
    }

    if (stdWrap) {
      stdWrap.classList.toggle("hidden", !_btuStdOfficeExpanded);
    }
    const fOcc = document.getElementById("formOccupation");
    if (fOcc && (fOcc.value === "Job" || !fOcc.value)) {
      fOcc.value = "Business";
    }
  }

  function syncCaEnteredOccupationInPwa() {
    try {
      const sel = document.getElementById("pwaCaseSelector");
      const key = sel ? sel.value : null;
      const c = key && typeof caseRegistryPwa !== "undefined" && caseRegistryPwa ? caseRegistryPwa[key] : null;
      if (!c) return;
      const fOcc = document.getElementById("formOccupation");
      if (fOcc && String(c.occupation || "").toLowerCase().includes("student")) {
        fOcc.value = "Student";
        if (typeof window.handleOccupationChange === "function") {
          window.handleOccupationChange("Student");
        }
      }
      const fCoOcc = document.getElementById("formCoOccupation");
      if (fCoOcc && String(c.co_occupation || "").toLowerCase().includes("student")) {
        fCoOcc.value = "Student";
        if (typeof window.handleCoOccupationChange === "function") {
          window.handleCoOccupationChange("Student");
        }
      }
    } catch (_) {}
    syncCaEnteredIncomeInPwa();
  }

  // ==========================================
  // LIVE ADDRESS AMENDMENT SYNC (PWA -> CASE RECORD -> FINAL REPORT)
  // Supports BOTH:
  //   (A) Instant 1-tap "Update Address" button on Top Case Card + "Save Current Address" in Module 2
  //       + "Save Office Addr" in Module 3 via POST /api/v1/visits/cases/{id}/update-address
  //   (B) Dedicated #formCurrentResidenceAddress + editable #formAddressVisited + #formOfficeAddress
  //       + #formCoResAddress synced into collectPwaDueDiligencePayload() on form auto-save/submit.
  // ==========================================
  function _getActivePwaCaseEntry() {
    try {
      if (typeof caseRegistryPwa === "undefined" || !caseRegistryPwa) return null;
      const sel = document.getElementById("pwaCaseSelector");
      const selKey = sel ? sel.value : null;
      if (selKey && caseRegistryPwa[selKey]) return caseRegistryPwa[selKey];
      if (typeof activeCaseKey !== "undefined" && activeCaseKey && caseRegistryPwa[activeCaseKey]) {
        return caseRegistryPwa[activeCaseKey];
      }
      if (typeof sampleCaseId !== "undefined" && sampleCaseId && caseRegistryPwa[sampleCaseId]) {
        return caseRegistryPwa[sampleCaseId];
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function _getActivePwaCaseId(c) {
    if (c && c.id) return String(c.id);
    try {
      if (typeof sampleCaseId !== "undefined" && sampleCaseId) return String(sampleCaseId);
    } catch (_) {}
    return null;
  }

  function _applyAddressUpdateToDomAndRegistry(c, newRes, newOff, origRes) {
    try {
      const topDisp = document.getElementById("targetAddressDisplay");
      const propDisp = document.getElementById("pwaDocPropertyAddress");
      const visitedEl = document.getElementById("formAddressVisited");
      const currResEl = document.getElementById("formCurrentResidenceAddress");
      const offEl = document.getElementById("formOfficeAddress");
      const topBadge = document.getElementById("pwaTopAddrUpdatedBadge");
      const origNote = document.getElementById("pwaOrigResAddrNote");

      if (newRes) {
        if (topDisp) topDisp.textContent = newRes;
        if (propDisp) propDisp.textContent = newRes;
        if (visitedEl && visitedEl.value.trim() !== newRes) visitedEl.value = newRes;
        if (currResEl && currResEl.value.trim() !== newRes) currResEl.value = newRes;
        if (c) {
          c.address = newRes;
          c._current_residence_address = newRes;
          if (origRes && !c._initial_target_address) c._initial_target_address = origRes;
        }
        if (typeof caseRegistryPwa !== "undefined" && caseRegistryPwa && c) {
          if (c.case_no && caseRegistryPwa[c.case_no]) {
            caseRegistryPwa[c.case_no].address = newRes;
            caseRegistryPwa[c.case_no]._current_residence_address = newRes;
          }
          if (c.id && caseRegistryPwa[c.id]) {
            caseRegistryPwa[c.id].address = newRes;
            caseRegistryPwa[c.id]._current_residence_address = newRes;
          }
        }
        if (topBadge) topBadge.classList.remove("hidden");
      }
      if (origNote) {
        if (origRes && newRes && origRes !== newRes) {
          origNote.textContent = `Original Document Address (kept for audit): ${origRes}`;
          origNote.classList.remove("hidden");
        } else {
          origNote.classList.add("hidden");
        }
      }
      if (newOff) {
        if (offEl && offEl.value.trim() !== newOff) offEl.value = newOff;
        if (c) {
          c.office_address = newOff;
          c._current_office_address = newOff;
        }
        if (typeof caseRegistryPwa !== "undefined" && caseRegistryPwa && c) {
          if (c.case_no && caseRegistryPwa[c.case_no]) caseRegistryPwa[c.case_no].office_address = newOff;
          if (c.id && caseRegistryPwa[c.id]) caseRegistryPwa[c.id].office_address = newOff;
        }
      }
    } catch (_) {}
  }

  function syncCurrentAddressFieldsInPwa(c, meta) {
    try {
      const caseKey = c ? String(c.id || c.case_no || "") : "";
      const currResEl = document.getElementById("formCurrentResidenceAddress");
      const visitedEl = document.getElementById("formAddressVisited");
      const topBadge = document.getElementById("pwaTopAddrUpdatedBadge");
      const origNote = document.getElementById("pwaOrigResAddrNote");
      const resStatus = document.getElementById("pwaCurrentResAddrStatus");
      const offStatus = document.getElementById("pwaCurrentOffAddrStatus");

      if (c && !c._initial_target_address) {
        c._initial_target_address = (meta && meta.original_target_address) || (meta && meta.target_address) || c.address || "";
      }

      const savedCurrRes = String(
        (meta && meta.current_residence_address) || (c && c._current_residence_address) || ""
      ).trim();
      const origRes = String(
        (meta && meta.original_target_address) || (c && c._initial_target_address) || ""
      ).trim();
      const serverTarget = String((meta && meta.target_address) || (c && c.address) || "").trim();

      if (currResEl) {
        if (!currResEl._userEditedForCase || currResEl._userEditedForCase !== caseKey) {
          currResEl.value = savedCurrRes;
        }
      }
      if (savedCurrRes) {
        if (visitedEl && (!visitedEl._userEditedForCase || visitedEl._userEditedForCase !== caseKey)) {
          visitedEl.value = savedCurrRes;
        }
        const topDisp = document.getElementById("targetAddressDisplay");
        if (topDisp) topDisp.textContent = savedCurrRes;
        if (topBadge) topBadge.classList.remove("hidden");
      } else {
        if (serverTarget && visitedEl && (!visitedEl._userEditedForCase || visitedEl._userEditedForCase !== caseKey)) {
          visitedEl.value = serverTarget;
        }
        if (topBadge) topBadge.classList.add("hidden");
      }

      if (origNote) {
        if (origRes && savedCurrRes && origRes !== savedCurrRes) {
          origNote.textContent = `Original Document Address (kept for audit): ${origRes}`;
          origNote.classList.remove("hidden");
        } else {
          origNote.classList.add("hidden");
        }
      }
      if (resStatus && resStatus.dataset.caseKey !== caseKey) resStatus.classList.add("hidden");
      if (offStatus && offStatus.dataset.caseKey !== caseKey) offStatus.classList.add("hidden");
    } catch (_) {}
  }

  function openPwaUpdateAddressModal() {
    const c = _getActivePwaCaseEntry();
    const caseId = _getActivePwaCaseId(c);
    if (!caseId) {
      alert("Please wait for the case to finish loading first.");
      return;
    }
    const modal = document.getElementById("pwaUpdateAddressModal");
    if (!modal) return;
    const sub = document.getElementById("pwaUpdateAddrSubtitle");
    const resTa = document.getElementById("pwaModalResAddr");
    const offTa = document.getElementById("pwaModalOffAddr");
    const origNote = document.getElementById("pwaModalOrigResNote");
    const msg = document.getElementById("pwaModalAddrMsg");

    const meta = _pwaPublicMetaCache[caseId] || {};
    const currResInput = document.getElementById("formCurrentResidenceAddress");
    const visitedInput = document.getElementById("formAddressVisited");
    const offInput = document.getElementById("formOfficeAddress");

    const curRes =
      (currResInput && currResInput.value.trim()) ||
      (visitedInput && visitedInput.value.trim()) ||
      meta.current_residence_address ||
      meta.target_address ||
      (c && c.address) ||
      "";
    const curOff =
      (offInput && offInput.value.trim()) ||
      meta.current_office_address ||
      meta.office_address ||
      (c && c.office_address) ||
      "";

    if (sub) sub.textContent = `[${(c && c.case_no) || ""}] ${(c && c.applicant) || ""}`;
    if (resTa) resTa.value = curRes;
    if (offTa) offTa.value = curOff;
    if (origNote) {
      const origR = meta.original_target_address || (c && c._initial_target_address) || "";
      if (origR && origR !== curRes) {
        origNote.textContent = `Original Document Address: ${origR}`;
        origNote.classList.remove("hidden");
      } else {
        origNote.classList.add("hidden");
      }
    }
    if (msg) {
      msg.classList.add("hidden");
      msg.textContent = "";
    }
    modal.classList.remove("hidden");
    setTimeout(() => {
      try { if (resTa) resTa.focus(); } catch (_) {}
    }, 60);
  }

  function closePwaUpdateAddressModal() {
    const modal = document.getElementById("pwaUpdateAddressModal");
    if (modal) modal.classList.add("hidden");
  }

  async function savePwaUpdatedAddress(source) {
    const c = _getActivePwaCaseEntry();
    const caseId = _getActivePwaCaseId(c);
    if (!caseId) {
      alert("Case is still loading. Please wait a moment and try again.");
      return;
    }

    let resAddr = "";
    let offAddr = "";
    let btn = null;

    if (source === "modal") {
      resAddr = ((document.getElementById("pwaModalResAddr") || {}).value || "").trim();
      offAddr = ((document.getElementById("pwaModalOffAddr") || {}).value || "").trim();
      btn = document.getElementById("btnConfirmPwaUpdateAddr");
    } else if (source === "office_inline") {
      offAddr = ((document.getElementById("formOfficeAddress") || {}).value || "").trim();
      btn = document.getElementById("btnSaveCurrentOffAddr");
    } else {
      const currEl = document.getElementById("formCurrentResidenceAddress");
      const visEl = document.getElementById("formAddressVisited");
      resAddr = ((currEl && currEl.value) || (visEl && visEl.value) || "").trim();
      btn = document.getElementById("btnSaveCurrentResAddr");
    }

    if (source === "office_inline") {
      if (offAddr.length < 5) {
        alert("Please enter the full Office / Workplace address (at least 5 characters) first.");
        return;
      }
    } else if (resAddr.length < 5 && offAddr.length < 5) {
      alert("Please enter the full Current / Visited Residence Address (at least 5 characters).");
      return;
    }

    const reqBody = {};
    if (resAddr.length >= 5) reqBody.current_residence_address = resAddr;
    if (offAddr.length >= 5) reqBody.office_address = offAddr;

    if (btn) btn.disabled = true;
    const prevBtnHtml = btn ? btn.innerHTML : "";
    if (btn) btn.innerHTML = '<span>Saving...</span>';

    try {
      const headers = { "Content-Type": "application/json" };
      const tok =
        localStorage.getItem("pwa_access_token") ||
        localStorage.getItem("valuex_agent_token") ||
        localStorage.getItem("access_token");
      if (tok) headers["Authorization"] = `Bearer ${tok}`;

      const resp = await fetch(`/api/v1/visits/cases/${encodeURIComponent(caseId)}/update-address`, {
        method: "POST",
        headers,
        body: JSON.stringify(reqBody),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.detail || `HTTP ${resp.status}`);
      }

      const savedRes = (data.target_address && resAddr.length >= 5) ? data.target_address : (resAddr.length >= 5 ? resAddr : "");
      const savedOff = (data.office_address && offAddr.length >= 5) ? data.office_address : (offAddr.length >= 5 ? offAddr : "");
      const origRes = data.original_target_address || "";

      _pwaPublicMetaCache[caseId] = Object.assign({}, _pwaPublicMetaCache[caseId] || {}, {
        target_address: data.target_address || savedRes || (_pwaPublicMetaCache[caseId] || {}).target_address || "",
        office_address: data.office_address || savedOff || (_pwaPublicMetaCache[caseId] || {}).office_address || "",
        current_residence_address: savedRes || (_pwaPublicMetaCache[caseId] || {}).current_residence_address || "",
        current_office_address: savedOff || (_pwaPublicMetaCache[caseId] || {}).current_office_address || "",
        original_target_address: origRes || (_pwaPublicMetaCache[caseId] || {}).original_target_address || "",
      });

      _applyAddressUpdateToDomAndRegistry(c, savedRes, savedOff, origRes);

      const caseKey = c ? String(c.id || c.case_no || "") : caseId;
      const savedTime = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

      if (savedRes) {
        const resStatus = document.getElementById("pwaCurrentResAddrStatus");
        if (resStatus) {
          resStatus.dataset.caseKey = caseKey;
          resStatus.textContent = `✓ Saved & synced to CA Portal & Report (${savedTime})`;
          resStatus.classList.remove("hidden");
        }
      }
      if (savedOff) {
        const offStatus = document.getElementById("pwaCurrentOffAddrStatus");
        if (offStatus) {
          offStatus.dataset.caseKey = caseKey;
          offStatus.textContent = `✓ Office address updated & synced (${savedTime})`;
          offStatus.classList.remove("hidden");
        }
      }
      if (typeof window.savePwaFormDraftLocally === "function") {
        try { window.savePwaFormDraftLocally(); } catch (_) {}
      }

      if (source === "modal") {
        const msg = document.getElementById("pwaModalAddrMsg");
        if (msg) {
          msg.style.background = "#dcfce7";
          msg.style.color = "#166534";
          msg.style.border = "1px solid #86efac";
          msg.textContent = "✓ Address updated & synced to CA Office Dashboard & Final Report!";
          msg.classList.remove("hidden");
        }
        setTimeout(() => closePwaUpdateAddressModal(), 700);
      }
    } catch (err) {
      if (source === "modal") {
        const msg = document.getElementById("pwaModalAddrMsg");
        if (msg) {
          msg.style.background = "#fef2f2";
          msg.style.color = "#991b1b";
          msg.style.border = "1px solid #fecaca";
          msg.textContent = `Could not save address: ${err.message}`;
          msg.classList.remove("hidden");
        }
      } else {
        alert(`Could not save address: ${err.message}`);
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = prevBtnHtml;
      }
    }
  }

  window.openPwaUpdateAddressModal = openPwaUpdateAddressModal;
  window.closePwaUpdateAddressModal = closePwaUpdateAddressModal;
  window.savePwaUpdatedAddress = savePwaUpdatedAddress;

  function syncCoResAddressInputInPwa() {
    try {
      const c = _getActivePwaCaseEntry();
      const coResEl = document.getElementById("formCoResAddress");
      if (coResEl && c) {
        const savedAddr = c.co_applicant_address || "";
        if (!coResEl._userEditedForCase || coResEl._userEditedForCase !== String(c.id || c.case_no || "")) {
          coResEl.value = savedAddr;
        }
      }
    } catch (_) {}
  }

  function installAddressAmendmentSync() {
    // 1. Wrap collectPwaDueDiligencePayload so #formCurrentResidenceAddress, #formAddressVisited,
    //    #formOfficeAddress & #formCoResAddress are ALWAYS included cleanly in every save/submit
    if (
      typeof window.collectPwaDueDiligencePayload === "function" &&
      !window.collectPwaDueDiligencePayload._addrAmendWrapped
    ) {
      const origCollect = window.collectPwaDueDiligencePayload;
      const wrappedCollect = function () {
        const payload = origCollect.apply(this, arguments) || {};
        try {
          const c = _getActivePwaCaseEntry();
          const currResEl = document.getElementById("formCurrentResidenceAddress");
          const addrEl = document.getElementById("formAddressVisited");
          const curTypedRes = currResEl ? currResEl.value.trim() : "";
          const visitedRes = addrEl ? addrEl.value.trim() : "";
          const effectiveRes = curTypedRes || visitedRes;

          if (curTypedRes.length >= 5) {
            payload.current_residence_address = curTypedRes;
            payload.amended_target_address = curTypedRes;
            payload.address_visited = curTypedRes;
          } else if (effectiveRes.length >= 5) {
            payload.address_visited = effectiveRes;
            const origRes = c ? String(c._initial_target_address || "").trim() : "";
            if (!origRes || effectiveRes !== origRes) {
              payload.amended_target_address = effectiveRes;
            }
          }

          const offEl = document.getElementById("formOfficeAddress");
          const curOff = offEl ? offEl.value.trim() : "";
          if (curOff.length >= 5) {
            payload.current_office_address = curOff;
          }

          const coResEl = document.getElementById("formCoResAddress");
          const curCoRes = coResEl ? coResEl.value.trim() : "";
          if (curCoRes) {
            if (!payload.residence_details_co || typeof payload.residence_details_co !== "object") {
              payload.residence_details_co = {};
            }
            payload.residence_details_co.address = curCoRes;
            const origCoRes = c ? String(c._initial_co_address || c.co_applicant_address || "").trim() : "";
            if (!origCoRes || curCoRes !== origCoRes) {
              payload.amended_co_applicant_address = curCoRes;
            }
          }
          const btuSec = document.getElementById("builderTieUpOfficeSection");
          if (btuSec && !btuSec.classList.contains("hidden")) {
            const btuData = collectBuilderTieUpData();
            if (_hasAnyBuilderTieUpAnswer(btuData)) {
              payload.builder_tie_up = btuData;
              if (!payload.office_details || typeof payload.office_details !== "object") {
                payload.office_details = {};
              }
              if (btuData.firm_name && !payload.office_details.firm_name) {
                payload.office_details.firm_name = btuData.firm_name;
              }
              if (btuData.firm_type && !payload.office_details.firm_type) {
                payload.office_details.firm_type = btuData.firm_type;
              }
              if (btuData.site_address && !payload.office_details.address) {
                payload.office_details.address = btuData.site_address;
              }
              if (btuData.last_project_working && !payload.office_details.established_since) {
                payload.office_details.established_since = btuData.last_project_working;
              }
              if (btuData.person_met_formatted && !payload.office_details.who_meet) {
                payload.office_details.who_meet = btuData.person_met_formatted;
              }
              if (btuData.ref1_formatted && !payload.office_details.reference_1) {
                payload.office_details.reference_1 = btuData.ref1_formatted;
              }
              if (btuData.ref2_formatted && !payload.office_details.reference_2) {
                payload.office_details.reference_2 = btuData.ref2_formatted;
              }
              if ((btuData.labour_count || btuData.office_staff_count) && !payload.office_details.employees) {
                const wp = [];
                if (btuData.labour_count) wp.push(`Labour: ${btuData.labour_count}`);
                if (btuData.office_staff_count) wp.push(`Office Staff: ${btuData.office_staff_count}`);
                payload.office_details.employees = wp.join(", ");
              }
            }
          }
          const qvSec = document.getElementById("quotationVerificationSection");
          if (qvSec && !qvSec.classList.contains("hidden")) {
            const qvData = collectQuotationVerificationData();
            if (_hasAnyQuotationVerificationAnswer(qvData)) {
              payload.quotation_verification = qvData;
              payload.occupation = "Business";
              if (!payload.office_details || typeof payload.office_details !== "object") {
                payload.office_details = {};
              }
              if (qvData.firm_name) payload.office_details.firm_name = qvData.firm_name;
              if (qvData.firm_type) payload.office_details.firm_type = qvData.firm_type;
              if (qvData.premises_address) payload.office_details.address = qvData.premises_address;
              if (qvData.business_years) payload.office_details.established_since = qvData.business_years;
              if (qvData.business_activity) payload.office_details.position = qvData.business_activity;
              if (qvData.property_ownership) payload.office_details.premises_ownership = qvData.property_ownership;
              if (qvData.property_owner_name) payload.office_details.premises_owner = qvData.property_owner_name;
              if (qvData.labour_staff) payload.office_details.employees = qvData.labour_staff;
              if (qvData.person_met_formatted) payload.office_details.who_meet = qvData.person_met_formatted;
              payload.office_details.occupation = "Business";
              payload.office_details.work_from_home = "No";
            }
          }
        } catch (_) {}
        return payload;
      };
      wrappedCollect._addrAmendWrapped = true;
      window.collectPwaDueDiligencePayload = wrappedCollect;
    }

    // 2. Wrap isMeaningfulPwaFormDraft so amending an address or filling Builder Tie Up / Quotation Verification alone is saved immediately
    if (
      typeof window.isMeaningfulPwaFormDraft === "function" &&
      !window.isMeaningfulPwaFormDraft._addrAmendWrapped
    ) {
      const origMeaningful = window.isMeaningfulPwaFormDraft;
      const wrappedMeaningful = function (p) {
        if (
          p &&
          (p.current_residence_address ||
            p.current_office_address ||
            p.amended_target_address ||
            p.amended_co_applicant_address ||
            p.building_nature ||
            p.general_appearance ||
            p.locality ||
            p.surroundings ||
            p.landmark ||
            p.assets_observed ||
            _hasAnyBuilderTieUpAnswer(p.builder_tie_up) ||
            _hasAnyQuotationVerificationAnswer(p.quotation_verification))
        ) {
          return true;
        }
        if (p && Array.isArray(p.extra_co_applicants)) {
          for (const ec of p.extra_co_applicants) {
            if (!ec || typeof ec !== "object") continue;
            if (String(ec.age || "").trim() || String(ec.qualification || "").trim() || String(ec.relation_to_applicant || "").trim()) {
              return true;
            }
            const eo = ec.office_details;
            if (eo && typeof eo === "object") {
              for (const k of ["firm_name", "position", "designation", "address", "who_meet", "reference_1", "reference_2", "established_since"]) {
                if (String(eo[k] || "").trim()) return true;
              }
            }
          }
        }
        return origMeaningful.apply(this, arguments);
      };
      wrappedMeaningful._addrAmendWrapped = true;
      window.isMeaningfulPwaFormDraft = wrappedMeaningful;
    }

    // 3. Bind live input/change/blur handlers on #formCurrentResidenceAddress, #formAddressVisited,
    //    #formOfficeAddress & #formCoResAddress so typing/pasting ALWAYS triggers auto-save
    const currResEl = document.getElementById("formCurrentResidenceAddress");
    if (currResEl && !currResEl._pwaAddrAmendBound) {
      currResEl._pwaAddrAmendBound = true;
      const onCurrResEdit = () => {
        const c = _getActivePwaCaseEntry();
        const v = currResEl.value.trim();
        if (c) {
          if (!c._initial_target_address) c._initial_target_address = c.address || "";
          currResEl._userEditedForCase = String(c.id || c.case_no || "");
          if (v.length >= 5) {
            c.address = v;
            c._current_residence_address = v;
            const topDisp = document.getElementById("targetAddressDisplay");
            if (topDisp) topDisp.textContent = v;
            const visEl = document.getElementById("formAddressVisited");
            if (visEl) visEl.value = v;
          }
        }
        if (typeof window.schedulePwaFormAutoSave === "function") {
          try { window.schedulePwaFormAutoSave(); } catch (_) {}
        }
      };
      currResEl.addEventListener("input", onCurrResEdit);
      currResEl.addEventListener("change", onCurrResEdit);
    }

    const addrEl = document.getElementById("formAddressVisited");
    if (addrEl && !addrEl._pwaAddrAmendBound) {
      addrEl._pwaAddrAmendBound = true;
      const onVisitedEdit = () => {
        const c = _getActivePwaCaseEntry();
        const v = addrEl.value.trim();
        if (c) {
          if (!c._initial_target_address) c._initial_target_address = c.address || "";
          addrEl._userEditedForCase = String(c.id || c.case_no || "");
          if (v.length >= 5) {
            c.address = v;
            const topDisp = document.getElementById("targetAddressDisplay");
            if (topDisp) topDisp.textContent = v;
          }
        }
        if (typeof window.schedulePwaFormAutoSave === "function") {
          try { window.schedulePwaFormAutoSave(); } catch (_) {}
        }
      };
      addrEl.addEventListener("input", onVisitedEdit);
      addrEl.addEventListener("change", onVisitedEdit);
    }

    const coResEl = document.getElementById("formCoResAddress");
    if (coResEl && !coResEl._pwaAddrAmendBound) {
      coResEl._pwaAddrAmendBound = true;
      const onCoResEdit = () => {
        const c = _getActivePwaCaseEntry();
        if (c) {
          if (!c._initial_co_address) c._initial_co_address = c.co_applicant_address || "";
          coResEl._userEditedForCase = String(c.id || c.case_no || "");
          const v = coResEl.value.trim();
          if (v) c.co_applicant_address = v;
        }
        if (typeof window.schedulePwaFormAutoSave === "function") {
          try { window.schedulePwaFormAutoSave(); } catch (_) {}
        }
      };
      coResEl.addEventListener("input", onCoResEdit);
      coResEl.addEventListener("change", onCoResEdit);
    }
  }

  // ==========================================
  // FIELD AGENT ONE-TAP CANCEL CASE (APPLICANT DECLINED / REFUSED VISIT)
  // ==========================================
  const PWA_CANCEL_REASONS = [
    { value: "Applicant Does Not Want Loan / Refused Visit", gu: "અરજદારને લોન નથી જોઈતી / વિઝિટની ના પાડી" },
    { value: "Cancelled by Bank / Branch", gu: "બેંક / બ્રાન્ચ દ્વારા રદ" },
    { value: "Applicant Not Reachable / Wrong Contact", gu: "ફોન લાગતો નથી / ખોટો નંબર" },
    { value: "Address Not Traceable / Applicant Shifted", gu: "સરનામું મળતું નથી" },
    { value: "Duplicate Case Entry", gu: "ડુપ્લિકેટ કેસ" },
    { value: "Other", gu: "અન્ય કારણ" },
  ];
  let _pwaSelectedCancelReason = PWA_CANCEL_REASONS[0].value;

  function syncPwaCancelBanner(c, meta) {
    const banner = document.getElementById("pwaCancelledBanner");
    const reasonEl = document.getElementById("pwaCancelledReasonText");
    const row = document.getElementById("pwaCancelCaseRow");
    const st = String((meta && meta.status) || (c && c.status) || "").toUpperCase();
    const canc = meta && meta.cancellation ? meta.cancellation : null;
    const isCancelled = st === "REJECTED" || st === "CANCELLED" || Boolean(canc && canc.is_cancelled);
    const isCertified = st === "CERTIFIED";

    if (banner) {
      if (isCancelled) {
        banner.classList.remove("hidden");
        if (reasonEl) {
          const rTxt = canc && canc.reason ? canc.reason : "Marked Cancelled";
          const byTxt = canc && canc.cancelled_by ? ` • By: ${canc.cancelled_by}` : "";
          reasonEl.textContent = `${rTxt}${byTxt} — No field visit required.`;
        }
      } else {
        banner.classList.add("hidden");
      }
    }
    if (row) {
      row.classList.toggle("hidden", !c || !c.id || isCancelled || isCertified);
    }
  }

  function _renderPwaCancelReasonChips() {
    const wrap = document.getElementById("pwaCancelReasonChips");
    if (!wrap) return;
    wrap.innerHTML = "";
    PWA_CANCEL_REASONS.forEach((opt) => {
      const sel = _pwaSelectedCancelReason === opt.value;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "px-2.5 py-1.5 rounded-lg text-left text-[11px] cursor-pointer";
      btn.style.background = sel ? "#fee2e2" : "#f8fafc";
      btn.style.color = sel ? "#991b1b" : "#334155";
      btn.style.border = sel ? "1.5px solid #ef4444" : "1px solid #cbd5e1";
      btn.style.fontWeight = sel ? "700" : "500";
      btn.innerHTML = `${sel ? "✓ " : ""}${opt.value} <span style="opacity:0.75;font-size:10px;">(${opt.gu})</span>`;
      btn.addEventListener("click", () => {
        _pwaSelectedCancelReason = opt.value;
        _renderPwaCancelReasonChips();
      });
      wrap.appendChild(btn);
    });
  }

  function openPwaCancelCaseModal() {
    const c = _getActivePwaCaseEntry();
    if (!c || !c.id) {
      alert("Please select an active case first.");
      return;
    }
    const modal = document.getElementById("pwaCancelCaseModal");
    if (!modal) return;
    const sub = document.getElementById("pwaCancelCaseSubtitle");
    const rem = document.getElementById("pwaCancelRemarks");
    if (sub) sub.textContent = `[${c.case_no || ""}] ${c.applicant || ""}`;
    if (rem) rem.value = "";
    _pwaSelectedCancelReason = PWA_CANCEL_REASONS[0].value;
    _renderPwaCancelReasonChips();
    modal.classList.remove("hidden");
  }

  function closePwaCancelCaseModal() {
    const modal = document.getElementById("pwaCancelCaseModal");
    if (modal) modal.classList.add("hidden");
  }

  async function confirmPwaCancelCase() {
    const c = _getActivePwaCaseEntry();
    if (!c || !c.id) return;
    const btn = document.getElementById("btnConfirmPwaCancel");
    const remarks = document.getElementById("pwaCancelRemarks") ? document.getElementById("pwaCancelRemarks").value.trim() : "";
    if (btn) btn.disabled = true;
    try {
      const headers = { "Content-Type": "application/json" };
      const tok = localStorage.getItem("pwa_access_token") || localStorage.getItem("valuex_agent_token") || localStorage.getItem("access_token");
      if (tok) headers["Authorization"] = `Bearer ${tok}`;
      const res = await fetch(`/api/v1/visits/cases/${encodeURIComponent(c.id)}/cancel`, {
        method: "POST",
        headers,
        body: JSON.stringify({ reason: _pwaSelectedCancelReason, remarks }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      c.status = "REJECTED";
      const cacheKey = String(c.id);
      _pwaPublicMetaCache[cacheKey] = Object.assign({}, _pwaPublicMetaCache[cacheKey] || {}, {
        status: "REJECTED",
        cancellation: data.cancellation || { is_cancelled: true, reason: _pwaSelectedCancelReason },
      });
      syncPwaCancelBanner(c, _pwaPublicMetaCache[cacheKey]);
      closePwaCancelCaseModal();
      alert("Case marked CANCELLED and updated on CA Office Dashboard.");
    } catch (err) {
      alert(`Could not cancel case: ${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  window.openPwaCancelCaseModal = openPwaCancelCaseModal;
  window.closePwaCancelCaseModal = closePwaCancelCaseModal;
  window.confirmPwaCancelCase = confirmPwaCancelCase;

  // ==========================================
  // APPLICANTS 3, 4 & 5 OPTIONAL OFFICE VISITS (PHOTO TABS + MODULE 3D + SERVER RESTORE)
  // Registers work_3 / work_4 / work_5 into agent-pwa.js's mutable folder maps (0 diff on agent-pwa.js).
  // ==========================================
  const _uploadedWorkExtraSlots = {
    work_3: { 1: false, 2: false, 3: false, 4: false },
    work_4: { 1: false, 2: false, 3: false, 4: false },
    work_5: { 1: false, 2: false, 3: false, 4: false },
    work_6: { 1: false, 2: false, 3: false, 4: false },
    work_7: { 1: false, 2: false, 3: false, 4: false },
    work_8: { 1: false, 2: false, 3: false, 4: false },
  };

  function registerExtraApplicantOfficeFolders() {
    try {
      [3, 4, 5, 6, 7, 8].forEach((slotNum) => {
        const folder = `work_${slotNum}`;
        const prefix = `slotWork${slotNum}`;
        if (typeof extraPhotoNextSlot !== "undefined" && extraPhotoNextSlot && extraPhotoNextSlot[folder] == null) {
          extraPhotoNextSlot[folder] = 4;
        }
        if (typeof PWA_FOLDER_INFO !== "undefined" && PWA_FOLDER_INFO && !PWA_FOLDER_INFO[folder]) {
          PWA_FOLDER_INFO[folder] = {
            slotIdPrefix: prefix,
            storageKey: `${folder}_slot`,
            uploadFolder: folder,
            defaultDocType: "CO_OFFICE_FACADE",
            label: `Applicant ${slotNum} Office`,
            slotsMap: _uploadedWorkExtraSlots[folder],
          };
        }
        if (typeof PWA_FOLDER_TAB_IDS !== "undefined" && PWA_FOLDER_TAB_IDS && !PWA_FOLDER_TAB_IDS[folder]) {
          PWA_FOLDER_TAB_IDS[folder] = `pwaTabWork${slotNum}`;
        }
        if (typeof PWA_FOLDER_CONTAINER_IDS !== "undefined" && PWA_FOLDER_CONTAINER_IDS && !PWA_FOLDER_CONTAINER_IDS[folder]) {
          PWA_FOLDER_CONTAINER_IDS[folder] = `pwaWork${slotNum}SlotsContainer`;
        }
        if (typeof PWA_FOLDER_INSTRUCTIONS !== "undefined" && PWA_FOLDER_INSTRUCTIONS) {
          PWA_FOLDER_INSTRUCTIONS[folder] = `🏢 APPLICANT ${slotNum} OFFICE / WORKPLACE EVIDENCE: Capture office/shop entrance, signboard/nameplate, work area/desk, and staff/field verification selfie.`;
          if (PWA_FOLDER_INSTRUCTIONS[`home_${slotNum}`]) {
            PWA_FOLDER_INSTRUCTIONS[`home_${slotNum}`] = `🏠 APPLICANT ${slotNum} RESIDENCE EVIDENCE: Capture society/building gate, house door & nameplate, living room & meter, and the person met at site.`;
          }
        }
        if (typeof PWA_SLOT_DEFAULTS !== "undefined" && PWA_SLOT_DEFAULTS) {
          for (let n = 1; n <= 4; n++) {
            const key = `${folder}_${n}`;
            if (!PWA_SLOT_DEFAULTS[key]) {
              const thumbEl = document.getElementById(`${prefix}${n}Thumb`);
              const badgeEl = document.getElementById(`${prefix}${n}Badge`);
              const btnTextEl = document.getElementById(`${prefix}${n}BtnText`);
              if (thumbEl || badgeEl || btnTextEl) {
                PWA_SLOT_DEFAULTS[key] = {
                  thumbHTML: thumbEl ? thumbEl.innerHTML : null,
                  badgeHTML: badgeEl ? badgeEl.innerHTML : null,
                  badgeClass: badgeEl ? badgeEl.className : null,
                  btnText: btnTextEl ? btnTextEl.textContent : null,
                };
              }
            }
          }
        }
      });
    } catch (_) {}
  }

  function syncExtraApplicantOfficeUiInPwa(c, meta) {
    try {
      const extraOffMap = (meta && meta.extra_office_visits && typeof meta.extra_office_visits === "object") ? meta.extra_office_visits : {};
      const incApps = (meta && meta.income_status && meta.income_status.applicants) || {};
      const metaExtraCos = Array.isArray(meta && meta.extra_co_applicants) ? meta.extra_co_applicants : [];
      const caseExtraCos = Array.isArray(c && c.extra_co_applicants) ? c.extra_co_applicants : [];

      let addedAnyExtraRow = false;
      [3, 4, 5, 6, 7, 8].forEach((slotNum) => {
        const folder = `work_${slotNum}`;
        const tab = document.getElementById(`pwaTabWork${slotNum}`);
        const lbl = document.getElementById(`pwaTabWork${slotNum}Label`);
        const slotName = String((c && c[`applicant_${slotNum}_name`]) || "").trim();
        const slotPhone = String((c && c[`applicant_${slotNum}_phone`]) || "").trim();
        const offCfg = extraOffMap[String(slotNum)] || {};
        const incSlot = incApps[String(slotNum)] || {};
        const ecMeta = metaExtraCos.find((x) => x && Number(x.slot) === slotNum) || {};
        const ecCase = caseExtraCos.find((x) => x && Number(x.slot) === slotNum) || {};

        const effOffAddr = String(
          offCfg.address ||
          (ecMeta.office_details && ecMeta.office_details.address) ||
          (ecCase.office_details && ecCase.office_details.address) ||
          (incSlot.has_income && incSlot.work_mode === "OFFICE" ? incSlot.office_address : "") ||
          ""
        ).trim();

        const needsOffice = Boolean(
          slotName &&
          (offCfg.enabled ||
            ecMeta.needs_office_visit ||
            ecCase.needs_office_visit ||
            effOffAddr ||
            (incSlot.has_income && incSlot.work_mode === "OFFICE"))
        );

        if (tab) {
          tab.classList.toggle("hidden", !needsOffice);
          if (lbl && slotName) {
            lbl.textContent = `Applicant ${slotNum} (${slotName}) Office (4)`;
          }
          if (!needsOffice && typeof currentPwaFolder !== "undefined" && currentPwaFolder === folder) {
            if (typeof window.switchPwaPhotoFolder === "function") window.switchPwaPhotoFolder("residence");
          }
        }

        // Ensure Module 3D (pwaExtraCoApplicants) has a row for this applicant when Office Visit is enabled
        if (needsOffice && typeof pwaExtraCoApplicants !== "undefined" && Array.isArray(pwaExtraCoApplicants)) {
          let row = pwaExtraCoApplicants.find((x) => x && Number(x.slot) === slotNum);
          if (!row) {
            row = {
              slot: slotNum,
              name: slotName,
              contact_number: slotPhone,
              age: ecMeta.age || "",
              marital_status: ecMeta.marital_status || "Married",
              qualification: ecMeta.qualification || "",
              relation_to_applicant: ecMeta.relation_to_applicant || "",
              occupation: ecMeta.occupation || "Business",
              needs_office_visit: true,
              office_details: Object.assign({ occupation: ecMeta.occupation || "Business", work_from_home: "No" }, ecMeta.office_details || {}),
            };
            if (effOffAddr && !row.office_details.address) row.office_details.address = effOffAddr;
            pwaExtraCoApplicants.push(row);
            addedAnyExtraRow = true;
          } else {
            row.needs_office_visit = true;
            if (!row.office_details || typeof row.office_details !== "object") row.office_details = {};
            if (effOffAddr && !row.office_details.address) {
              row.office_details.address = effOffAddr;
              addedAnyExtraRow = true;
            }
          }
        }
      });

      if (addedAnyExtraRow && typeof window.renderExtraCoApplicantsPwa === "function") {
        window.renderExtraCoApplicantsPwa();
      }
    } catch (_) {}
  }

  function installExtraOfficePhotoRestoreHook() {
    if (typeof window.loadCaseDocumentsIntoPwa !== "function" || window.loadCaseDocumentsIntoPwa._extraWorkWrapped) {
      return;
    }
    const origLoad = window.loadCaseDocumentsIntoPwa;
    const wrappedLoad = async function (caseId) {
      const res = await origLoad.apply(this, arguments);
      try {
        if (!caseId) return res;
        const headers = {};
        const tok =
          localStorage.getItem("pwa_access_token") ||
          localStorage.getItem("valuex_agent_token") ||
          localStorage.getItem("access_token");
        if (tok) headers["Authorization"] = `Bearer ${tok}`;
        const r = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}/documents`, { headers });
        if (!r.ok) return res;
        const docs = await r.json();
        if (!Array.isArray(docs)) return res;

        const officeTypeSlot = {
          CO_OFFICE_FACADE: 1,
          CO_OFFICE_NAMEBOARD: 2,
          CO_OFFICE_INTERIOR: 3,
          CO_OFFICE_SELFIE: 4,
          OFFICE_FACADE: 1,
          OFFICE_NAMEBOARD: 2,
          OFFICE_INTERIOR: 3,
          OFFICE_SELFIE: 4,
        };

        [3, 4, 5, 6, 7, 8].forEach((slotNum) => {
          const folder = `work_${slotNum}`;
          const prefix = `slotWork${slotNum}`;
          const folderDocs = docs
            .filter((d) => {
              const f = String(d.folder || (d.ocr_data && d.ocr_data.folder) || "").toLowerCase();
              return f === folder;
            })
            .sort((a, b) => {
              const tA = new Date(a.created_at_raw || a.created_at || 0).getTime();
              const tB = new Date(b.created_at_raw || b.created_at || 0).getTime();
              return tB - tA;
            });
          const slotMap = { 1: null, 2: null, 3: null, 4: null };
          folderDocs.forEach((d) => {
            const expS = Number(d.slot_number || (d.ocr_data && d.ocr_data.slot_number) || 0);
            if (expS > 4) return;
            const rawDt = String(d.raw_doc_type || d.doc_type || "").toUpperCase();
            const s = (expS >= 1 && expS <= 4) ? expS : (officeTypeSlot[rawDt] || 0);
            if (s >= 1 && s <= 4 && !slotMap[s]) slotMap[s] = d;
          });
          folderDocs.forEach((d) => {
            const expS = Number(d.slot_number || (d.ocr_data && d.ocr_data.slot_number) || 0);
            if (expS) return;
            if (!Object.values(slotMap).some((x) => x && x.id === d.id)) {
              for (let s = 1; s <= 4; s++) {
                if (!slotMap[s]) { slotMap[s] = d; break; }
              }
            }
          });
          for (let s = 1; s <= 4; s++) {
            const d = slotMap[s];
            const badge = document.getElementById(`${prefix}${s}Badge`);
            const btnTxt = document.getElementById(`${prefix}${s}BtnText`);
            const thumb = document.getElementById(`${prefix}${s}Thumb`);
            if (d) {
              _uploadedWorkExtraSlots[folder][s] = true;
              if (badge) {
                badge.className = "font-mono text-[9px] bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded border border-emerald-300 font-bold";
                badge.textContent = "✓ UPLOADED";
              }
              if (btnTxt) btnTxt.textContent = "Re-take Photo";
              const url = d.watermarked_url || d.storage_url || d.url || "";
              const thumbUrl = typeof window.toPwaThumbUrl === "function" ? window.toPwaThumbUrl(url, 180) : url;
              if (thumb && url) {
                thumb.innerHTML = `<img src="${thumbUrl}" data-full-src="${url}" onerror="if(this.dataset.fullSrc && this.src!==this.dataset.fullSrc)this.src=this.dataset.fullSrc;" loading="lazy" decoding="async" class="w-full h-full object-cover rounded-lg"/>`;
              }
            } else {
              _uploadedWorkExtraSlots[folder][s] = false;
              const def = (typeof PWA_SLOT_DEFAULTS !== "undefined" && PWA_SLOT_DEFAULTS) ? PWA_SLOT_DEFAULTS[`${folder}_${s}`] : null;
              if (badge) {
                badge.className = "font-mono text-[9px] bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded border border-amber-300 font-bold";
                badge.textContent = "PENDING";
              }
              if (btnTxt) btnTxt.textContent = (def && def.btnText) ? def.btnText : "Capture Photo";
              if (thumb && def && def.thumbHTML) thumb.innerHTML = def.thumbHTML;
            }
          }
          if (typeof window.restoreExtraPhotosForFolder === "function") {
            window.restoreExtraPhotosForFolder(folder, folderDocs, slotMap);
          }
        });
      } catch (_) {}
      return res;
    };
    wrappedLoad._extraWorkWrapped = true;
    window.loadCaseDocumentsIntoPwa = wrappedLoad;
  }

  // ==========================================
  // QUOTATION / PROFORMA INVOICE VERIFICATION (SUPPLIER / FACTORY VISIT — NO HOME VISIT)
  // Shown ONLY when Loan Facility is "Quotation Verification" (or case ref contains -QV-).
  // Hides Module 2 (Home Visit) and Residence Photo Tab, auto-switches to Supplier/Factory Photos.
  // ==========================================
  const QV_RADIO_CONFIGS = [
    {
      inputId: "qvPersonMetRole",
      containerId: "qvChipsPersonMetRole",
      options: ["Owner", "Proprietor", "Partner", "Director", "Manager", "Sales Executive", "Accountant"],
      allowCustom: true,
    },
    {
      inputId: "qvFirmType",
      containerId: "qvChipsFirmType",
      options: ["Proprietorship", "Partnership", "LLP", "Pvt. Ltd.", "Public Ltd.", "HUF"],
      allowCustom: true,
    },
    {
      inputId: "qvBusinessYears",
      containerId: "qvChipsBusinessYears",
      options: ["< 1 Year", "1-2 Years", "3 Years", "5 Years", "5-10 Years", "10+ Years"],
      allowCustom: false,
    },
    {
      inputId: "qvPropertyOwnership",
      containerId: "qvChipsPropertyOwnership",
      options: ["Rented", "Owned", "Leased", "GIDC Shed (Rented)", "GIDC Shed (Owned)"],
      allowCustom: true,
    },
    {
      inputId: "qvLabourStaff",
      containerId: "qvChipsLabourStaff",
      options: ["1-5", "5-10", "10-20", "20-50", "50+"],
      allowCustom: false,
    },
  ];

  const QV_BUSINESS_CHIPS = [
    "Machine Manufacturing",
    "Power Press",
    "CNC Cutting",
    "UV Inkjet",
    "Air Cooled Machine",
    "Engineering Works",
    "Fabrication",
    "Solar / Electrical",
    "Trading / Dealer",
    "Auto / Vehicle Dealer",
  ];

  let _qvHydratedCaseKey = null;
  let _qvHydratedFromServer = false;
  let _qvStdOfficeExpanded = false;
  let _qvListenersBound = false;

  function _isQuotationVerificationCase(c, publicMeta) {
    const lt1 = String((publicMeta && publicMeta.loan_type) || "").toLowerCase();
    const lt2 = String((c && c.loan_type) || "").toLowerCase();
    const cn = String((c && c.case_no) || "").toUpperCase();
    return (
      lt1.includes("quotation") ||
      lt2.includes("quotation") ||
      lt1.includes("proforma") ||
      lt2.includes("proforma") ||
      cn.includes("-QV-")
    );
  }

  function _hasAnyQuotationVerificationAnswer(qv) {
    if (!qv || typeof qv !== "object") return false;
    return Object.keys(qv).some((k) => {
      if (k === "bank_account_type") return false;
      const v = qv[k];
      return v != null && String(v).trim() !== "";
    });
  }

  function _renderQvRadioChips(cfg) {
    const box = document.getElementById(cfg.containerId);
    const inp = document.getElementById(cfg.inputId);
    if (!box || !inp) return;
    const curVal = String(inp.value || "").trim();
    const isPreset = cfg.options.some((o) => o.toLowerCase() === curVal.toLowerCase());
    const showOther = cfg.allowCustom && Boolean(curVal && !isPreset);

    const makeBtn = (label, active, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = active ? `✓ ${label}` : label;
      btn.className = "px-2.5 py-1 rounded-full font-mono text-[10px] font-bold cursor-pointer transition-all";
      btn.style.cssText = active
        ? "background:#047857;color:#ffffff;border:1px solid #065f46;"
        : "background:#f8fafc;color:#334155;border:1px solid #cbd5e1;";
      btn.addEventListener("click", onClick);
      return btn;
    };

    box.innerHTML = "";
    cfg.options.forEach((opt) => {
      const active = curVal.toLowerCase() === opt.toLowerCase();
      box.appendChild(
        makeBtn(opt, active, () => {
          inp.value = active ? "" : opt;
          if (cfg.allowCustom) inp.classList.add("hidden");
          _renderQvRadioChips(cfg);
          _triggerQvAutoSave();
        })
      );
    });
    if (cfg.allowCustom) {
      box.appendChild(
        makeBtn("Other", showOther, () => {
          inp.classList.remove("hidden");
          if (isPreset) inp.value = "";
          inp.focus();
          _renderQvRadioChips(cfg);
        })
      );
      if (showOther) inp.classList.remove("hidden");
    }
  }

  function _renderQvBusinessChips() {
    const box = document.getElementById("qvChipsBusinessActivity");
    const ta = document.getElementById("qvBusinessActivity");
    if (!box || !ta) return;
    const curText = String(ta.value || "");
    const curLow = curText.toLowerCase();
    box.innerHTML = "";
    QV_BUSINESS_CHIPS.forEach((chip) => {
      const active = curLow.includes(chip.toLowerCase());
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = active ? `✓ ${chip}` : `+ ${chip}`;
      btn.className = "px-2 py-1 rounded-full font-mono text-[10px] font-bold cursor-pointer transition-all";
      btn.style.cssText = active
        ? "background:#047857;color:#ffffff;border:1px solid #065f46;"
        : "background:#f8fafc;color:#334155;border:1px solid #cbd5e1;";
      btn.addEventListener("click", () => {
        const parts = String(ta.value || "")
          .split(/\s*&\s*|\s*,\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
        const idx = parts.findIndex((p) => p.toLowerCase() === chip.toLowerCase());
        if (idx >= 0) {
          parts.splice(idx, 1);
        } else {
          parts.push(chip);
        }
        ta.value = parts.join(" & ");
        _renderQvBusinessChips();
        _triggerQvAutoSave();
      });
      box.appendChild(btn);
    });
  }

  function _triggerQvAutoSave() {
    try {
      if (typeof window.schedulePwaFormAutoSave === "function") {
        window.schedulePwaFormAutoSave();
      }
    } catch (_) {}
  }

  function collectQuotationVerificationData() {
    const g = (id) => {
      const el = document.getElementById(id);
      return el ? String(el.value || "").trim() : "";
    };
    const pName = g("qvPersonMetName");
    const pPhone = g("qvPersonMetPhone");
    const pRole = g("qvPersonMetRole");
    const personMetFormatted = [pName, pPhone, pRole].filter(Boolean).join(" - ");
    return {
      person_met_name: pName,
      person_met_phone: pPhone,
      person_met_role: pRole,
      person_met_formatted: personMetFormatted,
      firm_type: g("qvFirmType"),
      firm_name: g("qvFirmName"),
      premises_address: g("qvPremisesAddress"),
      business_years: g("qvBusinessYears"),
      business_activity: g("qvBusinessActivity"),
      property_ownership: g("qvPropertyOwnership"),
      property_owner_name: g("qvPropertyOwnerName"),
      labour_staff: g("qvLabourStaff"),
      buyer_firm_name: g("qvBuyerFirmName"),
      quotation_date: g("qvQuotationDate"),
      principal_supplier: g("qvPrincipalSupplier"),
      bank_name_branch: g("qvBankNameBranch"),
      bank_account_no: g("qvBankAccountNo"),
      bank_account_type: g("qvBankAccountType") || "Current A/c.",
      bank_ifsc: g("qvBankIfsc").toUpperCase(),
    };
  }

  function _hydrateQuotationVerificationFields(qv, c, publicMeta) {
    const d = qv && typeof qv === "object" ? qv : {};
    const s = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val || "";
    };
    s("qvPersonMetName", d.person_met_name);
    s("qvPersonMetPhone", d.person_met_phone);
    s("qvPersonMetRole", d.person_met_role);
    s("qvFirmType", d.firm_type);
    s("qvFirmName", d.firm_name || (c && c.firm_name) || (c && c.applicant) || "");
    const fallbackAddr =
      d.premises_address ||
      (publicMeta && (publicMeta.office_address || publicMeta.target_address)) ||
      (c && (c.office_address || c.address)) ||
      "";
    s("qvPremisesAddress", fallbackAddr);
    s("qvBusinessYears", d.business_years);
    s("qvBusinessActivity", d.business_activity);
    s("qvPropertyOwnership", d.property_ownership);
    s("qvPropertyOwnerName", d.property_owner_name);
    s("qvLabourStaff", d.labour_staff);
    s("qvBuyerFirmName", d.buyer_firm_name);
    s("qvQuotationDate", d.quotation_date);
    s("qvPrincipalSupplier", d.principal_supplier);
    s("qvBankNameBranch", d.bank_name_branch);
    s("qvBankAccountNo", d.bank_account_no);
    s("qvBankAccountType", d.bank_account_type || "Current A/c.");
    s("qvBankIfsc", d.bank_ifsc);

    QV_RADIO_CONFIGS.forEach(_renderQvRadioChips);
    _renderQvBusinessChips();
  }

  function _bindQvListenersOnce() {
    if (_qvListenersBound) return;
    _qvListenersBound = true;
    [
      "qvPersonMetName", "qvPersonMetPhone", "qvPersonMetRole", "qvFirmType", "qvFirmName",
      "qvPremisesAddress", "qvBusinessYears", "qvBusinessActivity", "qvPropertyOwnership",
      "qvPropertyOwnerName", "qvLabourStaff", "qvBuyerFirmName", "qvQuotationDate",
      "qvPrincipalSupplier", "qvBankNameBranch", "qvBankAccountNo", "qvBankAccountType", "qvBankIfsc",
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("input", () => {
        if (id === "qvBusinessActivity") _renderQvBusinessChips();
        const cfg = QV_RADIO_CONFIGS.find((x) => x.inputId === id);
        if (cfg) _renderQvRadioChips(cfg);
        _triggerQvAutoSave();
      });
      el.addEventListener("change", _triggerQvAutoSave);
    });
    const togBtn = document.getElementById("qvToggleStdOfficeBtn");
    if (togBtn) {
      togBtn.addEventListener("click", () => {
        _qvStdOfficeExpanded = !_qvStdOfficeExpanded;
        const stdWrap = document.getElementById("officeFieldsWrap");
        if (stdWrap) stdWrap.classList.toggle("hidden", !_qvStdOfficeExpanded);
        const lbl = document.getElementById("qvToggleStdOfficeLabel");
        if (lbl) {
          lbl.textContent = _qvStdOfficeExpanded
            ? "Hide Extra Standard Office Fields ▴"
            : "Show Extra Standard Office Fields (Landmark / Assets / Remarks) ▾";
        }
      });
    }
  }

  function syncQuotationVerificationUiForCase(c, publicMeta) {
    _bindQvListenersOnce();
    const sec = document.getElementById("quotationVerificationSection");
    const resCard = document.getElementById("pwaResidenceModuleCard");
    const notice = document.getElementById("qvNoHomeVisitNotice");
    const tabRes = document.getElementById("pwaTabResidence");
    const tabOff = document.getElementById("pwaTabOffice");
    const stdWrap = document.getElementById("officeFieldsWrap");
    if (!sec) return;

    const isQv = _isQuotationVerificationCase(c, publicMeta);
    const isBtu = _isBuilderTieUpCase(c, publicMeta);
    if (!isQv) {
      sec.classList.add("hidden");
      if (notice) notice.classList.add("hidden");
      if (!isBtu) {
        if (resCard) resCard.classList.remove("hidden");
        if (tabRes) tabRes.classList.remove("hidden");
        if (tabOff) {
          const sp = tabOff.querySelector("span:last-child");
          if (sp && sp.textContent.includes("Supplier / Factory")) {
            sp.textContent = "Office Evidence (ઓફીસ / શાળા - 4)";
          }
        }
      }
      _qvHydratedCaseKey = null;
      _qvHydratedFromServer = false;
      return;
    }

    // Quotation Verification active: NO Home Visit! Hide Module 2 + Residence Photo Tab, switch to Supplier/Factory Visit Photos!
    sec.classList.remove("hidden");
    if (notice) notice.classList.remove("hidden");
    if (resCard) resCard.classList.add("hidden");
    if (tabRes) tabRes.classList.add("hidden");
    if (tabOff) {
      tabOff.classList.remove("hidden");
      const sp = tabOff.querySelector("span:last-child");
      if (sp) sp.textContent = "Supplier / Factory Visit Photos (4)";
    }
    if (typeof currentPwaFolder !== "undefined" && currentPwaFolder === "residence" && typeof window.switchPwaPhotoFolder === "function") {
      window.switchPwaPhotoFolder("office");
    }

    const caseKey = c ? String(c.id || c.case_no || "") : "";
    const isNewCase = caseKey !== _qvHydratedCaseKey;
    const serverQv = publicMeta && publicMeta.quotation_verification ? publicMeta.quotation_verification : null;

    if (isNewCase) {
      _qvHydratedCaseKey = caseKey;
      _qvHydratedFromServer = Boolean(publicMeta);
      _qvStdOfficeExpanded = false;
      let localQv = null;
      if (c && typeof window.loadPwaFormDraftLocally === "function") {
        try {
          const ld = window.loadPwaFormDraftLocally(c.id, c.case_no);
          if (ld && ld.quotation_verification && _hasAnyQuotationVerificationAnswer(ld.quotation_verification)) {
            localQv = ld.quotation_verification;
          }
        } catch (_) {}
      }
      _hydrateQuotationVerificationFields(localQv || serverQv || {}, c, publicMeta);
      const lbl = document.getElementById("qvToggleStdOfficeLabel");
      if (lbl) lbl.textContent = "Show Extra Standard Office Fields (Landmark / Assets / Remarks) ▾";
    } else if (publicMeta && !_qvHydratedFromServer) {
      _qvHydratedFromServer = true;
      if (!_hasAnyQuotationVerificationAnswer(collectQuotationVerificationData()) && serverQv) {
        _hydrateQuotationVerificationFields(serverQv, c, publicMeta);
      }
    }

    if (stdWrap) stdWrap.classList.toggle("hidden", !_qvStdOfficeExpanded);
    const fOcc = document.getElementById("formOccupation");
    if (fOcc && (fOcc.value === "Job" || !fOcc.value)) {
      fOcc.value = "Business";
    }
  }

  function _syncAllChips() {
    registerExtraApplicantOfficeFolders();
    syncAllPwaPropertyObservationChips();
    syncAllOfficeAssetChips();
    syncCaEnteredOccupationInPwa();
    syncCaEnteredIncomeInPwa();
    syncCoResAddressInputInPwa();
  }

  window.syncAllPwaPropertyObservationChips = _syncAllChips;
  window.syncAllOfficeAssetChips = syncAllOfficeAssetChips;

  function boot() {
    registerExtraApplicantOfficeFolders();
    installExtraOfficePhotoRestoreHook();
    bindListeners();
    installNativeCameraFallbackFix();
    installAddressAmendmentSync();
    injectOuterGalleryButtons();
    checkAndShowCameraPermissionBanner();
    _syncAllChips();
    // Re-sync once after initial async case load settles
    setTimeout(() => {
      registerExtraApplicantOfficeFolders();
      installExtraOfficePhotoRestoreHook();
      installAddressAmendmentSync();
      injectOuterGalleryButtons();
      _syncAllChips();
    }, 500);
    setTimeout(() => {
      registerExtraApplicantOfficeFolders();
      installExtraOfficePhotoRestoreHook();
      installAddressAmendmentSync();
      injectOuterGalleryButtons();
      _syncAllChips();
    }, 1500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
