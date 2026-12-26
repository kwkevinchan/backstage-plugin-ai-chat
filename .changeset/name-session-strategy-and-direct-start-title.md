---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Redesign automatic session naming (`NameSession`) and direct-start titling:

- Add `aiChat.title.model` (dedicated naming model, validated at startup) and `aiChat.title.externalRuntime` (`'truncate'` default or `'llm'` opt-in) to protect external runtime privacy boundaries.
- Use the actual run/session/agent default model when naming built-in agent sessions and record the exact executed `modelId` in title call telemetry.
- Set a deterministic title on successful direct-start runs (`StartAsyncTask`) and exclude tool-only runs from `hasOtherNormalEnd` so failed direct starts do not permanently block subsequent auto-titling.
