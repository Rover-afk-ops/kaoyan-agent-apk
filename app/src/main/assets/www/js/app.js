/**
 * 考研工作台 · BYOK On-Device Agent Frontend Controller
 * Standard ES Module — zero build step, offline-first, Android WebView + Desktop Browser compatible.
 */

import { todayStr, daysBetween } from "./fsrs.js";
import {
  PROVIDER_PRESETS,
  getPresetById,
  normalizeBaseUrl,
  createProfileFromPreset,
  detectModelCapabilities,
} from "./providers.js";
import {
  getManagedSkills,
  getShortcutsForSubject,
  getTrackInfo,
} from "./skills.js";
import {
  createVaultStorage,
  createDefaultSettings,
  exportObsidianMarkdown,
  exportJsonBackup,
  importJsonBackup,
  exportDiagnosticLog,
} from "./storage.js";
import { fetchModelList, testConnection } from "./api-client.js";
import { runAgentTurn } from "./agent-loop.js";

// ── Native Bridge Helpers ──────────────────────────────────────────────────

function getNativeBridge() {
  return window.KaoyanByokNative && typeof window.KaoyanByokNative === "object"
    ? window.KaoyanByokNative
    : null;
}

function syncNativeStreamingState(active, statusText = "") {
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.setStreamingState === "function") {
    try {
      bridge.setStreamingState(Boolean(active), String(statusText || ""));
    } catch {}
  }
}

function saveTextFile(filename, mimeType, content) {
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.saveTextFile === "function") {
    try {
      const raw = bridge.saveTextFile(String(filename), String(mimeType), String(content));
      const res = JSON.parse(raw || "{}");
      if (res.ok) {
        showToast(`已保存：${res.path || filename}`);
        return true;
      }
      showToast(`保存失败：${res.error || "未知错误"}`);
      return false;
    } catch (err) {
      showToast(`原生保存失败：${err?.message || err}`);
      return false;
    }
  }
  // Desktop browser fallback
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast(`已导出：${filename}`);
  return true;
}

function saveDataUrlImage(dataUrl, filename) {
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.saveDataUrlImage === "function") {
    try {
      const raw = bridge.saveDataUrlImage(String(dataUrl), String(filename));
      const res = JSON.parse(raw || "{}");
      if (res.ok) {
        showToast(`图片已保存：${res.path || filename}`);
        return true;
      }
      showToast(`保存图片失败：${res.error || "未知错误"}`);
      return false;
    } catch (err) {
      showToast(`原生保存图片失败：${err?.message || err}`);
      return false;
    }
  }
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast(`已下载图片：${filename}`);
  return true;
}

// ── Inline SVG Icon Set ────────────────────────────────────────────────────

const SVG_ICONS = {
  calendar: `<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>`,
  "check-doc": `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><polyline points="9 15 11 17 15 13"/>`,
  refresh: `<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>`,
  bulb: `<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2z"/>`,
  target: `<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>`,
  search: `<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>`,
  pen: `<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4z"/>`,
  math: `<path d="M4 3v17h17"/><path d="M7 17c4.5 0 3.5-10 10-10"/><circle cx="17" cy="7" r="1.8" fill="currentColor" stroke="none"/>`,
  english: `<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>`,
  file: `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>`,
  image: `<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>`,
  lock: `<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>`,
  copy: `<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`,
  check: `<polyline points="20 6 9 17 4 12"/>`,
  x: `<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>`,
  sparkles: `<path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8Z"/>`,
  shield: `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>`,
  printer: `<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>`,
  maximize: `<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>`,
  download: `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>`,
  code: `<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>`,
  crop: `<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>`,
};

function svgIcon(name, size = 15, extraClass = "") {
  const body = SVG_ICONS[name] || SVG_ICONS.sparkles;
  const cls = extraClass ? ` class="${extraClass}"` : "";
  return `<svg${cls} viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

const PENROSE_SVG = `<svg viewBox="0 0 64 64" width="18" height="18" aria-hidden="true"><g transform="translate(32 36.7)"><path d="M0 -4.73 L-8.2 9.47 L24.6 9.47 L20.5 16.57 L-20.5 16.57 L-8.2 -4.73 Z" fill="currentColor" opacity="0.34" transform="rotate(240)"/><path d="M0 -4.73 L-8.2 9.47 L24.6 9.47 L20.5 16.57 L-20.5 16.57 L-8.2 -4.73 Z" fill="currentColor" opacity="0.64" transform="rotate(120)"/><path d="M0 -4.73 L-8.2 9.47 L24.6 9.47 L20.5 16.57 L-20.5 16.57 L-8.2 -4.73 Z" fill="currentColor" opacity="0.98"/></g></svg>`;

// ── App State & Vault Instance ─────────────────────────────────────────────

const storage = createVaultStorage();

const EFFORT_LEVELS = [
  { key: "off", label: "关" },
  { key: "low", label: "低" },
  { key: "medium", label: "中" },
  { key: "high", label: "高" },
];

const THEME_COLORS = {
  light: "#EEF1F2",
  dark: "#121B1F",
  paper: "#F6F1E7",
};

const MEMORY_CAT_LABELS = {
  weakness: "薄弱红线",
  habit: "学习偏好",
  progress: "备考进度",
  general: "通用",
};

const state = {
  settings: createDefaultSettings(),
  hydrated: false,
  userMutatedTheme: false,
  skillsOverride: {},
  threads: [],
  mistakes: [],
  memories: [],
  activeThreadId: null,
  activeMessages: [],
  subject: "math",
  sidebarTab: "threads", // "threads" | "mistakes" | "vault"
  threadFilter: "all",
  threadQuery: "",
  mistakeFilter: "all", // "all" | "due" | "red" | "yellow" | "green"
  mode: "readonly", // "readonly" | "write"
  writePolicy: "none", // "none" | "once" | "timed"
  writeTimer: null,
  streaming: false,
  abortController: null,
  pendingApprovals: [],
  autoFollow: true,
  pendingAttachments: [], // [{ id, name, kind: "image"|"pdf"|"text", mimeType, sizeBytes, dataUrl?, base64?, textContent?, file? }]
  slashOpen: false,
  slashActiveIdx: 0,
  slashFiltered: [],
  slashSource: "button",
  slashTokenStart: 0,
  slashTokenEnd: 0,
  editingProfileId: null,
  editingSkillId: null,
  firstLaunchDismissed: false,
  lightboxPayload: null, // { title, imgSrc?, svgEl?, filename }
};

// ── DOM References ─────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);

const elMetaThemeColor = $("meta-theme-color");
const elMainPane = $("main-pane");
const elSidebar = $("sidebar");
const elBackdrop = $("drawer-backdrop");
const elTopbarTitle = $("topbar-title");
const elSubjectSwitch = $("subject-switch");
const elThemePopover = $("theme-popover");
const elBtnThemeTrigger = $("btn-theme-trigger");
const elTurnBadge = $("turn-badge");
const elBtnCompact = $("btn-compact");
const elSyncBanner = $("sync-banner");
const elMessages = $("messages");
const elWelcomeTitle = $("welcome-title");
const elWelcomeDesc = $("welcome-desc");
const elFirstLaunchBanner = $("first-launch-banner");
const elEmptyShortcuts = $("empty-shortcuts");
const elDockShortcuts = $("dock-shortcuts");
const elSlashMenu = $("slash-menu");
const elBtnScrollBottom = $("btn-scroll-bottom");
const elAttachmentBar = $("attachment-bar");
const elAttachmentItems = $("attachment-items");
const elBtnImgQuality = $("btn-img-quality");
const elPrompt = $("prompt-input");
const elBtnSend = $("btn-send");
const elBtnStop = $("btn-stop");
const elBtnMode = $("btn-mode");
const elEngineDot = $("engine-dot");
const elModelTriggerLabel = $("model-trigger-label");
const elToast = $("toast");

// Sidebar controls
const elSidebarDueBadge = $("sidebar-due-badge");
const elThreadSearch = $("thread-search");
const elThreadList = $("thread-list");
const elMistakeDueCount = $("mistake-due-count");
const elMistakeRedCount = $("mistake-red-count");
const elMistakeTotalCount = $("mistake-total-count");
const elMistakeBar = $("mistake-bar");
const elMistakeList = $("mistake-list");
const elMemoryCountPill = $("memory-count-pill");
const elMemoryAddForm = $("memory-add-form");
const elMemoryCatSelect = $("memory-cat-select");
const elMemoryAddInput = $("memory-add-input");
const elMemoryList = $("memory-list");
const elSkillsList = $("skills-list");
const elApiStatusDot = $("api-status-dot");
const elApiStatusLabel = $("api-status-label");
const elAppVersionLabel = $("app-version-label");

// Modals
const elWriteModal = $("write-mode-modal");
const elAttachModal = $("attach-modal");
const elApiModal = $("api-modal");
const elSkillModal = $("skill-modal");
const elCropModal = $("crop-modal");
const elLightboxModal = $("lightbox-modal");

// API Modal fields
const elProfilePills = $("profile-pills");
const elPresetChips = $("preset-chips");
const elPresetDocHint = $("preset-doc-hint");
const elApiProfileName = $("api-profile-name");
const elApiProtocol = $("api-protocol");
const elApiBaseUrl = $("api-base-url");
const elApiKeyInput = $("api-key-input");
const elBtnToggleKeyVis = $("btn-toggle-key-vis");
const elApiModelInput = $("api-model-input");
const elApiModelSelect = $("api-model-select");
const elApiModelCaps = $("api-model-caps");
const elApiTestStatus = $("api-test-status");
const elEffortSliderWrap = $("effort-slider-wrap");
const elEffortRange = $("effort-range");
const elEffortValueLabel = $("effort-value-label");
const elEffortTicks = $("effort-ticks");
const elChkAgentMode = $("chk-agent-mode");

// Skill Modal fields
const elSkillModalName = $("skill-modal-name");
const elSkillModalBadge = $("skill-modal-badge");
const elSkillModalDesc = $("skill-modal-desc");
const elSkillEditorTextarea = $("skill-editor-textarea");

// Lightbox fields
const elLightboxTitle = $("lightbox-title");
const elLightboxStage = $("lightbox-stage");

// ── Utility Helpers ────────────────────────────────────────────────────────

let toastTimer = null;

function showToast(msg, durationMs = 2800) {
  if (!elToast) return;
  elToast.textContent = String(msg || "");
  elToast.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add("hidden"), durationMs);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

async function copyTextToClipboard(text) {
  const val = String(text || "");
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(val);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = val;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function getActiveProfile() {
  if (!state.settings || !Array.isArray(state.settings.apiProfiles)) return null;
  return (
    state.settings.apiProfiles.find((p) => p.id === state.settings.activeProfileId) ||
    state.settings.apiProfiles[0] ||
    null
  );
}

function getActiveTracks() {
  return {
    mathTrack: state.settings?.mathTrack || "math123",
    englishTrack: state.settings?.englishTrack || "en1",
  };
}

// ── Theme System ───────────────────────────────────────────────────────────

const themeMql = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function resolveEffectiveTheme(pref) {
  if (pref === "system") {
    return themeMql && themeMql.matches ? "dark" : "light";
  }
  return THEME_COLORS[pref] ? pref : "light";
}

function applyTheme(pref, persist = true) {
  const valid = ["system", "light", "dark", "paper"].includes(pref) ? pref : "light";
  const effective = resolveEffectiveTheme(valid);
  document.documentElement.setAttribute("data-theme", effective);
  if (elMetaThemeColor) {
    elMetaThemeColor.setAttribute("content", THEME_COLORS[effective] || THEME_COLORS.light);
  }
  document.querySelectorAll("[data-theme-pref]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themePref === valid);
  });
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.setTheme === "function") {
    try {
      bridge.setTheme(effective);
    } catch {}
  }
  if (persist) {
    if (!state.hydrated) state.userMutatedTheme = true;
    try {
      localStorage.setItem("kaoyan_byok_theme_pref", valid);
    } catch {}
    if (state.settings) {
      state.settings.themePref = valid;
      storage.saveSettings(state.settings).catch(() => {});
    }
  }
}

if (themeMql) {
  const onChange = () => {
    if ((state.settings?.themePref || localStorage.getItem("kaoyan_byok_theme_pref")) === "system") {
      applyTheme("system", false);
    }
  };
  if (typeof themeMql.addEventListener === "function") themeMql.addEventListener("change", onChange);
}

// ── 4-Stage Anti-Conflict Markdown + KaTeX + SVG/Mermaid + Callouts ────────

let mermaidLoadPromise = null;
let mermaidSeq = 0;

function ensureMermaidLoaded() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (mermaidLoadPromise) return mermaidLoadPromise;
  mermaidLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "./vendor/mermaid.min.js";
    s.async = true;
    s.onload = () => (window.mermaid ? resolve(window.mermaid) : reject(new Error("mermaid missing")));
    s.onerror = () => {
      mermaidLoadPromise = null;
      reject(new Error("Failed to load mermaid"));
    };
    document.head.appendChild(s);
  });
  return mermaidLoadPromise;
}

async function hydrateDiagrams(containerEl) {
  if (!containerEl) return;
  const hosts = Array.from(containerEl.querySelectorAll(".mermaid-host[data-mermaid]:not([data-rendered])"));
  if (!hosts.length) return;
  try {
    const mermaid = await ensureMermaidLoaded();
    const effective = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "default";
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: effective, fontFamily: "var(--font-ui)" });
    for (const host of hosts) {
      const src = host.getAttribute("data-mermaid") || "";
      if (!src.trim()) continue;
      host.setAttribute("data-rendered", "pending");
      const id = `byok_mmd_${++mermaidSeq}`;
      try {
        const out = await mermaid.render(id, src);
        host.innerHTML = out.svg || "";
        host.setAttribute("data-rendered", "ok");
      } catch {
        host.setAttribute("data-rendered", "err");
        host.innerHTML = `<div class="diagram-fallback">流程图解析失败，点击右上角「源码」查看原始内容</div>`;
      }
    }
  } catch {
    for (const host of hosts) {
      host.innerHTML = `<div class="diagram-fallback">流程图渲染组件加载失败</div>`;
    }
  }
}

function sanitizeInlineSvg(rawSvg) {
  let clean = rawSvg;
  if (window.DOMPurify) {
    clean = window.DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject", "iframe"],
      FORBID_ATTR: ["onload", "onerror", "onclick", "onmouseover", "onfocus"],
    });
  }
  const tmp = document.createElement("div");
  tmp.innerHTML = clean;
  const svgEl = tmp.querySelector("svg");
  if (!svgEl) return null;
  if (!svgEl.getAttribute("viewBox")) {
    const w = parseFloat(svgEl.getAttribute("width") || "640") || 640;
    const h = parseFloat(svgEl.getAttribute("height") || "380") || 380;
    svgEl.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }
  svgEl.removeAttribute("width");
  svgEl.removeAttribute("height");
  svgEl.style.width = "100%";
  svgEl.style.height = "auto";
  return svgEl.outerHTML;
}

function renderRichText(rawMarkdown) {
  const src = String(rawMarkdown || "");
  const fencedCodes = [];
  const inlineCodes = [];
  const mathBlocks = [];

  let text = src.replace(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = fencedCodes.length;
    fencedCodes.push({ lang: (lang || "").trim(), code });
    return `\nKAOYANCODE${idx}END\n`;
  });

  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(code);
    return `KAOYANINLINE${idx}END`;
  });

  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
    const idx = mathBlocks.length;
    mathBlocks.push({ expr: expr.trim(), displayMode: true });
    return `\nKAOYANMATH${idx}END\n`;
  });

  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => {
    const idx = mathBlocks.length;
    mathBlocks.push({ expr: expr.trim(), displayMode: true });
    return `\nKAOYANMATH${idx}END\n`;
  });

  text = text.replace(/\\\((.+?)\\\)/g, (_, expr) => {
    const idx = mathBlocks.length;
    mathBlocks.push({ expr: expr.trim(), displayMode: false });
    return `KAOYANMATH${idx}END`;
  });

  text = text.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)(?<!\\)\$/g, (_, expr) => {
    const idx = mathBlocks.length;
    mathBlocks.push({ expr: expr.trim(), displayMode: false });
    return `KAOYANMATH${idx}END`;
  });

  const markedFn = window.marked && (window.marked.parse || window.marked);
  let html = typeof markedFn === "function" ? markedFn(text, { breaks: true, gfm: true }) : escapeHtml(text);
  if (window.DOMPurify) {
    html = window.DOMPurify.sanitize(html);
  }

  html = html.replace(/KAOYANMATH(\d+)END/g, (_, idxStr) => {
    const item = mathBlocks[Number(idxStr)];
    if (!item) return "";
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(item.expr, {
          displayMode: item.displayMode,
          throwOnError: false,
          trust: false,
        });
      } catch {
        return `<code>${escapeHtml(item.expr)}</code>`;
      }
    }
    return `<code>${escapeHtml(item.expr)}</code>`;
  });

  html = html.replace(/KAOYANCODE(\d+)END/g, (_, idxStr) => {
    const item = fencedCodes[Number(idxStr)];
    if (!item) return "";
    const langLow = (item.lang || "").toLowerCase();

    if (langLow === "svg") {
      const safeSvg = sanitizeInlineSvg(item.code);
      if (safeSvg) {
        return `<div class="diagram-card diagram-svg">
          <div class="diagram-header">
            <span class="diagram-badge">示意图</span>
            <div class="diagram-actions">
              <button type="button" class="btn-diagram-zoom">${svgIcon("maximize", 13)}<span>放大</span></button>
              <button type="button" class="btn-diagram-source">${svgIcon("code", 13)}<span>源码</span></button>
            </div>
          </div>
          <div class="diagram-canvas">${safeSvg}</div>
          <pre class="diagram-source hidden"><code>${escapeHtml(item.code)}</code></pre>
        </div>`;
      }
    }

    if (langLow === "mermaid") {
      return `<div class="diagram-card diagram-mermaid">
        <div class="diagram-header">
          <span class="diagram-badge">流程图</span>
          <div class="diagram-actions">
            <button type="button" class="btn-diagram-zoom">${svgIcon("maximize", 13)}<span>放大</span></button>
            <button type="button" class="btn-diagram-source">${svgIcon("code", 13)}<span>源码</span></button>
          </div>
        </div>
        <div class="diagram-canvas"><div class="mermaid-host" data-mermaid="${escapeHtml(item.code)}">正在渲染流程图…</div></div>
        <pre class="diagram-source hidden"><code>${escapeHtml(item.code)}</code></pre>
      </div>`;
    }

    const defaultWrap = !langLow || ["text", "txt", "plaintext", "markdown", "md"].includes(langLow);
    const wrapCls = defaultWrap ? " is-wrapped" : "";
    return `<div class="code-block${wrapCls}">
      <div class="code-block-header">
        <span class="code-lang">${escapeHtml(item.lang || "text")}</span>
        <div class="code-block-actions">
          <button type="button" class="btn-code-wrap">${defaultWrap ? "不换行" : "自动换行"}</button>
          <button type="button" class="btn-code-copy">${svgIcon("copy", 12)}<span>复制</span></button>
        </div>
      </div>
      <pre><code>${escapeHtml(item.code)}</code></pre>
    </div>`;
  });

  html = html.replace(/KAOYANINLINE(\d+)END/g, (_, idxStr) => {
    const code = inlineCodes[Number(idxStr)];
    return code === undefined ? "" : `<code>${escapeHtml(code)}</code>`;
  });

  // Transform Obsidian Callouts
  const container = document.createElement("div");
  container.innerHTML = html;
  container.querySelectorAll("blockquote").forEach((bq) => {
    const firstP = bq.querySelector("p");
    if (!firstP) return;
    const m = firstP.innerHTML
      .trim()
      .match(/^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]*([^\n<]*))?(?:<br\s*\/?>\s*([\s\S]*))?$/i);
    if (!m) return;
    const details = document.createElement("details");
    details.className = `callout callout-${m[1].toLowerCase()}`;
    if (m[2] !== "-") details.open = true;
    const summary = document.createElement("summary");
    summary.textContent = (m[3] || m[1].toUpperCase()).trim();
    details.appendChild(summary);
    const body = document.createElement("div");
    body.className = "callout-body";
    if (m[4] && m[4].trim()) {
      const p = document.createElement("p");
      p.innerHTML = m[4].trim();
      body.appendChild(p);
    }
    let sib = firstP.nextSibling;
    while (sib) {
      const next = sib.nextSibling;
      body.appendChild(sib);
      sib = next;
    }
    details.appendChild(body);
    bq.replaceWith(details);
  });

  return container.innerHTML;
}

function createThrottledRenderer(bodyEl, getMarkdown) {
  let timer = null;
  let rafId = null;

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    bodyEl.innerHTML = renderRichText(getMarkdown());
    hydrateDiagrams(bodyEl);
    scrollToBottom();
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        bodyEl.innerHTML = renderRichText(getMarkdown());
        scrollToBottom();
      });
    }, 80);
  }

  return { schedule, flush };
}

// ── SVG -> High-DPI PNG Export (resolving CSS variables) ───────────────────

async function svgElementToPngDataUrl(svgEl) {
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--wall-top").trim() || "#ffffff";
  const varMap = {
    "--ink": cs.getPropertyValue("--ink").trim() || "#16202a",
    "--ink-2": cs.getPropertyValue("--ink-2").trim() || "#44525f",
    "--ink-3": cs.getPropertyValue("--ink-3").trim() || "#5a6875",
    "--line": cs.getPropertyValue("--line").trim() || "rgba(22,32,42,0.12)",
    "--accent": cs.getPropertyValue("--accent").trim() || "#0f7b6c",
    "--danger": cs.getPropertyValue("--danger").trim() || "#bf342a",
    "--glass-clear": cs.getPropertyValue("--glass-clear").trim() || "rgba(255,255,255,0.4)",
    "--wall-top": bg,
  };

  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const vb = (clone.getAttribute("viewBox") || "0 0 640 380").split(/\s+/).map(Number);
  const w = vb[2] || 640;
  const h = vb[3] || 380;
  clone.setAttribute("width", String(w * 2));
  clone.setAttribute("height", String(h * 2));

  let xml = new XMLSerializer().serializeToString(clone);
  xml = xml.replace(/var\((--[a-zA-Z0-9-]+)(?:\s*,\s*([^)]+))?\)/g, (_, name, fallback) => {
    return varMap[name] || (fallback ? fallback.trim() : "#16202a");
  });

  const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("SVG rasterize failed"));
      im.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── Responsive Drawer & Back-Button Stack ──────────────────────────────────

function isMobileViewport() {
  return window.innerWidth < 840;
}

function openDrawer() {
  if (!elSidebar) return;
  elSidebar.classList.add("open");
  if (elBackdrop && isMobileViewport()) elBackdrop.classList.remove("hidden");
}

function closeDrawer() {
  if (elSidebar) elSidebar.classList.remove("open");
  if (elBackdrop) elBackdrop.classList.add("hidden");
}

function toggleSidebar() {
  if (isMobileViewport()) {
    if (elSidebar.classList.contains("open")) closeDrawer();
    else openDrawer();
    return;
  }
  document.body.classList.toggle("sidebar-collapsed");
}

function closeThemePopover() {
  if (!elThemePopover) return;
  elThemePopover.classList.add("hidden");
  elBtnThemeTrigger?.setAttribute("aria-expanded", "false");
}

function openLightbox({ title = "预览", imgSrc = null, svgEl = null, filename = "kaoyan_plot.png" } = {}) {
  state.lightboxPayload = { title, imgSrc, svgEl, filename };
  elLightboxTitle.textContent = title || "预览";
  elLightboxStage.innerHTML = "";
  if (imgSrc) {
    const img = document.createElement("img");
    img.src = imgSrc;
    img.alt = title;
    img.className = "lightbox-img";
    elLightboxStage.appendChild(img);
  } else if (svgEl) {
    const wrap = document.createElement("div");
    wrap.className = "lightbox-svg-wrap";
    const clone = svgEl.cloneNode(true);
    clone.removeAttribute("width");
    clone.removeAttribute("height");
    clone.style.width = "100%";
    clone.style.height = "auto";
    wrap.appendChild(clone);
    elLightboxStage.appendChild(wrap);
  }
  elLightboxModal.classList.remove("hidden");
}

function closeLightbox() {
  elLightboxModal.classList.add("hidden");
  elLightboxStage.innerHTML = "";
  state.lightboxPayload = null;
}

// Android Hardware Back Button Contract
window.__kaoyanHandleBack = () => {
  if (elLightboxModal && !elLightboxModal.classList.contains("hidden")) {
    closeLightbox();
    return true;
  }
  if (elCropModal && !elCropModal.classList.contains("hidden")) {
    closeCropModal();
    return true;
  }
  if (elSkillModal && !elSkillModal.classList.contains("hidden")) {
    closeSkillModal();
    return true;
  }
  if (elApiModal && !elApiModal.classList.contains("hidden")) {
    closeApiModal();
    return true;
  }
  if (elAttachModal && !elAttachModal.classList.contains("hidden")) {
    closeAttachModal();
    return true;
  }
  if (elWriteModal && !elWriteModal.classList.contains("hidden")) {
    elWriteModal.classList.add("hidden");
    return true;
  }
  if (elThemePopover && !elThemePopover.classList.contains("hidden")) {
    closeThemePopover();
    return true;
  }
  if (state.slashOpen) {
    closeSlashMenu();
    return true;
  }
  if (isMobileViewport() && elSidebar && elSidebar.classList.contains("open")) {
    closeDrawer();
    return true;
  }
  return false;
};

// ── Topbar / Chrome / Welcome Sync ─────────────────────────────────────────

function setTopbarTitle(text) {
  const clean = String(text || "").trim() || "考研工作台";
  if (elTopbarTitle) elTopbarTitle.textContent = clean;
  document.title = clean === "考研工作台" ? "考研工作台 · BYOK 智能体" : `${clean} · 考研工作台`;
}

function setConversationEmpty(isEmpty) {
  elMainPane.classList.toggle("is-empty", Boolean(isEmpty));
  elBtnCompact?.classList.toggle("chat-only-hidden", Boolean(isEmpty));
  elTurnBadge?.classList.toggle("chat-only-hidden", Boolean(isEmpty));
}

function updateTurnBadge() {
  const thr = state.threads.find((t) => t.id === state.activeThreadId);
  const startIdx = thr ? Number(thr.contextStartIndex || 0) : 0;
  const activeCount = Math.max(0, state.activeMessages.length - startIdx);
  const turns = Math.ceil(activeCount / 2);
  if (elTurnBadge) elTurnBadge.textContent = `${turns} 轮`;
}

function syncApiStatusChrome() {
  const prof = getActiveProfile();
  const hasKey = Boolean(prof && prof.apiKey && prof.apiKey.trim());
  const effObj = EFFORT_LEVELS.find((e) => e.key === state.settings?.effort) || EFFORT_LEVELS[2];

  if (elEngineDot) {
    elEngineDot.className = `engine-dot${hasKey ? "" : " unconfigured"}`;
  }
  if (elModelTriggerLabel) {
    if (!hasKey) {
      elModelTriggerLabel.textContent = "配置 API Key";
    } else {
      const shortModel = String(prof.model || "未设模型").split("/").pop();
      const modeTag = state.settings?.agentMode === "agent" ? "" : " · 直聊";
      elModelTriggerLabel.textContent = `${shortModel} · ${effObj.label}${modeTag}`;
    }
  }
  if (elApiStatusDot) {
    elApiStatusDot.classList.toggle("offline", !hasKey);
  }
  if (elApiStatusLabel) {
    elApiStatusLabel.textContent = hasKey ? (prof.name || prof.model) : "未配置 API";
  }
  if (elFirstLaunchBanner) {
    elFirstLaunchBanner.classList.toggle("hidden", hasKey || state.firstLaunchDismissed);
  }
}

function applySubjectChrome(sub) {
  const normalized = sub === "english" ? "english" : "math";
  state.subject = normalized;
  $("sub-math").classList.toggle("active", normalized === "math");
  $("sub-english").classList.toggle("active", normalized === "english");
  elSubjectSwitch.dataset.active = normalized;

  const { mathTrack, englishTrack } = getTrackInfo(getActiveTracks());
  if (normalized === "english") {
    elWelcomeTitle.textContent = `今天精读哪篇${englishTrack.label}材料？`;
    elWelcomeDesc.textContent = "贴入长难句、阅读错题或拍照上传作文，我按真题标准拆解、润色并帮你沉淀错因。";
  } else {
    elWelcomeTitle.textContent = `今天想攻克哪道${mathTrack.shortLabel}题？`;
    elWelcomeDesc.textContent = `拍一张手写解答，本机智能体帮你验算、画图、逐行批改，并用 FSRS 调度到期重刷。`;
  }
  renderShortcuts();
}

function setMode(mode, policy = "none") {
  if (state.writeTimer) {
    clearTimeout(state.writeTimer);
    state.writeTimer = null;
  }
  state.mode = mode === "write" ? "write" : "readonly";
  state.writePolicy = state.mode === "write" ? (policy === "timed" ? "timed" : "once") : "none";
  elBtnMode.className = `mode-toggle ${state.mode}`;
  if (state.mode === "readonly") {
    elBtnMode.innerHTML = `${svgIcon("lock", 13)}<span>只读</span>`;
  } else if (state.writePolicy === "timed") {
    elBtnMode.innerHTML = `${svgIcon("clock", 13)}<span>归档(30m)</span>`;
    state.writeTimer = setTimeout(() => {
      setMode("readonly", "none");
      showToast("持续归档 30 分钟到期，已自动切回只读安全审批");
    }, 30 * 60 * 1000);
  } else {
    elBtnMode.innerHTML = `${svgIcon("pen", 13)}<span>单次归档</span>`;
  }
}

// ── Shortcuts & Slash Menu ─────────────────────────────────────────────────

function insertShortcutCommand(prefix, source = "pill") {
  const cmd = String(prefix || "").trim();
  if (!cmd) return;
  const normalized = cmd.endsWith("：") ? cmd : `${cmd} `;
  const val = elPrompt.value || "";

  if (source === "slash" && state.slashSource === "typing") {
    const start = Math.max(0, Math.min(val.length, state.slashTokenStart));
    const end = Math.max(start, Math.min(val.length, state.slashTokenEnd));
    elPrompt.value = `${val.slice(0, start)}${normalized}${val.slice(end).replace(/^\s+/, "")}`;
  } else {
    const leadingCmd = val.match(/^\s*\/[a-zA-Z0-9_-]+(?:\s+|$)/);
    if (leadingCmd) {
      elPrompt.value = `${normalized}${val.slice(leadingCmd[0].length)}`;
    } else {
      const body = val.replace(/^\s+/, "");
      elPrompt.value = body ? `${normalized}${body}` : normalized;
    }
  }
  closeSlashMenu();
  elPrompt.focus();
  autoResizeTextarea();
}

function renderShortcuts() {
  const items = getShortcutsForSubject(state.subject, getActiveTracks());
  elEmptyShortcuts.innerHTML = "";
  for (const item of items.slice(0, 4)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "empty-shortcut-pill glass";
    btn.innerHTML = `<span class="sc-icon">${svgIcon(item.icon, 18)}</span><span class="sc-text"><strong class="sc-title">${escapeHtml(item.label)}</strong><small class="sc-desc">${escapeHtml(item.desc)}</small></span>`;
    btn.addEventListener("click", () => insertShortcutCommand(item.prefix, "pill"));
    elEmptyShortcuts.appendChild(btn);
  }

  elDockShortcuts.innerHTML = "";
  for (const item of items) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "dock-chip glass";
    chip.innerHTML = `${svgIcon(item.icon, 14)}<span>${escapeHtml(item.label)}</span>`;
    chip.addEventListener("click", () => insertShortcutCommand(item.prefix, "pill"));
    elDockShortcuts.appendChild(chip);
  }
}

function renderSlashMenu() {
  elSlashMenu.innerHTML = "";
  const items = state.slashFiltered;
  if (!items.length) {
    elSlashMenu.innerHTML = `<div class="empty-hint-box">未匹配到快捷指令</div>`;
    return;
  }
  state.slashActiveIdx = ((state.slashActiveIdx % items.length) + items.length) % items.length;
  items.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `slash-item${idx === state.slashActiveIdx ? " active" : ""}`;
    btn.innerHTML = `
      <span class="slash-icon">${svgIcon(item.icon, 15)}</span>
      <span class="slash-main">
        <span class="slash-title-row">
          <span class="slash-label">${escapeHtml(item.label)}</span>
          <span class="slash-cmd">${escapeHtml(item.prefix.trim())}</span>
        </span>
        <span class="slash-desc">${escapeHtml(item.desc)}</span>
      </span>
    `;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => insertShortcutCommand(item.prefix, "slash"));
    elSlashMenu.appendChild(btn);
  });
}

function openSlashMenu(query = "", source = "button", tokenStart = 0, tokenEnd = 0) {
  const all = [
    ...getShortcutsForSubject("math", getActiveTracks()),
    ...getShortcutsForSubject("english", getActiveTracks()).filter((x) => x.prefix.startsWith("/en")),
  ];
  const q = String(query || "").trim().toLowerCase();
  state.slashFiltered = q
    ? all.filter((i) => i.prefix.toLowerCase().includes(q) || i.label.toLowerCase().includes(q))
    : getShortcutsForSubject(state.subject, getActiveTracks());
  state.slashOpen = true;
  state.slashActiveIdx = 0;
  state.slashSource = source;
  state.slashTokenStart = tokenStart;
  state.slashTokenEnd = tokenEnd;
  renderSlashMenu();
  elSlashMenu.classList.remove("hidden");
}

function closeSlashMenu() {
  state.slashOpen = false;
  elSlashMenu.classList.add("hidden");
}

function autoResizeTextarea() {
  elPrompt.style.height = "auto";
  elPrompt.style.height = `${Math.min(164, elPrompt.scrollHeight)}px`;
}

// ── Sidebar 3-Tab Rendering (Threads / Mistakes / Memories & Skills) ───────

function switchSidebarTab(tab) {
  state.sidebarTab = tab;
  document.querySelectorAll(".sidebar-tab").forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  $("panel-tab-threads").classList.toggle("hidden", tab !== "threads");
  $("panel-tab-mistakes").classList.toggle("hidden", tab !== "mistakes");
  $("panel-tab-vault").classList.toggle("hidden", tab !== "vault");
}

function getThreadTimeGroup(iso) {
  const ts = Date.parse(iso || "");
  if (Number.isNaN(ts)) return "更早";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return "今天";
  if (ts >= startToday - 7 * 86400000) return "近 7 天";
  return "更早";
}

function renderThreadList() {
  elThreadList.innerHTML = "";
  const q = state.threadQuery.trim().toLowerCase();
  const filtered = state.threads.filter((t) => {
    if (state.threadFilter !== "all" && t.subject !== state.threadFilter) return false;
    if (q && !String(t.title || "").toLowerCase().includes(q)) return false;
    return true;
  });

  if (!filtered.length) {
    elThreadList.innerHTML = `<div class="empty-hint-box">${state.threads.length ? "无匹配会话" : "暂无历史会话"}</div>`;
    return;
  }

  const groups = { "今天": [], "近 7 天": [], "更早": [] };
  for (const t of filtered) groups[getThreadTimeGroup(t.updatedAt || t.createdAt)].push(t);

  for (const label of ["今天", "近 7 天", "更早"]) {
    const items = groups[label];
    if (!items.length) continue;
    const h = document.createElement("div");
    h.className = "thread-group-label";
    h.textContent = label;
    elThreadList.appendChild(h);

    for (const t of items) {
      const row = document.createElement("div");
      row.className = `thread-item${t.id === state.activeThreadId ? " active" : ""}`;
      row.innerHTML = `
        <span class="thread-title">
          <span class="thread-subject-icon">${svgIcon(t.subject === "english" ? "english" : "math", 14)}</span>
          <span class="thread-title-text">${escapeHtml(t.title)}</span>
        </span>
      `;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "thread-del";
      del.innerHTML = svgIcon("x", 13);
      del.title = "删除会话";
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        await storage.deleteThread(t.id);
        state.threads = await storage.listThreads();
        if (state.activeThreadId === t.id) startNewThread(false);
        renderThreadList();
      });
      row.appendChild(del);
      row.addEventListener("click", () => selectThread(t.id));
      elThreadList.appendChild(row);
    }
  }
}

function getMistakeLight(m) {
  const st = String(m.status || "");
  if (st.includes("红")) return "red";
  if (st.includes("绿")) return "green";
  return "yellow";
}

function renderMistakesPanel() {
  const refToday = todayStr();
  let dueCount = 0;
  let redCount = 0;
  let yellowCount = 0;
  let greenCount = 0;

  for (const m of state.mistakes) {
    const overdue = daysBetween(m.nextReview || refToday, refToday);
    if (overdue >= 0) dueCount++;
    const light = getMistakeLight(m);
    if (light === "red") redCount++;
    else if (light === "green") greenCount++;
    else yellowCount++;
  }

  elMistakeDueCount.textContent = String(dueCount);
  elMistakeRedCount.textContent = String(redCount);
  elMistakeTotalCount.textContent = String(state.mistakes.length);

  if (elSidebarDueBadge) {
    elSidebarDueBadge.textContent = String(dueCount);
    elSidebarDueBadge.classList.toggle("hidden", dueCount <= 0);
  }

  elMistakeBar.innerHTML = "";
  const total = state.mistakes.length;
  if (total > 0) {
    for (const [cls, count] of [["red", redCount], ["yellow", yellowCount], ["green", greenCount]]) {
      if (count > 0) {
        const seg = document.createElement("div");
        seg.className = `study-bar-seg ${cls}`;
        seg.style.width = `${(count / total) * 100}%`;
        elMistakeBar.appendChild(seg);
      }
    }
  }

  const filtered = state.mistakes.filter((m) => {
    const overdue = daysBetween(m.nextReview || refToday, refToday);
    const light = getMistakeLight(m);
    if (state.mistakeFilter === "due") return overdue >= 0;
    if (state.mistakeFilter === "red") return light === "red";
    if (state.mistakeFilter === "yellow") return light === "yellow";
    if (state.mistakeFilter === "green") return light === "green";
    return true;
  });

  elMistakeList.innerHTML = "";
  if (!filtered.length) {
    elMistakeList.innerHTML = `<div class="empty-hint-box">${state.mistakes.length ? "当前筛选下暂无错题" : "暂无错题记录，发送 /grade 批改后可一键归档"}</div>`;
    return;
  }

  for (const m of filtered) {
    const light = getMistakeLight(m);
    const overdue = daysBetween(m.nextReview || refToday, refToday);
    const dueLabel =
      overdue > 0
        ? `<span class="mistake-due-tag">逾期 ${overdue} 天</span>`
        : overdue === 0
          ? `<span class="mistake-due-tag">今日到期</span>`
          : `<span>下次 ${escapeHtml(m.nextReview)}</span>`;

    const card = document.createElement("div");
    card.className = "mistake-card";
    card.innerHTML = `
      <div class="mistake-card-top">
        <span class="mistake-card-title">${escapeHtml(m.title)}</span>
        <span class="mistake-score-pill ${light}">${escapeHtml(m.score)}/${escapeHtml(m.maxScore || 15)}</span>
      </div>
      <div class="mistake-card-meta">
        <span>${escapeHtml(m.subject)} · ${escapeHtml(m.chapter)}</span>
        ${dueLabel}
      </div>
      <div class="mistake-card-actions">
        <button type="button" class="btn-mistake-review">盲测重刷</button>
        <button type="button" class="btn-mistake-del">删除</button>
      </div>
    `;

    card.querySelector(".btn-mistake-review").addEventListener("click", () => {
      const isEn = /英|english/i.test(String(m.subject || ""));
      applySubjectChrome(isEn ? "english" : "math");
      startNewThread(false);
      closeDrawer();
      const blindPrompt = `/review 请对我盲测复刷本机错题 ID="${m.id}"（《${m.title}》）。严禁剧透我之前的错因、扣分点或解答，请先只出示纯题干等我作答！`;
      sendPrompt(blindPrompt);
    });

    card.querySelector(".btn-mistake-del").addEventListener("click", async () => {
      await storage.deleteMistake(m.id);
      state.mistakes = await storage.listMistakes();
      renderMistakesPanel();
      showToast("已删除错题");
    });

    elMistakeList.appendChild(card);
  }
}

function renderMemoriesPanel() {
  elMemoryCountPill.textContent = String(state.memories.length);
  elMemoryList.innerHTML = "";
  if (!state.memories.length) {
    elMemoryList.innerHTML = `<div class="empty-hint-box">暂无长期记忆卡，可在上方添加你的薄弱红线或复习习惯</div>`;
    return;
  }

  for (const mem of state.memories) {
    const item = document.createElement("div");
    item.className = "memory-item";
    const catLabel = MEMORY_CAT_LABELS[mem.category] || "通用";
    item.innerHTML = `
      <div class="memory-item-top">
        <span class="memory-cat-badge ${escapeHtml(mem.category || "general")}">${escapeHtml(catLabel)}</span>
        <div class="memory-item-actions">
          <button type="button" class="memory-mini-btn edit">编辑</button>
          <button type="button" class="memory-mini-btn del">遗忘</button>
        </div>
      </div>
      <div class="memory-item-text">${escapeHtml(mem.content)}</div>
    `;

    const textEl = item.querySelector(".memory-item-text");
    item.querySelector(".edit").addEventListener("click", () => {
      if (item.querySelector("input.mem-inline-edit")) return;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "field-input mem-inline-edit";
      inp.value = mem.content;
      const saveEdit = async () => {
        const nextVal = inp.value.trim();
        if (nextVal && nextVal !== mem.content) {
          await storage.saveMemory({ ...mem, content: nextVal });
          state.memories = await storage.listMemories();
          showToast("记忆卡已更新");
        }
        renderMemoriesPanel();
      };
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") saveEdit();
        if (ev.key === "Escape") renderMemoriesPanel();
      });
      inp.addEventListener("blur", saveEdit);
      textEl.replaceWith(inp);
      inp.focus();
    });

    item.querySelector(".del").addEventListener("click", async () => {
      await storage.deleteMemory(mem.id);
      state.memories = await storage.listMemories();
      renderMemoriesPanel();
      showToast("已遗忘该记忆卡");
    });

    elMemoryList.appendChild(item);
  }
}

function renderSkillsPanel() {
  const skills = getManagedSkills(state.skillsOverride, getActiveTracks());
  elSkillsList.innerHTML = "";
  for (const s of skills) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "skill-row-btn";
    btn.innerHTML = `
      <span class="skill-row-main">
        <span class="skill-row-top">
          <span class="skill-row-cmd">${escapeHtml(s.cmd)}</span>
          <span class="skill-row-title">${escapeHtml(s.title)}</span>
        </span>
        <span class="skill-row-desc">${escapeHtml(s.desc)}</span>
      </span>
      ${s.userOwned ? `<span class="skill-owned-badge">已自定义</span>` : ""}
    `;
    btn.addEventListener("click", () => openSkillModal(s.id));
    elSkillsList.appendChild(btn);
  }
}

function openSkillModal(skillId) {
  const skills = getManagedSkills(state.skillsOverride, getActiveTracks());
  const skill = skills.find((s) => s.id === skillId);
  if (!skill) return;
  state.editingSkillId = skill.id;
  elSkillModalName.textContent = `${skill.cmd} · ${skill.title}`;
  elSkillModalDesc.textContent = skill.desc;
  elSkillModalBadge.classList.toggle("hidden", !skill.userOwned);
  elSkillEditorTextarea.value = skill.body;
  elSkillModal.classList.remove("hidden");
}

function closeSkillModal() {
  elSkillModal.classList.add("hidden");
  state.editingSkillId = null;
}

// ── API & Model Config Sheet ───────────────────────────────────────────────

function renderEffortSlider(effortKey) {
  const idx = Math.max(0, EFFORT_LEVELS.findIndex((e) => e.key === effortKey));
  const eff = EFFORT_LEVELS[idx] || EFFORT_LEVELS[2];
  const ratio = idx / (EFFORT_LEVELS.length - 1);
  elEffortRange.value = String(idx);
  elEffortSliderWrap.style.setProperty("--effort-ratio", ratio.toFixed(4));
  elEffortValueLabel.textContent = eff.label;

  elEffortTicks.innerHTML = "";
  EFFORT_LEVELS.forEach((lv, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `effort-tick-btn${i === idx ? " active" : ""}`;
    b.textContent = lv.label;
    b.addEventListener("click", () => {
      state.settings.effort = lv.key;
      renderEffortSlider(lv.key);
      syncApiStatusChrome();
      storage.saveSettings(state.settings).catch(() => {});
    });
    elEffortTicks.appendChild(b);
  });
}

function cycleThinkingEffort() {
  if (!state.settings) return;
  const idx = EFFORT_LEVELS.findIndex((e) => e.key === state.settings.effort);
  const next = EFFORT_LEVELS[(idx + 1) % EFFORT_LEVELS.length];
  state.settings.effort = next.key;
  renderEffortSlider(next.key);
  syncApiStatusChrome();
  storage.saveSettings(state.settings).catch(() => {});
  showToast(`思考强度：${next.label}`);
}

function renderModelCaps(modelId, protocol) {
  const caps = detectModelCapabilities(modelId, protocol);
  const badges = [
    ["视觉拍题", caps.vision],
    ["深度推理", caps.reasoning],
    ["思考滑块", caps.supportsEffort],
    ["原生 PDF", caps.supportsPdf],
  ];
  elApiModelCaps.innerHTML = badges
    .map(([lbl, on]) => `<span class="cap-pill${on ? " on" : ""}">${on ? "✓ " : ""}${lbl}</span>`)
    .join("");
}

function populateModelSelect(presetId, fetchedModels = [], currentModel = "") {
  const preset = getPresetById(presetId);
  const all = Array.from(new Set([...(preset.models || []), ...(fetchedModels || [])]));
  elApiModelSelect.innerHTML = `<option value="">— 快速选择推荐或已拉取模型 (${all.length}) —</option>`;
  for (const m of all) {
    const opt = document.createElement("option");
    opt.value = m;
    opt.textContent = m;
    if (m === currentModel) opt.selected = true;
    elApiModelSelect.appendChild(opt);
  }
}

function loadProfileIntoForm(profile) {
  if (!profile) return;
  state.editingProfileId = profile.id;
  elApiProfileName.value = profile.name || "";
  elApiProtocol.value = profile.protocol || "openai";
  elApiBaseUrl.value = profile.baseUrl || "";
  elApiKeyInput.value = profile.apiKey || "";
  elApiKeyInput.type = "password";
  elBtnToggleKeyVis.textContent = "显示";
  elApiModelInput.value = profile.model || "";
  elApiTestStatus.textContent = "";
  elApiTestStatus.className = "api-test-status";

  const preset = getPresetById(profile.presetId || "custom");
  elApiKeyInput.placeholder = preset.keyPlaceholder || "sk-...";
  elPresetDocHint.textContent = preset.docHint || "";

  populateModelSelect(preset.id, profile.fetchedModels || [], profile.model || "");
  renderModelCaps(profile.model, profile.protocol);

  document.querySelectorAll(".profile-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.profileId === profile.id);
  });
  document.querySelectorAll(".preset-chip").forEach((b) => {
    b.classList.toggle("active", b.dataset.presetId === (profile.presetId || "custom"));
  });
}

function renderProfilePills() {
  elProfilePills.innerHTML = "";
  for (const p of state.settings.apiProfiles) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `profile-pill${p.id === state.editingProfileId ? " active" : ""}`;
    btn.dataset.profileId = p.id;
    btn.textContent = p.apiKey ? `● ${p.name}` : p.name;
    btn.addEventListener("click", () => {
      syncCurrentFormToEditingProfile();
      loadProfileIntoForm(p);
    });
    elProfilePills.appendChild(btn);
  }
}

function renderPresetChips() {
  elPresetChips.innerHTML = "";
  for (const preset of PROVIDER_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-chip";
    btn.dataset.presetId = preset.id;
    btn.textContent = preset.shortName;
    btn.addEventListener("click", () => {
      const target = state.settings.apiProfiles.find((p) => p.id === state.editingProfileId);
      if (!target) return;
      target.presetId = preset.id;
      target.name = preset.name;
      target.protocol = preset.protocol;
      target.baseUrl = preset.baseUrl;
      target.model = preset.defaultModel;
      loadProfileIntoForm(target);
      renderProfilePills();
    });
    elPresetChips.appendChild(btn);
  }
}

function syncCurrentFormToEditingProfile() {
  if (!state.settings || !state.editingProfileId) return null;
  const target = state.settings.apiProfiles.find((p) => p.id === state.editingProfileId);
  if (!target) return null;
  target.name = elApiProfileName.value.trim() || target.name || "自定义配置";
  target.protocol = elApiProtocol.value || "openai";
  target.baseUrl = normalizeBaseUrl(elApiBaseUrl.value);
  target.apiKey = elApiKeyInput.value.trim();
  target.model = elApiModelInput.value.trim();
  return target;
}

function renderTrackPills() {
  document.querySelectorAll("[data-math-track]").forEach((b) => {
    b.classList.toggle("active", b.dataset.mathTrack === state.settings.mathTrack);
  });
  document.querySelectorAll("[data-en-track]").forEach((b) => {
    b.classList.toggle("active", b.dataset.enTrack === state.settings.englishTrack);
  });
}

function openApiModal({ focusKey = false } = {}) {
  const active = getActiveProfile();
  state.editingProfileId = active?.id || null;
  renderPresetChips();
  renderProfilePills();
  loadProfileIntoForm(active);
  renderEffortSlider(state.settings.effort || "medium");
  elChkAgentMode.checked = state.settings.agentMode !== "chat";
  renderTrackPills();
  elApiModal.classList.remove("hidden");
  if (focusKey) setTimeout(() => elApiKeyInput.focus(), 60);
}

function closeApiModal() {
  elApiModal.classList.add("hidden");
}

// ── Attachments, Compression & Pre-Send Crop/Rotate Modal ──────────────────

function updateImgQualityUI() {
  const dim = state.settings?.imgMaxDim || 1600;
  if (elBtnImgQuality) {
    elBtnImgQuality.innerHTML = `${svgIcon("image", 12)}<span>${dim}px</span>`;
  }
  document.querySelectorAll("[data-img-dim]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.imgDim) === dim);
  });
}

function openAttachModal() {
  updateImgQualityUI();
  elAttachModal.classList.remove("hidden");
}

function closeAttachModal() {
  elAttachModal.classList.add("hidden");
}

async function decodeImageSource(fileOrBlob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fileOrBlob);
    const img = new Image();
    img.onload = () => {
      resolve({
        img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        close: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片解码失败"));
    };
    img.src = url;
  });
}

async function compressImageToDataUrl(fileOrBlob, maxDim = 1600) {
  const decoded = await decodeImageSource(fileOrBlob);
  try {
    const { img, width, height } = decoded;
    const scale = width > maxDim || height > maxDim ? Math.min(maxDim / width, maxDim / height) : 1;
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.84);
    const base64 = dataUrl.split(",")[1] || "";
    const approxBytes = Math.round((base64.length * 3) / 4);
    return { dataUrl, base64, mimeType: "image/jpeg", sizeBytes: approxBytes, width: w, height: h };
  } finally {
    decoded.close();
  }
}

function readBlobAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ""));
    fr.onerror = () => reject(new Error("文件读取失败"));
    fr.readAsDataURL(file);
  });
}

function readBlobAsText(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ""));
    fr.onerror = () => reject(new Error("文本读取失败"));
    fr.readAsText(file, "utf-8");
  });
}

function renderAttachmentBar() {
  const list = state.pendingAttachments;
  if (!list.length) {
    elAttachmentBar.classList.add("hidden");
    elAttachmentItems.innerHTML = "";
    return;
  }
  elAttachmentBar.classList.remove("hidden");
  updateImgQualityUI();
  elAttachmentItems.innerHTML = "";

  for (const att of list) {
    const chip = document.createElement("div");
    chip.className = "att-preview";
    const thumbHtml = att.kind === "image" && att.dataUrl
      ? `<img src="${att.dataUrl}" alt="" />`
      : svgIcon("file", 15);
    chip.innerHTML = `
      <span class="att-thumb-wrap">${thumbHtml}</span>
      <span class="att-info">
        <span class="att-name">${escapeHtml(att.name)}</span>
        <span class="att-meta">${formatBytes(att.sizeBytes)}</span>
      </span>
      ${att.kind === "image" ? `<button type="button" class="att-crop-btn" title="框选裁切/旋转">${svgIcon("crop", 13)}</button>` : ""}
      <button type="button" class="att-remove" title="移除附件">${svgIcon("x", 13)}</button>
    `;
    const cropBtn = chip.querySelector(".att-crop-btn");
    if (cropBtn) {
      cropBtn.addEventListener("click", () => openCropModal(att));
    }
    chip.querySelector(".att-remove").addEventListener("click", () => {
      state.pendingAttachments = state.pendingAttachments.filter((x) => x.id !== att.id);
      renderAttachmentBar();
    });
    elAttachmentItems.appendChild(chip);
  }
}

async function handleSelectedFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  closeAttachModal();
  const maxDim = state.settings?.imgMaxDim || 1600;

  for (const file of files) {
    if (state.pendingAttachments.length >= 6) {
      showToast("单次最多添加 6 个附件");
      break;
    }
    if (file.size > 20 * 1024 * 1024) {
      showToast(`${file.name} 超过 20MB 限制`);
      continue;
    }
    const lower = file.name.toLowerCase();
    const isPdf = file.type === "application/pdf" || lower.endsWith(".pdf");
    const isImg = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(lower);
    const isText = /\.(md|txt|csv|json|tex)$/i.test(lower) || file.type.startsWith("text/");

    try {
      if (isImg) {
        const compressed = await compressImageToDataUrl(file, maxDim);
        state.pendingAttachments.push({
          id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || "photo.jpg",
          kind: "image",
          mimeType: compressed.mimeType,
          sizeBytes: compressed.sizeBytes,
          dataUrl: compressed.dataUrl,
          base64: compressed.base64,
          rawFile: file,
        });
      } else if (isPdf) {
        const dataUrl = await readBlobAsDataUrl(file);
        const base64 = dataUrl.split(",")[1] || "";
        state.pendingAttachments.push({
          id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          kind: "pdf",
          mimeType: "application/pdf",
          sizeBytes: file.size,
          base64,
        });
      } else if (isText) {
        const textContent = await readBlobAsText(file);
        state.pendingAttachments.push({
          id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          kind: "text",
          mimeType: "text/plain",
          sizeBytes: file.size,
          textContent: textContent.slice(0, 40000),
        });
      } else {
        showToast(`不支持的文件类型：${file.name}`);
      }
    } catch (err) {
      showToast(`处理附件失败：${err?.message || file.name}`);
    }
  }
  renderAttachmentBar();
}

// ── Crop & Rotate Canvas Controller ────────────────────────────────────────

const cropState = {
  targetAtt: null,
  sourceCanvas: null,
  rect: { x: 0.08, y: 0.08, w: 0.84, h: 0.84 },
  drawBox: { x: 0, y: 0, w: 1, h: 1 },
  dragMode: null,
  startPt: null,
  startRect: null,
};

function makeCanvasFromImage(img) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  c.getContext("2d").drawImage(img, 0, 0);
  return c;
}

function rotateCanvas90(src, clockwise) {
  const dst = document.createElement("canvas");
  dst.width = src.height;
  dst.height = src.width;
  const ctx = dst.getContext("2d");
  ctx.translate(dst.width / 2, dst.height / 2);
  ctx.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return dst;
}

function renderCropCanvas() {
  const canvas = $("crop-canvas");
  const stage = $("crop-stage");
  if (!canvas || !stage || !cropState.sourceCanvas) return;
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.max(200, stage.clientWidth);
  const ch = Math.max(200, stage.clientHeight);
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#0d1318";
  ctx.fillRect(0, 0, cw, ch);

  const src = cropState.sourceCanvas;
  const pad = 16;
  const scale = Math.min((cw - pad * 2) / src.width, (ch - pad * 2) / src.height);
  const dw = src.width * scale;
  const dh = src.height * scale;
  const dx = (cw - dw) / 2;
  const dy = (ch - dh) / 2;
  cropState.drawBox = { x: dx, y: dy, w: dw, h: dh };

  ctx.drawImage(src, dx, dy, dw, dh);

  const rx = dx + cropState.rect.x * dw;
  const ry = dy + cropState.rect.y * dh;
  const rw = cropState.rect.w * dw;
  const rh = cropState.rect.h * dh;

  // Dim outside crop rect
  ctx.fillStyle = "rgba(0, 0, 0, 0.52)";
  ctx.fillRect(dx, dy, dw, ry - dy);
  ctx.fillRect(dx, ry + rh, dw, dy + dh - (ry + rh));
  ctx.fillRect(dx, ry, rx - dx, rh);
  ctx.fillRect(rx + rw, ry, dx + dw - (rx + rw), rh);

  // Crop border & corner handles
  ctx.strokeStyle = "#63d5bf";
  ctx.lineWidth = 2;
  ctx.strokeRect(rx, ry, rw, rh);

  ctx.fillStyle = "#ffffff";
  for (const [hx, hy] of [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]]) {
    ctx.beginPath();
    ctx.arc(hx, hy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  const outW = Math.round(src.width * cropState.rect.w);
  const outH = Math.round(src.height * cropState.rect.h);
  $("crop-dim-hint").textContent = `框选尺寸 ${outW} × ${outH}px`;
}

async function openCropModal(att) {
  if (!att || att.kind !== "image") return;
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("无法加载图片"));
      im.src = att.dataUrl;
    });
    cropState.targetAtt = att;
    cropState.sourceCanvas = makeCanvasFromImage(img);
    cropState.rect = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
    elCropModal.classList.remove("hidden");
    requestAnimationFrame(renderCropCanvas);
  } catch (err) {
    showToast(err.message);
  }
}

function closeCropModal() {
  elCropModal.classList.add("hidden");
  cropState.targetAtt = null;
  cropState.sourceCanvas = null;
}

function setupCropCanvasInteractions() {
  const canvas = $("crop-canvas");
  if (!canvas) return;
  const getLocalPt = (ev) => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  canvas.addEventListener("pointerdown", (ev) => {
    if (!cropState.sourceCanvas) return;
    canvas.setPointerCapture(ev.pointerId);
    const pt = getLocalPt(ev);
    const b = cropState.drawBox;
    const rx = b.x + cropState.rect.x * b.w;
    const ry = b.y + cropState.rect.y * b.h;
    const rw = cropState.rect.w * b.w;
    const rh = cropState.rect.h * b.h;
    const hit = 22;

    if (Math.hypot(pt.x - rx, pt.y - ry) < hit) cropState.dragMode = "tl";
    else if (Math.hypot(pt.x - (rx + rw), pt.y - ry) < hit) cropState.dragMode = "tr";
    else if (Math.hypot(pt.x - rx, pt.y - (ry + rh)) < hit) cropState.dragMode = "bl";
    else if (Math.hypot(pt.x - (rx + rw), pt.y - (ry + rh)) < hit) cropState.dragMode = "br";
    else if (pt.x >= rx && pt.x <= rx + rw && pt.y >= ry && pt.y <= ry + rh) cropState.dragMode = "move";
    else cropState.dragMode = null;

    cropState.startPt = pt;
    cropState.startRect = { ...cropState.rect };
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (!cropState.dragMode || !cropState.startRect) return;
    const pt = getLocalPt(ev);
    const b = cropState.drawBox;
    const dx = (pt.x - cropState.startPt.x) / b.w;
    const dy = (pt.y - cropState.startPt.y) / b.h;
    const s = cropState.startRect;
    const minSz = 0.1;
    let { x, y, w, h } = s;

    if (cropState.dragMode === "move") {
      x = Math.max(0, Math.min(1 - w, s.x + dx));
      y = Math.max(0, Math.min(1 - h, s.y + dy));
    } else if (cropState.dragMode === "tl") {
      const nx = Math.max(0, Math.min(s.x + s.w - minSz, s.x + dx));
      const ny = Math.max(0, Math.min(s.y + s.h - minSz, s.y + dy));
      w = s.x + s.w - nx;
      h = s.y + s.h - ny;
      x = nx;
      y = ny;
    } else if (cropState.dragMode === "tr") {
      const ny = Math.max(0, Math.min(s.y + s.h - minSz, s.y + dy));
      w = Math.max(minSz, Math.min(1 - s.x, s.w + dx));
      h = s.y + s.h - ny;
      y = ny;
    } else if (cropState.dragMode === "bl") {
      const nx = Math.max(0, Math.min(s.x + s.w - minSz, s.x + dx));
      w = s.x + s.w - nx;
      h = Math.max(minSz, Math.min(1 - s.y, s.h + dy));
      x = nx;
    } else if (cropState.dragMode === "br") {
      w = Math.max(minSz, Math.min(1 - s.x, s.w + dx));
      h = Math.max(minSz, Math.min(1 - s.y, s.h + dy));
    }
    cropState.rect = { x, y, w, h };
    renderCropCanvas();
  });

  const endDrag = () => {
    cropState.dragMode = null;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
}

// ── Message Rendering & Scroll Tracking ────────────────────────────────────

function updateScrollState() {
  const dist = elMessages.scrollHeight - elMessages.scrollTop - elMessages.clientHeight;
  const nearBottom = dist < 90;
  state.autoFollow = nearBottom;
  const scrollable = elMessages.scrollHeight > elMessages.clientHeight + 60;
  elBtnScrollBottom.classList.toggle("hidden", nearBottom || !scrollable);
}

function scrollToBottom(force = false) {
  if (force || state.autoFollow) {
    elMessages.scrollTop = elMessages.scrollHeight;
    state.autoFollow = true;
  }
  updateScrollState();
}

function renderToolStepsInto(toolsBox, toolsSummary, toolsTimeline, steps = []) {
  if (!steps || !steps.length) {
    toolsBox.classList.add("hidden");
    return;
  }
  toolsBox.classList.remove("hidden");
  toolsSummary.textContent = `Agent 工具步骤 (${steps.length})`;
  toolsTimeline.innerHTML = "";
  const statusMap = {
    running: "执行中",
    waiting_approval: "待批准",
    done: "已完成",
    rejected: "已拒绝",
    error: "失败",
  };
  for (const st of steps) {
    const card = document.createElement("div");
    card.className = "tool-step-card";
    const statusText = statusMap[st.status] || st.status;
    card.innerHTML = `
      <div class="tool-step-head">
        <span class="tool-step-name">${escapeHtml(st.label || st.name)}</span>
        <span class="tool-step-status ${escapeHtml(st.status || "done")}">${escapeHtml(statusText)}</span>
      </div>
      ${st.summary ? `<div class="tool-step-summary">${escapeHtml(st.summary)}</div>` : ""}
    `;
    toolsTimeline.appendChild(card);
  }
}

function appendPlotCardInto(plotsGallery, plot) {
  if (!plot || !plot.svg) return;
  plotsGallery.classList.remove("hidden");
  const safeSvg = sanitizeInlineSvg(plot.svg);
  if (!safeSvg) return;
  const card = document.createElement("div");
  card.className = "plot-card";
  card.innerHTML = `
    <div class="plot-card-header">
      <span class="plot-card-title">${escapeHtml(plot.title || "函数图像")}</span>
      <div class="plot-card-actions">
        <button type="button" class="btn-diagram-zoom btn-plot-zoom">${svgIcon("maximize", 12)}<span>放大</span></button>
        <button type="button" class="btn-diagram-source btn-plot-save">${svgIcon("download", 12)}<span>保存</span></button>
      </div>
    </div>
    <div class="plot-card-canvas">${safeSvg}</div>
  `;
  const svgEl = card.querySelector(".plot-card-canvas svg");
  const openPlotZoom = () => {
    if (svgEl) {
      openLightbox({
        title: plot.title || "函数图像",
        svgEl,
        filename: `${(plot.title || "kaoyan_plot").replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.png`,
      });
    }
  };
  card.querySelector(".btn-plot-zoom").addEventListener("click", openPlotZoom);
  card.querySelector(".plot-card-canvas").addEventListener("click", openPlotZoom);
  card.querySelector(".btn-plot-save").addEventListener("click", async () => {
    if (!svgEl) return;
    try {
      const pngUrl = await svgElementToPngDataUrl(svgEl);
      saveDataUrlImage(pngUrl, `${(plot.title || "kaoyan_plot").replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.png`);
    } catch (err) {
      showToast(`导出图像失败：${err?.message || err}`);
    }
  });
  plotsGallery.appendChild(card);
}

function printSingleMessage(msgWrap) {
  if (!msgWrap) return;
  document.querySelectorAll(".msg.print-target").forEach((el) => el.classList.remove("print-target"));
  msgWrap.classList.add("print-target");
  document.body.classList.add("printing-single-msg");
  const cleanup = () => {
    document.body.classList.remove("printing-single-msg");
    msgWrap.classList.remove("print-target");
    window.removeEventListener("afterprint", cleanup);
  };
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.printPage === "function") {
    const title = elTopbarTitle?.textContent || "笔记";
    setTimeout(cleanup, 2500);
    try {
      bridge.printPage(`考研工作台_${title}`);
    } catch {
      cleanup();
    }
    return;
  }
  window.addEventListener("afterprint", cleanup);
  setTimeout(cleanup, 12000);
  window.print();
}

function appendMessageElement(role, content, meta = {}) {
  setConversationEmpty(false);
  let rawMarkdown = String(content || "");

  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;

  if (role === "assistant") {
    const header = document.createElement("div");
    header.className = "msg-header";
    header.innerHTML = `
      <div class="ai-avatar">${PENROSE_SVG}</div>
      <div class="msg-meta">
        <span class="msg-engine-name">${escapeHtml(meta.model || getActiveProfile()?.model || "BYOK 智能体")}</span>
        ${meta.mode === "write" ? `<span class="msg-mode-badge write">自动归档</span>` : ""}
      </div>
    `;
    wrap.appendChild(header);
  } else if (meta.mode === "write") {
    const metaDiv = document.createElement("div");
    metaDiv.className = "msg-meta";
    metaDiv.innerHTML = `<span class="msg-mode-badge write">归档模式</span>`;
    wrap.appendChild(metaDiv);
  }

  const bubble = document.createElement("div");
  bubble.className = "msg-bubble";
  wrap.appendChild(bubble);

  if (Array.isArray(meta.attachmentsMeta) && meta.attachmentsMeta.length) {
    const attDiv = document.createElement("div");
    attDiv.className = "msg-attachments";
    for (const a of meta.attachmentsMeta) {
      const chip = document.createElement("span");
      chip.className = "msg-att-chip";
      if (a.thumbDataUrl) {
        chip.innerHTML = `<img class="msg-att-thumb" src="${a.thumbDataUrl}" alt="" /><span>${escapeHtml(a.name)}</span>`;
        chip.querySelector("img").addEventListener("click", () => {
          openLightbox({ title: a.name, imgSrc: a.thumbDataUrl, filename: a.name });
        });
      } else {
        chip.innerHTML = `${svgIcon(a.kind === "image" ? "image" : "file", 13)}<span>${escapeHtml(a.name)}</span>`;
      }
      attDiv.appendChild(chip);
    }
    bubble.appendChild(attDiv);
  }

  const liveStatus = document.createElement("div");
  liveStatus.className = "live-status hidden";
  bubble.appendChild(liveStatus);

  const noticeBox = document.createElement("div");
  noticeBox.className = "notice-box hidden";
  bubble.appendChild(noticeBox);

  // Collapsible Thinking Box
  const thinkingBox = document.createElement("details");
  thinkingBox.className = "thinking-box hidden";
  const thinkingSummary = document.createElement("summary");
  thinkingSummary.textContent = "思考过程";
  const thinkingContent = document.createElement("div");
  thinkingContent.className = "thinking-content";
  thinkingBox.appendChild(thinkingSummary);
  thinkingBox.appendChild(thinkingContent);
  bubble.appendChild(thinkingBox);
  if (meta.thinking) {
    thinkingBox.classList.remove("hidden");
    thinkingContent.textContent = meta.thinking;
  }

  // Collapsible Agent Tool Steps
  const toolsBox = document.createElement("details");
  toolsBox.className = "tools-box hidden";
  const toolsSummary = document.createElement("summary");
  toolsSummary.textContent = "Agent 工具步骤";
  const toolsTimeline = document.createElement("div");
  toolsTimeline.className = "tools-timeline";
  toolsBox.appendChild(toolsSummary);
  toolsBox.appendChild(toolsTimeline);
  bubble.appendChild(toolsBox);
  if (Array.isArray(meta.toolSteps) && meta.toolSteps.length) {
    renderToolStepsInto(toolsBox, toolsSummary, toolsTimeline, meta.toolSteps);
  }

  // SafetyGate Approval Zone
  const approvalZone = document.createElement("div");
  approvalZone.className = "approval-zone hidden";
  bubble.appendChild(approvalZone);

  // Inline Plots Gallery
  const plotsGallery = document.createElement("div");
  plotsGallery.className = "plots-gallery hidden";
  bubble.appendChild(plotsGallery);
  if (Array.isArray(meta.plots) && meta.plots.length) {
    for (const p of meta.plots) appendPlotCardInto(plotsGallery, p);
  }

  const body = document.createElement("div");
  body.className = "msg-body";
  body.innerHTML = role === "user" ? escapeHtml(rawMarkdown).replace(/\n/g, "<br>") : renderRichText(rawMarkdown);
  bubble.appendChild(body);
  if (role !== "user" && !meta.streaming) hydrateDiagrams(body);

  let actionsDiv = null;
  if (role === "assistant") {
    actionsDiv = document.createElement("div");
    actionsDiv.className = `msg-actions${meta.streaming ? " hidden" : ""}`;

    const btnCopy = document.createElement("button");
    btnCopy.type = "button";
    btnCopy.className = "btn-msg-copy";
    btnCopy.innerHTML = `${svgIcon("copy", 13)}<span>复制</span>`;
    btnCopy.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(rawMarkdown);
      if (ok) {
        btnCopy.innerHTML = `${svgIcon("check", 13)}<span>已复制</span>`;
        setTimeout(() => {
          btnCopy.innerHTML = `${svgIcon("copy", 13)}<span>复制</span>`;
        }, 1500);
      }
    });
    actionsDiv.appendChild(btnCopy);

    const btnPrint = document.createElement("button");
    btnPrint.type = "button";
    btnPrint.className = "btn-msg-copy";
    btnPrint.innerHTML = `${svgIcon("printer", 13)}<span>导出 PDF</span>`;
    btnPrint.addEventListener("click", () => printSingleMessage(wrap));
    actionsDiv.appendChild(btnPrint);

    bubble.appendChild(actionsDiv);
  }

  elMessages.appendChild(wrap);
  return {
    wrap,
    liveStatus,
    noticeBox,
    thinkingBox,
    thinkingContent,
    toolsBox,
    toolsSummary,
    toolsTimeline,
    approvalZone,
    plotsGallery,
    body,
    actionsDiv,
    setRawContent(md) {
      rawMarkdown = String(md || "");
      if (actionsDiv && rawMarkdown.trim()) actionsDiv.classList.remove("hidden");
    },
  };
}

function renderThreadMessages(messages, contextStartIndex = 0) {
  elMessages.innerHTML = "";
  if (!messages.length) {
    setConversationEmpty(true);
    return;
  }
  setConversationEmpty(false);
  messages.forEach((m, idx) => {
    if (contextStartIndex > 0 && idx === contextStartIndex) {
      const div = document.createElement("div");
      div.className = "context-divider";
      div.textContent = "已轻装续聊 · 以下为新上下文";
      elMessages.appendChild(div);
    }
    appendMessageElement(m.role, m.content, {
      thinking: m.thinking,
      toolSteps: m.toolSteps,
      plots: m.plots,
      attachmentsMeta: m.attachmentsMeta,
      mode: m.mode,
      model: m.model,
    });
  });
  scrollToBottom(true);
}

// ── Thread Lifecycle ───────────────────────────────────────────────────────

async function selectThread(threadId, closeMobile = true) {
  if (state.streaming) stopGeneration();
  const thr = await storage.getThread(threadId);
  if (!thr) return;
  state.activeThreadId = thr.id;
  state.activeMessages = await storage.listMessages(thr.id);
  applySubjectChrome(thr.subject);
  setTopbarTitle(thr.title);
  renderThreadList();
  renderThreadMessages(state.activeMessages, thr.contextStartIndex || 0);
  updateTurnBadge();
  if (closeMobile) closeDrawer();
}

function startNewThread(closeMobile = true) {
  if (state.streaming) stopGeneration();
  state.activeThreadId = null;
  state.activeMessages = [];
  setTopbarTitle("考研工作台");
  elMessages.innerHTML = "";
  setConversationEmpty(true);
  updateTurnBadge();
  renderThreadList();
  if (closeMobile) closeDrawer();
}

// ── Sending Prompt & On-Device ReAct Agent Execution ───────────────────────

function setStreamingUI(active, statusText = "") {
  state.streaming = Boolean(active);
  elBtnSend.classList.toggle("hidden", active);
  elBtnStop.classList.toggle("hidden", !active);
  syncNativeStreamingState(active, statusText);
}

function stopGeneration() {
  if (state.abortController) {
    try {
      state.abortController.abort();
    } catch {}
    state.abortController = null;
  }
  for (const resolveFn of state.pendingApprovals) {
    try {
      resolveFn(false);
    } catch {}
  }
  state.pendingApprovals = [];
  setStreamingUI(false, "");
}

async function sendPrompt(overrideText = null) {
  if (state.streaming) return;

  const profile = getActiveProfile();
  if (!profile || !profile.apiKey || !profile.apiKey.trim()) {
    showToast("请先配置你的 API Key（仅存本机，1 分钟上手）");
    openApiModal({ focusKey: true });
    return;
  }
  if (!profile.model || !profile.model.trim()) {
    showToast("请先填写或选择一个模型 ID");
    openApiModal();
    return;
  }

  const rawInput = overrideText !== null ? String(overrideText) : String(elPrompt.value || "");
  const attachments = state.pendingAttachments.slice();
  if (!rawInput.trim() && !attachments.length) return;

  // Capability warnings for images / PDF
  const caps = detectModelCapabilities(profile.model, profile.protocol);
  const hasImgs = attachments.some((a) => a.kind === "image");
  const hasPdfs = attachments.some((a) => a.kind === "pdf");
  if (hasImgs && !caps.vision) {
    showToast(`提醒：${profile.model} 可能不支持识图，拍题推荐切至 Gemini / Qwen-VL`);
  }
  if (hasPdfs && !caps.supportsPdf) {
    showToast(`提醒：当前协议暂不支持原生 PDF，建议切至 Gemini 或 Anthropic 协议`);
  }

  // Merge attached plain-text/md files into user text
  let finalUserText = rawInput.trim() || (hasImgs ? "请识别并分析我上传的图片。" : "请阅读我上传的文件。");
  const textFiles = attachments.filter((a) => a.kind === "text" && a.textContent);
  if (textFiles.length) {
    const blocks = textFiles.map((f) => `\n\n--- 附件：${f.name} ---\n${f.textContent}`);
    finalUserText += blocks.join("");
  }

  if (overrideText === null) {
    elPrompt.value = "";
    autoResizeTextarea();
  }
  state.pendingAttachments = [];
  renderAttachmentBar();
  closeSlashMenu();

  // Ensure thread exists
  let thread = state.activeThreadId ? await storage.getThread(state.activeThreadId) : null;
  if (!thread) {
    const titleGuess = rawInput.trim().replace(/^\/[a-z]+\s*/i, "").slice(0, 28) || "新学习对话";
    thread = await storage.saveThread({
      title: titleGuess,
      subject: state.subject,
      contextStartIndex: 0,
    });
    state.activeThreadId = thread.id;
    setTopbarTitle(thread.title);
    state.threads = await storage.listThreads();
    renderThreadList();
  }

  const attachmentsMeta = attachments.map((a) => ({
    name: a.name,
    kind: a.kind,
    sizeBytes: a.sizeBytes,
    thumbDataUrl: a.kind === "image" ? a.dataUrl : undefined,
  }));

  const currentMode = state.mode;
  const userMsgRec = await storage.addMessage({
    threadId: thread.id,
    role: "user",
    content: rawInput.trim() || finalUserText,
    attachmentsMeta,
    mode: currentMode,
  });
  state.activeMessages.push(userMsgRec);

  appendMessageElement("user", userMsgRec.content, {
    attachmentsMeta,
    mode: currentMode,
  });
  updateTurnBadge();

  // Slice history from contextStartIndex (轻装续聊)
  const startIdx = Number(thread.contextStartIndex || 0);
  const historyForLlm = state.activeMessages.slice(startIdx, -1);

  const ui = appendMessageElement("assistant", "", {
    streaming: true,
    mode: currentMode,
    model: profile.model,
  });
  ui.liveStatus.classList.remove("hidden");
  ui.liveStatus.textContent = "连接模型中…";
  scrollToBottom(true);

  const ac = new AbortController();
  state.abortController = ac;
  setStreamingUI(true, "智能体思考中…");

  let liveText = "";
  const throttled = createThrottledRenderer(ui.body, () => liveText);

  try {
    const result = await runAgentTurn({
      profile,
      historyMessages: historyForLlm,
      userMessage: finalUserText,
      attachments: attachments.filter((a) => a.kind === "image" || a.kind === "pdf"),
      subject: state.subject,
      tracks: getActiveTracks(),
      mode: currentMode,
      agentMode: state.settings.agentMode || "agent",
      effort: state.settings.effort || "medium",
      storage,
      signal: ac.signal,
      onStatusChange: (statusText) => {
        ui.liveStatus.textContent = statusText;
        syncNativeStreamingState(true, statusText);
      },
      onToken: (_tok, full) => {
        liveText = full;
        throttled.schedule();
      },
      onThinking: (_th, fullThinking) => {
        ui.thinkingBox.classList.remove("hidden");
        ui.thinkingContent.textContent = fullThinking;
        scrollToBottom();
      },
      onStepUpdate: (steps) => {
        renderToolStepsInto(ui.toolsBox, ui.toolsSummary, ui.toolsTimeline, steps);
        scrollToBottom();
      },
      onPlotRendered: (plot) => {
        appendPlotCardInto(ui.plotsGallery, plot);
        scrollToBottom();
      },
      onFallbackNotice: (notice) => {
        ui.noticeBox.textContent = notice;
        ui.noticeBox.classList.remove("hidden");
      },
      onApprovalRequired: ({ summary }) =>
        new Promise((resolve) => {
          ui.approvalZone.classList.remove("hidden");
          const card = document.createElement("div");
          card.className = "approval-card";
          card.innerHTML = `
            <div class="approval-card-head">${svgIcon("shield", 15)}<span>安全写入审批（只读模式）</span></div>
            <div class="approval-card-summary">${escapeHtml(summary)}</div>
            <div class="approval-card-actions">
              <button type="button" class="btn-approve-yes">✅ 批准写入</button>
              <button type="button" class="btn-approve-no">❌ 拒绝</button>
            </div>
          `;
          let decided = false;
          const decide = (ok) => {
            if (decided) return;
            decided = true;
            state.pendingApprovals = state.pendingApprovals.filter((fn) => fn !== decide);
            card.querySelector(".approval-card-actions").innerHTML = `<span class="tool-step-status ${ok ? "done" : "rejected"}">${ok ? "已批准执行" : "已拒绝本次写入"}</span>`;
            resolve(ok);
          };
          state.pendingApprovals.push(decide);
          card.querySelector(".btn-approve-yes").addEventListener("click", () => decide(true));
          card.querySelector(".btn-approve-no").addEventListener("click", () => decide(false));
          ui.approvalZone.appendChild(card);
          scrollToBottom(true);
        }),
    });

    liveText = result.text || liveText || "（未收到文本回复）";
    throttled.flush();
    ui.liveStatus.classList.add("hidden");
    ui.setRawContent(liveText);

    const asstRec = await storage.addMessage({
      threadId: thread.id,
      role: "assistant",
      content: liveText,
      thinking: result.thinking || "",
      toolSteps: result.toolSteps || [],
      plots: result.plots || [],
      mode: currentMode,
      model: profile.model,
    });
    state.activeMessages.push(asstRec);
    updateTurnBadge();

    // Refresh vault sidebars in case Agent wrote mistakes/memories/notes
    const [threads, mistakes, memories] = await Promise.all([
      storage.listThreads(),
      storage.listMistakes(),
      storage.listMemories(),
    ]);
    state.threads = threads;
    state.mistakes = mistakes;
    state.memories = memories;
    renderThreadList();
    renderMistakesPanel();
    renderMemoriesPanel();
  } catch (err) {
    ui.liveStatus.classList.add("hidden");
    const msg = err?.message || "请求中断或发生未知错误";
    await storage.appendDiagLog("error", "agent_turn_error", `${err?.code || "ERR"}: ${err?.rawDetail || msg}`);
    if (!liveText.trim()) {
      ui.noticeBox.textContent = msg;
      ui.noticeBox.classList.remove("hidden");
    } else {
      throttled.flush();
      ui.noticeBox.textContent = `生成中断：${msg}`;
      ui.noticeBox.classList.remove("hidden");
      ui.setRawContent(liveText);
    }
  } finally {
    state.abortController = null;
    setStreamingUI(false, "");
    if (state.writePolicy === "once") {
      setMode("readonly", "none");
      showToast("单次自动归档已完成，已自动切回只读审批");
    }
  }
}

// ── Event Binding ──────────────────────────────────────────────────────────

function bindEvents() {
  // Menu & drawer backdrop
  $("btn-menu").addEventListener("click", toggleSidebar);
  $("btn-drawer-close").addEventListener("click", closeDrawer);
  elBackdrop.addEventListener("click", closeDrawer);

  // Sidebar 3-tab switch
  document.querySelectorAll(".sidebar-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSidebarTab(btn.dataset.tab));
  });

  // Threads controls
  $("btn-new-thread-side").addEventListener("click", () => startNewThread(true));
  $("btn-new-thread").addEventListener("click", () => {
    closeThemePopover();
    startNewThread(true);
  });
  elThreadSearch.addEventListener("input", () => {
    state.threadQuery = elThreadSearch.value || "";
    renderThreadList();
  });
  document.querySelectorAll(".filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.threadFilter = btn.dataset.filter || "all";
      document.querySelectorAll(".filter-pill").forEach((b) => b.classList.toggle("active", b === btn));
      renderThreadList();
    });
  });

  // Mistake filters & Obsidian export
  document.querySelectorAll(".mistake-filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mistakeFilter = btn.dataset.mfilter || "all";
      document.querySelectorAll(".mistake-filter-pill").forEach((b) => b.classList.toggle("active", b === btn));
      renderMistakesPanel();
    });
  });
  $("btn-export-obsidian").addEventListener("click", async () => {
    const snap = await storage.getFullSnapshot();
    const md = exportObsidianMarkdown(snap);
    saveTextFile(`kaoyan_vault_${todayStr()}.md`, "text/markdown", md);
  });

  // Transparent Memories add form
  elMemoryAddForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = elMemoryAddInput.value.trim();
    if (!text) return;
    await storage.saveMemory({
      category: elMemoryCatSelect.value || "general",
      content: text,
      source: "user",
    });
    elMemoryAddInput.value = "";
    state.memories = await storage.listMemories();
    renderMemoriesPanel();
    showToast("已添加透明记忆卡");
  });

  // Skill Modal buttons
  $("btn-skill-modal-close").addEventListener("click", closeSkillModal);
  elSkillModal.addEventListener("click", (e) => {
    if (e.target === elSkillModal) closeSkillModal();
  });
  $("btn-skill-save").addEventListener("click", async () => {
    if (!state.editingSkillId) return;
    state.skillsOverride = await storage.saveSkillOverride(state.editingSkillId, elSkillEditorTextarea.value);
    renderSkillsPanel();
    closeSkillModal();
    showToast("自定义技能已保存");
  });
  $("btn-skill-reset").addEventListener("click", async () => {
    if (!state.editingSkillId) return;
    state.skillsOverride = await storage.resetSkillOverride(state.editingSkillId);
    renderSkillsPanel();
    closeSkillModal();
    showToast("已恢复为内置默认技能");
  });

  // Backup & Diagnostic export/import
  $("btn-export-backup").addEventListener("click", async () => {
    const includeKeys = Boolean($("chk-backup-keys")?.checked);
    const snap = await storage.getFullSnapshot();
    const json = exportJsonBackup(snap, { includeKeys });
    saveTextFile(`kaoyan_byok_backup_${todayStr()}.json`, "application/json", json);
  });
  $("import-backup-input").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await readBlobAsText(file);
      const res = await importJsonBackup(storage, text, { mode: "merge" });
      await hydrateAllFromStorage();
      showToast(`导入成功：错题 ${res.counts.mistakes}、会话 ${res.counts.threads}、记忆 ${res.counts.memories}`);
    } catch (err) {
      showToast(`导入失败：${err?.message || err}`);
    }
  });
  $("btn-export-diag").addEventListener("click", async () => {
    const logs = await storage.getDiagLogs();
    const bridge = getNativeBridge();
    const report = exportDiagnosticLog(logs, {
      version: bridge?.getAppVersion?.() || "BYOK Web 1.0",
      isNative: Boolean(bridge?.isNativeApp?.()),
      protocol: getActiveProfile()?.protocol || "",
      model: getActiveProfile()?.model || "",
      agentMode: state.settings?.agentMode || "agent",
    });
    saveTextFile(`kaoyan_diag_${todayStr()}.json`, "application/json", report);
  });

  // Topbar subject switch
  $("sub-math").addEventListener("click", () => applySubjectChrome("math"));
  $("sub-english").addEventListener("click", () => applySubjectChrome("english"));

  // Theme & More Popover
  elBtnThemeTrigger.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = elThemePopover.classList.contains("hidden");
    elThemePopover.classList.toggle("hidden", !willOpen);
    elBtnThemeTrigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });
  document.addEventListener("click", (e) => {
    if (!elThemePopover.classList.contains("hidden") && !elThemePopover.contains(e.target) && e.target !== elBtnThemeTrigger) {
      closeThemePopover();
    }
  });
  document.querySelectorAll("[data-theme-pref]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyTheme(btn.dataset.themePref, true);
      closeThemePopover();
    });
  });
  elBtnCompact.addEventListener("click", async () => {
    closeThemePopover();
    if (!state.activeThreadId) return;
    await storage.compactThread(state.activeThreadId);
    state.threads = await storage.listThreads();
    const thr = state.threads.find((t) => t.id === state.activeThreadId);
    renderThreadMessages(state.activeMessages, thr?.contextStartIndex || 0);
    updateTurnBadge();
    showToast("已轻装续聊：保留界面历史，下一轮将从新上下文出发");
  });

  // Open API Modal triggers
  $("btn-open-api-pop").addEventListener("click", () => {
    closeThemePopover();
    openApiModal();
  });
  $("btn-open-api-foot").addEventListener("click", () => {
    closeDrawer();
    openApiModal();
  });
  $("btn-model-trigger").addEventListener("click", () => openApiModal());
  $("btn-first-launch-config").addEventListener("click", () => openApiModal({ focusKey: true }));
  $("btn-first-launch-dismiss").addEventListener("click", () => {
    state.firstLaunchDismissed = true;
    elFirstLaunchBanner.classList.add("hidden");
  });

  // API Modal internals
  $("btn-api-modal-close").addEventListener("click", closeApiModal);
  elApiModal.addEventListener("click", (e) => {
    if (e.target === elApiModal) closeApiModal();
  });
  $("btn-profile-add").addEventListener("click", () => {
    syncCurrentFormToEditingProfile();
    const newProf = createProfileFromPreset("custom", { name: `方案 ${state.settings.apiProfiles.length + 1}` });
    state.settings.apiProfiles.push(newProf);
    loadProfileIntoForm(newProf);
    renderProfilePills();
  });
  $("btn-profile-del").addEventListener("click", () => {
    if (state.settings.apiProfiles.length <= 1) {
      showToast("至少保留一个配置方案");
      return;
    }
    state.settings.apiProfiles = state.settings.apiProfiles.filter((p) => p.id !== state.editingProfileId);
    if (!state.settings.apiProfiles.some((p) => p.id === state.settings.activeProfileId)) {
      state.settings.activeProfileId = state.settings.apiProfiles[0].id;
    }
    loadProfileIntoForm(state.settings.apiProfiles[0]);
    renderProfilePills();
  });
  elBtnToggleKeyVis.addEventListener("click", () => {
    const isPwd = elApiKeyInput.type === "password";
    elApiKeyInput.type = isPwd ? "text" : "password";
    elBtnToggleKeyVis.textContent = isPwd ? "隐藏" : "显示";
  });
  elApiProtocol.addEventListener("change", () => {
    renderModelCaps(elApiModelInput.value, elApiProtocol.value);
  });
  elApiModelInput.addEventListener("input", () => {
    renderModelCaps(elApiModelInput.value, elApiProtocol.value);
  });
  elApiModelSelect.addEventListener("change", () => {
    if (elApiModelSelect.value) {
      elApiModelInput.value = elApiModelSelect.value;
      renderModelCaps(elApiModelInput.value, elApiProtocol.value);
    }
  });
  $("btn-fetch-models").addEventListener("click", async () => {
    const prof = syncCurrentFormToEditingProfile();
    if (!prof) return;
    elApiTestStatus.textContent = "正在拉取模型列表…";
    elApiTestStatus.className = "api-test-status";
    try {
      const res = await fetchModelList(prof);
      prof.fetchedModels = res.models;
      populateModelSelect(prof.presetId || "custom", res.models, prof.model);
      elApiTestStatus.textContent = `已拉取 ${res.models.length} 个可用模型`;
      elApiTestStatus.className = "api-test-status ok";
    } catch (err) {
      elApiTestStatus.textContent = err?.message || "拉取失败";
      elApiTestStatus.className = "api-test-status err";
    }
  });
  $("btn-test-conn").addEventListener("click", async () => {
    const prof = syncCurrentFormToEditingProfile();
    if (!prof) return;
    elApiTestStatus.textContent = "正在测试连接…";
    elApiTestStatus.className = "api-test-status";
    const res = await testConnection(prof);
    if (res.ok && res.models.length) {
      prof.fetchedModels = res.models;
      populateModelSelect(prof.presetId || "custom", res.models, prof.model);
    }
    elApiTestStatus.textContent = res.ok ? `✅ ${res.message}` : `❌ ${res.message}`;
    elApiTestStatus.className = `api-test-status ${res.ok ? "ok" : "err"}`;
  });
  elEffortRange.addEventListener("input", () => {
    const idx = Number(elEffortRange.value);
    const lv = EFFORT_LEVELS[idx] || EFFORT_LEVELS[2];
    state.settings.effort = lv.key;
    renderEffortSlider(lv.key);
    syncApiStatusChrome();
  });
  elChkAgentMode.addEventListener("change", () => {
    state.settings.agentMode = elChkAgentMode.checked ? "agent" : "chat";
    syncApiStatusChrome();
  });
  document.querySelectorAll("[data-math-track]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settings.mathTrack = btn.dataset.mathTrack;
      renderTrackPills();
    });
  });
  document.querySelectorAll("[data-en-track]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settings.englishTrack = btn.dataset.enTrack;
      renderTrackPills();
    });
  });
  $("btn-api-save").addEventListener("click", async () => {
    const prof = syncCurrentFormToEditingProfile();
    if (prof) state.settings.activeProfileId = prof.id;
    state.settings.agentMode = elChkAgentMode.checked ? "agent" : "chat";
    await storage.saveSettings(state.settings);
    syncApiStatusChrome();
    applySubjectChrome(state.subject);
    renderSkillsPanel();
    closeApiModal();
    showToast(`已启用配置：${prof?.name || ""} (${prof?.model || ""})`);
  });

  // Write Mode Modal
  elBtnMode.addEventListener("click", () => {
    if (state.mode === "write") {
      setMode("readonly", "none");
      showToast("已切回只读安全审批模式");
    } else {
      elWriteModal.classList.remove("hidden");
    }
  });
  elWriteModal.addEventListener("click", (e) => {
    if (e.target === elWriteModal) elWriteModal.classList.add("hidden");
  });
  $("btn-write-once").addEventListener("click", () => {
    elWriteModal.classList.add("hidden");
    setMode("write", "once");
    showToast("已开启单次自动归档（本轮后自动回落只读）");
  });
  $("btn-write-timed").addEventListener("click", () => {
    elWriteModal.classList.add("hidden");
    setMode("write", "timed");
    showToast("已开启持续自动归档（30 分钟）");
  });
  $("btn-write-cancel").addEventListener("click", () => elWriteModal.classList.add("hidden"));

  // Attachment Modal & Inputs
  $("btn-attach").addEventListener("click", openAttachModal);
  elAttachModal.addEventListener("click", (e) => {
    if (e.target === elAttachModal) closeAttachModal();
  });
  for (const id of ["file-input-gallery", "file-input-camera", "file-input"]) {
    $(id).addEventListener("change", (e) => {
      handleSelectedFiles(e.target.files);
      e.target.value = "";
    });
  }
  document.querySelectorAll("[data-img-dim]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.settings.imgMaxDim = Number(btn.dataset.imgDim) || 1600;
      updateImgQualityUI();
      await storage.saveSettings(state.settings);
    });
  });
  elBtnImgQuality.addEventListener("click", async () => {
    const order = [1200, 1600, 2048];
    const next = order[(order.indexOf(state.settings.imgMaxDim) + 1) % order.length];
    state.settings.imgMaxDim = next;
    updateImgQualityUI();
    await storage.saveSettings(state.settings);
    showToast(`图片压缩画质已切至 ${next}px`);
  });

  // Crop Modal buttons
  setupCropCanvasInteractions();
  $("btn-crop-close").addEventListener("click", closeCropModal);
  $("btn-crop-original").addEventListener("click", closeCropModal);
  $("btn-crop-rot-left").addEventListener("click", () => {
    if (!cropState.sourceCanvas) return;
    cropState.sourceCanvas = rotateCanvas90(cropState.sourceCanvas, false);
    cropState.rect = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
    renderCropCanvas();
  });
  $("btn-crop-rot-right").addEventListener("click", () => {
    if (!cropState.sourceCanvas) return;
    cropState.sourceCanvas = rotateCanvas90(cropState.sourceCanvas, true);
    cropState.rect = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
    renderCropCanvas();
  });
  $("btn-crop-reset").addEventListener("click", () => {
    cropState.rect = { x: 0, y: 0, w: 1, h: 1 };
    renderCropCanvas();
  });
  $("btn-crop-confirm").addEventListener("click", () => {
    if (!cropState.sourceCanvas || !cropState.targetAtt) return;
    const src = cropState.sourceCanvas;
    const sx = Math.round(cropState.rect.x * src.width);
    const sy = Math.round(cropState.rect.y * src.height);
    const sw = Math.max(10, Math.round(cropState.rect.w * src.width));
    const sh = Math.max(10, Math.round(cropState.rect.h * src.height));
    const maxDim = state.settings?.imgMaxDim || 1600;
    const scale = sw > maxDim || sh > maxDim ? Math.min(maxDim / sw, maxDim / sh) : 1;
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(sw * scale));
    out.height = Math.max(1, Math.round(sh * scale));
    out.getContext("2d").drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const dataUrl = out.toDataURL("image/jpeg", 0.86);
    const base64 = dataUrl.split(",")[1] || "";
    cropState.targetAtt.dataUrl = dataUrl;
    cropState.targetAtt.base64 = base64;
    cropState.targetAtt.sizeBytes = Math.round((base64.length * 3) / 4);
    renderAttachmentBar();
    closeCropModal();
    showToast("已完成题目区域裁切");
  });

  // Lightbox buttons
  $("btn-lightbox-close").addEventListener("click", closeLightbox);
  elLightboxModal.addEventListener("click", (e) => {
    if (e.target === elLightboxModal || e.target === elLightboxStage) closeLightbox();
  });
  $("btn-lightbox-save").addEventListener("click", async () => {
    const p = state.lightboxPayload;
    if (!p) return;
    try {
      if (p.imgSrc) {
        saveDataUrlImage(p.imgSrc, p.filename || "kaoyan_image.jpg");
      } else if (p.svgEl) {
        const pngUrl = await svgElementToPngDataUrl(p.svgEl);
        saveDataUrlImage(pngUrl, p.filename || "kaoyan_plot.png");
      }
    } catch (err) {
      showToast(`保存失败：${err?.message || err}`);
    }
  });

  // Composer input, slash commands, paste images & keyboard shortcuts
  $("btn-slash-trigger").addEventListener("click", () => {
    if (state.slashOpen) closeSlashMenu();
    else openSlashMenu("", "button");
  });
  elBtnSend.addEventListener("click", () => sendPrompt());
  elBtnStop.addEventListener("click", stopGeneration);
  elBtnScrollBottom.addEventListener("click", () => scrollToBottom(true));
  elMessages.addEventListener("scroll", updateScrollState, { passive: true });

  elPrompt.addEventListener("input", () => {
    autoResizeTextarea();
    const pos = elPrompt.selectionStart || elPrompt.value.length;
    const before = elPrompt.value.slice(0, pos);
    const m = before.match(/(?:^|\s)(\/[a-zA-Z0-9_-]*)$/);
    if (m) {
      openSlashMenu(m[1].slice(1), "typing", pos - m[1].length, pos);
    } else if (state.slashOpen && state.slashSource === "typing") {
      closeSlashMenu();
    }
  });

  elPrompt.addEventListener("keydown", (e) => {
    if (state.slashOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.slashActiveIdx += 1;
        renderSlashMenu();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        state.slashActiveIdx -= 1;
        renderSlashMenu();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const item = state.slashFiltered[state.slashActiveIdx];
        if (item) insertShortcutCommand(item.prefix, "slash");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeSlashMenu();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendPrompt();
    }
  });

  elPrompt.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
      if (it.kind === "file") {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      handleSelectedFiles(files);
    }
  });

  // Global Alt+T effort cycle & Escape back handling
  document.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "t" || e.key === "T")) {
      e.preventDefault();
      cycleThinkingEffort();
    } else if (e.key === "Escape") {
      window.__kaoyanHandleBack();
    }
  });

  // Delegated click handlers inside #messages for code blocks & SVG/Mermaid diagrams
  elMessages.addEventListener("click", async (e) => {
    const copyBtn = e.target.closest(".btn-code-copy");
    if (copyBtn) {
      const code = copyBtn.closest(".code-block")?.querySelector("pre code")?.textContent || "";
      if (await copyTextToClipboard(code)) {
        copyBtn.innerHTML = `${svgIcon("check", 12)}<span>已复制</span>`;
        setTimeout(() => (copyBtn.innerHTML = `${svgIcon("copy", 12)}<span>复制</span>`), 1400);
      }
      return;
    }
    const wrapBtn = e.target.closest(".btn-code-wrap");
    if (wrapBtn) {
      const blk = wrapBtn.closest(".code-block");
      const wrapped = blk.classList.toggle("is-wrapped");
      wrapBtn.textContent = wrapped ? "不换行" : "自动换行";
      return;
    }
    const srcBtn = e.target.closest(".btn-diagram-source");
    if (srcBtn) {
      const card = srcBtn.closest(".diagram-card");
      card?.querySelector(".diagram-source")?.classList.toggle("hidden");
      return;
    }
    const zoomBtn = e.target.closest(".btn-diagram-zoom");
    if (zoomBtn) {
      const card = zoomBtn.closest(".diagram-card");
      const svg = card?.querySelector(".diagram-canvas svg");
      if (svg) openLightbox({ title: "示意图预览", svgEl: svg, filename: "kaoyan_diagram.png" });
    }
  });
  window.addEventListener("orientationchange", () => {
    const bridge = getNativeBridge();
    if (bridge && typeof bridge.getSafeInsetsJson === "function") {
      try {
        const ins = JSON.parse(bridge.getSafeInsetsJson() || "{}");
        const r = document.documentElement;
        r.style.setProperty("--native-safe-top", `${Number(ins.top) || 0}px`);
        r.style.setProperty("--native-safe-bottom", `${Number(ins.bottom) || 0}px`);
        r.style.setProperty("--native-safe-left", `${Number(ins.left) || 0}px`);
        r.style.setProperty("--native-safe-right", `${Number(ins.right) || 0}px`);
      } catch {}
    }
  });
}

// ── Bootstrapping ──────────────────────────────────────────────────────────

async function hydrateAllFromStorage() {
  const [settings, skillsOverride, threads, mistakes, memories] = await Promise.all([
    storage.getSettings(),
    storage.getSkillsOverride(),
    storage.listThreads(),
    storage.listMistakes(),
    storage.listMemories(),
  ]);
  const prevTheme = state.userMutatedTheme ? state.settings?.themePref : null;
  state.settings = settings;
  if (prevTheme) {
    state.settings.themePref = prevTheme;
    storage.saveSettings(state.settings).catch(() => {});
  }
  state.skillsOverride = skillsOverride;
  state.threads = threads;
  state.mistakes = mistakes;
  state.memories = memories;
  state.hydrated = true;

  applyTheme(state.settings.themePref || "light", false);
  syncApiStatusChrome();
  applySubjectChrome(state.subject);
  renderThreadList();
  renderMistakesPanel();
  renderMemoriesPanel();
  renderSkillsPanel();
  updateImgQualityUI();
  document.documentElement.dataset.bootReady = "1";
}

async function boot() {
  const bridge = getNativeBridge();
  if (elAppVersionLabel) {
    elAppVersionLabel.textContent = bridge?.getAppVersion?.() || "BYOK Web";
  }
  // Synchronous first-paint render with defaults so taps work immediately before IDB finishes
  syncApiStatusChrome();
  applySubjectChrome(state.subject);
  renderThreadList();
  renderMistakesPanel();
  renderMemoriesPanel();
  renderSkillsPanel();
  updateImgQualityUI();
  bindEvents();
  await hydrateAllFromStorage();
  await storage.appendDiagLog("info", "app_boot", {
    isNative: Boolean(bridge?.isNativeApp?.()),
    theme: state.settings?.themePref,
  });
}

boot();
