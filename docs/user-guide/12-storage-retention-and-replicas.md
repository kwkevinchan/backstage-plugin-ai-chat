English | [繁體中文](../zh-TW/user-guide/12-storage-retention-and-replicas.md)

# 12 — Database, Retention and Multiple Replicas

## Goal

Prepare the data storage and the deployment for production: select the database, decide how many days to keep Sessions, decide whether expired Sessions go to S3 first, and let many backend replicas share the same data.

**When to use**

- You move the chat from a local trial to production.
- You want to control how long Sessions stay in the database, or you must keep old Sessions by a rule.
- You run two or more backend replicas, or you do rolling updates.

**When not to use**

- You only try it locally: the in-memory SQLite of the development backend is enough. See [00 — Try Locally](00-try-locally.md).
- You want to keep the bytes of images in S3: that is `aiChat.attachments`. See the [Configuration Reference](../reference/configuration.md).
- You want the backend to never delete expired Sessions: set `aiChat.retention.days: 0`. You do not need S3.

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- Production has a PostgreSQL server. The CI of the plugin tests with PostgreSQL 16.
- To keep expired Sessions in S3, you have a bucket in S3 or in an S3-compatible store (for example MinIO).
- For the terms, see the [Glossary](../glossary.md): Session, Run, expired Session, Run marked `expired`, lease, fence.

## Steps

1. Point `backend.database` to PostgreSQL. The tables of the plugin are in the database that Backstage gives to the `ai-chat` plugin:

   ```yaml
   backend:
     database:
       client: pg
       connection:
         host: ${POSTGRES_HOST}
         port: ${POSTGRES_PORT}
         user: ${POSTGRES_USER}
         password: ${POSTGRES_PASSWORD}
   ```

   - When the backend starts, it runs the database migrations in `migrations/` of the package with Knex. They create and update the tables.
   - SQLite can have only one connection. When the maximum of the connection pool is not 1, the backend does not start. SQLite does not lock rows, so a second connection can make a transaction fail with `SQLITE_BUSY`.
   - An in-memory SQLite (`:memory:`) is only in one process. When the backend restarts, all Sessions are lost.

2. Set the retention. When a Session did not change for more than `days` days, the backend deletes it:

   ```yaml
   aiChat:
     retention:
       days: 90
   ```

   - `days` is 0 or a positive integer. The default is 90. One day is 24 hours. A Session that is exactly `days` old stays.
   - `days: 0` keeps all Sessions. The backend deletes no Session.
   - To pin or archive a Session does not make the period longer. But a pin or an archive is also a change, so the period starts again at that time.

3. (Optional) Keep a Session in S3 before the backend deletes it. With this setting, the owner of the Session can still read it, read-only, and can fork it:

   ```yaml
   aiChat:
     retention:
       days: 90
       expired:
         store: s3
         s3:
           bucket: ai-chat-expired
           prefix: sessions/
           region: us-east-1
   ```

   - `store` is `none` or `s3`. The default is `none`. With `none`, the backend keeps nothing before it deletes.
   - `bucket` is required with `store: s3`.
   - The backend puts `prefix` in front of the object key as it is. The object key is `<prefix><Session id>.json`. `prefix` cannot start with `/`, and has at most 512 characters.
   - For an S3-compatible store, set `endpoint` (an `http` or `https` URL). A store such as MinIO also needs `forcePathStyle: true`.
   - Do not put credentials in the configuration. The AWS SDK finds the credentials itself: environment variables, the shared configuration files, or the role of the instance or the pod.
   - The backend must be able to write (PutObject) and read (GetObject) the objects in the bucket. The plugin does not delete objects. To delete old objects, set a lifecycle rule on the bucket.
   - The backend reads this section once at startup. After a change, restart the backend.

4. (Multiple replicas) Give each replica the same configuration, and connect each to the same PostgreSQL. Set the load balancer as follows:

   - You do not need sticky sessions. Any replica can answer a request for any Session.
   - Do not buffer or compress `text/event-stream` responses. The backend already sends `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`.
   - The idle timeout must be longer than 15 seconds. When the stream has no data, the backend sends a `: keep-alive` line every 15 seconds.
   - When the frontend calls the backend from another origin, CORS must let the browser read `Retry-After`. The backend adds it to `Access-Control-Expose-Headers` itself.

5. (Rolling updates) Give an old replica at least 20 seconds to finish after it gets the stop signal. When the backend shuts down:

   1. It refuses new Runs first, with 503 and `Retry-After: 1`. The frontend waits and sends again. The load balancer can give the request to another replica.
   2. It waits at most 20 seconds for the active Runs to finish.
   3. It stops the Runs that did not finish, and marks them `expired` with the end reason `shutdown`.

6. Restart the backend. When the retention task deletes Sessions, the log shows `AI chat deleted <n> session(s) past the retention of <d> day(s)`. With `store: s3`, the log adds `, each kept in the object store first`.

## Result

### Retention

- The backend runs the deletion once per hour. It deletes the Sessions that are older than the retention, with their Runs, records, queued messages and images.
- Audit records do not belong to a Session. The backend does not delete them.
- A Session with a Run that did not end stays until that Run ends.
- With `store: s3`, the backend first writes each Session as one JSON object. It deletes the Session only after the write succeeds. The object has the Session, the Runs, the records and the queued messages. It does not have the shares or the bytes of the images.
- One object write can take at most 30 seconds. When the write fails, the Session stays in the database, and the backend tries again in the next hour. The log shows `Could not delete an expired session`.
- For each Session kept in S3, the backend writes the audit event `session-expire`.
- The owner reads the Session in the list of expired Sessions on the chat page. See [16 — Share and Copy a Conversation](16-share-and-fork.md). The routes are `GET /api/ai-chat/expired-sessions`, `GET /api/ai-chat/expired-sessions/<id>` and `POST /api/ai-chat/expired-sessions/<id>/fork`.
- The users that the Session was shared with before it expired cannot read the expired Session.
- The metric `ai_chat.session.expired` counts the processed Sessions by `kept` and `result`. `ai_chat.storage.operations` counts the operations on the object store. See [Observability](../observability.md).

### Multiple replicas

- The backend that starts a Run holds its lease. The lease is 30 seconds, and the loop renews it every 10 seconds. Each record write carries the fence. After another backend takes over, the backend refuses the writes of the old backend.
- A Run that waits for approval has no lease. After the user decides, the backend that gets the lease continues the Run.
- When a backend stops without a shutdown (for example, someone kills the process): every 30 seconds, a scheduled task marks `expired` each Run whose lease expired and that is still `running`. No other backend continues this Run. The Session can start a new Run.
- The scheduled tasks for the retention, for expired Runs and for unused images use the Backstage scheduler service. With many replicas, only one replica runs the same task at a time.
- To stop a Run that runs on another backend: with PostgreSQL, `LISTEN`/`NOTIFY` tells that backend. With SQLite, that backend reads the request at its next heartbeat.
- When the page joins the stream again and the Run runs on another backend, this backend first replays the stored records, and then reads the database once per second.

These limits have different scopes:

| Limit                                         | Scope        | Description                                                                                             |
| --------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------- |
| `aiChat.runsPerUser`                          | All backends | Stored in the database. A Run that waits for approval also counts                                       |
| `aiChat.writesPerMinute`                      | All backends | Stored in the database                                                                                  |
| `aiChat.llm.requestsPerMinute`                | All backends | Stored in the database                                                                                  |
| `aiChat.concurrentRunsLimit`                  | One backend  | How many Runs each backend runs at the same time. The default is 10. When it is full, 503 `BackendBusy` |
| `aiChat.asyncTasks.<id>.polling.maxPerMinute` | One backend  | With N replicas, one user can read at most N times as many per minute                                   |

The keys on this page:

| Key                                   | Default                       | Description                                                                    |
| ------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------ |
| `retention.days`                      | 90                            | The days to keep a Session after its last change. 0 keeps all Sessions         |
| `retention.expired.store`             | `none`                        | `none` or `s3`                                                                 |
| `retention.expired.s3.bucket`         | None                          | Required with `store: s3`                                                      |
| `retention.expired.s3.prefix`         | No prefix                     | The prefix of the object key. It cannot start with `/`. At most 512 characters |
| `retention.expired.s3.endpoint`       | Not set (AWS S3)              | The URL of an S3-compatible store                                              |
| `retention.expired.s3.region`         | The region that the SDK finds | The region of the bucket                                                       |
| `retention.expired.s3.forcePathStyle` | `false`                       | Address the bucket by path                                                     |

All keys are under `aiChat`. For the full rules, see the [Configuration Reference](../reference/configuration.md).

## Troubleshooting

| Problem                                                                                                                     | Cause and fix                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The backend does not start, with `The AI chat plugin supports one SQLite connection, and this pool allows <n>.`             | The maximum of the SQLite connection pool is not 1. Use the default pool (min 1, max 1), or use PostgreSQL                                                                                                |
| The backend does not start, with `aiChat.retention.expired.s3.bucket is required when aiChat.retention.expired.store is s3` | `store: s3` is set, but `bucket` is not                                                                                                                                                                   |
| The backend does not start, with `aiChat.retention.expired.store must be none or s3, got ...`                               | The value of `store` is wrong                                                                                                                                                                             |
| The backend does not start, with `aiChat.retention.expired.s3.prefix must not start with / ...`                             | `prefix` starts with `/`, or has more than 512 characters                                                                                                                                                 |
| The backend does not start, with `retention.days must be an integer of at least 0, got ...`                                 | `days` is negative or not an integer                                                                                                                                                                      |
| The log always has `Could not delete an expired session`                                                                    | The backend cannot write the object to the bucket. Check the credentials that the AWS SDK finds, the permissions of the bucket, `endpoint` and `region`. Look at `result` of `ai_chat.storage.operations` |
| The list of expired Sessions is always empty                                                                                | With `store: none`, `GET /expired-sessions` returns `enabled: false`. Or no Session is older than `days` yet                                                                                              |
| A read of an expired Session returns 404 `ExpiredSessionNotFound`                                                           | The Session is not yours, a lifecycle rule of the bucket deleted the object, or the backend does not keep expired Sessions any more                                                                       |
| With many replicas, Sessions show only some of the time                                                                     | Some replicas do not connect to the same database, for example they still use an in-memory SQLite. Point each replica to the same PostgreSQL                                                              |
| During a rolling update, Runs are marked `expired` with the end reason `shutdown`                                           | The old replica did not finish the Runs in 20 seconds. Allow at least 20 seconds between the stop signal and the forced end                                                                               |
| The stream stops, and all the text shows at once when the Run ends                                                          | The load balancer or a proxy buffers `text/event-stream`. Turn off the buffer for this path                                                                                                               |

---

Previous: [11 — Connect External AgentRuntimes](11-external-runtimes.md) | Next: [13 — Notify About Interrupted Replies](13-notifications.md) | Back to [User Guide](README.md)
