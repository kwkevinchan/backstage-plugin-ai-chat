---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat-react': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add `aiChatPageContextApiRef` and `useAiChatPageContext` to `@kwkevinchan/backstage-plugin-ai-chat-react` so mounted plugin page components can lazily contribute structured page context (`label`, `entityRef`, `params`, `actions`, `data`) with nested innermost-first precedence, wire the registry into `aiChatPlugin` / alpha and `SessionView`, extend `pageDedupKey` to re-attach updated hook context on the same path, and extend backend validation, sensitive-key redaction, and `resolvePageContextForMessage` with plugin hook > route > built-in precedence and offered-tool intersection.
