# Example backend module

This directory is a private example in the repository. Copy it when you write
a backend module of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).
It is not published, and it is not a package to install.

It registers one agent, `guide`, one skill, `getting-started`, and one model
client, `example-echo`, which calls no server and shows how a client reads
the bytes of an image. No agent uses `example-echo`. The text mentions
`example.com` only. A
module depends only on `@kwkevinchan/backstage-plugin-ai-chat-node` and the
Backstage public API.

To attach a native cloud provider (Anthropic, OpenAI, Gemini, Bedrock, Azure
OpenAI) without putting that SDK in the main backend package, register a
named factory with `addModelProvider` and set `aiChat.llm.provider` (or
`aiChat.models.<id>.provider`) to that name. The factory returns a Vercel AI
SDK language model. The default provider is `openai-compatible`; a module
cannot reuse that name.

```ts
import { createAnthropic } from '@ai-sdk/anthropic';

harness.addModelProvider('anthropic', settings =>
  createAnthropic({ apiKey: settings.apiKey }).languageModel(settings.model),
);
```

The demo backend in this repository mounts it so the smoke tests can start.
If `aiChat.agents` also defines `guide`, the backend does not start.
