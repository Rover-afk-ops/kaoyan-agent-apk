/**
 * BYOK Provider Presets, Model Capability Detection & Secret Redaction.
 * Pure ES module — zero DOM dependencies.
 */

export const PROVIDER_PRESETS = Object.freeze([
  {
    id: "deepseek",
    name: "DeepSeek 官方",
    shortName: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    keyPlaceholder: "sk-...",
    docHint: "性价比极高；deepseek-chat 支持工具调用，deepseek-reasoner 深度推理（暂不支持识图）",
  },
  {
    id: "gemini",
    name: "Google Gemini 官方",
    shortName: "Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-pro",
    models: ["gemini-2.5-pro", "gemini-2.5-flash"],
    keyPlaceholder: "AIza...",
    docHint: "原生支持手写拍照识图、PDF 与思考强度调节，考研拍题首选",
  },
  {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    shortName: "硅基流动",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "deepseek-ai/DeepSeek-V3",
    models: [
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen2.5-VL-72B-Instruct",
    ],
    keyPlaceholder: "sk-...",
    docHint: "国内直连稳定；拍题识图可选 Qwen2.5-VL-72B-Instruct",
  },
  {
    id: "dashscope",
    name: "阿里云百炼 DashScope",
    shortName: "阿里云百炼",
    protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    models: ["qwen-plus", "qwen-vl-max", "qwq-32b"],
    keyPlaceholder: "sk-...",
    docHint: "国内直连；手写拍题推荐 qwen-vl-max，数学难题推荐 qwq-32b",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.5-pro",
    models: [
      "google/gemini-2.5-pro",
      "anthropic/claude-sonnet-4",
      "deepseek/deepseek-chat-v3-0324",
    ],
    keyPlaceholder: "sk-or-v1-...",
    docHint: "一个 Key 聚合全球主流模型，支持 Gemini / Claude / DeepSeek 自由切换",
  },
  {
    id: "custom",
    name: "自定义 / 中转站",
    shortName: "自定义",
    protocol: "openai",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-20250514",
    models: [
      "claude-sonnet-4-20250514",
      "gpt-4o",
      "gemini-2.5-pro",
    ],
    keyPlaceholder: "输入中转站或官方 API Key",
    docHint: "支持切换 OpenAI / Gemini / Anthropic 三种协议（兼容 OneAPI / NewAPI / Anthropic 官方）",
  },
]);

export const PROTOCOLS = Object.freeze([
  { id: "openai", label: "OpenAI 兼容" },
  { id: "gemini", label: "Gemini 原生" },
  { id: "anthropic", label: "Anthropic 原生" },
]);

export function getPresetById(presetId) {
  return PROVIDER_PRESETS.find((p) => p.id === presetId) || PROVIDER_PRESETS[0];
}

export function normalizeBaseUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

export function createProfileFromPreset(presetId, overrides = {}) {
  const preset = getPresetById(presetId);
  const uid = overrides.id || `prof_${preset.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const protocol = overrides.protocol || preset.protocol;
  const baseUrl = overrides.baseUrl !== undefined
    ? normalizeBaseUrl(overrides.baseUrl)
    : (preset.id === "custom" && protocol === "openai" ? "" : preset.baseUrl);
  return {
    id: uid,
    name: overrides.name || preset.name,
    presetId: preset.id,
    protocol,
    baseUrl,
    apiKey: overrides.apiKey || "",
    model: overrides.model || preset.defaultModel,
    fetchedModels: Array.isArray(overrides.fetchedModels) ? overrides.fetchedModels.slice() : [],
  };
}

/**
 * Detect model capabilities (vision, reasoning, effort, PDF, tools) from modelId + protocol.
 */
export function detectModelCapabilities(modelId, protocol = "openai") {
  const m = String(modelId || "").trim().toLowerCase();
  const proto = String(protocol || "openai").trim().toLowerCase();

  const isGemini = proto === "gemini" || /\bgemini\b/.test(m);
  const isAnthropic = proto === "anthropic" || /\bclaude\b/.test(m);

  const explicitlyTextOnly =
    /(deepseek-chat|deepseek-reasoner|deepseek-v\d|deepseek-r1|qwq|qwen-plus|qwen-turbo|qwen-max(?!.*vl)|qwen2\.5-\d+b-instruct(?!.*vl))/.test(m) &&
    !/(vl|vision|omni)/.test(m);

  const visionPattern =
    /(gemini|claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku|gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|\bo1\b|\bo3\b|\bo4\b|qwen.*vl|qvq|internvl|pixtral|glm-4v|step-1v|doubao.*vision|llama-3\.2.*vision|llama-4|vision|omni)/.test(m);

  const vision = !explicitlyTextOnly && (proto === "gemini" || proto === "anthropic" || visionPattern);

  const reasoning =
    /(reasoner|deepseek-r1|\br1\b|qwq|qvq|\bo1\b|\bo3\b|\bo4\b|thinking|gemini-2\.5|gemini-3|claude-3-7|claude-3\.7|claude-sonnet-4|claude-opus-4|claude-4|gpt-5)/.test(m);

  const supportsEffort =
    (proto === "gemini" && /gemini-2\.5|gemini-3|thinking/.test(m)) ||
    (proto === "anthropic" && /(claude-3-7|claude-3\.7|claude-sonnet-4|claude-opus-4|claude-4)/.test(m)) ||
    (proto === "openai" && /(\bo1\b|\bo3\b|\bo4\b|gpt-5|gemini-2\.5|claude-3-7|claude-sonnet-4|claude-opus-4)/.test(m));

  const supportsPdf = proto === "gemini" || proto === "anthropic";

  // Some pure R1/QwQ endpoints reject `tools`; agent loop also handles automatic fallback!
  const likelyToolUnsupported = /(deepseek-r1|deepseek-reasoner|qwq-32b)/.test(m) && proto === "openai";

  return {
    vision,
    reasoning,
    supportsEffort,
    supportsPdf,
    supportsTools: !likelyToolUnsupported,
    isGemini,
    isAnthropic,
  };
}

/**
 * Strip API keys, Bearer tokens, and auth headers from any text or serialized payload.
 */
export function redactSecrets(input) {
  if (input === null || input === undefined) return "";
  let text = typeof input === "string" ? input : JSON.stringify(input);

  // 1. OpenAI / DeepSeek / SiliconFlow / DashScope / OpenRouter / Anthropic keys (sk-...)
  text = text.replace(/\bsk-(?:ant-|or-v1-|proj-)?[A-Za-z0-9_-]{8,}\b/g, "sk-[REDACTED]");

  // 2. Google Gemini API keys (AIza...)
  text = text.replace(/\bAIza[A-Za-z0-9_-]{12,}\b/g, "AIza[REDACTED]");

  // 3. Bearer authorization tokens
  text = text.replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]");

  // 4. Header / JSON key-value pairs like x-api-key, x-goog-api-key, apiKey, api_key
  text = text.replace(
    /((?:["']?(?:x-api-key|x-goog-api-key|api[_-]?key|authorization)["']?\s*[:=]\s*["']?))(?!\[REDACTED\])([^"',\s;&}]+)/gi,
    "$1[REDACTED]"
  );

  // 5. Query string secrets (?key=... or &api_key=...)
  text = text.replace(/([?&](?:key|api_key|apikey|token)=)([^&\s"']+)/gi, "$1[REDACTED]");

  return text;
}
