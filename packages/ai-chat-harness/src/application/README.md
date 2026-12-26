# `application`

The loop itself: it runs one step after the other and reaches the outside only through `ports/`. It imports `domain` and `application`, never a `@backstage/*` package, the file system, or the network.

`steps/` holds one step: the model call, the tool calls, and the built-in tools. `toolLoading/` holds the tools that load on demand: `load_tools`, the tool directory, and the tools that are revealed. `builtInToolIds.ts` holds the ids of the built-in tools, except `read_current_page` (`READ_CURRENT_PAGE_TOOL_ID`), which is defined in `src/domain/tool.ts` and re-exported here.
