---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

**Behavior change:** `aiChat.systemPrompt`, `aiChat.agents.<id>.systemPrompt`, and the `systemPrompt` of an agent that a backend module registers now replace the built-in system prompt in full. Until now the text was appended after the built-in rules. If you set one of them and want to keep the built-in rules, copy them from the Built-in Prompts Reference into your text. Installations that set none of them do not change.

Also adds:
- Boolean switches (`true` / `false`) on the six `aiChat.prompts.*` security/trust notice keys (`toolResultNotice`, `skillToolNotice`, `contextProvidersNotice`, `pageNotice`, `referencesNotice`, `summaryNotice`), while rejecting string `'true'` / `'false'` at startup.
- `aiChat.prompts.title` to override the session auto-titling system prompt.
- Startup `info` logs reporting each non-external agent's system prompt source and character count (with full composed prefix logged only at `debug`) and listing any disabled prompt notices.
