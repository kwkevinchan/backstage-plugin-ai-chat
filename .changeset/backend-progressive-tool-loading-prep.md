---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Prepare backend skill tool bindings, telemetry, and common types for progressive tool loading:

- Parse and validate optional skill `tools` patterns across `SKILL.md` frontmatter, Catalog `AiResource` `spec.tools`, and `addSkill` extensions, and preserve them through `limitSkillContent`.
- Include `ModelInput.allToolIds` when mapping tool names in `AiSdkModelClient` for stable name sanitization and direct calls to directory tools.
- Register `load_tools` as a built-in tool in backend configuration and tool output guards, and log `toolLoading` summaries and evictions in `RunTelemetry`.
- Add optional `ChatTool.onDemand` field to `@kwkevinchan/backstage-plugin-ai-chat-common` and the backend OpenAPI schema.
- Enforce skill tool pattern count and length limits in harness `isSkillLike` and omit skill recommendations from `load_tools(["*"])` when `load_skill` is denied by policy.
