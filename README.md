# Kaoyan Agent APK · 考研工作台（端侧 BYOK 智能体）

[![Build Android APK & Run Tests](https://github.com/Rover-afk-ops/kaoyan-agent-apk/actions/workflows/build-apk.yml/badge.svg)](https://github.com/Rover-afk-ops/kaoyan-agent-apk/actions/workflows/build-apk.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0F7B6C.svg)](./LICENSE)
[![Android API 26+](https://img.shields.io/badge/Android-8.0%2B%20(API%2026--35)-3DDC84.svg)](#)

**An open-source, serverless, Bring-Your-Own-Key (BYOK) on-device AI Study Agent for Android**, built for Chinese Postgraduate Entrance Exam (考研) preparation in Mathematics and English.

> **100% Local-First & Direct API Connection**: No backend server, no telemetry, and no third-party proxy. Your API keys, study conversations, FSRS mistake bank, and personal learning memories stay exclusively on your Android device and communicate directly with your chosen LLM provider via a native Kotlin streaming HTTP bridge.

---

## Interface Preview

| 晴空晨雾 · 欢迎页与快捷入口 | BYOK 多协议 API 配置面板 | 星芒夜幕 · 透明记忆与托管技能 | 暖纸墨韵 · 工具步骤、KaTeX 与函数绘图 |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/01-welcome-light.png" width="190" alt="Welcome Light Theme" /> | <img src="docs/screenshots/02-api-config.png" width="190" alt="API Config Modal" /> | <img src="docs/screenshots/03-vault-skills-dark.png" width="190" alt="Vault and Skills Dark Theme" /> | <img src="docs/screenshots/04-agent-plot-paper.png" width="190" alt="Agent Tool Steps and Plot Paper Theme" /> |

---

## Core Architecture & Features

### 1. On-Device ReAct Agent Engine (`agent-loop.js`)
Instead of being a plain single-turn chat wrapper, the APK runs a multi-step **Function Calling / ReAct Agent loop** (up to 8 autonomous steps per turn) right on the phone:
- **11 Built-In Local Tools**:
  - **Read-Only Tools (7)**: `load_skill`, `search_vault`, `read_note`, `get_due_reviews`, `list_memories`, `eval_math`, `render_plot`.
  - **Write Tools (4, guarded by `SafetyGate`)**: `save_mistake`, `record_review_result`, `upsert_note`, `save_memory`.
- **Human-in-the-Loop `SafetyGate`**: In default **Readonly mode**, the Agent freely queries notes, verifies math, and renders plots, while any state-mutating tool pauses the loop and displays an interactive **Approve / Reject card** inside the chat bubble. Switching to **Write mode** (single-turn or 30-minute timed) enables frictionless auto-archiving.
- **Graceful Fallback**: If a selected model or gateway does not support native `tools` / Function Calling, the client automatically degrades to compatible prompt injection mode without crashing.

### 2. Multi-Protocol BYOK Streaming & Zero-CORS Native Bridge
- **Supported Protocols**:
  - **OpenAI-Compatible** (`/v1/chat/completions`, streaming `delta.content`, `delta.reasoning_content`, `<think>` tags, incremental `tool_calls`, vision `image_url`).
  - **Google Gemini Native** (`/v1beta/models/{model}:streamGenerateContent?alt=sse`, native `thought` parts, `functionCall`, multimodal images & native PDF `inlineData`, `thinkingConfig`).
  - **Anthropic Messages Native** (`/v1/messages`, `thinking_delta`, `tool_use`, image & PDF document blocks).
- **One-Tap Provider Presets**: DeepSeek, Google Gemini, SiliconFlow (硅基流动), Alibaba DashScope (阿里云百炼), OpenRouter, and Custom / OpenAI-compatible relays.
- **Native Kotlin Streaming Bridge (`NativeHttpBridge.kt`)**: Streams chunks over Android `HttpURLConnection` on a background IO thread pool and pushes UTF-8 base64 deltas into WebView—eliminating browser CORS restrictions and surviving screen-off / background transitions alongside `KeepAliveService`.

### 3. Local-First Kaoyan Study Toolkit (~7.8 MB Standalone APK)
- **Managed `SKILL.md` System (`skills.js`)**: Built-in `/grade` (15-point rubric grading), `/ask` (Socratic guidance), `/review` (spoiler-free blind re-attempt), `/today` (daily task planner), `/summary` (closed-book audit & Feynman quiz), and `/en` (English reading/writing coach). Parameterized for both **Math I/II/III** and **Math Analysis / Higher Algebra**, plus **English I/II**. Users can customize any skill locally without losing edits on upgrade.
- **Offline FSRS-4.5 Mistake Bank (`fsrs.js` + `storage.js`)**: Traffic-light scoring (`<60%` Red, `60–89%` Yellow, `>=90%` Green), automatic due-date calculation, transparent editable memory cards, **Obsidian-compatible Markdown export**, JSON backup/restore (strips API keys by default), and auto-redacted diagnostic logs.
- **Zero-`eval` Math Verifier & SVG 2D Plotter (`math-tools.js`)**: Recursive-descent mathematical parser, composite Simpson definite integration, numerical differentiation, root finding, 2×2 / 3×3 matrix operations, and XSS-safe responsive SVG function plots with asymptote-break handling.
- **Offline Rendering & Native Android UX**: Bundled offline KaTeX (+ fonts), Marked, DOMPurify, and Mermaid via `WebViewAssetLoader`; 3 themes (`晴空晨雾` / `星芒夜幕` / `暖纸墨韵`); zero-nesting 3-way Camera / Photo Picker / System File Manager attachment sheet with pre-send image crop & compression (`1200 / 1600 / 2048 px`).

---

## Project Structure

```text
kaoyan-agent-apk/
├── .github/workflows/build-apk.yml        # Automated Node + JUnit CI & APK artifact build
├── app/src/main/
│   ├── kotlin/com/kaoyan28/byok/
│   │   ├── MainActivity.kt                # WebViewAssetLoader, edge-to-edge insets, 3-way picker
│   │   ├── NativeHttpBridge.kt            # Zero-CORS streaming HTTP bridge
│   │   ├── ByokJsBridge.kt                # window.KaoyanByokNative JS interface
│   │   ├── KeepAliveService.kt            # Foreground streaming keep-alive service
│   │   ├── FileExportHelper.kt            # MediaStore export to Download/KaoyanBYOK/
│   │   └── ByokUtils.kt                   # URL/header/theme/redaction pure utilities
│   └── assets/www/
│       ├── index.html & css/app.css       # Offline Liquid Glass 3-theme mobile workbench
│       ├── js/                            # Pure ES modules (agent-loop, api-client, fsrs, math-tools, providers, skills, storage, app)
│       └── vendor/                        # Offline KaTeX, Marked, DOMPurify, Mermaid, SVG emblem
├── app/src/test/kotlin/com/kaoyan28/byok/ # Kotlin JUnit 4 unit tests
└── tests/                                 # Node.js built-in test runner suite (29 tests)
```

---

## Quick Start & Local Build

### 1. Run On-Device Agent & Algorithm Unit Tests (Node.js 24+)
```bash
for f in app/src/main/assets/www/js/*.js; do node --check "$f"; done
node --test tests/*.test.mjs
```

### 2. Run Android Unit Tests & Build APK (JDK 17 + Android SDK 35)
```bash
./gradlew testDebugUnitTest assembleDebug
```
On Windows PowerShell:
```powershell
.\gradlew.bat testDebugUnitTest assembleDebug
```
Output APK: `app/build/outputs/apk/debug/app-debug.apk` (also downloadable from **GitHub Actions → Build Android APK & Run Tests** artifacts).

---

## Privacy & Security

- API keys and user study data are stored strictly on-device inside Android's sandboxed app storage.
- Network requests are sent directly from the user's device to the user-configured LLM API endpoint over HTTPS.
- Exported JSON backups omit API keys by default; diagnostic logs automatically redact common API token patterns (`sk-...`, `AIza...`, `Bearer ...`).

## License

Released under the [MIT License](./LICENSE).
