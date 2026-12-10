English | [繁體中文](../zh-TW/user-guide/04-use-chat-panel-and-entity-tab.md)

# 04 — Use Chat Panel and Entity Tab

## Goal

Mount the full chat page, the floating side panel, and the catalog entity tab, and share or fork sessions.

## Prerequisites

- Completed [01 — Install and Connect](01-install-and-connect.md).

## Steps

1. Mount `AiChatPage` on `/ai-chat` in your Backstage app router.
2. Mount `AiChatFloatingPanel` inside the root app layout so users can open chat from any page.
3. Add `EntityAiChatContent` to your catalog entity page tabs.
4. To share a session, set `aiChat.sharing.enabled: true` in `app-config.yaml`, open the session share dialog, and add a recipient user reference.
5. To continue from a shared or expired session, click **Fork** to create your own writable copy.

## Result

Users can chat from `/ai-chat`, the floating panel, or any entity page. Shared recipients see a read-only view up to `upToSeq` and can fork a new session.

## Troubleshooting

- If the entity tab does not inject entity context, verify that the page renders inside Backstage `EntityProvider`.
- If the Share button is hidden, confirm that `aiChat.sharing.enabled` is `true` in `app-config.yaml`.

---

Previous: [06 — Set the Tool Policy, Approvals, and the Write Limit](06-tool-policy-and-approvals.md) | Next: [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md) | Back to [User Guide](README.md)
