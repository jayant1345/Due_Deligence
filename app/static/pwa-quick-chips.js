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
  }

  function _syncAllChips() {
    syncAllPwaPropertyObservationChips();
    syncAllOfficeAssetChips();
    syncCaEnteredOccupationInPwa();
  }

  window.syncAllPwaPropertyObservationChips = _syncAllChips;
  window.syncAllOfficeAssetChips = syncAllOfficeAssetChips;

  function boot() {
    bindListeners();
    installNativeCameraFallbackFix();
    injectOuterGalleryButtons();
    checkAndShowCameraPermissionBanner();
    _syncAllChips();
    // Re-sync once after initial async case load settles
    setTimeout(() => {
      injectOuterGalleryButtons();
      _syncAllChips();
    }, 500);
    setTimeout(() => {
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
