# `application`

The loop itself: it runs one step after the other and reaches the outside only through `ports/`. It imports `domain` and `application`, never a `@backstage/*` package, the file system, or the network.

`steps/` holds one step: the model call, the tool calls, and the built-in tools. `toolLoading/` holds the tools that load on demand: `load_tools`, the tool directory, and the tools that are revealed. `builtInToolIds.ts` is the only place with the ids of the built-in tools.
