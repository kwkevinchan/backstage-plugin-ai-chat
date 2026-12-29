English | [繁體中文](../zh-TW/user-guide/13-notifications.md)

# 13 — Notify About Interrupted Replies

## Goal

When a Run is marked `expired`, notify the owner of the Session with Backstage Notifications. The user selects the notification, goes back to that Session, and sends the message again.

A Run is marked `expired` in these three cases:

| Case                                                                                    | End reason         |
| --------------------------------------------------------------------------------------- | ------------------ |
| The backend that runs the Run stopped without a shutdown, and the lease was not renewed | Lease expired      |
| The Run waited for approval longer than `aiChat.approvalTimeoutSeconds`                 | `approval_timeout` |
| At backend shutdown, the Run did not finish in 20 seconds                               | `shutdown`         |

**When to use**

- Users often leave the page after they send a message, and do not see that the reply stopped.
- You run many backend replicas, or you often do rolling updates.
- Some tools need approval, and users can forget to decide.

**When not to use**

- Backstage does not have Notifications installed: this module needs it.
- You want notifications for other results, for example a Run that completed, failed or was stopped: the module only notifies about `expired`.

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- Backstage has the Notifications backend (`@backstage/plugin-notifications-backend`). For users to see the notifications on the notifications page of the app, the app also needs the Notifications frontend plugin.
- For the terms, see the [Glossary](../glossary.md#expired): Run marked `expired`.

## Steps

1. Register the notifications module in `packages/backend/src/index.ts`. `aiChatNotificationsModule` is another backend module that `@kwkevinchan/backstage-plugin-ai-chat-backend` exports. You do not install another package:

   ```ts
   import { aiChatNotificationsModule } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(aiChatNotificationsModule);
   backend.add(import('@backstage/plugin-notifications-backend'));
   ```

   Without this module, the chat plugin does not call Notifications.

2. Find the path of the chat page in the app. The link of the notification is `aiChat.notifications.linkPath`, a `/` and the Session id. The default path is `/ai-chat`. The chat page opens the Session at `<path>/<Session id>`.

3. When the app mounts the chat page at another path, for example `<Route path="/assistant" element={<AiChatPage />} />` in the legacy frontend system, set `linkPath`:

   ```yaml
   aiChat:
     notifications:
       linkPath: /assistant
   ```

   - `linkPath` must start with one `/`. It cannot start with `//`.
   - The backend removes a `/` at the end.
   - The backend reads this key once at startup.

4. Restart the backend.

## Result

- When a Run is marked `expired`, the owner of the Session gets one notification:

  | Field       | Content                                                                                                                                                                  |
  | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | Recipient   | The user entity of the Session owner                                                                                                                                     |
  | Title       | `AI chat reply interrupted`                                                                                                                                              |
  | Description | When the Session has a title: `The response in "<title>" was interrupted. Open the conversation to send your message again.` Without a title, the title part is left out |
  | Link        | `<linkPath>/<Session id>`. The Session id is URL-encoded                                                                                                                 |
  | Topic       | `ai-chat`                                                                                                                                                                |

- In one scheduled run or one shutdown, one Session gets only one notification.
- All three end reasons use the same text.
- The text is in the language of the app when the owner last sent a message in that Session. The chat page sends the language with each message, and the backend keeps it with the Session. For `zh-TW`, the title and the description are in Traditional Chinese. Any other language gets English, and so does a Session that has no language yet, such as one from before this feature. The title of the Session is not translated.
- When the backend cannot send a notification, it logs `Could not send an expired-run notification`, and does not try again. The result of the Run does not change.
- At backend shutdown, the notifications wait together with the other end work. When they do not finish in time, the log shows `The expired-run notifications did not finish in <ms> ms at shutdown`.
- The metric `ai_chat.notification.sent` counts the sent notifications by `result` and `reason`. `reason` is `lease_expired`, `approval_timeout` or `shutdown`. See [Observability](../observability.md).
- A notification has only the title, the description and the link. It does not have message content.

The keys on this page:

| Key                             | Default    | Description                                                                                 |
| ------------------------------- | ---------- | ------------------------------------------------------------------------------------------- |
| `aiChat.notifications.linkPath` | `/ai-chat` | The path of the chat page in the app. The notification link is this path and the Session id |
| `aiChat.approvalTimeoutSeconds` | 86400      | The seconds of the approval wait before the Run is marked `expired`. 60 to 2592000          |

For all the keys, see the [Configuration Reference](../reference/configuration.md).

## Troubleshooting

| Problem                                                                                                                    | Cause and fix                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| The backend does not start, with `aiChat.notifications.linkPath must be a path in the app that starts with one /, got ...` | `linkPath` does not start with `/`, or starts with `//`. Change it to a path in the app, for example `/ai-chat`                                       |
| A Run is marked `expired`, but there is no notification                                                                    | `aiChatNotificationsModule` is not registered, or the Notifications backend is not installed                                                          |
| The log has `Could not send an expired-run notification`                                                                   | The Notifications backend refused or did not answer. Check that the Notifications backend started                                                     |
| The notification opens a "page not found"                                                                                  | The chat page is not at `linkPath`. Change `linkPath` to the path where the app mounts the chat page                                                  |
| After the user selects the notification, the chat page cannot read the Session (the backend returns 404)                   | The user deleted the Session, or the retention deleted it. See [12 — Database, Retention and Multiple Replicas](12-storage-retention-and-replicas.md) |
| Many notifications have the `reason` `approval_timeout` (see the metric)                                                   | Users did not decide within `approvalTimeoutSeconds`. This is the expected result. To give more time, increase `approvalTimeoutSeconds`               |

---

Previous: [12 — Database, Retention and Multiple Replicas](12-storage-retention-and-replicas.md) | Next: [14 — Troubleshoot Common Problems](14-troubleshoot.md) | Back to [User Guide](README.md)
