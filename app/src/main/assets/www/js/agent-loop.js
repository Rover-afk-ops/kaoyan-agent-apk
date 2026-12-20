/**
 * True On-Device ReAct Agent Engine & SafetyGate.
 *
 * Implements 11 local tools (7 read-only + 4 SafetyGate-guarded write tools),
 * multi-step ReAct loop (up to maxSteps=8), interactive write approval in readonly mode,
 * and automatic graceful fallback when an LLM endpoint does not support Function Calling.
 *
 * Pure ES module — zero DOM dependencies.
 */

import { computeFsrs, todayStr } from "./fsrs.js";
import { runEvalMath, renderPlotSvg } from "./math-tools.js";
import { getManagedSkills, getSkillById, matchSlashSkill, buildAgentSystemPrompt } from "./skills.js";
import { streamChat, ApiClientError } from "./api-client.js";

export const READ_ONLY_TOOLS = new Set([
  "load_skill",
  "search_vault",
  "read_note",
  "get_due_reviews",
  "list_memories",
  "eval_math",
  "render_plot",
]);

export const WRITE_TOOLS = new Set([
  "save_mistake",
  "record_review_result",
  "upsert_note",
  "save_memory",
]);

export const TOOL_LABELS = Object.freeze({
  load_skill: "加载教学技能",
  search_vault: "检索本地知识库",
  read_note: "读取笔记 / 错题详情",
  get_due_reviews: "查看到期错题",
  list_memories: "查看长期记忆卡",
  eval_math: "本机数学验算",
  render_plot: "绘制 2D 函数图像",
  save_mistake: "归档新错题 (FSRS)",
  record_review_result: "记录复刷并更新 FSRS",
  upsert_note: "保存学习笔记",
  save_memory: "写入透明记忆卡",
});

export const AGENT_TOOL_DEFINITIONS = Object.freeze([
  {
    name: "load_skill",
    description:
      "按需加载指定考研教学技能（SKILL.md）的完整操作规程。遇到 /grade、/ask、/review、/today、/summary、/en 或对应学习场景时调用。",
    parameters: {
      type: "object",
      properties: {
        skill_id: {
          type: "string",
          description: "技能 ID：grade | ask | review | today | summary | en",
          enum: ["grade", "ask", "review", "today", "summary", "en"],
        },
      },
      required: ["skill_id"],
    },
  },
  {
    name: "search_vault",
    description: "按关键词搜索本机错题本、学习笔记与透明记忆卡。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "搜索关键词（留空则按时间返回最近条目）" },
        scope: {
          type: "string",
          description: "搜索范围：all | mistakes | notes | memories",
          enum: ["all", "mistakes", "notes", "memories"],
        },
        limit: { type: "number", description: "最多返回条数（默认 8）" },
      },
      required: ["query"],
    },
  },
  {
    name: "read_note",
    description: "读取某条本地学习笔记或错题的完整正文（包含历史作答与复刷记录）。",
    parameters: {
      type: "object",
      properties: {
        path_or_id: { type: "string", description: "错题 ID、笔记 ID、路径或标题关键词" },
      },
      required: ["path_or_id"],
    },
  },
  {
    name: "get_due_reviews",
    description:
      "拉取本机 FSRS 到期错题清单。默认 spoiler_free=true 不返回一刷错因和答案以防剧透。",
    parameters: {
      type: "object",
      properties: {
        subject: {
          type: "string",
          description: "科目筛选：all | math | english",
          enum: ["all", "math", "english"],
        },
        limit: { type: "number", description: "返回上限（默认 5）" },
        spoiler_free: {
          type: "boolean",
          description: "是否隐藏错因与答案以防剧透（默认 true）",
        },
      },
      required: [],
    },
  },
  {
    name: "list_memories",
    description: "读取用户的透明长期记忆卡（高频薄弱红线、备考习惯、进度目标）。",
    parameters: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "分类筛选：all | weakness | habit | progress | general",
          enum: ["all", "weakness", "habit", "progress", "general"],
        },
      },
      required: [],
    },
  },
  {
    name: "eval_math",
    description:
      "在本机精确执行数学数值计算与验算：支持公式求值(evaluate)、定积分(integrate)、一/二阶数值导数(derivative)、区间求根(solve_root)、矩阵行列式/逆/迹/转置/2x2特征值(matrix)。批改或推导含具体数值时务必调用验算！",
    parameters: {
      type: "object",
      properties: {
        op: {
          type: "string",
          description: "运算类型",
          enum: ["evaluate", "integrate", "derivative", "solve_root", "matrix"],
        },
        expr: {
          type: "string",
          description: "数学表达式，如 'sin(x)/x'、'x^2 * exp(-x)'、'ln(1+x)'",
        },
        variable: { type: "string", description: "自变量名（默认 'x'）" },
        a: { type: "number", description: "积分下限或求根区间左端点" },
        b: { type: "number", description: "积分上限或求根区间右端点" },
        x0: { type: "number", description: "求导点 x0" },
        vars: { type: "object", description: "evaluate 时的变量赋值，如 {\"x\": 2}" },
        matrix: {
          type: "array",
          description: "matrix 运算时的二维方阵数组，如 [[1,2],[3,4]]",
          items: { type: "array", items: { type: "number" } },
        },
      },
      required: ["op"],
    },
  },
  {
    name: "render_plot",
    description:
      "在本机绘制高清响应式 2D 数学函数图像并嵌入回复中。适合展示极限震荡、间断点、定积分阴影面积、渐近线、导数切线与反例几何形态。",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "图表标题" },
        xMin: { type: "number", description: "x 轴最小值" },
        xMax: { type: "number", description: "x 轴最大值" },
        yMin: { type: "number", description: "y 轴最小值（可选，不填则自动适配）" },
        yMax: { type: "number", description: "y 轴最大值（可选，不填则自动适配）" },
        functions: {
          type: "array",
          description: "函数列表，每项含 expr（关于 x 的表达式）与 label",
          items: {
            type: "object",
            properties: {
              expr: { type: "string", description: "函数表达式，如 'sin(x)/x'" },
              label: { type: "string", description: "图例标签" },
              color: { type: "string", description: "可选十六进制颜色" },
            },
            required: ["expr"],
          },
        },
        shade: {
          type: "object",
          description: "可选定积分阴影区 { expr, a, b }",
          properties: {
            expr: { type: "string" },
            a: { type: "number" },
            b: { type: "number" },
          },
        },
        points: {
          type: "array",
          description: "可选关键点标注列表 [{ x, y, label, hollow }]",
          items: {
            type: "object",
            properties: {
              x: { type: "number" },
              y: { type: "number" },
              label: { type: "string" },
              hollow: { type: "boolean" },
            },
            required: ["x", "y"],
          },
        },
        asymptotes: {
          type: "array",
          description: "可选垂直渐近线 x 坐标数组",
          items: { type: "number" },
        },
      },
      required: ["title", "xMin", "xMax", "functions"],
    },
  },
  {
    name: "save_mistake",
    description:
      "将批改完成的错题归档至本机错题本，并自动运行 FSRS 算法计算红/黄/绿灯状态与下次复习日期。",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "简短题目标题（6-20字）" },
        subject: { type: "string", description: "科目名，如 高等数学 / 数学分析 / 高等代数 / 线性代数 / 英语一" },
        chapter: { type: "string", description: "所属章节名" },
        source: { type: "string", description: "来源（默认 日常刷题）" },
        problem: { type: "string", description: "完整原题 LaTeX / 题干（供盲测复刷）" },
        user_work: { type: "string", description: "用户本次作答与扣分要点" },
        solution: { type: "string", description: "通法满分示范解答与逆向破题思路" },
        root_cause: { type: "string", description: "一句话核心错因总结" },
        error_tags: {
          type: "array",
          description: "1-3 个具体错因标签",
          items: { type: "string" },
        },
        score: { type: "number", description: "本次得分" },
        max_score: { type: "number", description: "满分分值（默认 15）" },
      },
      required: ["title", "subject", "chapter", "problem", "solution", "score"],
    },
  },
  {
    name: "record_review_result",
    description: "记录某道已有错题的复刷得分与旧坑对比，并用 FSRS 更新其下次复习日期。",
    parameters: {
      type: "object",
      properties: {
        mistake_id: { type: "string", description: "目标错题 ID" },
        score: { type: "number", description: "本次复刷得分" },
        max_score: { type: "number", description: "满分（默认沿用原题满分 15）" },
        old_pitfall_comparison: { type: "string", description: "一刷 vs 本刷旧坑对比摘要" },
        note: { type: "string", description: "本次复盘备注" },
      },
      required: ["mistake_id", "score"],
    },
  },
  {
    name: "upsert_note",
    description: "在本机知识库创建或更新一篇 Markdown 学习笔记（如章节四维总结、核心定理卡片）。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "虚拟路径，如 math/notes/02_数列极限_章节总结.md" },
        title: { type: "string", description: "笔记标题" },
        subject: { type: "string", description: "math | english" },
        content: { type: "string", description: "Markdown 正文内容" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["path", "title", "content"],
    },
  },
  {
    name: "save_memory",
    description:
      "写入一条精炼的透明记忆卡（用户在侧边栏随时可见、可改、可删），用于长期记住高频薄弱红线、备考节奏或偏好。",
    parameters: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "分类：weakness(薄弱红线) | habit(学习偏好) | progress(备考进度) | general",
          enum: ["weakness", "habit", "progress", "general"],
        },
        content: { type: "string", description: "精炼的一句话记忆（<=120字）" },
        id: { type: "string", description: "可选：更新已有记忆卡 ID" },
      },
      required: ["category", "content"],
    },
  },
]);

export function summarizeWriteToolAction(toolName, args = {}) {
  switch (toolName) {
    case "save_mistake": {
      const score = args.score ?? "?";
      const maxScore = args.max_score ?? 15;
      return `归档错题《${args.title || "未命名"}》（${args.subject || "数学"} · ${args.chapter || "未分类"}，得分 ${score}/${maxScore}）`;
    }
    case "record_review_result":
      return `记录复刷成绩（错题 ${args.mistake_id || "?"}，本次得分 ${args.score ?? "?"}/${args.max_score ?? 15}，自动更新 FSRS 调度）`;
    case "upsert_note":
      return `写入本地笔记《${args.title || args.path || "未命名"}》(${args.path || ""})`;
    case "save_memory":
      return `保存长期记忆卡 [${args.category || "general"}]：${String(args.content || "").slice(0, 80)}`;
    default:
      return `执行写入工具 ${toolName}`;
  }
}

export function summarizeToolResult(toolName, res) {
  if (!res || typeof res !== "object") return "完成";
  if (res.rejected_by_user) return "用户已拒绝写入";
  if (res.ok === false) return res.error || "执行失败";
  switch (toolName) {
    case "load_skill":
      return `已加载 ${res.cmd || res.skill_id}（${res.title || ""}）`;
    case "search_vault":
      return `命中 ${Array.isArray(res.results) ? res.results.length : 0} 条记录`;
    case "read_note":
      return res.found ? `已读取《${res.item?.title || ""}》` : "未找到对应记录";
    case "get_due_reviews":
      return `今日到期 ${Array.isArray(res.due) ? res.due.length : 0} 题（总错题 ${res.stats?.total || 0}）`;
    case "list_memories":
      return `读取 ${Array.isArray(res.memories) ? res.memories.length : 0} 条记忆卡`;
    case "eval_math":
      if (res.op === "matrix") return `det=${res.determinant}, tr=${res.trace}`;
      if (res.op === "solve_root") return `根: [${(res.roots || []).map((r) => Number(r).toFixed(5)).join(", ")}]`;
      if (res.op === "derivative") return `f'=${Number(res.first).toFixed(6)}, f''=${Number(res.second).toFixed(6)}`;
      return `结果 ≈ ${typeof res.value === "number" ? Number(res.value.toPrecision(10)) : res.value}`;
    case "render_plot":
      return `已生成矢量图《${res.title || "函数图像"}》`;
    case "save_mistake":
      return `已入库 · ${res.mistake?.status || ""} · 下次复习 ${res.mistake?.nextReview || ""}`;
    case "record_review_result":
      return `已更新 FSRS · ${res.mistake?.status || ""} · 下次复习 ${res.mistake?.nextReview || ""}`;
    case "upsert_note":
      return `已保存至 ${res.note?.path || ""}`;
    case "save_memory":
      return `已保存记忆卡 (${res.memory?.category || "general"})`;
    default:
      return "完成";
  }
}

/**
 * Execute a single local agent tool with SafetyGate enforcement.
 */
export async function executeLocalTool({
  toolName,
  args = {},
  storage,
  tracks = {},
  mode = "readonly",
  onApprovalRequired = null,
  onPlotRendered = null,
  today = null,
}) {
  const isWrite = WRITE_TOOLS.has(toolName);
  const isRead = READ_ONLY_TOOLS.has(toolName);

  if (!isRead && !isWrite) {
    return { ok: false, error: `未知本地工具: ${toolName}` };
  }

  // SafetyGate for Write Tools in readonly mode
  if (isWrite && mode !== "write") {
    const summary = summarizeWriteToolAction(toolName, args);
    let approved = false;
    if (typeof onApprovalRequired === "function") {
      approved = Boolean(await onApprovalRequired({ toolName, args, summary }));
    }
    if (!approved) {
      await storage.appendDiagLog?.("info", `safety_gate_rejected:${toolName}`, summary);
      return {
        ok: false,
        rejected_by_user: true,
        message: "用户拒绝了本次本地写入操作。请尊重用户选择，仅在回复中展示结果即可，不要重复调用该写入工具。",
      };
    }
    await storage.appendDiagLog?.("info", `safety_gate_approved:${toolName}`, summary);
  }

  try {
    switch (toolName) {
      case "load_skill": {
        const overrides = await storage.getSkillsOverride();
        const skill = getSkillById(args.skill_id, overrides, tracks);
        if (!skill) {
          return { ok: false, error: `找不到技能: ${args.skill_id}` };
        }
        return {
          ok: true,
          skill_id: skill.id,
          cmd: skill.cmd,
          title: skill.title,
          userOwned: skill.userOwned,
          instructions: skill.body,
        };
      }

      case "search_vault": {
        const results = await storage.searchVault(args.query || "", {
          scope: args.scope || "all",
          limit: args.limit || 8,
        });
        return { ok: true, query: args.query || "", results };
      }

      case "read_note": {
        const key = String(args.path_or_id || "").trim();
        let mistake = await storage.getMistake(key);
        if (!mistake) {
          const allMistakes = await storage.listMistakes();
          mistake = allMistakes.find(
            (m) => m.title.toLowerCase() === key.toLowerCase() || m.title.toLowerCase().includes(key.toLowerCase())
          ) || null;
        }
        if (mistake) {
          return { ok: true, found: true, kind: "mistake", item: mistake };
        }
        const note = await storage.getNoteByPathOrId(key);
        if (note) {
          return { ok: true, found: true, kind: "note", item: note };
        }
        return { ok: true, found: false, message: `未找到 "${key}" 对应的错题或笔记` };
      }

      case "get_due_reviews": {
        const spoilerFree = args.spoiler_free !== false;
        const refToday = today || todayStr();
        const [dueList, stats] = await Promise.all([
          storage.getDueMistakes({
            subject: args.subject || "all",
            today: refToday,
            limit: Math.max(1, Math.min(20, Number(args.limit) || 5)),
          }),
          storage.getMistakeStats(refToday),
        ]);
        const due = dueList.map((m) =>
          spoilerFree
            ? {
                id: m.id,
                title: m.title,
                subject: m.subject,
                chapter: m.chapter,
                status: m.status,
                lastReview: m.lastReview,
                nextReview: m.nextReview,
                overdueDays: m.overdueDays,
                reps: m.reps,
                problem: m.problem,
              }
            : m
        );
        return { ok: true, today: refToday, stats, due };
      }

      case "list_memories": {
        const memories = await storage.listMemories(args.category || "all");
        return { ok: true, memories };
      }

      case "eval_math": {
        const res = runEvalMath(args);
        return { ok: true, ...res };
      }

      case "render_plot": {
        const svg = renderPlotSvg(args);
        const plotRecord = {
          id: `plot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          title: String(args.title || "函数图像"),
          svg,
        };
        if (typeof onPlotRendered === "function") {
          onPlotRendered(plotRecord);
        }
        return {
          ok: true,
          rendered: true,
          plot_id: plotRecord.id,
          title: plotRecord.title,
          note: "图像已直接渲染并嵌入用户界面，无需在正文中重复输出原始 SVG 代码，请结合图像特征讲解核心直觉。",
        };
      }

      case "save_mistake": {
        const maxScore = Number(args.max_score || 15);
        const score = Number(args.score ?? 0);
        const refToday = today || todayStr();
        const fsrs = computeFsrs({
          score,
          maxScore,
          reps: 0,
          lapses: 0,
          today: refToday,
        });
        const saved = await storage.saveMistake({
          title: args.title,
          subject: args.subject || "高等数学",
          chapter: args.chapter || "未分类",
          source: args.source || "日常刷题",
          problem: args.problem || "",
          userWork: args.user_work || "",
          solution: args.solution || "",
          rootCause: args.root_cause || "",
          errorTags: Array.isArray(args.error_tags) ? args.error_tags : [],
          score: fsrs.score,
          maxScore: fsrs.max_score,
          status: fsrs.status,
          stability: fsrs.stability,
          difficulty: fsrs.difficulty,
          reps: fsrs.reps,
          lapses: fsrs.lapses,
          created: refToday,
          lastReview: fsrs.last_review,
          nextReview: fsrs.next_review,
        });
        return { ok: true, mistake: saved, fsrs };
      }

      case "record_review_result": {
        const existing = await storage.getMistake(args.mistake_id);
        if (!existing) {
          return { ok: false, error: `找不到错题 ID: ${args.mistake_id}` };
        }
        const maxScore = Number(args.max_score || existing.maxScore || 15);
        const score = Number(args.score ?? 0);
        const refToday = today || todayStr();
        const fsrs = computeFsrs({
          score,
          maxScore,
          stability: existing.stability,
          difficulty: existing.difficulty,
          reps: existing.reps,
          lapses: existing.lapses,
          today: refToday,
          lastReview: existing.lastReview,
        });
        const history = Array.isArray(existing.reviewHistory) ? existing.reviewHistory.slice() : [];
        history.push({
          date: refToday,
          score: fsrs.score,
          maxScore: fsrs.max_score,
          status: fsrs.status,
          oldPitfallComparison: String(args.old_pitfall_comparison || ""),
          note: String(args.note || ""),
        });
        const updated = await storage.saveMistake({
          ...existing,
          score: fsrs.score,
          maxScore: fsrs.max_score,
          status: fsrs.status,
          stability: fsrs.stability,
          difficulty: fsrs.difficulty,
          reps: fsrs.reps,
          lapses: fsrs.lapses,
          lastReview: fsrs.last_review,
          nextReview: fsrs.next_review,
          reviewHistory: history,
        });
        return { ok: true, mistake: updated, fsrs };
      }

      case "upsert_note": {
        const note = await storage.upsertNote({
          path: args.path,
          title: args.title,
          subject: args.subject || "math",
          content: args.content,
          tags: Array.isArray(args.tags) ? args.tags : [],
        });
        return { ok: true, note };
      }

      case "save_memory": {
        const memory = await storage.saveMemory({
          id: args.id || undefined,
          category: args.category || "general",
          content: args.content,
          source: "agent",
        });
        return { ok: true, memory };
      }

      default:
        return { ok: false, error: `未实现工具: ${toolName}` };
    }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

// ── ReAct Agent Turn Orchestrator ──────────────────────────────────────────

export async function runAgentTurn({
  profile,
  historyMessages = [],
  userMessage,
  attachments = [],
  subject = "math",
  tracks = {},
  mode = "readonly",
  agentMode = "agent",
  effort = "medium",
  storage,
  maxSteps = 8,
  signal = null,
  fetchImpl = null,
  streamChatImpl = null,
  today = null,
  onToken = null,
  onThinking = null,
  onStepUpdate = null,
  onApprovalRequired = null,
  onPlotRendered = null,
  onFallbackNotice = null,
  onStatusChange = null,
}) {
  const doStreamChat = streamChatImpl || streamChat;
  const refToday = today || todayStr();

  const [skillsOverride, memories, dueStats] = await Promise.all([
    storage.getSkillsOverride(),
    storage.listMemories("all"),
    storage.getMistakeStats(refToday),
  ]);
  const managedSkills = getManagedSkills(skillsOverride, tracks);
  const matchedSkill = matchSlashSkill(userMessage, skillsOverride, tracks);

  const buildPromptForMode = (effectiveAgentMode) =>
    buildAgentSystemPrompt({
      subject,
      tracks,
      skills: managedSkills,
      memories,
      dueStats,
      mode,
      agentMode: effectiveAgentMode,
      matchedSkill,
      today: refToday,
    });

  const workingMessages = [
    ...historyMessages.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || ""),
    })),
    {
      role: "user",
      content: String(userMessage || ""),
      attachments,
    },
  ];

  const toolSteps = [];
  const plots = [];
  let combinedText = "";
  let combinedThinking = "";
  let lastUsage = null;
  let fallbackUsed = false;

  const emitSteps = () => {
    if (onStepUpdate) onStepUpdate(toolSteps.slice());
  };

  // Direct chat mode (single call, no tool loop)
  if (agentMode !== "agent") {
    if (onStatusChange) onStatusChange("正在生成回复…");
    const systemPrompt = buildPromptForMode("chat");
    const res = await doStreamChat({
      profile,
      messages: workingMessages,
      systemPrompt,
      tools: [],
      effort,
      signal,
      fetchImpl,
      onToken: (tok) => {
        combinedText += tok;
        if (onToken) onToken(tok, combinedText);
      },
      onThinking: (th) => {
        combinedThinking += th;
        if (onThinking) onThinking(th, combinedThinking);
      },
    });
    return {
      text: res.text || combinedText,
      thinking: res.thinking || combinedThinking,
      toolSteps,
      plots,
      usage: res.usage || null,
      fallbackUsed: false,
    };
  }

  // ReAct Agent Loop
  let systemPrompt = buildPromptForMode("agent");
  let activeTools = AGENT_TOOL_DEFINITIONS;

  for (let step = 0; step < maxSteps; step++) {
    if (signal && signal.aborted) {
      throw new ApiClientError("已停止生成", { code: "ABORTED" });
    }
    if (onStatusChange) {
      onStatusChange(step === 0 ? "智能体思考中…" : `智能体第 ${step + 1} 步推理中…`);
    }

    let turnText = "";
    let turnRes;
    try {
      turnRes = await doStreamChat({
        profile,
        messages: workingMessages,
        systemPrompt,
        tools: activeTools,
        effort,
        signal,
        fetchImpl,
        onToken: (tok) => {
          turnText += tok;
          combinedText += tok;
          if (onToken) onToken(tok, combinedText);
        },
        onThinking: (th) => {
          combinedThinking += th;
          if (onThinking) onThinking(th, combinedThinking);
        },
      });
    } catch (err) {
      // Automatic Tool-Unsupported Fallback on first step
      if (step === 0 && activeTools.length > 0 && err?.isToolUnsupported) {
        fallbackUsed = true;
        activeTools = [];
        systemPrompt = buildPromptForMode("chat");
        const notice = "当前模型或中转网关不支持工具调用，已自动切换为直聊兼容模式继续回答。";
        await storage.appendDiagLog?.("warn", "agent_tool_fallback", err.rawDetail || err.message);
        if (onFallbackNotice) onFallbackNotice(notice);
        if (onStatusChange) onStatusChange("已自动降级直聊模式，生成中…");

        turnRes = await doStreamChat({
          profile,
          messages: workingMessages,
          systemPrompt,
          tools: [],
          effort,
          signal,
          fetchImpl,
          onToken: (tok) => {
            combinedText += tok;
            if (onToken) onToken(tok, combinedText);
          },
          onThinking: (th) => {
            combinedThinking += th;
            if (onThinking) onThinking(th, combinedThinking);
          },
        });
        return {
          text: turnRes.text || combinedText,
          thinking: turnRes.thinking || combinedThinking,
          toolSteps,
          plots,
          usage: turnRes.usage || null,
          fallbackUsed: true,
        };
      }
      throw err;
    }

    lastUsage = turnRes.usage || lastUsage;
    const calls = Array.isArray(turnRes.toolCalls) ? turnRes.toolCalls : [];

    // No tool calls -> done!
    if (calls.length === 0) {
      return {
        text: combinedText || turnRes.text || "",
        thinking: combinedThinking || turnRes.thinking || "",
        toolSteps,
        plots,
        usage: lastUsage,
        fallbackUsed,
      };
    }

    // Add separator if model produced preamble text before calling tools and will speak again later
    if (turnText.trim() && !combinedText.endsWith("\n\n")) {
      combinedText += "\n\n";
    }

    workingMessages.push({
      role: "assistant",
      content: turnRes.text || "",
      toolCalls: calls,
    });

    // Execute each requested tool call sequentially (so approval cards never collide)
    for (const tc of calls) {
      if (signal && signal.aborted) {
        throw new ApiClientError("已停止生成", { code: "ABORTED" });
      }
      const isWrite = WRITE_TOOLS.has(tc.name);
      const stepRec = {
        id: tc.id,
        name: tc.name,
        label: TOOL_LABELS[tc.name] || tc.name,
        isWrite,
        args: tc.arguments || {},
        status: isWrite && mode !== "write" ? "waiting_approval" : "running",
        summary: isWrite && mode !== "write" ? summarizeWriteToolAction(tc.name, tc.arguments) : "",
      };
      toolSteps.push(stepRec);
      emitSteps();
      if (onStatusChange) {
        onStatusChange(
          stepRec.status === "waiting_approval"
            ? `等待批准：${stepRec.label}`
            : `执行本机工具：${stepRec.label}…`
        );
      }

      const result = await executeLocalTool({
        toolName: tc.name,
        args: tc.arguments || {},
        storage,
        tracks,
        mode,
        today: refToday,
        onApprovalRequired: onApprovalRequired
          ? async (req) => {
              const ok = await onApprovalRequired({ ...req, callId: tc.id });
              stepRec.status = ok ? "running" : "rejected";
              emitSteps();
              return ok;
            }
          : null,
        onPlotRendered: (plotRec) => {
          plots.push(plotRec);
          if (onPlotRendered) onPlotRendered(plotRec);
        },
      });

      if (result.rejected_by_user) {
        stepRec.status = "rejected";
      } else if (result.ok === false) {
        stepRec.status = "error";
      } else {
        stepRec.status = "done";
      }
      stepRec.summary = summarizeToolResult(tc.name, result);
      emitSteps();

      workingMessages.push({
        role: "tool",
        toolCallId: tc.id,
        toolName: tc.name,
        content: JSON.stringify(result),
      });
    }
  }

  // Max steps reached -> final synthesis turn without tools
  if (onStatusChange) onStatusChange("整理最终回答…");
  const finalRes = await doStreamChat({
    profile,
    messages: [
      ...workingMessages,
      {
        role: "user",
        content: "已达到本轮最大工具调用步数，请直接基于以上工具结果给出完整清晰的最终回答。",
      },
    ],
    systemPrompt,
    tools: [],
    effort,
    signal,
    fetchImpl,
    onToken: (tok) => {
      combinedText += tok;
      if (onToken) onToken(tok, combinedText);
    },
    onThinking: (th) => {
      combinedThinking += th;
      if (onThinking) onThinking(th, combinedThinking);
    },
  });

  return {
    text: combinedText || finalRes.text || "",
    thinking: combinedThinking || finalRes.thinking || "",
    toolSteps,
    plots,
    usage: finalRes.usage || lastUsage,
    fallbackUsed,
  };
}
