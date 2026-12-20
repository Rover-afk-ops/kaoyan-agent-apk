import test from "node:test";
import assert from "node:assert/strict";

import {
  ThinkTagStreamParser,
  streamChat,
  fetchModelList,
  testConnection,
  classifyApiError,
  ApiClientError,
} from "../app/src/main/assets/www/js/api-client.js";
import { runAgentTurn, executeLocalTool } from "../app/src/main/assets/www/js/agent-loop.js";
import { createVaultStorage } from "../app/src/main/assets/www/js/storage.js";

function makeSseResponse(chunks, status = 200) {
  const enc = new TextEncoder();
  let i = 0;
  const body = {
    getReader() {
      return {
        async read() {
          if (i >= chunks.length) return { done: true, value: undefined };
          return { done: false, value: enc.encode(chunks[i++]) };
        },
      };
    },
  };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "text/event-stream" },
    body,
    async text() {
      return chunks.join("");
    },
  };
}

test("ThinkTagStreamParser cleanly splits chunk-boundary <think> tags", () => {
  let text = "";
  let thinking = "";
  const p = new ThinkTagStreamParser({
    onText: (t) => (text += t),
    onThinking: (t) => (thinking += t),
  });
  for (const part of ["前", "<thi", "nk>内", "部推理</th", "ink>最终答案"]) {
    p.push(part);
  }
  p.flush();
  assert.equal(thinking, "内部推理");
  assert.equal(text, "前最终答案");
});

test("streamChat parses OpenAI SSE (reasoning_content + text + incremental tool_calls)", async () => {
  let capturedUrl = "";
  let capturedHeaders = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    return makeSseResponse([
      'data: {"choices":[{"delta":{"reasoning_content":"先算导数"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"答案是 "}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"eval_","arguments":"{\\"op\\":\\"eval"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"math","arguments":"uate\\",\\"expr\\":\\"2+2\\"}"}}]}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
  };

  let streamedText = "";
  let streamedThink = "";
  const res = await streamChat({
    profile: { protocol: "openai", baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-test", model: "deepseek-chat" },
    messages: [{ role: "user", content: "2+2?" }],
    fetchImpl: mockFetch,
    onToken: (t) => (streamedText += t),
    onThinking: (t) => (streamedThink += t),
  });

  assert.equal(capturedUrl, "https://api.deepseek.com/v1/chat/completions");
  assert.equal(capturedHeaders.Authorization, "Bearer sk-test");
  assert.equal(streamedThink, "先算导数");
  assert.equal(streamedText, "答案是 ");
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, "eval_math");
  assert.deepEqual(res.toolCalls[0].arguments, { op: "evaluate", expr: "2+2" });
});

test("streamChat parses Gemini SSE (thought parts + text + functionCall + header key)", async () => {
  let capturedUrl = "";
  let capturedHeaders = null;
  let capturedBody = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return makeSseResponse([
      'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"思考极值"},{"text":"结果如下"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"render_plot","args":{"title":"y=x^2","xMin":-2,"xMax":2,"functions":[{"expr":"x^2"}]}}}]}}]}\n\n',
    ]);
  };

  const res = await streamChat({
    profile: { protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "AIzaTestKey1234567890", model: "gemini-2.5-pro" },
    messages: [{ role: "user", content: "画图" }],
    effort: "high",
    fetchImpl: mockFetch,
  });

  assert.ok(capturedUrl.includes("/models/gemini-2.5-pro:streamGenerateContent?alt=sse"));
  assert.equal(capturedHeaders["x-goog-api-key"], "AIzaTestKey1234567890");
  assert.equal(capturedBody.generationConfig.thinkingConfig.thinkingBudget, 12288);
  assert.equal(res.thinking, "思考极值");
  assert.equal(res.text, "结果如下");
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, "render_plot");
});

test("streamChat parses Anthropic SSE (thinking_delta + text_delta + tool_use input_json_delta)", async () => {
  let capturedHeaders = null;
  const mockFetch = async (_url, init) => {
    capturedHeaders = init.headers;
    return makeSseResponse([
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"检查前提"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"验证完成"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"load_skill"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"skill_id\\":"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"\\"ask\\"}"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n',
    ]);
  };

  const res = await streamChat({
    profile: { protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKey: "sk-ant-test", model: "claude-sonnet-4-20250514" },
    messages: [{ role: "user", content: "讲讲一致连续" }],
    effort: "medium",
    fetchImpl: mockFetch,
  });

  assert.equal(capturedHeaders["x-api-key"], "sk-ant-test");
  assert.equal(res.thinking, "检查前提");
  assert.equal(res.text, "验证完成");
  assert.equal(res.toolCalls.length, 1);
  assert.deepEqual(res.toolCalls[0], { id: "toolu_1", name: "load_skill", arguments: { skill_id: "ask" } });
});

test("streamChat works over Android Native Bridge with split multibyte UTF-8 base64 chunks", async () => {
  const prevWindow = globalThis.window;
  const fullSse = 'data: {"choices":[{"delta":{"content":"考研数学高分必胜！"}}]}\n\ndata: [DONE]\n\n';
  const rawBytes = new TextEncoder().encode(fullSse);
  // Deliberately split mid-UTF-8 multibyte Chinese character!
  const splitIdx = rawBytes.indexOf(0xe8) + 1; // inside a 3-byte UTF-8 sequence
  const part1 = Buffer.from(rawBytes.slice(0, splitIdx)).toString("base64");
  const part2 = Buffer.from(rawBytes.slice(splitIdx)).toString("base64");

  globalThis.window = {
    KaoyanByokNative: {
      httpStartStream(reqId) {
        queueMicrotask(() => {
          globalThis.window.__kaoyanNativeHttp.onStart(reqId, 200, "text/event-stream");
          globalThis.window.__kaoyanNativeHttp.onChunk(reqId, part1);
          globalThis.window.__kaoyanNativeHttp.onChunk(reqId, part2);
          globalThis.window.__kaoyanNativeHttp.onEnd(reqId);
        });
      },
      httpAbortStream() {},
    },
  };

  try {
    const res = await streamChat({
      profile: { protocol: "openai", baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-native", model: "deepseek-chat" },
      messages: [{ role: "user", content: "加油" }],
    });
    assert.equal(res.text, "考研数学高分必胜！");
  } finally {
    globalThis.window = prevWindow;
  }
});

test("classifyApiError categorizes 401/402/404/429 and tool-unsupported 400", () => {
  assert.equal(classifyApiError(401, "invalid key").code, "AUTH_ERROR");
  assert.equal(classifyApiError(402, "insufficient balance").code, "BALANCE_ERROR");
  assert.equal(classifyApiError(404, "model not found").code, "NOT_FOUND");
  assert.equal(classifyApiError(429, "rate limit").code, "RATE_LIMIT");
  const toolErr = classifyApiError(400, "This model does not support tools");
  assert.equal(toolErr.isToolUnsupported, true);
});

test("runAgentTurn executes multi-step ReAct loop (load_skill -> eval_math -> render_plot -> final answer)", async () => {
  const vault = createVaultStorage({ memoryOnly: true });
  let turnNum = 0;
  const observedToolResponses = [];

  const mockStreamChat = async ({ messages, onToken }) => {
    turnNum++;
    if (turnNum === 1) {
      return {
        text: "",
        thinking: "先加载 /ask 技能并验算积分",
        toolCalls: [
          { id: "c1", name: "load_skill", arguments: { skill_id: "ask" } },
          { id: "c2", name: "eval_math", arguments: { op: "integrate", expr: "sin(x)", a: 0, b: Math.PI } },
          {
            id: "c3",
            name: "render_plot",
            arguments: { title: "sin(x) 积分面积", xMin: 0, xMax: 3.1416, functions: [{ expr: "sin(x)" }] },
          },
        ],
      };
    }
    const toolMsgs = messages.filter((m) => m.role === "tool");
    for (const tm of toolMsgs) observedToolResponses.push(JSON.parse(tm.content));
    const answer = "数值验算结果为 2，图像已绘制完成。";
    onToken?.(answer);
    return { text: answer, thinking: "", toolCalls: [] };
  };

  const renderedPlots = [];
  const res = await runAgentTurn({
    profile: { protocol: "openai", apiKey: "sk-ok", model: "deepseek-chat" },
    userMessage: "/ask 画一下 sin(x) 并算 0 到 pi 的积分",
    storage: vault,
    mode: "readonly",
    agentMode: "agent",
    streamChatImpl: mockStreamChat,
    onPlotRendered: (p) => renderedPlots.push(p),
  });

  assert.equal(turnNum, 2);
  assert.equal(res.toolSteps.length, 3);
  assert.equal(renderedPlots.length, 1);
  assert.ok(renderedPlots[0].svg.startsWith("<svg "));
  assert.ok(observedToolResponses[0].instructions.includes("苏格拉底"));
  assert.ok(Math.abs(observedToolResponses[1].value - 2) < 1e-7);
  assert.ok(res.text.includes("数值验算结果为 2"));
});

test("runAgentTurn SafetyGate pauses for approval in readonly mode (approve vs reject)", async () => {
  const vault = createVaultStorage({ memoryOnly: true });

  // Case 1: Rejected -> vault must stay empty!
  let step = 0;
  let approvalSummary = "";
  const rejectRes = await runAgentTurn({
    profile: { protocol: "openai", apiKey: "sk-ok", model: "deepseek-chat" },
    userMessage: "帮我保存这道错题",
    storage: vault,
    mode: "readonly",
    agentMode: "agent",
    today: "2026-12-08",
    onApprovalRequired: async ({ summary }) => {
      approvalSummary = summary;
      return false;
    },
    streamChatImpl: async ({ messages, onToken }) => {
      step++;
      if (step === 1) {
        return {
          text: "",
          toolCalls: [
            {
              id: "w1",
              name: "save_mistake",
              arguments: {
                title: "分部积分漏负号",
                subject: "高等数学",
                chapter: "04_不定积分",
                problem: "求 ∫ x e^x dx",
                solution: "xe^x - e^x + C",
                score: 7,
              },
            },
          ],
        };
      }
      const lastTool = JSON.parse(messages[messages.length - 1].content);
      assert.equal(lastTool.rejected_by_user, true);
      onToken?.("好的，未写入本机错题本。");
      return { text: "好的，未写入本机错题本。", toolCalls: [] };
    },
  });

  assert.ok(approvalSummary.includes("分部积分漏负号"));
  assert.equal((await vault.listMistakes()).length, 0);
  assert.equal(rejectRes.toolSteps[0].status, "rejected");

  // Case 2: Approved -> writes mistake with FSRS schedule into vault!
  step = 0;
  const approveRes = await runAgentTurn({
    profile: { protocol: "openai", apiKey: "sk-ok", model: "deepseek-chat" },
    userMessage: "帮我保存这道错题",
    storage: vault,
    mode: "readonly",
    agentMode: "agent",
    today: "2026-12-08",
    onApprovalRequired: async () => true,
    streamChatImpl: async ({ onToken }) => {
      step++;
      if (step === 1) {
        return {
          text: "",
          toolCalls: [
            {
              id: "w2",
              name: "save_mistake",
              arguments: {
                title: "分部积分漏负号",
                subject: "高等数学",
                chapter: "04_不定积分",
                problem: "求 ∫ x e^x dx",
                solution: "xe^x - e^x + C",
                score: 7,
              },
            },
          ],
        };
      }
      onToken?.("已归档入库！");
      return { text: "已归档入库！", toolCalls: [] };
    },
  });

  const savedMistakes = await vault.listMistakes();
  assert.equal(savedMistakes.length, 1);
  assert.equal(savedMistakes[0].status, "🔴 红灯");
  assert.equal(savedMistakes[0].nextReview, "2026-12-09");
  assert.equal(approveRes.toolSteps[0].status, "done");
});

test("runAgentTurn automatically falls back to direct chat when API rejects tools", async () => {
  const vault = createVaultStorage({ memoryOnly: true });
  let calls = 0;
  let fallbackMsg = "";

  const res = await runAgentTurn({
    profile: { protocol: "openai", apiKey: "sk-ok", model: "deepseek-r1" },
    userMessage: "/ask 解释一致连续",
    storage: vault,
    agentMode: "agent",
    onFallbackNotice: (msg) => (fallbackMsg = msg),
    streamChatImpl: async ({ tools, systemPrompt, onToken }) => {
      calls++;
      if (calls === 1) {
        assert.ok(tools.length > 0);
        throw new ApiClientError("Tools not supported", {
          status: 400,
          code: "TOOL_UNSUPPORTED",
          isToolUnsupported: true,
        });
      }
      assert.equal(tools.length, 0);
      assert.ok(systemPrompt.includes("极速只读答疑"), "Fallback should inject matched slash skill");
      onToken?.("一致连续意味着 δ 仅依赖 ε。");
      return { text: "一致连续意味着 δ 仅依赖 ε。", toolCalls: [] };
    },
  });

  assert.equal(calls, 2);
  assert.equal(res.fallbackUsed, true);
  assert.ok(fallbackMsg.includes("直聊兼容模式"));
  assert.ok(res.text.includes("一致连续"));
});

test("executeLocalTool write mode saves & reviews mistakes and get_due_reviews enforces spoiler-free", async () => {
  const vault = createVaultStorage({ memoryOnly: true });

  // Write mode skips SafetyGate pause
  let approvalCalled = false;
  const saved = await executeLocalTool({
    toolName: "save_mistake",
    args: {
      title: "洛必达法则前提遗漏",
      subject: "高等数学",
      chapter: "02_极限",
      problem: "求 lim_{x->0} (x - sin x)/x^3",
      solution: "泰勒展开得 1/6",
      root_cause: "未验证 0/0 型及导数比极限存在",
      error_tags: ["洛必达前提"],
      score: 6,
      max_score: 15,
    },
    storage: vault,
    mode: "write",
    today: "2026-12-08",
    onApprovalRequired: async () => {
      approvalCalled = true;
      return false;
    },
  });
  assert.equal(approvalCalled, false);
  assert.equal(saved.ok, true);
  assert.equal(saved.mistake.nextReview, "2026-12-09");

  // Spoiler-free due review must omit rootCause, solution, errorTags
  const dueRes = await executeLocalTool({
    toolName: "get_due_reviews",
    args: { spoiler_free: true },
    storage: vault,
    mode: "readonly",
    today: "2026-12-10",
  });
  assert.equal(dueRes.due.length, 1);
  assert.equal(dueRes.due[0].overdueDays, 1);
  assert.equal(dueRes.due[0].rootCause, undefined);
  assert.equal(dueRes.due[0].solution, undefined);
  assert.equal(dueRes.due[0].errorTags, undefined);

  // Record review result updates FSRS & history
  const rev = await executeLocalTool({
    toolName: "record_review_result",
    args: {
      mistake_id: saved.mistake.id,
      score: 14,
      old_pitfall_comparison: "已避开前提遗漏，直接用泰勒展开一步到位",
      note: "熟练掌握",
    },
    storage: vault,
    mode: "write",
    today: "2026-12-10",
  });
  assert.equal(rev.ok, true);
  assert.equal(rev.mistake.reps, 2);
  assert.equal(rev.mistake.status, "🟢 绿灯");
  assert.equal(rev.mistake.reviewHistory.length, 1);
});

test("fetchModelList & testConnection handle zero-token /models and 404 probe fallback", async () => {
  const modelsRes = await fetchModelList(
    { protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "AIzaKey1234567890" },
    {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        async text() {
          return JSON.stringify({
            models: [
              { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] },
              { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
            ],
          });
        },
      }),
    }
  );
  assert.deepEqual(modelsRes.models, ["gemini-2.5-pro"]);

  // 404 on /models falls back to minimal chat probe
  let reqCount = 0;
  const testRes = await testConnection(
    { protocol: "openai", baseUrl: "https://proxy.example.com/v1", apiKey: "sk-proxy", model: "custom-model" },
    {
      fetchImpl: async (_url, init) => {
        reqCount++;
        if (init.method === "GET") {
          return { ok: false, status: 404, async text() { return "Not Found"; } };
        }
        return makeSseResponse(['data: {"choices":[{"delta":{"content":"OK"}}]}\n\n', "data: [DONE]\n\n"]);
      },
    }
  );
  assert.equal(reqCount, 2);
  assert.equal(testRes.ok, true);
  assert.ok(testRes.message.includes("对话连通"));
});

