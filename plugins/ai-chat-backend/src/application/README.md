# `application`

The use cases, the run supervisor, and the ports that they need. It imports `domain` and `application`; it does not know Express, Knex, Backstage, or Node.js modules.

`run/` holds what a Run needs: the supervisor, starting, continuing, following and ending it, and the approval. `ports/` holds the interfaces. The files at the top are shared by more than one feature.

`externalRuntime/` runs a turn of an Agent that an external `AgentRuntime` answers for.

`asyncTasks/` starts a long task, reads its status and signs in again for it.
