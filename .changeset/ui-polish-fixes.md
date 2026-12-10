---
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Fix UI layout and usability polish issues: resolve the chat page route via `rootRouteRef` in `AiChatPanel`, align the composer card width with the message column, keep sidebar conversation actions visible on touch devices (`@media (hover: none)`), add a **Copy link** button and snapshot creation timestamp in `ShareDialog`, hide empty draft sessions created for pending image uploads from the sidebar, and keep the toolbar **Share** button anchored at the top-right when expanding **Toolsets**.
