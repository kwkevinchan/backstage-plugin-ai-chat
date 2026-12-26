English | [繁體中文](../zh-TW/user-guide/16-share-and-fork.md)

# 16 — Share and Copy a Conversation

## Goal

Share your Session read-only with a user, a group, or everyone who is signed in, stop a share, copy a Session that someone shared with you, and get back an expired Session.

## Prerequisites

- You are the owner of the Session that you want to share.
- To get back an expired Session, the administrator must set `aiChat.retention.expired.store: s3`. For the setup, see [12 — Database, Retention and Multiple Replicas](12-storage-retention-and-replicas.md).

## Steps

### Share a Session

1. Open the Session that you want to share. Select **Share** at the top right. The button stays at the top right when you open **Toolsets**. The page shows **Share conversation**.

   ![The Share conversation dialog: the notes, Recipient, Mode, and the shares that exist.](../images/chat-16-share-dialog.png)

2. Under **Share with**, keep **Specific people or groups** to share with one user or one group. Search for the recipient in **Recipient** by name. The list shows the name, the kind and the ref of each candidate. When the administrator allows another catalog kind, a candidate found through that kind shows the entity and the recipient, for example `Payments → Payments Team`. You can use the list with the keyboard: type the name, move with the arrow keys, and press Enter to select. Select **Change** to pick another recipient. You cannot share with yourself. **Create share** stays unavailable until you select a recipient. If nothing matches, the list says `No match. You can only find entities that you can see in the catalog.` The recipient must be a User or a Group in the catalog that you can see, and that `aiChat.sharing.recipients` allows. When that key is left out, any User or Group is allowed. A ref that is not in the catalog used to be accepted and is now refused. If your organization has not imported its people into the catalog, share with every signed-in user instead. The administrator can also allow other catalog kinds as a way to find an owner. The share is then stored for the user or group in that entity's `ownedBy` relation, decided when you create the share. If that entity later changes owner, the share does not follow.
3. Choose one value in **Mode**:
   - **Snapshot**: shares the Session up to the moment of the share. This is the default.
   - **Live updating**: the share follows the Session until the share expires.
4. **Include tool outputs** is checked by default for **Specific people or groups**. If you clear it, the recipient sees no tool output (the top disclosure note for **Specific people or groups** still always displays `Recipients will see tool outputs retrieved with your permissions.` as a static reminder).
5. If **Mode** is **Live updating**, there are two more fields:
   - **Include later tool outputs**: not checked by default. If it is not checked, tool outputs that appear after the share are not shared.
   - **Expires in (hours)**: the life of the share. If you leave it empty, the default is 24 hours. The default maximum is 72 hours.
6. To share with everyone who is signed in, select **Anyone signed in with the link** under **Share with**. There is no recipient to select. Everyone who can sign in to Backstage and has the link can then read the Session, including people who join later. The guest user is not signed in for this purpose. For this choice, **Include tool outputs** is not checked by default, and the tool-output permission disclosure appears only while **Include tool outputs** is checked. If you change **Include tool outputs** yourself, your choice stays when you switch between the two options. If the administrator sets `aiChat.sharing.signedInUsers.enabled: false`, the dialog does not show this choice.
7. Select **Create share**. A new row appears in **Active shares**. The row shows the name of the recipient and the ref next to it, for example `Alice user:default/alice (snapshot, created <time>)`, or `Anyone signed in with the link`. The row of a live share shows `(live, expires <time>)`.
8. If the recipient is a group, the dialog shows a warning: a user who joins the group later can also see the Session. Only direct members of that group can read, unless the sign-in configuration expands parent groups. Members of a child group do not read the share only because they belong to the child.
9. If a live share is active, the Session shows **Live sharing with:** and the recipients at the top. Select **Stop** next to a recipient to stop that share.
10. To send the address of the Session to the recipient, select **Copy link** at the top right of the dialog. The button changes to **Link copied** for 2 seconds. The link is the address of the chat page and the Session id, for example `https://<your Backstage host>/ai-chat/<Session id>`. **Copy link** is shown only while the Session has at least one share that is not stopped, whether the share is for a user, a group, or everyone signed in. It is not shown while the list of shares loads, and it is not shown when there is no share, because the recipient could not open the link. An expired live share still counts. If the list of shares cannot be loaded, the dialog shows an error. Copying the link does not share the Session. The recipient can open it only while a share allows it.
11. The link does not carry a permission of its own: the backend decides from the identity of the person who opens it and from the shares. A person who is not signed in sees the sign-in page of Backstage first.

![The Live sharing with banner at the top of a Session after a live share.](../images/chat-17-live-sharing-banner.png)

### Update or cancel a share

1. Find the row in **Active shares** of **Share conversation**.
2. A snapshot share has a **Refresh** button. Select it to move the snapshot to now.
3. Select **Stop sharing** to cancel the share. The recipient cannot read the Session from the next request; the request gets the same answer as for a Session that does not exist. Content that is already on the screen of the recipient stays until the recipient reloads the page. If you stop every share, **Copy link** disappears. If you later create a share with **Anyone signed in with the link** again, people who got the link before can open it again.
4. When a live share expires, the content stops at the moment of the expiry. The recipient can still read it until you select **Stop sharing**.

### What the recipient sees

The recipient can only read. The recipient cannot send messages, and cannot approve or deny.

| Item                        | Does the recipient see it?                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| Messages, replies, plan     | Yes, within the range of the share                                                                       |
| References of messages      | Yes, even if the tool outputs are not shared                                                             |
| Tool outputs                | As the share says. A tool result outside the range shows only its status, and its output is `not shared` |
| Reasoning                   | No. No share includes reasoning                                                                          |
| **What the model saw**      | No                                                                                                       |
| Queue                       | No                                                                                                       |
| New content after the share | A snapshot share: no. A live share: yes, until it expires                                                |

You get the tool outputs with your permissions. Before you share, make sure that you accept that the recipient sees this content.

### Open a shared Session

1. Ask the owner for the address of the Session. The owner can copy it with **Copy link** in **Share conversation** while a share exists. The format is `/ai-chat/<Session id>`. A shared Session does not appear in your own Session list.
2. Open the address. A banner is at the top of the Session:
   - `Shared snapshot (<time>) — read-only`
   - `Shared live conversation (expires <time>) — read-only`
3. The page has no message box. You can only read or copy.

![A shared Session: the banner says Shared snapshot — read-only, and Copy to my sessions is on the right.](../images/chat-18-shared-view.png)

### Copy or fork a Session

1. To fork an entire conversation of your own, select **Fork** next to **Share** in the session toolbar. The button shows `Forking…` while the copy is created.
2. To start a new branch from a specific earlier message, select **Fork from here** under any saved user message or completed reply. Only messages up to that point (and their images) are copied into the new Session.
   - A shared read-only Session also shows **Fork from here**. The copy contains only the part of the share that you can see, up to that message.
   - If a Run is still in progress, **Fork** and **Fork from here** copy only the items that are already saved.
3. In the banner of a shared Session or an expired Session, select **Copy to my sessions**. The button shows `Copying…`.
4. When the copy is done, the page opens the new Session. You are the owner of the new Session.
5. Ask your next question in the new Session.

![The new Session after a copy: only user messages and model replies, no tool cards.](../images/chat-19-copied-conversation.png)

What a copy contains:

- Copied: user messages, model replies, plans, and the images of these messages.
- Not copied: tool calls, tool results, approvals, summaries, reasoning, retry copies, answers superseded by a Retry (unless you fork up to a point before the Retry), the queue and shares.
- In a shared Session, recipients see **Previous answer**, **Retried**, and the new answer, but do not see failure or truncation notices or the **Retry** button.
- When a recipient copies, only the part that the recipient can see is copied.
- The new Session keeps the toolsets of the source that you can use. If none is left, it uses the default toolsets.
- The new Session keeps the entity binding if you can read the entity.
- The new Session keeps the Agent of the source if the Agent still exists. Otherwise, it uses the default Agent.

You cannot take back the copied messages, plans, images, references and the pages that the messages were sent from. The share dialog has the same warning.

### Get back an expired Session

1. When a Session does not change for longer than the retention period, the system deletes it. The config key is `aiChat.retention.days`. The default is 90 days. The system cleans up every hour.
2. Pinning or archiving counts as a change. The retention period starts again from that moment.
3. If a Session has a Run that has not ended, the system keeps the Session until the Run ends.
4. If `aiChat.retention.days` is 0, the system deletes no Session.
5. If `aiChat.retention.expired.store: s3` is set, the system writes the Session to S3 before it deletes it. Two tabs appear above the Session list: **Conversations** and **Expired**.
6. Select **Expired**. Each row shows `Expired <date>`. If the list is long, select **Load more**.

   ![The Expired tab: the list of expired Sessions.](../images/chat-20-expired-list.png)

7. Select a row to open the expired Session. The banner at the top says `Expired conversation (removed <time>) — read-only`.
8. Select **Copy to my sessions** to copy it into a new Session. The new Session has no images, because an expired Session does not keep the image content.

![An expired Session: read-only, with Copy to my sessions on the right of the banner.](../images/chat-21-expired-view.png)

The system does not delete the objects in S3. To remove them on a schedule, set a lifecycle rule on the bucket.

## Result

You can share a Session, cancel the share, and see what the recipient sees. You can copy a shared Session and an expired Session into a new Session of your own.

A live share queries the database about once a second for each person who is watching while a Run is in progress. A signed-in share that many people open at once increases that load with the number of viewers.

## Troubleshooting

- If there is no **Share** button, you opened a Session that someone shared with you. Only the owner can share.
- If a live share cannot be created, the administrator may have set `aiChat.sharing.live.enabled: false`.
- If a share with every signed-in user cannot be created, the administrator may have set `aiChat.sharing.signedInUsers.enabled: false`.
- If **Expires in (hours)** gives an error, enter an integer from 1 to `aiChat.sharing.live.maxHours`. The default maximum is 72.
- If **Copy link** shows `Could not copy the conversation link.`, the browser did not allow access to the clipboard. Copy the address from the address bar of the browser instead.
- If the recipient cannot read the Session, check that the share is still in **Active shares** and that the recipient is the one you selected, or a member of that group.
- If there is no **Copy link** button, the Session has no share that is not stopped, or the list of shares could not be loaded. Create a share, or close and open the dialog again.
- If creating a share says the recipient is not in the catalog or not allowed by the administrator, the ref is missing from the catalog, you cannot see that entity, or `aiChat.sharing.recipients` excludes it. The message does not say which. Ask the administrator, or share with every signed-in user when people are not in the catalog.
- If the recipient sees no tool output, check that **Include tool outputs** is checked. For a live share, also check **Include later tool outputs**.
- If there is no **Expired** tab, the administrator did not set `aiChat.retention.expired.store: s3`.
- If the **Expired** list is empty, no Session passed the retention period yet, or the Session was not written to S3 when it expired.

---

Previous: [15 — Use the Chat](15-use-chat.md) | Next: [17 — Search Catalog Knowledge](17-search-knowledge.md) | Back to [User Guide](README.md)
