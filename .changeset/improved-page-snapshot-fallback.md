---
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Improve visible page snapshot fallback in `serializeCurrentPage`:

- Allocate independent proportional character quotas across the 6 outline sections (`Open Dialogs`, `Alerts & Errors`, `Headings`, `Tables`, `Logs & Code`, `Content`) with unused-budget rollover so large tables do not starve logs or main content.
- Preserve safe relative (`/…`) and `http:` / `https:` link URLs inline as `[text](url)` while stripping unsafe schemes, anchors, duplicates, and overlong URLs.
- Recursively traverse open Shadow DOM trees (such as TechDocs) under the same exclusion rules (`[data-ai-chat-root]`, `[data-ai-chat-ignore]`, hidden nodes, and password inputs).
- Add a visible-excerpt note at the top of captured snapshots.
- Expand dialog capture to `[role="alertdialog"]`, `[aria-modal="true"]`, and non-navigation `.MuiDrawer-paper` drawers, detect Backstage `LogViewer` containers, and prioritize error-keyword and tail lines when truncating long logs.
