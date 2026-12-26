---
'@kwkevinchan/backstage-plugin-ai-chat-react': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add `aiChatPageContextApiRef` and `useAiChatPageContext` to `@kwkevinchan/backstage-plugin-ai-chat-react` so mounted plugin page components can lazily contribute structured page context (`label`, `entityRef`, `params`, `actions`, `data`) with nested innermost-first precedence, wire the registry into `aiChatPlugin` / alpha and `SessionView`, and extend backend validation and `resolvePageContextForMessage` with plugin hook > route > built-in precedence and offered-tool intersection.
