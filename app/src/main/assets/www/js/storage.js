/**
 * Local Virtual Vault, Transparent Memory Store, Settings & Export/Import.
 *
 * Uses IndexedDB (`kaoyan_byok_vault_v1`) in browser/Android WebView,
 * with automatic in-memory Map fallback for Node.js tests or restricted webviews.
 *
 * Pure ES module — zero DOM dependencies.
 */

import { createProfileFromPreset, redactSecrets } from "./providers.js";
import { todayStr, daysBetween } from "./fsrs.js";

export const DB_NAME = "kaoyan_byok_vault_v1";
export const DB_VERSION = 1;
export const BACKUP_SCHEMA_VERSION = "kaoyan_byok_backup_v1";
export const MAX_DIAG_LOGS = 150;

const STORES = ["kv", "threads", "messages", "mistakes", "notes", "memories"];

export function makeId(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createDefaultSettings() {
  const defaultProfile = createProfileFromPreset("deepseek", { id: "prof_default_deepseek" });
  const geminiProfile = createProfileFromPreset("gemini", { id: "prof_default_gemini" });
  return {
    apiProfiles: [defaultProfile, geminiProfile],
    activeProfileId: defaultProfile.id,
    mathTrack: "math123", // "math123" | "math_pro"
    englishTrack: "en1", // "en1" | "en2"
    agentMode: "agent", // "agent" | "chat"
    effort: "medium", // "off" | "low" | "medium" | "high"
    themePref: "light", // "system" | "light" | "dark" | "paper"
    imgMaxDim: 1600, // 1200 | 1600 | 2048
    examTargetDate: "2026-12-20",
  };
}

function deepClone(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

// ── Low-Level Driver (IndexedDB or In-Memory Map) ──────────────────────────

function createMemoryDriver() {
  const tables = new Map();
  for (const name of STORES) tables.set(name, new Map());

  return {
    kind: "memory",
    async get(store, key) {
      const rec = tables.get(store)?.get(key);
      return rec === undefined ? undefined : deepClone(rec);
    },
    async getAll(store) {
      const tbl = tables.get(store);
      return tbl ? Array.from(tbl.values()).map(deepClone) : [];
    },
    async put(store, key, value) {
      const tbl = tables.get(store);
      if (!tbl) throw new Error(`Unknown store: ${store}`);
      if (store === "kv") {
        tbl.set(key, deepClone(value));
      } else {
        tbl.set(value.id, deepClone(value));
      }
    },
    async del(store, key) {
      tables.get(store)?.delete(key);
    },
    async clear(store) {
      tables.get(store)?.clear();
    },
  };
}

function openIndexedDb(timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("IndexedDB open timed out"));
      }
    }, timeoutMs);
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) {
        db.createObjectStore("kv");
      }
      if (!db.objectStoreNames.contains("threads")) {
        const s = db.createObjectStore("threads", { keyPath: "id" });
        s.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("messages")) {
        const s = db.createObjectStore("messages", { keyPath: "id" });
        s.createIndex("threadId", "threadId", { unique: false });
      }
      if (!db.objectStoreNames.contains("mistakes")) {
        const s = db.createObjectStore("mistakes", { keyPath: "id" });
        s.createIndex("nextReview", "nextReview", { unique: false });
      }
      if (!db.objectStoreNames.contains("notes")) {
        const s = db.createObjectStore("notes", { keyPath: "id" });
        s.createIndex("path", "path", { unique: false });
      }
      if (!db.objectStoreNames.contains("memories")) {
        const s = db.createObjectStore("memories", { keyPath: "id" });
        s.createIndex("updatedAt", "updatedAt", { unique: false });
      }
    };
    req.onblocked = () => done(reject, new Error("IndexedDB open blocked"));
    req.onsuccess = () => done(resolve, req.result);
    req.onerror = () => done(reject, req.error || new Error("IndexedDB open failed"));
  });
}

function createIdbDriver(db) {
  function runTx(store, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const os = tx.objectStore(store);
      let out;
      try {
        out = fn(os);
      } catch (err) {
        reject(err);
        return;
      }
      if (out && typeof out.onsuccess !== "undefined") {
        out.onsuccess = () => resolve(out.result);
        out.onerror = () => reject(out.error || new Error("IDB request error"));
      } else {
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error || new Error("IDB tx error"));
      }
    });
  }

  return {
    kind: "indexeddb",
    get(store, key) {
      return runTx(store, "readonly", (os) => os.get(key));
    },
    getAll(store) {
      return runTx(store, "readonly", (os) => os.getAll());
    },
    put(store, key, value) {
      return runTx(store, "readwrite", (os) =>
        store === "kv" ? os.put(value, key) : os.put(value)
      );
    },
    del(store, key) {
      return runTx(store, "readwrite", (os) => os.delete(key));
    },
    clear(store) {
      return runTx(store, "readwrite", (os) => os.clear());
    },
  };
}

// ── High-Level Vault Storage API ───────────────────────────────────────────

export function createVaultStorage({ memoryOnly = false } = {}) {
  let driverPromise = null;

  async function getDriver() {
    if (!driverPromise) {
      driverPromise = (async () => {
        if (memoryOnly || typeof indexedDB === "undefined") {
          return createMemoryDriver();
        }
        try {
          const db = await openIndexedDb();
          return createIdbDriver(db);
        } catch {
          return createMemoryDriver();
        }
      })();
    }
    return driverPromise;
  }

  // ── Settings ──
  async function getSettings() {
    const d = await getDriver();
    const saved = await d.get("kv", "settings");
    const defaults = createDefaultSettings();
    if (!saved || typeof saved !== "object") {
      await d.put("kv", "settings", defaults);
      return defaults;
    }
    const merged = {
      ...defaults,
      ...saved,
      apiProfiles:
        Array.isArray(saved.apiProfiles) && saved.apiProfiles.length > 0
          ? saved.apiProfiles
          : defaults.apiProfiles,
    };
    if (!merged.apiProfiles.some((p) => p.id === merged.activeProfileId)) {
      merged.activeProfileId = merged.apiProfiles[0].id;
    }
    return merged;
  }

  async function saveSettings(nextSettings) {
    const d = await getDriver();
    const clean = deepClone(nextSettings);
    await d.put("kv", "settings", clean);
    return clean;
  }

  // ── Skills Override ──
  async function getSkillsOverride() {
    const d = await getDriver();
    const ov = await d.get("kv", "skillsOverride");
    return ov && typeof ov === "object" ? ov : {};
  }

  async function saveSkillOverride(skillId, body) {
    const d = await getDriver();
    const ov = await getSkillsOverride();
    ov[skillId] = {
      body: String(body || ""),
      userOwned: true,
      updatedAt: new Date().toISOString(),
    };
    await d.put("kv", "skillsOverride", ov);
    return ov;
  }

  async function resetSkillOverride(skillId) {
    const d = await getDriver();
    const ov = await getSkillsOverride();
    delete ov[skillId];
    await d.put("kv", "skillsOverride", ov);
    return ov;
  }

  // ── Threads & Messages ──
  async function listThreads() {
    const d = await getDriver();
    const all = await d.getAll("threads");
    return all.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function getThread(threadId) {
    const d = await getDriver();
    return (await d.get("threads", threadId)) || null;
  }

  async function saveThread(thread) {
    const d = await getDriver();
    const now = new Date().toISOString();
    const rec = {
      id: thread.id || makeId("thr"),
      title: String(thread.title || "新对话").slice(0, 80),
      subject: thread.subject === "english" ? "english" : "math",
      contextStartIndex: Number(thread.contextStartIndex || 0),
      createdAt: thread.createdAt || now,
      updatedAt: now,
    };
    await d.put("threads", rec.id, rec);
    return rec;
  }

  async function deleteThread(threadId) {
    const d = await getDriver();
    await d.del("threads", threadId);
    const allMsgs = await d.getAll("messages");
    for (const m of allMsgs) {
      if (m.threadId === threadId) {
        await d.del("messages", m.id);
      }
    }
  }

  async function listMessages(threadId) {
    const d = await getDriver();
    const all = await d.getAll("messages");
    return all
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => (a.seq || 0) - (b.seq || 0) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  }

  async function addMessage(msg) {
    const d = await getDriver();
    const existing = await listMessages(msg.threadId);
    const rec = {
      id: msg.id || makeId("msg"),
      threadId: msg.threadId,
      seq: msg.seq !== undefined ? msg.seq : existing.length + 1,
      role: msg.role === "assistant" ? "assistant" : "user",
      content: String(msg.content || ""),
      thinking: String(msg.thinking || ""),
      toolSteps: Array.isArray(msg.toolSteps) ? msg.toolSteps : [],
      plots: Array.isArray(msg.plots) ? msg.plots : [],
      attachmentsMeta: Array.isArray(msg.attachmentsMeta) ? msg.attachmentsMeta : [],
      mode: msg.mode || "readonly",
      model: msg.model || "",
      createdAt: msg.createdAt || new Date().toISOString(),
    };
    await d.put("messages", rec.id, rec);

    const thr = await getThread(msg.threadId);
    if (thr) {
      thr.updatedAt = new Date().toISOString();
      await d.put("threads", thr.id, thr);
    }
    return rec;
  }

  async function compactThread(threadId) {
    const thr = await getThread(threadId);
    if (!thr) return null;
    const msgs = await listMessages(threadId);
    thr.contextStartIndex = msgs.length;
    return saveThread(thr);
  }

  // ── Mistakes (FSRS Vault) ──
  async function listMistakes() {
    const d = await getDriver();
    const all = await d.getAll("mistakes");
    return all.sort((a, b) => String(a.nextReview || "").localeCompare(String(b.nextReview || "")));
  }

  async function getMistake(id) {
    const d = await getDriver();
    return (await d.get("mistakes", id)) || null;
  }

  async function saveMistake(mistake) {
    const d = await getDriver();
    const now = new Date().toISOString();
    const today = todayStr();
    const rec = {
      id: mistake.id || makeId("msk"),
      title: String(mistake.title || "未命名错题").trim(),
      subject: String(mistake.subject || "高等数学").trim(),
      chapter: String(mistake.chapter || "未分类").trim(),
      source: String(mistake.source || "日常刷题").trim(),
      problem: String(mistake.problem || "").trim(),
      userWork: String(mistake.userWork || mistake.user_work || "").trim(),
      solution: String(mistake.solution || "").trim(),
      rootCause: String(mistake.rootCause || mistake.root_cause || "").trim(),
      errorTags: Array.isArray(mistake.errorTags || mistake.error_tags)
        ? (mistake.errorTags || mistake.error_tags).map((t) => String(t).trim()).filter(Boolean)
        : [],
      score: Number(mistake.score ?? 0),
      maxScore: Number(mistake.maxScore ?? mistake.max_score ?? 15),
      status: String(mistake.status || "🔴 红灯"),
      stability: Number(mistake.stability ?? 1.0),
      difficulty: Number(mistake.difficulty ?? 6.5),
      reps: Number(mistake.reps ?? 1),
      lapses: Number(mistake.lapses ?? 0),
      created: mistake.created || today,
      lastReview: mistake.lastReview || mistake.last_review || today,
      nextReview: mistake.nextReview || mistake.next_review || today,
      reviewHistory: Array.isArray(mistake.reviewHistory) ? mistake.reviewHistory : [],
      updatedAt: now,
    };
    await d.put("mistakes", rec.id, rec);
    return rec;
  }

  async function deleteMistake(id) {
    const d = await getDriver();
    await d.del("mistakes", id);
  }

  async function getDueMistakes({ subject = "all", today = null, limit = 20 } = {}) {
    const refDate = today || todayStr();
    const all = await listMistakes();
    const filtered = all.filter((m) => {
      if (subject && subject !== "all") {
        const isEn = /英|english/i.test(String(m.subject || ""));
        if (subject === "english" && !isEn) return false;
        if (subject === "math" && isEn) return false;
      }
      const nextRev = m.nextReview || refDate;
      return daysBetween(nextRev, refDate) >= 0;
    });

    // Prioritize overdue longest + red light first
    filtered.sort((a, b) => {
      const aRed = String(a.status || "").includes("红") ? 0 : 1;
      const bRed = String(b.status || "").includes("红") ? 0 : 1;
      if (aRed !== bRed) return aRed - bRed;
      return String(a.nextReview || "").localeCompare(String(b.nextReview || ""));
    });

    return filtered.slice(0, limit).map((m) => ({
      ...m,
      overdueDays: Math.max(0, daysBetween(m.nextReview || refDate, refDate)),
    }));
  }

  async function getMistakeStats(today = null) {
    const refDate = today || todayStr();
    const all = await listMistakes();
    let dueCount = 0;
    let redCount = 0;
    let yellowCount = 0;
    let greenCount = 0;
    for (const m of all) {
      if (daysBetween(m.nextReview || refDate, refDate) >= 0) dueCount++;
      const st = String(m.status || "");
      if (st.includes("红")) redCount++;
      else if (st.includes("绿")) greenCount++;
      else yellowCount++;
    }
    return {
      total: all.length,
      dueCount,
      redCount,
      yellowCount,
      greenCount,
    };
  }

  // ── Notes ──
  async function listNotes() {
    const d = await getDriver();
    const all = await d.getAll("notes");
    return all.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function getNoteByPathOrId(pathOrId) {
    const key = String(pathOrId || "").trim();
    if (!key) return null;
    const all = await listNotes();
    return (
      all.find((n) => n.id === key || n.path === key || n.title === key) ||
      all.find((n) => n.path.toLowerCase().includes(key.toLowerCase()) || n.title.toLowerCase().includes(key.toLowerCase())) ||
      null
    );
  }

  async function upsertNote(note) {
    const d = await getDriver();
    const normPath = String(note.path || `notes/${note.title || "note"}.md`).trim().replace(/\\/g, "/");
    const existing = (await listNotes()).find((n) => (note.id && n.id === note.id) || n.path === normPath);
    const rec = {
      id: (existing && existing.id) || note.id || makeId("note"),
      path: normPath,
      title: String(note.title || normPath.split("/").pop() || "未命名笔记").trim(),
      subject: String(note.subject || "math").trim(),
      content: String(note.content || ""),
      tags: Array.isArray(note.tags) ? note.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      updatedAt: new Date().toISOString(),
    };
    await d.put("notes", rec.id, rec);
    return rec;
  }

  async function deleteNote(id) {
    const d = await getDriver();
    await d.del("notes", id);
  }

  // ── Transparent Memories ──
  async function listMemories(category = "all") {
    const d = await getDriver();
    const all = await d.getAll("memories");
    const filtered = category && category !== "all"
      ? all.filter((m) => m.category === category)
      : all;
    return filtered.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function saveMemory(mem) {
    const d = await getDriver();
    const validCats = new Set(["weakness", "habit", "progress", "general"]);
    const category = validCats.has(mem.category) ? mem.category : "general";
    const rec = {
      id: mem.id || makeId("mem"),
      category,
      content: String(mem.content || "").trim(),
      source: String(mem.source || "user").trim(),
      updatedAt: new Date().toISOString(),
    };
    if (!rec.content) throw new Error("记忆内容不能为空");
    await d.put("memories", rec.id, rec);
    return rec;
  }

  async function deleteMemory(id) {
    const d = await getDriver();
    await d.del("memories", id);
  }

  // ── Redacted Diagnostic Logs Ring Buffer ──
  async function getDiagLogs() {
    const d = await getDriver();
    const logs = await d.get("kv", "diagLogs");
    return Array.isArray(logs) ? logs : [];
  }

  async function appendDiagLog(level, event, detail = "") {
    const d = await getDriver();
    const logs = await getDiagLogs();
    logs.push({
      ts: new Date().toISOString(),
      level: String(level || "info"),
      event: redactSecrets(String(event || "")),
      detail: redactSecrets(typeof detail === "string" ? detail : JSON.stringify(detail || "")).slice(0, 600),
    });
    const trimmed = logs.length > MAX_DIAG_LOGS ? logs.slice(logs.length - MAX_DIAG_LOGS) : logs;
    await d.put("kv", "diagLogs", trimmed);
    return trimmed;
  }

  // ── Unified Search Across Local Vault ──
  async function searchVault(query, { scope = "all", limit = 8 } = {}) {
    const q = String(query || "").trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches = (haystack) => {
      if (!tokens.length) return true;
      const lower = String(haystack || "").toLowerCase();
      return tokens.every((tok) => lower.includes(tok));
    };

    const results = [];
    if (scope === "all" || scope === "mistakes") {
      const mistakes = await listMistakes();
      for (const m of mistakes) {
        const blob = `${m.title} ${m.subject} ${m.chapter} ${m.problem} ${m.rootCause} ${(m.errorTags || []).join(" ")}`;
        if (matches(blob)) {
          results.push({
            kind: "mistake",
            id: m.id,
            title: m.title,
            subject: m.subject,
            chapter: m.chapter,
            status: m.status,
            score: `${m.score}/${m.maxScore}`,
            nextReview: m.nextReview,
            snippet: m.problem.slice(0, 140),
          });
        }
      }
    }
    if (scope === "all" || scope === "notes") {
      const notes = await listNotes();
      for (const n of notes) {
        const blob = `${n.path} ${n.title} ${n.subject} ${n.content} ${(n.tags || []).join(" ")}`;
        if (matches(blob)) {
          results.push({
            kind: "note",
            id: n.id,
            path: n.path,
            title: n.title,
            subject: n.subject,
            snippet: n.content.slice(0, 160),
          });
        }
      }
    }
    if (scope === "all" || scope === "memories") {
      const memories = await listMemories();
      for (const mem of memories) {
        const blob = `${mem.category} ${mem.content}`;
        if (matches(blob)) {
          results.push({
            kind: "memory",
            id: mem.id,
            category: mem.category,
            content: mem.content,
          });
        }
      }
    }
    return results.slice(0, Math.max(1, Math.min(25, Number(limit) || 8)));
  }

  // ── Snapshot / Backup / Import ──
  async function getFullSnapshot() {
    const d = await getDriver();
    const [settings, skillsOverride, diagLogs, threads, messages, mistakes, notes, memories] =
      await Promise.all([
        getSettings(),
        getSkillsOverride(),
        getDiagLogs(),
        d.getAll("threads"),
        d.getAll("messages"),
        d.getAll("mistakes"),
        d.getAll("notes"),
        d.getAll("memories"),
      ]);
    return {
      settings,
      skillsOverride,
      diagLogs,
      threads,
      messages,
      mistakes,
      notes,
      memories,
    };
  }

  async function replaceOrMergeSnapshot(parsed, { mode = "merge" } = {}) {
    const d = await getDriver();
    const data = parsed.data;
    if (mode === "replace") {
      for (const s of ["threads", "messages", "mistakes", "notes", "memories"]) {
        await d.clear(s);
      }
    }

    if (data.settings && typeof data.settings === "object") {
      const currentSettings = await getSettings();
      const importedProfiles = Array.isArray(data.settings.apiProfiles)
        ? data.settings.apiProfiles
        : [];
      const existingKeyById = new Map(
        (currentSettings.apiProfiles || []).map((p) => [p.id, p.apiKey || ""])
      );
      const mergedProfiles = importedProfiles.length
        ? importedProfiles.map((p) => ({
            ...p,
            apiKey: p.apiKey || existingKeyById.get(p.id) || "",
          }))
        : currentSettings.apiProfiles;
      await saveSettings({
        ...currentSettings,
        ...data.settings,
        apiProfiles: mergedProfiles,
      });
    }

    if (data.skillsOverride && typeof data.skillsOverride === "object") {
      const currentOv = mode === "replace" ? {} : await getSkillsOverride();
      await d.put("kv", "skillsOverride", { ...currentOv, ...data.skillsOverride });
    }

    const counts = { threads: 0, messages: 0, mistakes: 0, notes: 0, memories: 0 };
    for (const storeName of ["threads", "messages", "mistakes", "notes", "memories"]) {
      const rows = Array.isArray(data[storeName]) ? data[storeName] : [];
      for (const row of rows) {
        if (row && row.id) {
          await d.put(storeName, row.id, row);
          counts[storeName]++;
        }
      }
    }
    return counts;
  }

  return {
    getDriver,
    getSettings,
    saveSettings,
    getSkillsOverride,
    saveSkillOverride,
    resetSkillOverride,
    listThreads,
    getThread,
    saveThread,
    deleteThread,
    listMessages,
    addMessage,
    compactThread,
    listMistakes,
    getMistake,
    saveMistake,
    deleteMistake,
    getDueMistakes,
    getMistakeStats,
    listNotes,
    getNoteByPathOrId,
    upsertNote,
    deleteNote,
    listMemories,
    saveMemory,
    deleteMemory,
    getDiagLogs,
    appendDiagLog,
    searchVault,
    getFullSnapshot,
    replaceOrMergeSnapshot,
  };
}

// ── Export & Import Pure Formatters ────────────────────────────────────────

function yamlQuote(val) {
  const s = String(val ?? "").replace(/\r?\n/g, " ").replace(/"/g, '\\"');
  return `"${s}"`;
}

/**
 * Format mistakes (with Obsidian Dataview + FSRS compatible YAML frontmatter),
 * notes, and memories into clean Obsidian-ready Markdown.
 */
export function exportObsidianMarkdown(vaultData = {}) {
  const mistakes = Array.isArray(vaultData.mistakes) ? vaultData.mistakes : [];
  const notes = Array.isArray(vaultData.notes) ? vaultData.notes : [];
  const memories = Array.isArray(vaultData.memories) ? vaultData.memories : [];
  const exportedAt = todayStr();

  const sections = [
    `# 考研工作台本机知识库导出 (${exportedAt})`,
    "",
    `> 共导出错题 **${mistakes.length}** 题、笔记 **${notes.length}** 篇、长期记忆卡 **${memories.length}** 条。`,
    "",
  ];

  if (mistakes.length) {
    sections.push("## 一、错题本（兼容 Obsidian Dataview & FSRS）", "");
    for (const m of mistakes) {
      const tags = (m.errorTags || []).length
        ? `\n${m.errorTags.map((t) => `  - ${yamlQuote(t)}`).join("\n")}`
        : " []";
      sections.push(
        "```yaml",
        "---",
        `title: ${yamlQuote(m.title)}`,
        `subject: ${m.subject || "高等数学"}`,
        `chapter: ${yamlQuote(m.chapter || "未分类")}`,
        `source: ${yamlQuote(m.source || "日常刷题")}`,
        `score: ${m.score ?? 0}`,
        `max_score: ${m.maxScore ?? 15}`,
        `status: ${yamlQuote(m.status || "🔴 红灯")}`,
        `error_tags:${tags}`,
        `created: ${m.created || exportedAt}`,
        `last_review: ${m.lastReview || exportedAt}`,
        `next_review: ${m.nextReview || exportedAt}`,
        `stability: ${m.stability ?? 1.0}`,
        `difficulty: ${m.difficulty ?? 6.5}`,
        `reps: ${m.reps ?? 1}`,
        `lapses: ${m.lapses ?? 0}`,
        "---",
        "```",
        "",
        `### ${m.title}（${m.status} · ${m.score}/${m.maxScore}）`,
        "",
        "#### 题目内容",
        "",
        m.problem || "（无题干记录）",
        ""
      );
      if (m.rootCause || m.userWork) {
        sections.push(
          `> [!failure]- 📌 一刷记录与扣分点（${m.created || exportedAt} | ${m.score}/${m.maxScore} 分）`,
          ...(m.rootCause ? [`> **核心错因**：${m.rootCause}`] : []),
          ...(m.userWork ? [`> **我的作答要点**：${m.userWork.replace(/\n/g, "\n> ")}`] : []),
          ""
        );
      }
      if (m.solution) {
        sections.push(
          "> [!success]- ✅ 满分示范解答",
          ...m.solution.split(/\r?\n/).map((line) => `> ${line}`),
          ""
        );
      }
      if (Array.isArray(m.reviewHistory) && m.reviewHistory.length) {
        sections.push("#### 复刷记录区", "");
        for (let i = m.reviewHistory.length - 1; i >= 0; i--) {
          const r = m.reviewHistory[i];
          sections.push(
            `> [!info]- 🔄 第 ${i + 2} 刷记录（${r.date || ""} | ${r.score}/${r.maxScore || 15} 分）`,
            ...(r.oldPitfallComparison ? [`> **旧坑对比**：${r.oldPitfallComparison}`] : []),
            ...(r.note ? [`> **复盘备注**：${r.note}`] : []),
            ""
          );
        }
      }
      sections.push("---", "");
    }
  }

  if (notes.length) {
    sections.push("## 二、学习笔记", "");
    for (const n of notes) {
      sections.push(`### ${n.title} (\`${n.path}\`)`, "", n.content || "", "", "---", "");
    }
  }

  if (memories.length) {
    sections.push("## 三、长期记忆卡（AI 记得关于你的事）", "");
    for (const mem of memories) {
      sections.push(`- **[${mem.category || "general"}]** ${mem.content}`);
    }
    sections.push("");
  }

  return sections.join("\n");
}

/**
 * Serialize full vault to JSON backup. Strips API keys by default (`includeKeys: false`).
 */
export function exportJsonBackup(vaultData, { includeKeys = false } = {}) {
  const cloned = deepClone(vaultData || {});
  if (!includeKeys && cloned.settings && Array.isArray(cloned.settings.apiProfiles)) {
    cloned.settings.apiProfiles = cloned.settings.apiProfiles.map((p) => ({
      ...p,
      apiKey: "",
    }));
  }
  const payload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    keysIncluded: Boolean(includeKeys),
    data: cloned,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Validate and import a JSON backup into a vault storage instance.
 */
export async function importJsonBackup(storage, jsonStr, { mode = "merge" } = {}) {
  let parsed;
  try {
    parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
  } catch {
    throw new Error("备份文件不是合法的 JSON 格式");
  }
  if (!parsed || parsed.schemaVersion !== BACKUP_SCHEMA_VERSION || !parsed.data || typeof parsed.data !== "object") {
    throw new Error("不支持的备份版本或结构损坏（缺少 kaoyan_byok_backup_v1 标识）");
  }
  const counts = await storage.replaceOrMergeSnapshot(parsed, { mode });
  return {
    ok: true,
    mode,
    exportedAt: parsed.exportedAt || null,
    counts,
  };
}

/**
 * Export double-redacted diagnostic log report safe for bug reporting.
 */
export function exportDiagnosticLog(logs = [], appMeta = {}) {
  const safeMeta = JSON.parse(redactSecrets(JSON.stringify(appMeta || {})));
  const safeLogs = (Array.isArray(logs) ? logs : []).map((entry) => ({
    ts: entry.ts || "",
    level: entry.level || "info",
    event: redactSecrets(entry.event || ""),
    detail: redactSecrets(entry.detail || ""),
  }));
  const report = {
    schema: "kaoyan_byok_diag_v1",
    generatedAt: new Date().toISOString(),
    app: safeMeta,
    entries: safeLogs,
  };
  return redactSecrets(JSON.stringify(report, null, 2));
}
