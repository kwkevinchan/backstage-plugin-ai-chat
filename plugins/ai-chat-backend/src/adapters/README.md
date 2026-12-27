# `adapters`

The implementations of the ports, and the HTTP routes that call the use cases, in one folder for each external system. It may import `application`, `domain`, and `config` (for configuration types and helpers such as `isMcpToolOffered`); `config` does not import `adapters`, and `http` and `persistence` do not import each other.

In `http/`, `routes/` and `schemas/` have one file for each resource; `router.ts` puts the routes together, and `schemas/contracts.ts` lists every JSON request body of the API (image uploads send binary payloads directly to the attachments controller and are not in `contracts.ts`). In `persistence/`, `runRows.ts` states the order of the locks for every transaction.
