---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Enable progressive tool loading by default: offered tools outside `aiChat.toolLoading.alwaysLoad` (default `[]`) are presented in a compact system directory and enter native model `tools` on demand via `load_skill` (using Skill `tools` bindings) or `load_tools`.

- **Behavior change & escape hatch**: installations that prefer sending every offered tool schema natively on every step can set `aiChat.toolLoading.alwaysLoad: ['*']` (globally or per model under `aiChat.llm.toolLoading` / `aiChat.models.<id>.toolLoading`).
- **Backend**: adds `aiChat.toolLoading` (`alwaysLoad`, `hints`, `maxLoadedTools`), per-model `toolLoading` overrides, `aiChat.prompts.toolDirectoryUsage` / `toolDirectoryNotice`, `onDemand: true` and `load_tools` on `GET /sessions/:id/tools`, `policy.load_tools: deny` fallback and `ask` warning, and pre-filter unmatched `alwaysLoad` / `hints` warnings.
- **Frontend**: registers `load_tools` as a built-in tool, formats `load_tools` rows (`Loaded N tools: ...` / `Listed tools of ...`), displays `(+N tools)` on `load_skill` rows when tools are activated, adds the on-demand tool count line to `ToolsetPanel`, and refreshes session tools when switching models.
