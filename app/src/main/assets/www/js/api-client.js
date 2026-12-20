/**
 * Unified Multi-Protocol BYOK Streaming Client (OpenAI / Gemini / Anthropic).
 *
 * Automatically uses Android Native CORS-free streaming bridge (`window.KaoyanByokNative`)
 * when running inside the APK, and falls back to standard `fetch()` in desktop browsers
 * and Node.js unit tests.
 *
 * Pure ES module.
 */

import { normalizeBaseUrl, detectModelCapabilities, redactSecrets } from "./providers.js";

let reqSeq = 0;

function nextReqId() {
  reqSeq += 1;
  return `req_${Date.now().toString(36)}_${reqSeq}`;
}

// ── Base64 -> Uint8Array (Browser + Node compatible) ───────────────────────

export function base64ToUint8Array(b64) {
  const clean = String(b64 || "");
  if (!clean) return new Uint8Array(0);
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(clean, "base64"));
  }
  throw new Error("No base64 decoder available");
}

// ── Inline <think>...</think> Streaming Parser ─────────────────────────────

export class ThinkTagStreamParser {
  constructor({ onText, onThinking } = {}) {
    this.onText = onText || (() => {});
    this.onThinking = onThinking || (() => {});
    this.inThink = false;
    this.buffer = "";
  }

  push(chunk) {
    if (!chunk) return;
    this.buffer += String(chunk);

    while (this.buffer.length > 0) {
      const targetTag = this.inThink ? "</think>" : "<think>";
      const lower = this.buffer.toLowerCase();
      const idx = lower.indexOf(targetTag);

      if (idx !== -1) {
        const before = this.buffer.slice(0, idx);
        if (before) {
          if (this.inThink) this.onThinking(before);
          else this.onText(before);
        }
        this.buffer = this.buffer.slice(idx + targetTag.length);
        this.inThink = !this.inThink;
        continue;
      }

      // Hold back any suffix that could be the start of targetTag
      let holdLen = 0;
      const maxCheck = Math.min(this.buffer.length, targetTag.length - 1);
      for (let len = maxCheck; len >= 1; len--) {
        if (lower.endsWith(targetTag.slice(0, len))) {
          holdLen = len;
          break;
        }
      }

      const emitLen = this.buffer.length - holdLen;
      if (emitLen > 0) {
        const out = this.buffer.slice(0, emitLen);
        this.buffer = this.buffer.slice(emitLen);
        if (this.inThink) this.onThinking(out);
        else this.onText(out);
      }
      break;
    }
  }

  flush() {
    if (!this.buffer) return;
    const rest = this.buffer;
    this.buffer = "";
    if (this.inThink) this.onThinking(rest);
    else this.onText(rest);
  }
}

// ── Error Classification ───────────────────────────────────────────────────

export class ApiClientError extends Error {
  constructor(message, { status = 0, code = "UNKNOWN", rawDetail = "", isToolUnsupported = false, retryable = false } = {}) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.rawDetail = redactSecrets(rawDetail);
    this.isToolUnsupported = Boolean(isToolUnsupported);
    this.retryable = Boolean(retryable);
  }
}

export function classifyApiError(status, bodyText = "", nativeErr = null) {
  const detail = redactSecrets(String(bodyText || (nativeErr && nativeErr.message) || "")).trim();
  const lower = detail.toLowerCase();

  if (nativeErr && (nativeErr.name === "AbortError" || /aborted|已取消/.test(lower))) {
    return new ApiClientError("已停止生成", { status: 0, code: "ABORTED", rawDetail: detail });
  }

  const toolUnsupportedPattern =
    /(tool[s_\s-]?call|function[_\s-]?call|tools?\s+(?:are|is)\s+not\s+supported|does\s+not\s+support\s+tools|unknown\s+field.*tools|unsupported.*tools|tool_choice.*not\s+supported|invalid.*tools)/i;

  if (status === 400 && toolUnsupportedPattern.test(detail)) {
    return new ApiClientError("当前模型或网关不支持 Function Calling 工具调用", {
      status,
      code: "TOOL_UNSUPPORTED",
      rawDetail: detail,
      isToolUnsupported: true,
    });
  }

  if (status === 401 || status === 403) {
    return new ApiClientError("API Key 无效或无权限，请检查密钥是否填写正确", {
      status,
      code: "AUTH_ERROR",
      rawDetail: detail,
    });
  }
  if (status === 402 || /insufficient.*balance|quota|credit|余额不足/.test(lower)) {
    return new ApiClientError("账户余额不足或额度已用尽，请检查厂商后台余额", {
      status: status || 402,
      code: "BALANCE_ERROR",
      rawDetail: detail,
    });
  }
  if (status === 404) {
    return new ApiClientError("接口地址或模型 ID 不存在（404），请检查 Base URL 与模型名称", {
      status,
      code: "NOT_FOUND",
      rawDetail: detail,
    });
  }
  if (status === 429) {
    return new ApiClientError("请求过于频繁或触发限流（429），请稍后重试", {
      status,
      code: "RATE_LIMIT",
      rawDetail: detail,
      retryable: true,
    });
  }
  if (status >= 500) {
    return new ApiClientError(`服务商接口暂时异常（HTTP ${status}），请稍后重试`, {
      status,
      code: "SERVER_ERROR",
      rawDetail: detail,
      retryable: true,
    });
  }
  if (status === 400) {
    return new ApiClientError(`请求参数被接口拒绝（400）：${detail.slice(0, 180) || "请检查模型名称或输入内容"}`, {
      status,
      code: "BAD_REQUEST",
      rawDetail: detail,
    });
  }
  if (/timeout|timed out|超时/.test(lower)) {
    return new ApiClientError("网络请求超时，请检查网络连接或切换服务商", {
      status: 0,
      code: "TIMEOUT",
      rawDetail: detail,
      retryable: true,
    });
  }
  if (/failed to fetch|networkerror|cors|load failed/.test(lower)) {
    return new ApiClientError(
      "网络请求失败或被浏览器跨域(CORS)拦截；在 Android APK 内置原生通道下可直连无跨域限制",
      { status: 0, code: "NETWORK_OR_CORS", rawDetail: detail, retryable: true }
    );
  }
  return new ApiClientError(detail ? `请求失败：${detail.slice(0, 200)}` : "未知网络错误", {
    status,
    code: "UNKNOWN",
    rawDetail: detail,
  });
}

// ── Native Bridge Dispatcher Setup ─────────────────────────────────────────

const nativeRequests = new Map();

function getNativeHttpBridge() {
  if (
    typeof window !== "undefined" &&
    window.KaoyanByokNative &&
    typeof window.KaoyanByokNative.httpStartStream === "function"
  ) {
    if (!window.__kaoyanNativeHttp) {
      window.__kaoyanNativeHttp = {
        onStart(reqId, statusCode, contentType) {
          const entry = nativeRequests.get(reqId);
          if (entry) entry.onStart(Number(statusCode || 0), String(contentType || ""));
        },
        onChunk(reqId, base64Utf8Bytes) {
          const entry = nativeRequests.get(reqId);
          if (entry) entry.onChunk(base64Utf8Bytes);
        },
        onEnd(reqId) {
          const entry = nativeRequests.get(reqId);
          if (entry) {
            nativeRequests.delete(reqId);
            entry.onEnd();
          }
        },
        onError(reqId, errorMessage) {
          const entry = nativeRequests.get(reqId);
          if (entry) {
            nativeRequests.delete(reqId);
            entry.onError(String(errorMessage || "Native HTTP error"));
          }
        },
      };
    }
    return window.KaoyanByokNative;
  }
  return null;
}

/**
 * Low-level streaming HTTP transport.
 * Uses Android `KaoyanByokNative` when present, otherwise `fetchImpl || fetch`.
 */
export function httpStreamRequest({ url, method = "POST", headers = {}, body = null, signal = null, fetchImpl = null, onTextChunk }) {
  const bridge = !fetchImpl ? getNativeHttpBridge() : null;

  if (bridge) {
    return new Promise((resolve, reject) => {
      const reqId = nextReqId();
      const decoder = new TextDecoder("utf-8");
      let statusCode = 0;
      let contentType = "";
      let errorBuf = "";
      let settled = false;

      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanupAbort();
        nativeRequests.delete(reqId);
        reject(err);
      };

      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        cleanupAbort();
        nativeRequests.delete(reqId);
        resolve(val);
      };

      const onAbort = () => {
        try {
          bridge.httpAbortStream(reqId);
        } catch {}
        finishReject(classifyApiError(0, "Aborted", { name: "AbortError", message: "Aborted" }));
      };

      const cleanupAbort = () => {
        if (signal && typeof signal.removeEventListener === "function") {
          signal.removeEventListener("abort", onAbort);
        }
      };

      if (signal && signal.aborted) {
        onAbort();
        return;
      }
      if (signal && typeof signal.addEventListener === "function") {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      nativeRequests.set(reqId, {
        onStart(st, ct) {
          statusCode = st;
          contentType = ct;
        },
        onChunk(b64) {
          if (settled) return;
          const bytes = base64ToUint8Array(b64);
          const text = decoder.decode(bytes, { stream: true });
          if (statusCode >= 400) {
            errorBuf += text;
          } else if (text && onTextChunk) {
            onTextChunk(text);
          }
        },
        onEnd() {
          if (settled) return;
          const tail = decoder.decode();
          if (statusCode >= 400) {
            errorBuf += tail;
            finishReject(classifyApiError(statusCode, errorBuf));
            return;
          }
          if (tail && onTextChunk) onTextChunk(tail);
          finishResolve({ status: statusCode, contentType });
        },
        onError(errMsg) {
          finishReject(classifyApiError(statusCode, errMsg));
        },
      });

      try {
        bridge.httpStartStream(
          reqId,
          url,
          method,
          JSON.stringify(headers || {}),
          body === null || body === undefined ? null : String(body)
        );
      } catch (err) {
        finishReject(classifyApiError(0, err?.message || "Native start failed", err));
      }
    });
  }

  // Standard fetch() fallback (desktop browser / Node tests)
  return (async () => {
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== "function") {
      throw new ApiClientError("当前运行环境缺少 fetch 实现", { code: "NO_FETCH" });
    }
    let resp;
    try {
      resp = await doFetch(url, {
        method,
        headers,
        body: body === null || body === undefined ? undefined : body,
        signal: signal || undefined,
      });
    } catch (err) {
      throw classifyApiError(0, err?.message || "", err);
    }

    if (!resp.ok) {
      let errText = "";
      try {
        errText = await resp.text();
      } catch {}
      throw classifyApiError(resp.status, errText);
    }

    const contentType = resp.headers?.get?.("content-type") || "";
    if (!resp.body || typeof resp.body.getReader !== "function") {
      const fullText = await resp.text();
      if (fullText && onTextChunk) onTextChunk(fullText);
      return { status: resp.status, contentType };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const text = decoder.decode(value, { stream: true });
          if (text && onTextChunk) onTextChunk(text);
        }
      }
      const tail = decoder.decode();
      if (tail && onTextChunk) onTextChunk(tail);
    } catch (err) {
      throw classifyApiError(0, err?.message || "", err);
    }
    return { status: resp.status, contentType };
  })();
}

// ── SSE Line Framing Helper ────────────────────────────────────────────────

function createSseParser(onEvent) {
  let buf = "";
  let currentEvent = "";
  let dataLines = [];

  function dispatch() {
    if (!dataLines.length) {
      currentEvent = "";
      return;
    }
    const payload = dataLines.join("\n");
    const ev = currentEvent;
    currentEvent = "";
    dataLines = [];
    onEvent({ event: ev, data: payload });
  }

  return {
    push(chunk) {
      buf += String(chunk || "");
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const rawLine = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (rawLine === "") {
          dispatch();
        } else if (rawLine.startsWith(":")) {
          // SSE comment / keepalive
        } else if (rawLine.startsWith("event:")) {
          currentEvent = rawLine.slice(6).trim();
        } else if (rawLine.startsWith("data:")) {
          const val = rawLine.slice(5);
          dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
        }
      }
    },
    flush() {
      if (buf.trim()) {
        const line = buf.replace(/\r$/, "");
        if (line.startsWith("data:")) {
          const val = line.slice(5);
          dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
        }
      }
      buf = "";
      dispatch();
    },
  };
}

// ── Protocol Payload Builders ──────────────────────────────────────────────

function safeJsonParse(str, fallback = {}) {
  if (str && typeof str === "object") return str;
  try {
    return JSON.parse(String(str || "{}"));
  } catch {
    return fallback;
  }
}

function sanitizeGeminiSchema(schema) {
  if (!schema || typeof schema !== "object") return { type: "OBJECT", properties: {} };
  const out = {};
  if (schema.type) {
    out.type = String(schema.type).toUpperCase();
  }
  if (schema.description) out.description = String(schema.description);
  if (Array.isArray(schema.enum)) out.enum = schema.enum.slice();
  if (schema.properties && typeof schema.properties === "object") {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = sanitizeGeminiSchema(v);
    }
  }
  if (Array.isArray(schema.required) && schema.required.length) {
    out.required = schema.required.slice();
  }
  if (schema.items) {
    out.items = sanitizeGeminiSchema(schema.items);
  }
  return out;
}

function buildOpenAiPayload({ profile, messages, systemPrompt, tools, effort }) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${profile.apiKey}`,
  };
  if (/openrouter\.ai/i.test(baseUrl)) {
    headers["HTTP-Referer"] = "https://kaoyan-byok.local";
    headers["X-Title"] = "Kaoyan BYOK Workbench";
  }

  const outMessages = [];
  if (systemPrompt) {
    outMessages.push({ role: "system", content: systemPrompt });
  }

  for (const m of messages || []) {
    if (m.role === "tool") {
      outMessages.push({
        role: "tool",
        tool_call_id: m.toolCallId,
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      });
      continue;
    }

    if (m.role === "assistant") {
      const msgObj = {
        role: "assistant",
        content: m.content ? String(m.content) : (m.toolCalls?.length ? null : ""),
      };
      if (Array.isArray(m.toolCalls) && m.toolCalls.length) {
        msgObj.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments || {}),
          },
        }));
      }
      outMessages.push(msgObj);
      continue;
    }

    // User message (with optional image attachments)
    const imgs = (m.attachments || []).filter((a) => a && a.kind === "image" && a.dataUrl);
    if (imgs.length) {
      const parts = [];
      if (m.content) parts.push({ type: "text", text: String(m.content) });
      for (const img of imgs) {
        parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
      }
      outMessages.push({ role: "user", content: parts });
    } else {
      outMessages.push({ role: "user", content: String(m.content || "") });
    }
  }

  const bodyObj = {
    model: profile.model,
    messages: outMessages,
    stream: true,
  };

  if (Array.isArray(tools) && tools.length) {
    bodyObj.tools = tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    bodyObj.tool_choice = "auto";
  }

  // Only pass reasoning_effort to models known to accept it cleanly
  const caps = detectModelCapabilities(profile.model, "openai");
  if (caps.supportsEffort && effort && effort !== "off") {
    bodyObj.reasoning_effort = effort;
  }

  return { url, headers, body: JSON.stringify(bodyObj) };
}

function buildGeminiPayload({ profile, messages, systemPrompt, tools, effort }) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl || "https://generativelanguage.googleapis.com/v1beta");
  const cleanModel = String(profile.model || "").replace(/^models\//, "");
  const url = `${baseUrl}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
  const headers = {
    "Content-Type": "application/json",
    "x-goog-api-key": profile.apiKey,
  };

  const contents = [];
  for (const m of messages || []) {
    if (m.role === "tool") {
      const respObj = safeJsonParse(m.content, { result: String(m.content || "") });
      const part = {
        functionResponse: {
          name: m.toolName,
          response: typeof respObj === "object" && respObj !== null && !Array.isArray(respObj)
            ? respObj
            : { result: respObj },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user" && prev._isToolTurn) {
        prev.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part], _isToolTurn: true });
      }
      continue;
    }

    if (m.role === "assistant") {
      const parts = [];
      if (m.content) parts.push({ text: String(m.content) });
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          const fcPart = {
            functionCall: {
              name: tc.name,
              args: safeJsonParse(tc.arguments, {}),
            },
          };
          if (tc.thoughtSignature) fcPart.thoughtSignature = tc.thoughtSignature;
          parts.push(fcPart);
        }
      }
      if (parts.length) contents.push({ role: "model", parts });
      continue;
    }

    // User turn (supports both image and PDF inlineData natively!)
    const parts = [];
    for (const att of m.attachments || []) {
      if ((att.kind === "image" || att.kind === "pdf") && att.base64) {
        parts.push({
          inlineData: {
            mimeType: att.mimeType || (att.kind === "pdf" ? "application/pdf" : "image/jpeg"),
            data: att.base64,
          },
        });
      }
    }
    if (m.content || !parts.length) {
      parts.push({ text: String(m.content || "") });
    }
    contents.push({ role: "user", parts });
  }

  // Strip internal helper property `_isToolTurn`
  const cleanContents = contents.map(({ role, parts }) => ({ role, parts }));

  const bodyObj = { contents: cleanContents };
  if (systemPrompt) {
    bodyObj.systemInstruction = { parts: [{ text: systemPrompt }] };
  }
  if (Array.isArray(tools) && tools.length) {
    bodyObj.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: sanitizeGeminiSchema(t.parameters),
        })),
      },
    ];
  }

  const mLow = cleanModel.toLowerCase();
  if (/gemini-2\.5|gemini-3|thinking/.test(mLow)) {
    const isPro = /pro/.test(mLow);
    const budgetMap = {
      off: isPro ? 128 : 0,
      low: 1024,
      medium: 4096,
      high: 12288,
    };
    const budget = budgetMap[effort] !== undefined ? budgetMap[effort] : 4096;
    bodyObj.generationConfig = {
      thinkingConfig: {
        thinkingBudget: budget,
        includeThoughts: budget > 0,
      },
    };
  }

  return { url, headers, body: JSON.stringify(bodyObj) };
}

function buildAnthropicPayload({ profile, messages, systemPrompt, tools, effort }) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl || "https://api.anthropic.com/v1");
  const url = baseUrl.endsWith("/messages") ? baseUrl : `${baseUrl}/messages`;
  const headers = {
    "Content-Type": "application/json",
    "x-api-key": profile.apiKey,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  };

  const outMessages = [];
  for (const m of messages || []) {
    if (m.role === "tool") {
      const block = {
        type: "tool_result",
        tool_use_id: m.toolCallId,
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      };
      const prev = outMessages[outMessages.length - 1];
      if (prev && prev.role === "user" && prev._isToolTurn) {
        prev.content.push(block);
      } else {
        outMessages.push({ role: "user", content: [block], _isToolTurn: true });
      }
      continue;
    }

    if (m.role === "assistant") {
      const blocks = [];
      if (m.content) blocks.push({ type: "text", text: String(m.content) });
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          blocks.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: safeJsonParse(tc.arguments, {}),
          });
        }
      }
      if (blocks.length) outMessages.push({ role: "assistant", content: blocks });
      continue;
    }

    const blocks = [];
    for (const att of m.attachments || []) {
      if (att.kind === "image" && att.base64) {
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: att.mimeType || "image/jpeg",
            data: att.base64,
          },
        });
      } else if (att.kind === "pdf" && att.base64) {
        blocks.push({
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: att.base64,
          },
        });
      }
    }
    if (m.content || !blocks.length) {
      blocks.push({ type: "text", text: String(m.content || "") });
    }
    outMessages.push({ role: "user", content: blocks });
  }

  const cleanMessages = outMessages.map(({ role, content }) => ({ role, content }));
  const caps = detectModelCapabilities(profile.model, "anthropic");
  const enableThinking = caps.supportsEffort && effort && effort !== "off";
  const budgetMap = { low: 1500, medium: 4096, high: 10000 };
  const budget = budgetMap[effort] || 4096;

  const bodyObj = {
    model: profile.model,
    max_tokens: enableThinking ? budget + 4096 : 8192,
    messages: cleanMessages,
    stream: true,
  };
  if (systemPrompt) bodyObj.system = systemPrompt;
  if (enableThinking) {
    bodyObj.thinking = { type: "enabled", budget_tokens: budget };
  }
  if (Array.isArray(tools) && tools.length) {
    bodyObj.tools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
  }

  return { url, headers, body: JSON.stringify(bodyObj) };
}

// ── Main Streaming Chat Entrypoint ─────────────────────────────────────────

export async function streamChat({
  profile,
  messages,
  systemPrompt = "",
  tools = [],
  effort = "medium",
  signal = null,
  fetchImpl = null,
  onToken = null,
  onThinking = null,
  onToolCallDelta = null,
  onRawEvent = null,
}) {
  if (!profile || !profile.apiKey) {
    throw new ApiClientError("尚未配置 API Key，请先打开配置面板填写密钥", { code: "NO_API_KEY" });
  }
  if (!profile.model) {
    throw new ApiClientError("尚未填写模型 ID", { code: "NO_MODEL" });
  }

  const protocol = String(profile.protocol || "openai").toLowerCase();
  let fullText = "";
  let fullThinking = "";
  let usage = null;
  let stopReason = "";
  const toolCalls = [];

  const emitText = (t) => {
    if (!t) return;
    fullText += t;
    if (onToken) onToken(t);
  };
  const emitThinking = (t) => {
    if (!t) return;
    fullThinking += t;
    if (onThinking) onThinking(t);
  };

  if (protocol === "gemini") {
    const req = buildGeminiPayload({ profile, messages, systemPrompt, tools, effort });
    let gemCallSeq = 0;

    const sse = createSseParser(({ data }) => {
      if (!data || data === "[DONE]") return;
      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (onRawEvent) onRawEvent(parsed);
      if (parsed.error) {
        throw classifyApiError(parsed.error.code || 400, parsed.error.message || JSON.stringify(parsed.error));
      }
      if (parsed.usageMetadata) {
        usage = {
          promptTokens: parsed.usageMetadata.promptTokenCount || 0,
          completionTokens: parsed.usageMetadata.candidatesTokenCount || 0,
          totalTokens: parsed.usageMetadata.totalTokenCount || 0,
        };
      }
      const cand = parsed.candidates && parsed.candidates[0];
      if (!cand) return;
      if (cand.finishReason) stopReason = cand.finishReason;
      const parts = cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
      for (const p of parts) {
        if (p.thought === true && typeof p.text === "string") {
          emitThinking(p.text);
        } else if (typeof p.text === "string") {
          emitText(p.text);
        } else if (p.functionCall) {
          gemCallSeq += 1;
          const tc = {
            id: `gem_call_${gemCallSeq}`,
            name: p.functionCall.name,
            arguments: p.functionCall.args || {},
          };
          if (p.thoughtSignature) tc.thoughtSignature = p.thoughtSignature;
          toolCalls.push(tc);
          if (onToolCallDelta) onToolCallDelta(tc);
        }
      }
    });

    await httpStreamRequest({
      url: req.url,
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal,
      fetchImpl,
      onTextChunk: (chunk) => sse.push(chunk),
    });
    sse.flush();

    return { text: fullText, thinking: fullThinking, toolCalls, usage, stopReason };
  }

  if (protocol === "anthropic") {
    const req = buildAnthropicPayload({ profile, messages, systemPrompt, tools, effort });
    const activeBlocks = new Map();

    const sse = createSseParser(({ event, data }) => {
      if (!data || data === "[DONE]") return;
      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (onRawEvent) onRawEvent(parsed);
      const evType = parsed.type || event;

      if (evType === "error") {
        const errMsg = parsed.error?.message || JSON.stringify(parsed.error || parsed);
        throw classifyApiError(400, errMsg);
      }

      if (evType === "content_block_start" && parsed.content_block) {
        const blk = parsed.content_block;
        activeBlocks.set(parsed.index, {
          type: blk.type,
          id: blk.id || `ant_call_${parsed.index}`,
          name: blk.name || "",
          inputJson: "",
        });
        if (blk.type === "thinking" && blk.thinking) emitThinking(blk.thinking);
        if (blk.type === "text" && blk.text) emitText(blk.text);
      } else if (evType === "content_block_delta" && parsed.delta) {
        const d = parsed.delta;
        if (d.type === "text_delta" && d.text) {
          emitText(d.text);
        } else if (d.type === "thinking_delta" && d.thinking) {
          emitThinking(d.thinking);
        } else if (d.type === "input_json_delta" && typeof d.partial_json === "string") {
          const blk = activeBlocks.get(parsed.index);
          if (blk) {
            blk.inputJson += d.partial_json;
            if (onToolCallDelta) {
              onToolCallDelta({ id: blk.id, name: blk.name, partialJson: blk.inputJson });
            }
          }
        }
      } else if (evType === "content_block_stop") {
        const blk = activeBlocks.get(parsed.index);
        if (blk && blk.type === "tool_use") {
          toolCalls.push({
            id: blk.id,
            name: blk.name,
            arguments: safeJsonParse(blk.inputJson || "{}", {}),
          });
        }
        activeBlocks.delete(parsed.index);
      } else if (evType === "message_delta") {
        if (parsed.delta?.stop_reason) stopReason = parsed.delta.stop_reason;
        if (parsed.usage) {
          usage = {
            ...(usage || {}),
            completionTokens: parsed.usage.output_tokens || 0,
          };
        }
      } else if (evType === "message_start" && parsed.message?.usage) {
        usage = {
          promptTokens: parsed.message.usage.input_tokens || 0,
          completionTokens: parsed.message.usage.output_tokens || 0,
        };
      }
    });

    await httpStreamRequest({
      url: req.url,
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal,
      fetchImpl,
      onTextChunk: (chunk) => sse.push(chunk),
    });
    sse.flush();

    return { text: fullText, thinking: fullThinking, toolCalls, usage, stopReason };
  }

  // Default: OpenAI-compatible protocol
  const req = buildOpenAiPayload({ profile, messages, systemPrompt, tools, effort });
  const thinkParser = new ThinkTagStreamParser({
    onText: emitText,
    onThinking: emitThinking,
  });
  const pendingTools = new Map();

  const sse = createSseParser(({ data }) => {
    if (!data || data === "[DONE]") return;
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (onRawEvent) onRawEvent(parsed);
    if (parsed.error) {
      throw classifyApiError(parsed.error.code || 400, parsed.error.message || JSON.stringify(parsed.error));
    }
    if (parsed.usage) {
      usage = {
        promptTokens: parsed.usage.prompt_tokens || 0,
        completionTokens: parsed.usage.completion_tokens || 0,
        totalTokens: parsed.usage.total_tokens || 0,
      };
    }

    const choice = parsed.choices && parsed.choices[0];
    if (!choice) return;
    if (choice.finish_reason) stopReason = choice.finish_reason;
    const delta = choice.delta || choice.message || {};

    if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
      emitThinking(delta.reasoning_content);
    } else if (typeof delta.reasoning === "string" && delta.reasoning) {
      emitThinking(delta.reasoning);
    }

    if (typeof delta.content === "string" && delta.content) {
      thinkParser.push(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index !== undefined ? tc.index : 0;
        let acc = pendingTools.get(idx);
        if (!acc) {
          acc = {
            id: tc.id || `oai_call_${idx + 1}`,
            name: "",
            argumentsText: "",
          };
          pendingTools.set(idx, acc);
        }
        if (tc.id) acc.id = tc.id;
        if (tc.function?.name) acc.name += tc.function.name;
        if (typeof tc.function?.arguments === "string") {
          acc.argumentsText += tc.function.arguments;
        }
        if (onToolCallDelta) {
          onToolCallDelta({ id: acc.id, name: acc.name, partialJson: acc.argumentsText });
        }
      }
    }
  });

  await httpStreamRequest({
    url: req.url,
    method: "POST",
    headers: req.headers,
    body: req.body,
    signal,
    fetchImpl,
    onTextChunk: (chunk) => sse.push(chunk),
  });
  sse.flush();
  thinkParser.flush();

  // Finalize OpenAI tool calls sorted by index
  const sortedIndices = Array.from(pendingTools.keys()).sort((a, b) => a - b);
  for (const idx of sortedIndices) {
    const acc = pendingTools.get(idx);
    if (acc && acc.name) {
      toolCalls.push({
        id: acc.id,
        name: acc.name,
        arguments: safeJsonParse(acc.argumentsText || "{}", {}),
      });
    }
  }

  return { text: fullText, thinking: fullThinking, toolCalls, usage, stopReason };
}

// ── Model Discovery & Zero-Token Connection Test ───────────────────────────

export async function fetchModelList(profile, { signal = null, fetchImpl = null } = {}) {
  if (!profile || !profile.apiKey) {
    throw new ApiClientError("请先填写 API Key", { code: "NO_API_KEY" });
  }
  const protocol = String(profile.protocol || "openai").toLowerCase();
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  if (!baseUrl) {
    throw new ApiClientError("请先填写 Base URL", { code: "NO_BASE_URL" });
  }

  let url;
  let headers;
  if (protocol === "gemini") {
    url = `${baseUrl}/models?pageSize=100`;
    headers = { "x-goog-api-key": profile.apiKey };
  } else if (protocol === "anthropic") {
    url = `${baseUrl}/models`;
    headers = {
      "x-api-key": profile.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    };
  } else {
    url = `${baseUrl}/models`;
    headers = { Authorization: `Bearer ${profile.apiKey}` };
  }

  let bodyBuf = "";
  const meta = await httpStreamRequest({
    url,
    method: "GET",
    headers,
    signal,
    fetchImpl,
    onTextChunk: (c) => {
      bodyBuf += c;
    },
  });

  const parsed = safeJsonParse(bodyBuf, {});
  let ids = [];
  if (protocol === "gemini" && Array.isArray(parsed.models)) {
    ids = parsed.models
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter(Boolean);
  } else if (Array.isArray(parsed.data)) {
    ids = parsed.data.map((m) => String(m.id || "")).filter(Boolean);
  } else if (Array.isArray(parsed.models)) {
    ids = parsed.models.map((m) => String(m.id || m.name || "")).filter(Boolean);
  }

  ids = Array.from(new Set(ids)).sort();
  return { status: meta.status, models: ids };
}

export async function testConnection(profile, { signal = null, fetchImpl = null } = {}) {
  const started = Date.now();
  try {
    const res = await fetchModelList(profile, { signal, fetchImpl });
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      latencyMs,
      status: res.status || 200,
      modelCount: res.models.length,
      models: res.models,
      message: res.models.length
        ? `连接正常 · ${latencyMs}ms · 发现 ${res.models.length} 个模型`
        : `连接正常 · ${latencyMs}ms`,
    };
  } catch (err) {
    // If proxy doesn't support GET /models (404/405), fall back to minimal 1-message probe
    if (err instanceof ApiClientError && (err.status === 404 || err.status === 405) && profile.model) {
      try {
        await streamChat({
          profile,
          messages: [{ role: "user", content: "Reply with OK." }],
          systemPrompt: "",
          tools: [],
          effort: "off",
          signal,
          fetchImpl,
        });
        const latencyMs = Date.now() - started;
        return {
          ok: true,
          latencyMs,
          status: 200,
          modelCount: 0,
          models: [],
          message: `对话连通 · ${latencyMs}ms（该网关未开放 /models 列表）`,
        };
      } catch (probeErr) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          status: probeErr.status || 0,
          modelCount: 0,
          models: [],
          message: probeErr.message || "连接失败",
        };
      }
    }
    return {
      ok: false,
      latencyMs: Date.now() - started,
      status: err.status || 0,
      modelCount: 0,
      models: [],
      message: err.message || "连接失败",
    };
  }
}
