English | [繁體中文](../zh-TW/user-guide/01-install-and-connect.md)

# 01 — Install and Connect

## Goal

Install the frontend and backend plugins in a Backstage application and connect an LLM provider.

## Prerequisites

- A Backstage application running on Node.js 22.
- An OpenAI-compatible or Anthropic LLM endpoint and API key.

## Steps

1. Install the backend plugin in `packages/backend`:

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
   ```

2. Register the backend plugin in `packages/backend/src/index.ts`:

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   ```

3. Install the frontend plugin in `packages/app`:

   ```bash
   yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
   ```

4. Configure `aiChat.llm` in `app-config.yaml`:

   ```yaml
   aiChat:
     llm:
       provider: openai
       apiKey: ${OPENAI_API_KEY}
       model: gpt-4o-mini
   ```

5. Restart Backstage and open `/ai-chat`.

## Result

Backstage mounts `/api/ai-chat` on the backend and renders the AI Chat page on the frontend.

## Troubleshooting

- If startup fails on schema validation, run `yarn backstage-cli config:check --lax` and inspect the reported key under `aiChat.llm`.
- If the backend returns HTTP 401 on `/api/ai-chat`, confirm that your Backstage auth provider issues valid user tokens.

---

Previous: [00 — Try Locally](00-try-locally.md) | Next: [02 — Configure Agents, Toolsets, and Skills](02-configure-agents-toolsets-and-skills.md) | Back to [User Guide](README.md)
