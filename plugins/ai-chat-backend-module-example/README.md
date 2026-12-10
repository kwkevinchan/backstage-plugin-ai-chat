# Example backend module

This directory is a private example in the repository. Copy it when you write
a backend module of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).
It is not published, and it is not a package to install.

It registers one agent, `guide`, one skill, `getting-started`, and one model
client, `example-echo`. The client calls no server and shows how a client reads
the bytes of an image. No agent uses `example-echo`. A module depends only on
`@kwkevinchan/backstage-plugin-ai-chat-node` and the Backstage public API.

The demo backend in this repository mounts it so the smoke tests can start. If
`aiChat.agents` also defines `guide`, the backend does not start.

To attach a native cloud provider (Anthropic, OpenAI, Gemini, Bedrock, Azure
OpenAI), see [Add a model provider](../../docs/extend/model-provider.md).
