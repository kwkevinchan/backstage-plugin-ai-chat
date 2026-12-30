---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Fixed the **Personal memories** button, which was hidden with the current memory
module because the backend looked for the ID of an earlier context provider.

Moved the **Background tasks** and **Personal memories** buttons from the bottom
of the conversation sidebar to one row above the lists. Only the list scrolls
now, so a long list no longer overlaps the buttons.
