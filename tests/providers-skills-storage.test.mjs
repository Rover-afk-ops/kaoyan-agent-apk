import test from "node:test";
import assert from "node:assert/strict";

import {
  PROVIDER_PRESETS,
  detectModelCapabilities,
  redactSecrets,
} from "../app/src/main/assets/www/js/providers.js";
import {
  getManagedSkills,
  matchSlashSkill,
  buildAgentSystemPrompt,
} from "../app/src/main/assets/www/js/skills.js";
import {
  createVaultStorage,
  exportObsidianMarkdown,
  exportJsonBackup,
  importJsonBackup,
  exportDiagnosticLog,
} from "../app/src/main/assets/www/js/storage.js";

test("providers: 6 presets, capability detection, and secret redaction", () => {
  assert.equal(PROVIDER_PRESETS.length, 6);
  const ids = PROVIDER_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ["deepseek", "gemini", "siliconflow", "dashscope", "openrouter", "custom"]);

  const gemCaps = detectModelCapabilities("gemini-2.5-pro", "gemini");
  assert.equal(gemCaps.vision, true);
  assert.equal(gemCaps.supportsPdf, true);
  assert.equal(gemCaps.supportsEffort, true);

  const dsCaps = detectModelCapabilities("deepseek-chat", "openai");
  assert.equal(dsCaps.vision, false);
  assert.equal(dsCaps.supportsPdf, false);

  const vlCaps = detectModelCapabilities("Qwen/Qwen2.5-VL-72B-Instruct", "openai");
  assert.equal(vlCaps.vision, true);

  const leaky =
    "Authorization: Bearer sk-1234567890abcdef key=AIzaSyAbCdEfGhIjKlMnOpQrStUv x-api-key: sk-ant-secret987654321 ?key=secret_query_val";
  const redacted = redactSecrets(leaky);
  assert.ok(!redacted.includes("1234567890abcdef"));
  assert.ok(!redacted.includes("AbCdEfGhIjKlMnOpQrStUv"));
  assert.ok(!redacted.includes("secret987654321"));
  assert.ok(!redacted.includes("secret_query_val"));
  assert.ok(redacted.includes("[REDACTED]"));
});

test("skills: managed SKILL.md parameterization, userOwned override, and lean prompt", () => {
  const skills123 = getManagedSkills({}, { mathTrack: "math123", englishTrack: "en1" });
  assert.equal(skills123.length, 6);
  assert.ok(skills123.find((s) => s.id === "grade").body.includes("数一 / 数二 / 数三"));
  assert.ok(skills123.find((s) => s.id === "en").body.includes("图画/材料大作文 20 分制"));

  const skillsPro = getManagedSkills(
    { grade: { body: "CUSTOM GRADE PROMPT", userOwned: true } },
    { mathTrack: "math_pro", englishTrack: "en2" }
  );
  const customGrade = skillsPro.find((s) => s.id === "grade");
  assert.equal(customGrade.userOwned, true);
  assert.equal(customGrade.body, "CUSTOM GRADE PROMPT");
  assert.ok(customGrade.defaultBody.includes("数分 / 高代"));
  assert.ok(skillsPro.find((s) => s.id === "en").body.includes("图表大作文 15 分制"));

  assert.equal(matchSlashSkill("/grade 请批改这道题").id, "grade");
  assert.equal(matchSlashSkill("/write 帮我润色作文").id, "en");

  // Lean agent prompt must NOT inline full SKILL.md body
  const matched = matchSlashSkill("/grade 帮我批改", {}, { mathTrack: "math123", englishTrack: "en1" });
  const agentPrompt = buildAgentSystemPrompt({
    subject: "math",
    tracks: { mathTrack: "math123", englishTrack: "en1" },
    memories: [{ category: "weakness", content: "经常漏写闭区间连续前提" }],
    dueStats: { total: 4, dueCount: 2, redCount: 1, yellowCount: 2, greenCount: 1 },
    agentMode: "agent",
    matchedSkill: matched,
  });
  assert.ok(agentPrompt.includes("load_skill"));
  assert.ok(agentPrompt.includes("经常漏写闭区间连续前提"));
  assert.ok(!agentPrompt.includes("阶段一：原样转写与 5 秒核对"), "Agent system prompt should stay lean");

  // Chat mode injects matched skill body
  const chatPrompt = buildAgentSystemPrompt({
    subject: "math",
    tracks: { mathTrack: "math123", englishTrack: "en1" },
    agentMode: "chat",
    matchedSkill: matched,
  });
  assert.ok(chatPrompt.includes("阶段一：原样转写与 5 秒核对"));
});

test("storage: CRUD, compactThread, due mistakes, Obsidian export, JSON backup/import & diag redaction", async () => {
  const vault = createVaultStorage({ memoryOnly: true });

  // Settings with secret key
  const settings = await vault.getSettings();
  settings.apiProfiles[0].apiKey = "sk-live-supersecret99999";
  await vault.saveSettings(settings);

  // Thread + messages + compactThread
  const thr = await vault.saveThread({ title: "中值定理", subject: "math" });
  await vault.addMessage({ threadId: thr.id, role: "user", content: "第一轮" });
  await vault.addMessage({ threadId: thr.id, role: "assistant", content: "回复一" });
  const compacted = await vault.compactThread(thr.id);
  assert.equal(compacted.contextStartIndex, 2);

  // Mistakes & FSRS due
  await vault.saveMistake({
    title: "拉格朗日中值定理构造",
    subject: "高等数学",
    chapter: "03_微分中值定理",
    problem: "证明存在 ξ ∈ (a,b) 使 f'(ξ)=...",
    solution: "构造辅助函数 F(x)=...",
    rootCause: "构造方向看反",
    errorTags: ["辅助函数构造"],
    score: 8,
    maxScore: 15,
    status: "🔴 红灯",
    nextReview: "2026-12-05",
  });
  await vault.saveMistake({
    title: "矩阵相似对角化",
    subject: "线性代数",
    chapter: "05_特征值",
    problem: "求正交矩阵 Q...",
    solution: "施密特正交化...",
    score: 14,
    maxScore: 15,
    status: "🟢 绿灯",
    nextReview: "2026-12-20",
  });

  const due = await vault.getDueMistakes({ today: "2026-12-08" });
  assert.equal(due.length, 1);
  assert.equal(due[0].title, "拉格朗日中值定理构造");
  assert.equal(due[0].overdueDays, 3);

  // Notes & Transparent Memories
  await vault.upsertNote({ path: "math/notes/03_总结.md", title: "中值定理总结", content: "罗尔→拉格朗日→柯西" });
  await vault.saveMemory({ category: "weakness", content: "分部积分常漏负号" });

  // Search
  const found = await vault.searchVault("中值定理");
  assert.ok(found.length >= 2);

  // Obsidian Markdown export
  const snap = await vault.getFullSnapshot();
  const md = exportObsidianMarkdown(snap);
  assert.ok(md.includes("next_review: 2026-12-05"));
  assert.ok(md.includes('status: "🔴 红灯"'));
  assert.ok(md.includes("分部积分常漏负号"));

  // JSON Backup strips API keys by default!
  const backupNoKeys = exportJsonBackup(snap, { includeKeys: false });
  assert.ok(!backupNoKeys.includes("sk-live-supersecret99999"));

  const backupWithKeys = exportJsonBackup(snap, { includeKeys: true });
  assert.ok(backupWithKeys.includes("sk-live-supersecret99999"));

  // Import into a fresh vault with an existing key preserves existing key when importing key-stripped backup
  const vault2 = createVaultStorage({ memoryOnly: true });
  const s2 = await vault2.getSettings();
  s2.apiProfiles[0].apiKey = "sk-keep-my-existing-key-123";
  await vault2.saveSettings(s2);

  const imp = await importJsonBackup(vault2, backupNoKeys, { mode: "merge" });
  assert.equal(imp.ok, true);
  assert.equal(imp.counts.mistakes, 2);
  assert.equal((await vault2.getSettings()).apiProfiles[0].apiKey, "sk-keep-my-existing-key-123");

  // Diagnostic logs redact secrets
  await vault.appendDiagLog("error", "auth_fail", "failed with Bearer sk-secret-token-777777");
  const diagStr = exportDiagnosticLog(await vault.getDiagLogs(), { keyHint: "AIzaSyLeak12345678901234" });
  assert.ok(!diagStr.includes("sk-secret-token-777777"));
  assert.ok(!diagStr.includes("AIzaSyLeak12345678901234"));
});
