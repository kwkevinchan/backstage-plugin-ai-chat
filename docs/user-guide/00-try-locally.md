English | [繁體中文](../zh-TW/user-guide/00-try-locally.md)

# 00 — Try Locally

## Goal

Run a full Session locally with the example Backstage app, the example backend, and the fake model server in this repository. This flow needs no API key and no external network access.

**When to use**

- You want to see AI Chat in action for the first time: streamed replies, tool calls, and approval cards.
- You want to verify how a Run stops in `waiting_approval` before you install the plugin in your own Backstage app.
- You changed code in this repository and want to check the result locally.

**When not to use**

- You want to install AI Chat in your own Backstage app: read [01 — Install and Connect a Model](01-install-and-connect.md) instead.
- You want to evaluate the answer quality of a real model: the fake model follows a fixed script (see the script table in Result). To connect a real model, see Step 8.
- You want to keep Sessions across restarts: the example backend stores data in memory, so all Sessions disappear when the backend restarts.

## Prerequisites

- Node.js 22 or 24 is installed and Corepack is enabled (this repository uses Yarn 4).
- You have a local copy of this repository.
- Local ports 3000, 7007, and 4010 are free.
- For terms, see the [Glossary](../glossary.md): Session, Run, Step, tool, approval.

## Steps

1. Install dependencies:

   ```sh
   corepack enable
   yarn install
   ```

2. Start the fake model server in the first terminal:

   ```sh
   yarn start:fake-llm
   ```

   The terminal prints `Fake LLM listening on http://127.0.0.1:4010/v1`.

3. Start the example backend and frontend in the second terminal:

   ```sh
   yarn start
   ```

   The first start compiles the frontend and takes one to two minutes. When the terminal prints `Listening on :7007`, the backend is ready. To run the New Frontend System example app instead, run `yarn start:next`.

4. Open `http://localhost:3000` in your browser and select **Enter** to sign in as guest. After sign-in, the app opens `/ai-chat`.

5. Type `list services` in the message box and press Enter. A **List services** row appears with status **Done**, followed by the reply. Read-only tools do not need approval, so the tool runs immediately.

6. Type `restart payments` and press Enter. A **Restart a service** approval card appears with status **Waiting for approval**. The card shows the exact input `"name": "payments"`. The Run pauses in `waiting_approval` and the tool does not run yet.

7. Select **Allow**. The card shows `Allowed by user:default/guest` and the time, and its status changes to **Done**. If you select **Deny**, the tool does not run. Send `list services` again; `restarts` for `payments` is 1. This confirms that only the approved call changed state.

8. To switch to a real model, stop `yarn start`, set three environment variables, and start again. The variable names come from `app-config.yaml`:

   ```sh
   export AI_CHAT_BASE_URL=https://api.openai.com/v1
   export AI_CHAT_MODEL=gpt-4o-mini
   export AI_CHAT_API_KEY=<your API key>
   yarn start
   ```

   A real model does not follow the fake model script and does not always call the `dev-actions` tools.

9. When you finish, press `Ctrl+C` in both terminals.

## Result

- The fake model server listens at `http://127.0.0.1:4010/v1`. Set `FAKE_LLM_PORT` to change the port.
- The frontend runs at `http://localhost:3000`, the backend runs at `http://localhost:7007`, and AI Chat routes live at `http://localhost:7007/api/ai-chat`.
- The example backend uses in-memory SQLite (`:memory:`). Every restart clears all Sessions.
- The model has two groups of tools: actions from the catalog plugin and four built-in `dev-actions` actions in the example backend. Read-only actions run directly; all other actions require approval. Among the four `dev-actions` actions, only `list-services` is read-only.
- The fake model answers based on your last message:

| Input            | Fake model behavior                                      |
| ---------------- | -------------------------------------------------------- |
| `list ...`       | Calls `list-services` (read-only, runs immediately)      |
| `restart <name>` | Calls `restart-service` (requires approval)              |
| `restart both`   | Calls `restart-service` twice (requires two approvals)   |
| `catalog ...`    | Calls `query-catalog-entities` (read-only)               |
| `plan ...`       | Calls the built-in `update_plan` with a three-step plan  |
| `story`          | Streams a long text reply word by word                   |
| `fail`           | Returns HTTP 500 after 3 seconds; the Run ends as failed |
| Anything else    | Returns a short explanatory reply                        |

## Troubleshooting

| Symptom                                                                                         | Cause and action                                                                                                                  |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `yarn start` prints `EADDRINUSE`                                                                | Port 3000 or 7007 is already in use. Stop the other process and run `yarn start` again                                            |
| Run fails after sending a message; logs show `A run failed` and `errorName="ModelRequestError"` | The backend cannot reach the model. Check that Step 2 is still running. If you changed `FAKE_LLM_PORT`, update `AI_CHAT_BASE_URL` |
| Run fails after typing `fail`                                                                   | This is the fake model script: it returns HTTP 500 after 3 seconds. Send another message instead                                  |
| The Session list on the left is empty after a backend restart                                   | The example backend stores data in memory. This is expected                                                                       |
| After typing `restart payments`, the card stays on **Waiting for approval**                     | The Run waits for your decision. Select **Allow** or **Deny**                                                                     |

---

Next: [01 — Install and Connect a Model](01-install-and-connect.md) | Back to [User Guide](README.md)
