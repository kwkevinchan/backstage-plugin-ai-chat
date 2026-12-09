English | [繁體中文](../zh-TW/user-guide/00-try-locally.md)

# 00 — Try Locally

## Goal

Start the example Backstage app, backend, and local fake LLM server without external API keys.

## Prerequisites

- Node.js 22 with Corepack enabled.
- A local clone of `backstage-plugin-ai-chat`.

## Steps

1. Install dependencies:

   ```bash
   corepack yarn install
   ```

2. Start the fake LLM server in Terminal 1:

   ```bash
   corepack yarn start:fake-llm
   ```

3. Start Backstage in Terminal 2:

   ```bash
   corepack yarn start
   ```

4. Open `http://localhost:3000/ai-chat` in your browser.
5. Send a message in the composer.

## Result

The backend creates a `Session`, starts a `Run`, and streams the reply from the fake LLM server over SSE.

## Troubleshooting

- If port `3000` or `7007` is in use, stop the conflicting process and restart `corepack yarn start`.
- If the browser shows a model connection error, confirm that `corepack yarn start:fake-llm` is still running.

---

Next: [01 — Install and Connect](01-install-and-connect.md) | Back to [User Guide](README.md)
