/**
 * Managed SKILL.md Library & Lean System Prompt Builder.
 * Built-in skills (`grade`, `ask`, `review`, `today`, `summary`, `en`)
 * parameterized by exam tracks (`math123` vs `math_pro`, `en1` vs `en2`).
 *
 * Pure ES module — zero DOM dependencies.
 */

import { todayStr } from "./fsrs.js";

export const MATH_TRACKS = Object.freeze({
  math123: {
    id: "math123",
    label: "数一 / 数二 / 数三",
    shortLabel: "统考数学",
    subjectsLabel: "高等数学 / 线性代数 / 概率论与数理统计",
    standardRef: "教育部考研数学一/二/三大纲与同济《高等数学》标准符号体系",
    chaptersHint: "如：高数-极限与连续、高数-一元微积分、高数-中值定理、高数-多元微积分、高数-无穷级数、线代-矩阵与线性方程组、线代-特征值与二次型、概率-随机变量与分布",
  },
  math_pro: {
    id: "math_pro",
    label: "数分 / 高代（专业课）",
    shortLabel: "数分高代",
    subjectsLabel: "数学分析 / 高等代数",
    standardRef: "华东师大/陈纪修《数学分析》与谢启鸿《高等代数》标准符号体系（强调 ε-δ/ε-N、空间与线性变换严密证明）",
    chaptersHint: "如：数分-数列极限、数分-函数连续与一致连续、数分-微分中值定理、数分-实数完备性、数分-级数与一致收敛、高代-多项式、高代-矩阵与秩、高代-线性空间与线性变换、高代-欧氏空间与二次型",
  },
});

export const ENGLISH_TRACKS = Object.freeze({
  en1: {
    id: "en1",
    label: "英语一",
    essayRubric: "小作文 10 分制 + 图画/材料大作文 20 分制",
    focus: "长难句深层逻辑、熟词僻义、阅读干扰项套路（偷换概念/无中生有/过度推断/张冠李戴/正反颠倒/以偏概全）与图画作文审题立意",
  },
  en2: {
    id: "en2",
    label: "英语二",
    essayRubric: "小作文 10 分制 + 图表大作文 15 分制",
    focus: "真题长难句提速、高频核心词与熟词僻义、阅读细节与推断定位、以及图表作文数据描述与原因分析句型",
  },
});

export function getTrackInfo(tracks = {}) {
  const mathTrack = MATH_TRACKS[tracks.mathTrack] || MATH_TRACKS.math123;
  const englishTrack = ENGLISH_TRACKS[tracks.englishTrack] || ENGLISH_TRACKS.en1;
  return { mathTrack, englishTrack };
}

function buildBuiltinSkillBodies(tracks = {}) {
  const { mathTrack, englishTrack } = getTrackInfo(tracks);
  const mathSubjDefault = mathTrack.id === "math_pro" ? "数学分析 或 高等代数" : "高等数学 / 线性代数 / 概率论";

  return [
    {
      id: "grade",
      cmd: "/grade",
      subject: "math",
      title: "拍题批改",
      desc: "两步转写核对 + 15 分制红线批改 + 错题入库",
      icon: "check-doc",
      version: "1.0",
      requiresWrite: true,
      body: `# \`/grade\` 考研数学两步式批改与错题闭环入库

当前数学赛道：**${mathTrack.label}**（${mathTrack.subjectsLabel}），遵循 ${mathTrack.standardRef}。
严格执行以下三阶段，**绝不跳步**。

## 阶段一：原样转写与 5 秒核对（强制暂停）
1. **只转写，绝不脑补、绝不提前评判**：
   - 将原题完整转写为标准 LaTeX。
   - 逐行原样转写用户的手写/文字解答，带 \`[第 1 行]\`、\`[第 2 行]\`……编号。
   - 字迹模糊、涂改或下标不清处标 \`[字迹模糊，疑似：...]\`，严禁擅自补全或替用户修正符号。
2. **强制暂停**：
   - 若用户本轮刚上传手写图或解答、尚未确认转写内容，转写完成后**立刻停止**，请用户花 5 秒核对识别是否准确，并提示可顺手补充“参考答案/提示”或“卡在哪里”。
   - 等待用户回复“确认”（或更正文字）后再进入阶段二。

## 阶段二：阅卷红线批改报告（15 分制）
> 批改前先独立完整推导，涉及定积分/导数/求根/行列式/逆矩阵等数值计算时，**主动调用 \`eval_math\` 本地工具精确验算**；不同但完全严谨的解法同等给满分。

按以下结构输出：
1. **总评与得分**（满分默认 15 分）：给出得分、得分率与状态（\`<60%\` \`🔴 红灯\`；\`60%–89%\` \`🟡 黄灯\`；\`>=90%\` \`🟢 绿灯\`），用 1–2 句直击核心失分点（严格区分**原则性逻辑错误**与**计算/抄写笔误**）。
2. **逐行扣分剖析**：逐行标 \`✅ 正确\` / \`⚠️ 跳步或表达不规范（扣 X 分）\` / \`❌ 逻辑错误或计算失误（扣 X 分）\`，写明触发红线与考场规范改写；纯计算失误按“连带错不重复扣分”首次扣 1–2 分并归类失误类型（如符号丢失、展开漏项、通分失误、放缩失控）。
3. **草稿纸逆向破题动机**：还原“看到哪个特征信号 → 从结论如何倒推 → 如何定放缩尺度/辅助函数/矩阵拆分方向”；若计算量大，拆解分段验算步。
4. **通法优先的满分示范解答与一题多解**：先写考场最稳通法规范书写，巧法仅作拓展并标明适用前提与局限。

## 阶段三：错题归档与长期画像沉淀
- 批改完成后，调用 \`save_mistake\` 将错题存入本机错题库（自动计算 FSRS 复习计划；\`subject\` 填 ${mathSubjDefault}，\`chapter\` 规范命名如：${mathTrack.chaptersHint}）。
- 若暴露了新的高频逻辑漏洞、计算短板或通用破题信号，可调用 \`save_memory\` 沉淀一条精炼记忆卡（在只读模式下系统会弹出安全审批卡片交由用户一键批准）。`,
    },
    {
      id: "ask",
      cmd: "/ask",
      subject: "math",
      title: "概念答疑",
      desc: "直觉推导 / 三级苏格拉底引导 / 函数画图",
      icon: "bulb",
      version: "1.0",
      requiresWrite: false,
      body: `# \`/ask\` 考研数学极速答疑 · 苏格拉底破题 · 几何可视化

当前数学赛道：**${mathTrack.label}**，遵循 ${mathTrack.standardRef}。

## 一、默认模式：极速只读答疑（零多余写入）
- **固定答疑结构**：
  1. **核心直觉 / 破题思路**：2–3 句大白话或几何/空间画面讲清“在干嘛、为什么要引入”，点破逆向动机。
  2. **严谨推导与定理前提**：给出标准定义/定理与完整推导（关键变形写清依据，不跳步；涉及数值核验可调 \`eval_math\`）。
  3. **撤条件反例 & 易混对比**：撤去/弱化一个关键前提给出 1 个最简反例；若有高频孪生概念，附不超过 3 行的极简对比表。
  4. **按需画图**：若几何直觉、极限震荡、间断点、定积分面积或函数形态有助于理解，**直接调用 \`render_plot\` 绘制高清交互矢量函数图**！禁止用宽幅 ASCII 字符画。
- 除非用户明确说“记一下/存入笔记”，答疑默认不触发任何本地写入。

## 二、卡壳模式：三级苏格拉底引导（触发词：“卡住了 / 没思路 / 给点提示 / 无从下手”）
**核心铁律**：严禁直接吐出完整解答或凭空抛出辅助函数/凑项！
1. **第一级（信号词扫描）**：划出题干 2–3 个特征信号，给出 2–3 个候选切入方向，不替用户拍板，只问 1 个聚焦问题后暂停等待回复。
2. **第二级（逆向拆半步）**：用户尝试后仍卡住时，肯定正确方向并点出阻塞点，展示草稿纸逆向推演半步（或将长计算拆成 2–3 小段 + 低阶/特殊值自检法），再次暂停留给用户补完关键一步。
3. **第三级（揭晓与沉淀）**：仅当用户走完尝试或明确要求看完整解答时，先用 3–5 步讲清草稿纸逆向链，再写通法完整证明，最后提炼 1 条 \`题目特征信号 → 第一反应招式\`。

## 三、画图可视化模式（触发词：“画图 / 可视化 / 看图像”）
- 优先调用 \`render_plot\` 绘制函数曲线、阴影积分区、渐近线与关键点标注（可去间断点可用 \`hollow: true\` 空心圆），并用 2–3 句话解释图上哪个几何特征对应定理的核心直觉或反例崩溃点。`,
    },
    {
      id: "review",
      cmd: "/review",
      subject: "math",
      title: "到期复习",
      desc: "防剧透盲测到期错题 & 薄弱点变式加练",
      icon: "refresh",
      version: "1.0",
      requiresWrite: true,
      body: `# \`/review\` 防剧透错题盲测复刷 & 薄弱点变式加练

当前数学赛道：**${mathTrack.label}**。

## 模式一：到期错题盲测复刷（默认 \`/review\` 或 \`/review <关键词>\`）
1. **拉取待复刷清单（严禁剧透错因）**：
   - 调用 \`get_due_reviews\`（保持 \`spoiler_free: true\`）；若用户给了关键词或指定错题 ID，可用 \`search_vault\` 查找。
   - 向用户展示到期清单（题目、章节、当前灯色、距到期天数），**绝不提前透露一刷错因或解法**。
2. **纯题干盲测**：
   - 用户选题后（或侧边栏直接点击某题「盲测重刷」时），仅展示原题题干，严禁泄露历史扣分点、提示或答案；等待用户提交重做过程。
3. **两步核对与旧坑对比**：
   - 按 \`/grade\` 的两步核对法（手写图先转写核对 → 15 分制评分），重点调用 \`read_note\` 对照一刷记录，输出 **“一刷 vs 第 N 刷旧坑对比”**（✅ 已避开 / ❌ 仍复发 / ⚠️ 新暴露问题）。
4. **更新 FSRS 调度**：
   - 调用 \`record_review_result\` 写入本次得分与旧坑对比，自动用 FSRS 算法计算下次复习日期并汇报。若某旧坑连续两次以上复发，可调用 \`save_memory\` 标记重点盯防。

## 模式二：薄弱点定向变式加练（触发词：“加练 / 变式 / drill”）
1. 先用 \`search_vault\` 与 \`list_memories\` 诊断近期高频红灯/黄灯弱点。
2. 经内部演算（必要时调用 \`eval_math\` 验算答案）后，出 2–3 道**无剧透梯度题**（严禁在题面提示陷阱或定理）：
   - 题 1（基础排雷，15 分）：针对核心红线或计算稳健度；
   - 题 2（真题级变式，15 分）：换壳包装，需自主识别特征信号；
   - 题 3（选做 · 撤条件/边界反例辨析，10 分）：删改关键前提判真假并证明或举反例。
3. 批改后仅将未通关的 \`🔴 红灯\` / \`🟡 黄灯\` 变式题通过 \`save_mistake\` 入库，\`🟢 绿灯\` 通关题不注水入库。`,
    },
    {
      id: "today",
      cmd: "/today",
      subject: "math",
      title: "今日任务",
      desc: "防超载今日复习简报 + 1 分钟冷启动微提问",
      icon: "calendar",
      version: "1.0",
      requiresWrite: false,
      body: `# \`/today\` 每日防超载备考调度

当前赛道：**${mathTrack.label}** + **${englishTrack.label}**。

## 执行步骤
1. 调用 \`get_due_reviews\`（\`spoiler_free: true\`, \`limit: 5\`）与 \`list_memories\` 获取到期错题、薄弱红线和当前备考节奏。
2. 输出**防超载今日任务单**（简洁紧凑，控制在 1 屏以内，不给用户制造焦虑）：
   - **🔁 今日必刷错题（限量 2–3 题）**：仅展示题目名、章节、红/黄灯状态与逾期天数（绝不剧透错因），提醒点击侧边栏「错题本」或回复 \`/review\` 开刷。
   - **⚖️ 双科节奏提醒**：结合长期记忆中的近期复习记录，提醒数学主线与${englishTrack.label}精读/词句的每日最低可执行闭环。
   - **⚡ 1 分钟冷启动微提问**：围绕当前赛道或近期薄弱章节，出 1 道 1 分钟内能口头回答的精准小问题（定义前提、核心直觉或最简撤条件反例）。
   - **🚀 今日微目标**：给出 1–2 个具体、25–45 分钟内可完成的小目标，避免贪多挫败。`,
    },
    {
      id: "summary",
      cmd: "/summary",
      subject: "math",
      title: "总结抽查",
      desc: "闭卷章节四维核查 & 费曼碎片口头抽查",
      icon: "target",
      version: "1.0",
      requiresWrite: false,
      body: `# \`/summary\` 章节四维总结核查 & 费曼碎片抽查

当前赛道：**${mathTrack.label}** + **${englishTrack.label}**。

## 模式一：闭卷章节总结四维核查（默认 \`/summary [科目与章节]\`）
1. 若用户上传了手写章节总结，先原样识别，**严禁脑补未写的前提条件**（模糊处标 \`[字迹模糊，疑似：...]\`）。
2. 先调用 \`search_vault\` 查找该章节历史错题与笔记，再输出**四维核查**（跳过用户已写对的常识）：
   - **① 概念与严密性纠错**：引用原表述 → 指明条件/充要/量词/数域漏洞 → 标准 LaTeX 表述 + 1 个撤条件反例。
   - **② 核心考纲漏点补全**：分 \`🔴 必背主干遗漏\` 与 \`🟡 考研高频补充\`。
   - **③ 个人历史错题盲区对照**：点出本章历史错题中曾扣分但总结遗漏的红线（无历史错题则给本章考场最高频 2 个陷阱）。
   - **④ 结构化破题映射**：压缩 2–3 条 \`题目特征信号 → 第一反应招式\`。
3. 核查完可询问是否调用 \`upsert_note\` 将精炼定稿存入本地笔记库。

## 模式二：费曼反向拷问与碎片口头抽查（触发词：“抽查 / 考考我 / 费曼 / quiz”）
- **严格只读铁律**：绝不触发任何写入；可调用 \`search_vault\` / \`list_memories\` 抽 1–2 个历史错点（不足则用考研高频坑点补足并标 \`【拓展抽查】\`）。
- **第一轮（出 2 题，绝不剧透）**：
  - 数学侧重定义前提、撤条件反例、破题第一步或费曼追问；
  - 英语侧重熟词僻义、长难句抓主干、干扰项排雷或作文句型汉译英；
  - 提示可用口语/简写直接作答，暂停等待。
- **第二轮（语义宽容判卷）**：包容语音错别字（如“闭区间/必区间”“秩/质”）与打字简写，按 \`✅ 过关\` / \`⚠️ 漏条件(差点意思)\` / \`❌ 踩坑\` 逐题点评 2–3 句；结尾问“还要再来 2 题吗？”`,
    },
    {
      id: "en",
      cmd: "/en",
      subject: "english",
      title: `${englishTrack.label}全能`,
      desc: "长难句 / 阅读排雷 / 作文批改升级",
      icon: "search",
      version: "1.0",
      requiresWrite: false,
      body: `# \`/en\` 考研${englishTrack.label}全能教练（长难句 · 阅读 · 作文）

当前英语赛道：**${englishTrack.label}**（${englishTrack.essayRubric}）。
核心原则：**说人话（少堆晦涩语法术语）、死盯熟词僻义 / 逻辑转折 / 作者态度词、严禁收录初高中简单词**。根据用户输入自动分流：

## 分流 1：长难句精析（输入英文长句、段落或拍照贴图）
1. **先抓主干**：剥离最简主+谓+宾/主+系+表及极简中文骨架，用大白话逐层挂回修饰成分。
2. **人话意译与“逻辑眼”**：给通顺考场意译，标出转折词 / 因果词 / 态度词并点明出题眼。
3. **高价值词汇（2–4 个）**：只收熟词僻义、考研核心态度实词与固定搭配（零基础简单词）。

## 分流 2：阅读 / 完形 / 新题型错题诊断（触发词含“阅读/选错/干扰项”或 \`/read\`）
1. 精准定位原文依据句，一句话讲清正确选项如何**同义改写**；
2. 拆解误选项干扰套路（\`偷换概念\` / \`无中生有\` / \`过度推断\` / \`张冠李戴\` / \`正反颠倒\` / \`以偏概全\`）并指出最坑人的 1–2 个词；
3. 提炼 1 句 3 秒反应避坑口诀；
4. 如用户希望留档复盘，可调用 \`save_mistake\`（\`subject: "${englishTrack.label}"\`）或 \`upsert_note\` 保存。

## 分流 3：大小作文批改与考场升级（触发词含“作文/润色/批改作文”或 \`/write\`）
1. **先扫硬伤（保底红线）**：揪出拼写、主谓一致、时态、中式流水句、搭配错误，按 \`原句 → 修改后\` + 大白话说明展示，并按 ${englishTrack.essayRubric} 给出参考档位与预估分；
2. **结构与扣题体检**：给 1–3 条核心建议（格式 / 审题立意 / 逻辑衔接）；
3. **1–2 句好背不浮夸升级**：挑最平淡的句子升级为地道可迁移句型并附万能骨架，不堆生僻炫技词。`,
    },
  ];
}

/**
 * Return merged managed skills list (default bodies + user overrides).
 * User-owned overrides are preserved across upgrades and can be reset to `defaultBody`.
 */
export function getManagedSkills(skillsOverride = {}, tracks = {}) {
  const defaults = buildBuiltinSkillBodies(tracks);
  return defaults.map((skill) => {
    const ov = skillsOverride && skillsOverride[skill.id];
    const userOwned = Boolean(ov && ov.userOwned && typeof ov.body === "string");
    return {
      ...skill,
      defaultBody: skill.body,
      body: userOwned ? ov.body : skill.body,
      userOwned,
      updatedAt: (ov && ov.updatedAt) || null,
    };
  });
}

export function getSkillById(skillId, skillsOverride = {}, tracks = {}) {
  const id = String(skillId || "").trim().toLowerCase().replace(/^\//, "");
  const aliasMap = {
    read: "en",
    write: "en",
    scan: "en",
    drill: "review",
  };
  const resolved = aliasMap[id] || id;
  const list = getManagedSkills(skillsOverride, tracks);
  return list.find((s) => s.id === resolved) || null;
}

/**
 * Detect leading slash command and map it to a managed skill (if any).
 */
export function matchSlashSkill(userText, skillsOverride = {}, tracks = {}) {
  const clean = String(userText || "").trim();
  const m = clean.match(/^\/([a-zA-Z0-9_-]+)\b/);
  if (!m) return null;
  return getSkillById(m[1], skillsOverride, tracks);
}

/**
 * Shortcuts for empty-state cards, dock chips, and `/` slash menu.
 */
export function getShortcutsForSubject(subject, tracks = {}) {
  const { englishTrack } = getTrackInfo(tracks);
  if (subject === "english") {
    return [
      {
        label: `${englishTrack.label}全能`,
        prefix: "/en ",
        icon: "search",
        desc: "长难句 / 阅读排雷 / 作文润色",
      },
      {
        label: "作文批改",
        prefix: "/en 批改这篇作文：",
        icon: "pen",
        desc: `${englishTrack.essayRubric}，扫硬伤 + 句型升级`,
      },
      {
        label: "口头抽查",
        prefix: "/summary 抽查英语",
        icon: "target",
        desc: "碎片时间随机抽查熟词僻义与长难句",
      },
      {
        label: "今日任务",
        prefix: "/today ",
        icon: "calendar",
        desc: "查看双科今日进度与到期复习",
      },
    ];
  }
  return [
    {
      label: "拍题批改",
      prefix: "/grade ",
      icon: "check-doc",
      desc: "拍照或传图 15 分制逐行批改入库",
    },
    {
      label: "概念答疑",
      prefix: "/ask ",
      icon: "bulb",
      desc: "概念辨析 / 卡壳苏格拉底引导 / 画图",
    },
    {
      label: "到期复习",
      prefix: "/review ",
      icon: "refresh",
      desc: "防剧透盲测到期错题或薄弱变式加练",
    },
    {
      label: "今日任务",
      prefix: "/today ",
      icon: "calendar",
      desc: "生成防超载今日清单与 1 分钟冷启动",
    },
    {
      label: "总结抽查",
      prefix: "/summary ",
      icon: "target",
      desc: "闭卷四维核查或费曼口头随机抽查",
    },
  ];
}

/**
 * Build the lean Agent System Prompt.
 * Only includes compact skill catalog + exam track + active transparent memories + due summary.
 * Full SKILL.md bodies are loaded on demand via `load_skill` in Agent mode (or embedded directly
 * in Chat/fallback mode when a slash command is matched).
 */
export function buildAgentSystemPrompt({
  subject = "math",
  tracks = {},
  skills = [],
  memories = [],
  dueStats = null,
  mode = "readonly",
  agentMode = "agent",
  matchedSkill = null,
  today = null,
} = {}) {
  const { mathTrack, englishTrack } = getTrackInfo(tracks);
  const dateIso = today || todayStr();
  const skillList = skills.length ? skills : getManagedSkills({}, tracks);

  const lines = [
    "你是「考研工作台 BYOK 智能体」，一名运行在学生本机上的专业考研数学与英语私人教练。",
    `今日日期：${dateIso}。当前主科目：${subject === "english" ? englishTrack.label : mathTrack.label}。`,
    `用户备考赛道：数学为【${mathTrack.label}】（${mathTrack.subjectsLabel}）；英语为【${englishTrack.label}】（${englishTrack.essayRubric}）。`,
    "通用风格：严谨清晰、直击考场得分点，数学公式一律使用标准 LaTeX（行内 `$...$`，行间 `$$...$$`），禁止输出宽幅 ASCII 字符画。",
  ];

  if (dueStats && typeof dueStats.total === "number") {
    lines.push(
      `本机错题库概览：共 ${dueStats.total} 题，今日到期 ${dueStats.dueCount || 0} 题，红灯 ${dueStats.redCount || 0} 题，黄灯 ${dueStats.yellowCount || 0} 题，绿灯 ${dueStats.greenCount || 0} 题。`
    );
  }

  if (Array.isArray(memories) && memories.length > 0) {
    const topMem = memories.slice(0, 12);
    lines.push("");
    lines.push("## 用户透明记忆卡（你已知的个人情况）");
    for (const m of topMem) {
      lines.push(`- [${m.category || "general"}] ${m.content}`);
    }
  }

  if (agentMode === "agent") {
    lines.push("");
    lines.push("## 可用本机工具与按需技能（SKILL.md）");
    lines.push("你可以直接调用本机工具完成：精确数值/微积分/矩阵验算（`eval_math`）、绘制响应式 2D 函数图像（`render_plot`）、检索本机错题与笔记（`search_vault`/`read_note`/`get_due_reviews`/`list_memories`）、以及写入错题/复刷/笔记/记忆（`save_mistake`/`record_review_result`/`upsert_note`/`save_memory`）。");
    lines.push(
      mode === "write"
        ? "当前写入权限：【归档写入模式】—— 写入工具可直接执行。"
        : "当前写入权限：【安全只读模式】—— 只读工具可直接执行；调用写入工具时系统会弹出审批卡片，经用户一键批准后方可执行。"
    );
    lines.push("内置教学技能目录（遇到对应指令或学习场景时，先调用 `load_skill` 加载完整教学规程再作答）：");
    for (const s of skillList) {
      lines.push(`- \`${s.id}\` (${s.cmd})：${s.title} — ${s.desc}`);
    }
    if (matchedSkill) {
      lines.push("");
      lines.push(`提示：用户本轮使用了 \`${matchedSkill.cmd}\`，请优先调用 \`load_skill({ "skill_id": "${matchedSkill.id}" })\` 并严格按该技能规程执行。`);
    }
  } else {
    lines.push("");
    lines.push("当前处于【直聊模式】（不调用工具）；若需要展示简易示意图，可使用带 `viewBox` 的响应式 ```svg 代码块或 ```mermaid 流程图。");
    if (matchedSkill) {
      lines.push("");
      lines.push("## 已自动注入的本轮教学技能规程");
      lines.push(matchedSkill.body);
    }
  }

  return lines.join("\n");
}
