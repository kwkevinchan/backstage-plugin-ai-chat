English | [繁體中文](../zh-TW/user-guide/09-attachments-and-input.md)

# 09 — Set Image Attachments and Message Input Limits

## Goal

Let users attach images to their messages, and decide whether the bytes of the images go to the database or to S3. You also set how much one message can carry: images, references, and the messages that users can insert or queue while a Run is active.

**When to use it**

- Your model can read images, and users want to give screenshots or charts to the model (`aiChat.llm.images`, `aiChat.input.images`).
- There are many images, and you do not want them to use space in the database (`aiChat.attachments.store: s3`).
- One message carries too many references, and the model input is too large (`aiChat.input.references.maxPerMessage`).
- Users insert or queue too many messages in a long Run (`aiChat.input.insert.maxPerRun`, `aiChat.input.queue.maxMessages`).

**When not to use it**

- If the model cannot read images: do not turn on `aiChat.llm.images`. If you turn it on, the model gets only one line of text and does not see the image.
- If the model server is outside your organization and images must not leave it: do not turn on `aiChat.llm.images`. Images go to the model server with the message.
- To keep Sessions for a long time: use `aiChat.retention`. See the [Configuration Reference](../reference/configuration.md). The attachment settings only decide where the bytes of the images are.
- To limit the tool outputs or the length of a Run: see [08 — Set Run Limits](08-set-limits.md).

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- To store images in S3: you have a bucket, and the identity of the backend can do `PutObject`, `GetObject`, `DeleteObject`, and `CopyObject` on it.
- For the terms, see the [Glossary](../glossary.md): attachment, reference, inserted message, queue.

## Steps

1. Turn on images. Set `aiChat.llm.images: true` in `app-config.yaml`:

   ```yaml
   aiChat:
     llm:
       baseUrl: https://llm.example.com/v1
       model: example-vision-model
       images: true
   ```

   - `aiChat.llm.images` is the main switch for images. When it is `false` (the default), the page does not show **Attach**, and the backend refuses image uploads and messages with images (400 `ImagesNotSupported`).
   - `aiChat.models.<id>.images` only decides whether images go to that model. A model with `false` gets one line of text instead of the image: `[image: <file name>, not sent: the model cannot read images]`. It does not hide **Attach**.

2. Set the image limits. These values are the defaults:

   ```yaml
   aiChat:
     input:
       images:
         maxPerMessage: 4
         maxBytes: 5242880
         maxBytesPerInput: 20971520
         maxPendingPerSession: 12
         tokensPerImage: 1600
   ```

   - `maxPerMessage`: the most images in one message.
   - `maxBytes`: the most bytes of one image. The default is 5 MB.
   - `maxBytesPerInput`: the most image bytes in one model call, and in all messages of one Run. The default is 20 MB.
   - `maxPendingPerSession`: the most images of one Session that are uploaded but are in no message yet.
   - `tokensPerImage`: what one image counts in `aiChat.context.tokenBudget`, in tokens. This is an estimate. Set it for your model.
   - `maxBytesPerInput` must be equal to or more than `maxPerMessage` times `maxBytes`. If it is less, the backend stops at startup.
   - The backend accepts only PNG, JPEG, WebP, and GIF. It does not accept SVG.

3. Choose where the bytes of the images go. The default is the database (`database`), and it needs no setting. To store them in S3 or in an S3-compatible store:

   ```yaml
   aiChat:
     attachments:
       store: s3
       s3:
         bucket: ai-chat-images
         prefix: images/
         region: us-east-1
   ```

   For an S3-compatible store such as MinIO, add `endpoint` and `forcePathStyle`:

   ```yaml
   aiChat:
     attachments:
       store: s3
       s3:
         bucket: ai-chat-images
         endpoint: https://minio.example.com
         forcePathStyle: true
   ```

   - The object key is `<prefix><session id>/<image id>`. `prefix` must not start with `/`, and it can have at most 512 characters.
   - The configuration has no credentials. The AWS SDK finds them: environment variables, shared files, or the role of the instance or the pod.
   - The metadata of an image (size, type, SHA-256, whether a message uses it) always stays in the database.
   - The backend reads the bytes and sends them to the browser. The browser never gets a link to the bucket.

   > **Warning:** Do not change from `s3` back to `database`. After that change, the backend cannot read the images whose bytes are in the bucket. A change from `database` to `s3` is supported: the old images are still read from the database, and new images go to the bucket.

4. Set the message input limits. These values are the defaults:

   ```yaml
   aiChat:
     input:
       references:
         maxPerMessage: 5
       insert:
         maxPerRun: 5
       queue:
         maxMessages: 5
       pageSnapshot:
         enabled: true
         maxChars: 6000
     pageContext:
       routes:
         - path: '/acme/deploys/:id'
           label: 'Acme deployment :id'
           queryParams: ['env', 'tab']
           actions:
             - 'acme:get-deploy'
             - 'acme:get-deploy-logs'
   ```

   - `references.maxPerMessage`: the most references in one message, an integer from 1 to 5. Images are not references. A reference is a catalog entity or a text snippet.
   - `insert.maxPerRun`: the most inserted messages in one Run, an integer from 1 to 20.
   - `queue.maxMessages`: the most messages in the queue of one Session. A positive integer.
   - `pageSnapshot.enabled`: whether a message that is sent, inserted, or queued outside AI Chat's own routes carries a visible outline of the current page. The default is `true`. `false` sends only the path and `entityRef`.
   - `pageSnapshot.maxChars`: the most characters of that outline. The default is `6000`. The allowed range is in the configuration reference.
   - `pageContext.routes`: optional route rules that map Backstage paths to lightweight page cards and page-scoped tools (`path`, optional `label` with `:param` placeholders, optional `queryParams` whitelist of up to 10 names, and non-empty `actions` of up to 20 tool IDs). Built-in rules for Catalog (`/catalog/:namespace/:kind/:name`) and TechDocs (`/docs/:namespace/:kind/:name`) are active by default and can be overridden by declaring a rule with the same normalized `path`.

5. Restart the backend. The backend reads the attachment settings only at startup.

6. Make sure that the settings work. Call `GET /api/ai-chat/input-config`. The response tells whether images are on, the image limits, the limits of inserted messages and of the queue, the reference limit, `pageSnapshot`, and effective `pageContext.routes`. The page also uses this response to decide whether to show **Attach**, whether to skip scanning `<main>` when a matched page tool is available, and whether to capture a page outline.

## Result

- The user selects **Attach** or drags an image into the input box. The page uploads the image with `POST /api/ai-chat/sessions/<session id>/attachments`. When the user sends the message, the image goes to the model server with the message.
- The backend deletes an uploaded image that is in no message 24 hours after the upload. The backend deletes such images every hour.
- For an image in S3, the backend deletes the object in the bucket after it deletes the record in the database. If the delete of an object fails, the next hourly cleanup tries again.
- When a user copies a Session, the backend also copies its images. In S3, the backend copies the objects with `CopyObject`.
- The backend reads a referenced catalog entity as the user. If the user cannot read the entity, the backend does not return an error, and the record has `readable: false`. The content of the references goes to the model server with the message. Text references longer than 4,000 characters are cut in the input box and marked as truncated.
- While a Run waits for approval, the user cannot insert a message, but can queue it. The queued messages go out automatically after the Run ends. If the Run does not end normally, the queue pauses.
- When `pageSnapshot.enabled` is `true` and the current page matches a built-in or configured `pageContext.routes` rule whose `actions` include at least one tool offered to this Session (permitted, enabled, and not denied by policy), AI Chat sends a **lightweight page card** instead of a full DOM outline: the frontend skips scanning `<main>` and uploads only the title, visible alerts/errors, open dialogs, and whitelisted `queryParams`. Skipping `<main>` applies once the Session's tool list has loaded in the browser (or when `useAiChatPageContext` supplies `data`); before the tool list finishes loading (for example on the first message of a new Session) or if loading fails, the frontend captures in full DOM mode. With progressive tool loading active, the backend also promotes those page-scoped actions into the current step's native `tools` automatically (write tools still require user approval). When no listed tool is available, AI Chat falls back to the captured visible outline (open dialogs and side drawers, alerts, headings, tables, logs/code, and main content — including open Shadow DOM such as TechDocs), with per-section budgets that roll over unused space, safe relative and `http(s)` link URLs, and error/tail-priority truncation for long logs, cut at `maxChars`. On the chat page the outline is not captured. Captured page content is wrapped in a per-run randomized boundary nonce so prompt injection cannot close the boundary tag. Standard Catalog (`/catalog/<namespace>/<kind>/<name>`) and TechDocs (`/docs/<namespace>/<kind>/<name>`) routes automatically recognize the entity reference (`<kind>:<namespace>/<name>`) from the path when `?entityRef=` is absent.
- Consecutive messages sent from the same page do not re-send the page card or outline to the model. The page is the same when the path, the whitelisted `queryParams`, the entity reference, the label, the `actions` and the `data` of the page context are all the same. New visible alerts or open dialogs appearing on the same page do not change this key and do not trigger re-sending automatically; the model can call `read_current_page` to read the fresh page state. When any of those key fields changes, or when earlier messages are summarized or trimmed out of the context window, the first remaining message on that page carries the page details again.
- Mounted frontend plugins can also contribute structured page context lazily via `useAiChatPageContext` from `@kwkevinchan/backstage-plugin-ai-chat-react`, taking precedence over `pageContext.routes` and built-in rules (with `actions` still intersected against Session-offered tools and `data` redacted inside the per-run boundary nonce). See [Contribute Page Context from Your Plugin](../extend/page-context.md).
- When `pageSnapshot.enabled` is `true` (and `aiChat.policy.read_current_page` is not `deny`), the model can also call the built-in `read_current_page` tool to ask for your permission to capture a fresh view of the page you are currently on. It always requires approval (`allow` in policy is ignored with a warning), captures the current page and active plugin hook only when you click **Allow** on a non-chat page (returning a neutral message on `/ai-chat`), and wraps the sanitized result in the Run's `boundaryNonce`.

When a limit is reached, the backend answers this way:

| Situation                                                               | HTTP status | `error.name`                | Message                                                         |
| ----------------------------------------------------------------------- | ----------- | --------------------------- | --------------------------------------------------------------- |
| `aiChat.llm.images` is not `true`, and a user uploads an image          | 400         | `ImagesNotSupported`        | `The model cannot read images`                                  |
| The image is larger than `maxBytes`                                     | 413         | `AttachmentTooLarge`        | `An image may be at most <n> bytes`                             |
| The image is not PNG, JPEG, WebP, or GIF                                | 415         | `UnsupportedAttachmentType` | `The type <type> is not supported. Use PNG, JPEG, WebP or GIF.` |
| The Session already has `maxPendingPerSession` images that are not used | 409         | `TooManyPendingAttachments` | `Session <id> has <n> images that are in no message yet`        |
| One message has more images than `maxPerMessage`                        | 400         | `TooManyAttachments`        | `A message may have at most <n> images`                         |
| The image bytes of the Run are more than `maxBytesPerInput`             | 400         | `TooManyImageBytes`         | `The messages of run <id> may have <n> bytes of images in all`  |
| The references are more than `references.maxPerMessage`                 | 400         | `TooManyReferences`         | `A message may have at most <n> references`                     |
| The inserted messages are more than `insert.maxPerRun`                  | 409         | `InsertLimitReached`        | `Run <id> has taken <n> inserted messages already`              |
| The queue already has `queue.maxMessages` messages                      | 409         | `QueueFull`                 | `The queue of session <id> has <n> messages`                    |

Keys in this guide:

| Key                                 | Default                           | Description                                                                       |
| ----------------------------------- | --------------------------------- | --------------------------------------------------------------------------------- |
| `llm.images`                        | `false`                           | The main switch for images. It also decides whether the default model gets images |
| `models.<id>.images`                | `false`                           | Whether this model gets images                                                    |
| `input.images.maxPerMessage`        | `4`                               | The most images in one message                                                    |
| `input.images.maxBytes`             | `5242880` (5 MB)                  | The most bytes of one image                                                       |
| `input.images.maxBytesPerInput`     | `20971520` (20 MB)                | The total image bytes of one model call and of one Run                            |
| `input.images.maxPendingPerSession` | `12`                              | The most images of one Session that are not used yet                              |
| `input.images.tokensPerImage`       | `1600`                            | What one image counts in the token budget                                         |
| `attachments.store`                 | `database`                        | `database` or `s3`                                                                |
| `attachments.s3.bucket`             | None                              | Required when `store` is `s3`                                                     |
| `attachments.s3.prefix`             | None                              | The prefix of the object key                                                      |
| `attachments.s3.endpoint`           | None                              | The URL of an S3-compatible store. Not set for AWS S3                             |
| `attachments.s3.region`             | The region that the AWS SDK finds | The region of the bucket                                                          |
| `attachments.s3.forcePathStyle`     | `false`                           | Address the bucket in the path. MinIO needs it                                    |
| `input.references.maxPerMessage`    | `5`                               | The most references in one message, 1 to 5                                        |
| `input.insert.maxPerRun`            | `5`                               | The most inserted messages in one Run, 1 to 20                                    |
| `input.queue.maxMessages`           | `5`                               | The most messages in the queue of one Session                                     |
| `input.pageSnapshot.enabled`        | `true`                            | Capture a visible outline of the current page outside AI Chat's own routes        |
| `input.pageSnapshot.maxChars`       | `6000`                            | The most characters of that outline                                               |
| `pageContext.routes`                | Built-in Catalog & TechDocs       | Route rules mapping Backstage paths to lightweight page cards and page tools      |

For all keys, see the [Configuration Reference](../reference/configuration.md#model-input-and-user-input). For the details of the upload route, see the [HTTP API Reference](../reference/http-api.md). For the steps on the page, see [15 — Use the Chat](15-use-chat.md).

## Troubleshooting

| Problem                                                                                                                                         | Cause and fix                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The page does not show **Attach**                                                                                                               | `aiChat.llm.images` is not `true`. Set it to `true` and restart the backend                                                                                                                                                               |
| An upload gets 400 `ImagesNotSupported`, but `aiChat.llm.images` is `true`                                                                      | The Agent of the Session uses an external AgentRuntime that does not support images                                                                                                                                                       |
| The answer of the model says that it did not see the image                                                                                      | The model of this Agent does not have `images: true`. The model gets only the line `[image: ..., not sent: ...]`                                                                                                                          |
| The backend does not start, and the message is `aiChat.input.images.maxBytesPerInput (...) must be at least maxPerMessage times maxBytes (...)` | Increase `maxBytesPerInput`, or decrease `maxPerMessage` or `maxBytes`                                                                                                                                                                    |
| The backend does not start, and the message is `aiChat.attachments.s3.bucket is required when aiChat.attachments.store is s3`                   | Add `attachments.s3.bucket`                                                                                                                                                                                                               |
| The backend does not start, and the message is `aiChat.attachments.s3.prefix must not start with / ...`                                         | Remove the `/` at the start of `prefix`, and make sure that it has at most 512 characters                                                                                                                                                 |
| An upload gets 409 `TooManyPendingAttachments`                                                                                                  | The Session has too many images that are not used. Send a message first, or remove an image with **Remove** (`DELETE /sessions/<session id>/attachments/<image id>`)                                                                      |
| With `store: s3`, an image upload gets 500                                                                                                      | The backend cannot write to the bucket. The metric `ai_chat.storage.operations` has a record with `op` `put` and `result` `failed`. Check the credentials that the AWS SDK finds, the permissions of the bucket, `endpoint`, and `region` |
| After a change back to `store: database`, the old images cannot be read                                                                         | A change from `s3` back to `database` is not supported. Set `store` to `s3` again                                                                                                                                                         |

---

Previous: [08 — Set Run Limits](08-set-limits.md) | Next: [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md) | Back to [User Guide](README.md)
