---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Parse Backstage Catalog (`/catalog/:namespace/:kind/:name`) and TechDocs (`/docs/:namespace/:kind/:name`) routes into canonical `entityRef` values in `usePageContext`, and deduplicate consecutive user messages on the same page path within the live model-input window (re-attaching after summaries or path changes).
