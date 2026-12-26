# `application`

The use cases, the run supervisor, and the ports that they need. It imports `domain` and `application`; it does not know Express, Knex, Backstage, or Node.js modules.

`run/` holds what a Run needs: the supervisor, starting, continuing, following and ending it, and the approval. `ports/` holds the interfaces. The files at the top are shared by more than one feature.

`externalRuntime/` runs a turn of an Agent that an external `AgentRuntime` answers for.

`asyncTasks/` starts a long task, reads its status and signs in again for it.

`session/` creates, lists, changes, names and deletes a Session, and holds the check of who may read it. `queue/` holds the messages that wait for a Run. `share/` holds the shares and the copies of a Session. `attachments/` holds the images. `page/` holds the page, the entity and the references of a message. `models/` holds the models of the installation and the retry of a model call.
