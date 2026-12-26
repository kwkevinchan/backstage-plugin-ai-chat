---
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Fix two frontend bugs:

- A message sent before the tools of the session are loaded no longer loses the alerts and open dialogs of the page when the backend turns the page into a page card.
- The memories dialog no longer stays on loading when a memory is added, changed or removed while the list reloads.
