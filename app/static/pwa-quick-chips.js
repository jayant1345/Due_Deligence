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

  window.syncAllPwaPropertyObservationChips = syncAllPwaPropertyObservationChips;

  function boot() {
    bindListeners();
    installNativeCameraFallbackFix();
    syncAllPwaPropertyObservationChips();
    // Re-sync once after initial async case load settles
    setTimeout(syncAllPwaPropertyObservationChips, 500);
    setTimeout(syncAllPwaPropertyObservationChips, 1500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
