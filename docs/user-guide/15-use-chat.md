English | [繁體中文](../zh-TW/user-guide/15-use-chat.md)

# 15 — Use the Chat

## Goal

Use AI Chat on the chat page, in the floating panel and in the entity tab. Send messages, use starter cards, choose a model and a reasoning effort, read context usage, read tool results, approve or deny, stop a Run, queue and insert messages, switch toolsets, and add images and references.

## Prerequisites

- The administrator completed [01 — Install and Connect a Model](01-install-and-connect.md), and you are signed in to Backstage.
- To attach images, the administrator must set `aiChat.llm.images: true`. The default is `false`.

## Steps

### Send a message on the chat page

1. Open the chat page. By default, its path is `/ai-chat`. The Session list is on the left. The open Session is on the right.

   ![The empty chat page: the Session list on the left, a help text in the middle, and the message box at the bottom.](../images/chat-01-home-empty.png)

2. Type a message in the message box. Press Enter or select **Send**. Press Shift+Enter to start a new line.
3. A message has at most 8000 characters. The box shows the count, for example `12 / 8,000`. Over the limit, **Send** is disabled and a note appears under the box.
4. Wait for the reply. The reply appears word by word.

### Use starter cards on the empty page

When the administrator configured `quickPrompts`, the empty chat page shows cards under the help text. Each card shows its title and its description. Cards with the same `category` are grouped, and the group heading is that value. Select a card to send its `prompt` and start the Session.

When `quickPrompts` is omitted or empty, the empty page shows the help text and no cards. The administrator sets the cards in [02 — Configure Agents](02-configure-agents.md).

### Choose a model and a reasoning effort

The toolbar of the message box gains two menus when they apply. While a Run is active, both menus are disabled. An Agent that uses an external runtime shows neither menu.

1. **Model** appears only when this Agent allows more than one model. Each option is the model's display name, or its id when it has no name. The administrator sets `allowedModels`. See [02 — Configure Agents](02-configure-agents.md).
2. **Reasoning effort** appears only when the selected model has `reasoning: true`. The options are **Reasoning: Default**, **Reasoning: Low**, **Reasoning: Medium**, and **Reasoning: High**. Default sends no effort, so the model uses its own default. The administrator turns on `reasoning` for the model in [01 — Install and Connect a Model](01-install-and-connect.md).

### Read context usage

After a model call has reported token usage, the toolbar shows a ring and a percentage. The accessible name starts with `Context usage:`. The tooltip is the input tokens of the latest model call, the budget, and the percentage. Until a call reports usage, the indicator stays hidden.

The budget is the selected model's `contextWindow`. When that model does not set `contextWindow`, the budget is `aiChat.context.tokenBudget`. See [01 — Install and Connect a Model](01-install-and-connect.md) and [02 — Configure Agents](02-configure-agents.md).

### Read tool results

The model can call tools. Each tool call is a card in the Session.

1. Read the status at the top right of the card:

   | Status                   | Meaning                                                |
   | ------------------------ | ------------------------------------------------------ |
   | **Waiting for approval** | The tool waits for your decision                       |
   | **Allowed**              | You allowed the call. The tool did not start yet       |
   | **Running**              | The tool is running                                    |
   | **Done**                 | The tool finished                                      |
   | **Failed**               | The tool failed                                        |
   | **Denied**               | You denied the call                                    |
   | **Blocked**              | The system stopped the call. The card gives the reason |
   | **Result unknown**       | The tool may have run, but its result was not stored   |
   | **More info needed**     | A delegation plan needs more information from you      |
   | **Did not run**          | The Run ended before the call ran                      |

2. A card is closed by default. If a tool plugin has its own result view, the Session shows it under the card, for example a table.
3. Select the card to open it. **Input** is the input of the call. **Output** is the result of the tool. If the output is long, the title is `Output (cut: the first part of N characters)`. If the tool fails, the title is **Error**.

   ![An open tool card: Input, Output, and the result table under the card.](../images/chat-03-tool-expanded.png)

4. The small text under a reply gives the number of Steps, the number of tool calls and the time of the reply.
5. Select **What the model saw** to read what the model read in each Step. Only the owner of the Session can see it.

### View and edit diagrams

- **Mermaid diagrams**: Mermaid code blocks in replies render as diagrams. Use **Diagram** and **Code** to switch between the rendered view and the source, **Copy** to copy the source, the zoom buttons (**Zoom in**, **Zoom out**, **Reset zoom**, or double-click) and dragging to pan, and **Fullscreen** to inspect the diagram in a larger dialog (press Esc or select **Close fullscreen** to exit).
- **Excalidraw diagrams**: Diagrams returned by Excalidraw tool results support zooming, panning, and **Fullscreen**. Select **Edit** to open the interactive editor (**Apply & close** keeps your edits for the view; **Cancel** discards them), or select **Download .excalidraw.svg** to save the diagram file.

### Approve or deny

A tool that changes the system waits for your approval before it runs. A tool that the tool policy marks as "ask" also waits.

1. Find the card with the status **Waiting for approval**. **Input that will run, exactly as shown** is the input that will run.
2. Read the input. Select **Allow** to run the tool, or **Deny** to not run it.

   ![A card that waits for approval: the input, and the Allow and Deny buttons.](../images/chat-04-approval-waiting.png)

3. After you select **Allow**, the card shows `Allowed by <user> at <time>.`. The tool runs and the Run continues.

   ![The card after approval: the status is Done, and the card shows who approved and when.](../images/chat-05-approval-allowed.png)

4. After you select **Deny**, the card shows `Denied by <user> at <time>.`. The tool does not run. The model gets a denied result and says that it did nothing.

   ![The card after a denial: the status is Denied, and the model says that it did not run the action.](../images/chat-06-approval-denied.png)

Rules:

- Only the owner of the Session can approve.
- In the Session list, a Session that waits for approval has the label **Waiting for approval**.
- If you do not decide within `aiChat.approvalTimeoutSeconds` seconds, the Run ends and the call does not run. The card shows `Approval expired before the call ran.`. The default is 86400 seconds.
- If `aiChat.writesPerMinute` is set, a write call over the limit does not run, even after you approve it.

### Stop a Run

1. While a Run is active, select **Stop** at the bottom right of the message box.
2. The Session shows `The last run stopped before it gave an answer.` with a **Retry** button (or **Send the message again** for external runtime agents or copied sessions). Select it to try again.
3. If you select **Stop** while a call waits for approval, the call that you did not decide shows **Did not run**.

The Esc key does not stop a Run.

![The Session after a stop: it shows The last run stopped before it gave an answer.](../images/chat-09-stopped.png)

### Retry an answer

Select **Retry** to ask the model to answer the last question again using the tool results already collected in that Run, without re-running completed tools.

- On a normal completed reply, **Retry** appears in the action bar of the last answer next to **Copy** and **Fork from here**.
- When a Run fails or is cut off, a single notice appears at the bottom of the conversation with a **Retry** button (and no second **Retry** in the action bar).
- When you select **Retry**, the previous answer collapses into **Previous answer** (closed by default), a **Retried** divider appears below it, and the new answer streams underneath. Existing tool blocks stay as they are.
- **Retry** uses the same model and reasoning effort as the previous Run. To switch models, send a new message.
- **Known behavior:** once you select **Retry**, the previous answer is no longer sent to the model — even if the new attempt fails. You can select **Retry** again.
- **Retry** is not available while a Run is active, on shared or expired Sessions, for external runtime agents, or on freshly copied Sessions (which keep **Send the message again** when interrupted).

### Send a message while a Run is active: insert and queue

While a Run is active, you can still type. There are two ways to send.

1. Press Enter to insert the message. The message goes into the same Run. The model reads it in the next Step.
2. At the end of the Session, above the message box and the queue, the message shows as a faded bubble with the label `Waiting to be read`. After the model reads it, the message moves into the Session.
3. Press Ctrl+Enter (Cmd+Enter on macOS) or select **Queue** to queue the message. The message goes out by itself after the Run ends.
4. The queue shows `Queued (n)` above the message box. Each queued message has **Edit** and **Delete** icon buttons and a **Send now** button. With two or more queued messages it also has **Move up** and **Move down** icon buttons. It also shows tags for the page and the references that it carries. With three or more queued messages, you can collapse and expand the list with the button next to `Queued (n)`.
5. Select **Send now** to stop the current Run and send that message at once, as a new Run. The other queued messages stay in the queue. The button also works while a Run waits for approval and while the queue is paused.

![The queue and an inserted message: Queued (1) is above the message box, and an inserted message waits to be read.](../images/chat-08-message-inserted.png)

Rules:

- While a Run waits for approval, you can only queue. The text above the message box is `An action waits for your decision. New messages can only be queued; they are sent when the run ends.`. The main button is named **Queue**.
- One Run takes at most 5 inserted messages. The config key is `aiChat.input.insert.maxPerRun`.
- The queue holds at most 5 messages. The config key is `aiChat.input.queue.maxMessages`. When the queue is full, the page shows `The queue is full: it holds at most 5 messages.`.
- If a Run does not end normally, the queue pauses. The page shows `Queue paused.` and the reason. Select **Continue** to continue the queue.

### Switch toolsets

1. Select `Toolsets (1 of 1 on)` above the message box.
2. Each toolset has a check box. Clear the box. The Session no longer gives the tools of that toolset to the model.
3. A toolset with the label `sends data out` sends data out of the organization.
4. While a Run is active, the check boxes are disabled.

![The open toolset list: each toolset has a check box.](../images/chat-10-toolsets.png)

In a new Session, choose the toolsets before you send the first message. The administrator's configuration and the permission `ai-chat.toolset.use` decide which toolsets you can use.

### Attach images

1. Select **Attach** and choose an image. You can also drop an image on the message box.
2. JPEG, PNG, WebP and GIF are supported. By default, a message has at most 4 images, and each image has at most 5 MB.
3. After the upload, the box shows a thumbnail and **Remove**. Select **Remove** to remove the image.
4. Send the message. The image appears above the message.

Images go to the model server. If the server is outside your organization, the images leave the organization.

### Add references

The list `Sent with the message` above the message box shows what the message carries.

1. The **Page** tag is the page that you are on. The model uses it to know what you look at. Select `×` on the tag to send the message without attaching the page automatically. Select `＋ Current page` to add the page again.
2. Select **Add reference** and choose an item: **Current page**, **Catalog entity**, or a source from another plugin.

   ![The Add reference menu: Current page, Catalog entity, and a source from another plugin.](../images/chat-11-reference-menu.png)

3. Choose **Catalog entity**, type a name or a title in the search box, and select the entity to add.

   ![The Catalog entity picker: the result of a search for payments.](../images/chat-12-reference-picker.png)

4. The entity tag appears in the list. Select `×` on the tag to remove it.
5. Send the message. The references appear above the message.

![A draft with one image and one entity reference.](../images/chat-13-draft-with-image-and-reference.png)

![The sent message: the image and the entity reference appear above the message.](../images/chat-14-message-with-image-and-reference.png)

Rules:

- A message has at most 5 references. The config key is `aiChat.input.references.maxPerMessage`. At the limit, the page shows `A message carries at most 5 references.`.
- The backend reads the entity as you. If you cannot read it, the tag shows `Not readable`.
- Users that the Session is shared with can see the references of a message.
- `aiChat.input.pageSnapshot.enabled` defaults to `true`. When you send, insert, or queue a message outside the chat page, the current-page reference carries a visible outline of the page, at most `maxChars` characters (default 6000). On the chat page that outline is not captured. Set `enabled` to `false` and the reference carries only the path and the entity reference. Standard Catalog (`/catalog/<namespace>/<kind>/<name>`) and TechDocs (`/docs/<namespace>/<kind>/<name>`) routes automatically recognize the entity reference from the path. The administrator sets this in [09 — Set Image Attachments and Message Input Limits](09-attachments-and-input.md).
- Removing the **Page** tag with `×` omits the page when you send, insert, or queue a message, so `read_current_page` has nothing to read for that message. With `aiChat.policy.read_current_page: ask`, AI Chat still captures the current page if you select **Allow** on a non-chat page.
- While you stay on the same page context (same path, whitelisted `queryParams`, entity reference, label, `actions`, and `data`), follow-up messages do not re-send the page info or outline to the model, and new visible alerts or open dialogs do not trigger re-sending automatically. If any of those fields changes, or if earlier messages are summarized or trimmed out of the context window, the first remaining message on that page carries the page info again.

### Manage the Session list

1. Each row of the Session list has four buttons: pin, rename, archive and delete. On a device with a mouse, the buttons appear when you point at a row. On a touch device, the buttons are always visible.
2. Pinned Sessions are at the top.
3. Type text in **Search conversations** to search by title.
4. Turn on **Show archived** to see archived Sessions in the `Archived` section. Select the unarchive button of a row to move the Session back to the list.
5. Select the delete button. The page shows `Delete conversation?`. Choose **Cancel**, **Archive instead** or **Delete permanently**. A permanent delete also deletes all messages and attachments. You cannot undo it.
6. If the Session has an approval that waits, archiving cancels the approval. The page asks first. Select **Archive and cancel approval** to archive. While the Session has an active background delegation, you cannot archive it: the server answers 409 `DelegationAlreadyActive`. Stop the delegation or wait for it to finish.
7. The label on a row shows the state of the Session: **Processing**, **Waiting for approval** or **New reply**.
8. If the list is long, select **Load more**.
9. A Session that you created only to attach images, and that has no message, title or active Run yet, is not in the list. It appears after you send the first message. The Session that you have open is always in the list.

![The Session list: one pinned Session, and an archived Session in the Archived section.](../images/chat-15-session-list.png)

Pinning or archiving counts as a change and restarts the retention period from that moment, but does not exempt the Session from expiration. See [16 — Share and Copy a Conversation](16-share-and-fork.md).

### Follow background tasks

The **Background tasks** button is above the Session list, in the same row as **Personal memories**, in the top bar when the list is collapsed, and in the bar of the floating panel. It is shown when delegation or async tasks are configured, or when you already have a task.

1. The badge counts your tasks that are running or waiting. It has a stronger color when one waits for your confirmation or approval.
2. Select the button. The view lists the plans, delegations and async tasks of all your Sessions. What waits for you comes first.
3. Filter with **All**, **Pending confirm**, **Running**, **Waiting approval**, **Completed**, **Failed** and **Stopped**.
4. A row shows the current step or the latest summary, and the time since the task started. Select the title of the Session to open it. **View workflow**, **View in Temporal UI** or **Open details** opens the task itself.
5. Act in the row: **Authorize & start** or **Discard** a plan, **Approve step** or **Reject step**, **Stop** a delegation, and **Refresh** or **Re-authenticate** an async task.

An async task that was started before this view was installed appears after its status is read, for example when you open its Session while the task still runs.

### Use the floating panel

1. On a page that mounts the panel, the **AI chat** tab button is on the right edge. Select it to open the panel. The button is not shown on the chat page.

   ![The AI chat tab button on the right edge of an entity page.](../images/chat-22-panel-closed.png)

2. The panel shows one Session at a time. **Switch conversation** lists your 20 most recent Sessions. **New chat** starts a new Session, and **Open in full page** opens the Session on the chat page. Typing, approval, stop, queue, toolsets and references work as on the chat page.
3. The messages of the panel carry the page that you are on.

   ![The floating panel on an entity page: the reply, the result table, and the message box with the entity page tag.](../images/chat-23-floating-panel.png)

4. Select **Close** or press Esc to close the panel. The Session and the active Run continue. If the panel is not pinned (**Pin AI chat panel**), it also closes when you click outside it.

### Use the entity tab

1. Open an entity page and select the **AI CHAT** tab.
2. The tab lists the Sessions that are bound to this entity. You can search, pin, rename and archive.
3. Select **New chat** to open a new Session on the chat page, bound to this entity. The model knows which entity you ask about.
4. Select a row in the list to open that Session.

![The AI CHAT tab of an entity page: the Sessions that are bound to this entity.](../images/chat-24-entity-tab.png)

### Ask another session

When an administrator turns on
[`aiChat.conversations.crossSession`](../reference/configuration.md), you can
ask in one chat for what another of your chats knows, for example "ask my
release session which checks are left". Approve `ask_session` when the card
appears. If the other session needs an approval of its own, open the link the
answer gives and decide there.

## Result

You can talk to AI Chat on the chat page, in the floating panel and in the entity tab. The empty page can show starter cards. When more than one model is allowed, you can switch models. When the model has reasoning turned on, you can choose a reasoning effort. After the model reports usage, you can see context usage. You can see the input and the result of every tool call. A tool that changes the system runs only after you approve it. Outside the chat page, the current-page reference can carry a page outline.

## Troubleshooting

- If there is no **Attach** button, the administrator did not set `aiChat.llm.images: true`.
- If **Send** is disabled, check three things: the message is empty, the message is over 8000 characters, or an image is still uploading.
- If you do not see `Toolsets`, you have no usable toolset. Ask the administrator to check `aiChat.toolsets` and the permission `ai-chat.toolset.use`.
- If a card shows **Blocked**, read the reason on the card. For the tool policy, see [06 — Set the Tool Policy, Approvals, and the Write Limit](06-tool-policy-and-approvals.md).
- If the queue shows `Queue paused.`, read the reason, then select **Continue**.
- If **Stop** has no effect, ask the administrator to check that you have the permission `ai-chat.run.cancel`.
- If the entity tab does not carry the entity, check that the component is inside the Backstage `EntityProvider`.
- If the empty page has no starter cards, the administrator did not set `quickPrompts`, or the list is empty. See [02 — Configure Agents](02-configure-agents.md).
- If there is no **Model** menu, this Agent allows only one model, or it uses an external runtime. See [02 — Configure Agents](02-configure-agents.md).
- If there is no **Reasoning effort** menu, the selected model does not have `reasoning: true`. See [01 — Install and Connect a Model](01-install-and-connect.md).
- If context usage is not visible yet, no model call has reported token usage.
- If the current-page reference has no page outline, you are on the chat page, `pageSnapshot.enabled` is `false`, or the page had no title or content to capture. See [09 — Set Image Attachments and Message Input Limits](09-attachments-and-input.md).

---

Previous: [14 — Troubleshoot Common Problems](14-troubleshoot.md) | Next: [16 — Share and Copy a Conversation](16-share-and-fork.md) | Back to [User Guide](README.md)
