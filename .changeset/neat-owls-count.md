---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

The usage line under an answer shows the tokens that went into the prompt cache. The report of a delegated run shows the cache hit share and the cache write tokens when the workflow reports them, and the delegation result types of `ai-chat-node` have the optional fields for these counts.
