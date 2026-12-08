---
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Fix frontend conversation state transitions (continuing a paused queue, cross-tab run syncing, resending unread inserted messages with references, closing the side panel during first-message creation, sharee queue polling and approval display, and panel store promise cleanup), add confirmation dialogs for deleting conversations and archiving conversations with pending approvals, wrap approval input text, replace silent `maxLength` truncation with an explicit character limit warning, recover edited queue drafts when removed, and narrow the timeline `aria-live` region.
