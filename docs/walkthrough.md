English | [繁體中文](zh-TW/walkthrough.md)

# Local Walkthrough

This walkthrough starts Backstage AI Chat locally with the built-in fake LLM server and exercises the core user flows.

## 1. Start the Local Stack

1. Install workspace dependencies:

   ```bash
   corepack yarn install
   ```

2. Start the local fake LLM server in Terminal 1:

   ```bash
   corepack yarn start:fake-llm
   ```

3. Start the example Backstage app and backend in Terminal 2:

   ```bash
   corepack yarn start
   ```

   To test the New Frontend System (`packages/app-next`), run `corepack yarn start:next` instead.

## 2. Create a Session and Stream a Reply

1. Open `http://localhost:3000/ai-chat`.
2. Select an agent and send a prompt in the composer.
3. Watch the response stream over SSE (`GET /sessions/{id}/stream`) and persist into the session `ItemLog`.

![The chat page after a read-only tool call: the reply, the tool result table, and the conversation list.](images/walkthrough-01-chat-reply.png)

## 3. Approve a Write Tool Call

1. Trigger a write tool (`readOnly: false`).
2. The run pauses in `waiting_approval` and renders an approval card.
3. Click **Allow** or **Deny** to send `POST /sessions/{id}/tool-calls/{callId}/decision`.
4. If you click **Allow**, the backend executes the tool once and resumes the run.

![The approval card of a write tool, with the exact input and the Allow and Deny buttons.](images/walkthrough-02-approval-card.png)

## 4. Use the Floating Panel and Entity Tab

1. Navigate to any catalog entity page.
2. Open the **AI Chat** tab on the entity page or toggle the floating chat panel.
3. The backend injects the active entity reference through the catalog context provider.

![The floating chat panel on an entity page, with the entity tag on the message.](images/walkthrough-03-floating-panel.png)

![The AI Chat tab of an entity page, with the conversations of that entity.](images/walkthrough-04-entity-tab.png)

## Next Steps

- Follow [01 — Install and Connect](user-guide/01-install-and-connect.md) to install the plugin in your own Backstage app.
- Read [Architecture](architecture.md) to inspect the nine-package layout.
