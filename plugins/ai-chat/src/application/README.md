# `application`

The React hooks and stores that hold the state of the chat: the chat of a session and its queue, the settings, shares and delegations of a session, a conversation that does not exist yet, the memories, and the page context. It imports `domain`, `application`, the API contract in `api/`, and `routes.ts`, not `adapters` or `ui`. One exception: `useSessionChat.ts` creates the stream transport itself.
