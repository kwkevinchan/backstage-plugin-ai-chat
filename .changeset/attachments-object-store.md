---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

The bytes of images can be kept in S3 or an S3-compatible store (MinIO, the S3 API of Google Cloud Storage). Set `aiChat.attachments.store: s3` and `aiChat.attachments.s3.bucket` (with `prefix`, `endpoint`, `region` and `forcePathStyle` where needed); the AWS SDK finds the credentials. The meta of an image stays in the database, and the backend still reads the bytes and sends them itself. Images stored before keep their bytes in the database and are read from there. An object is deleted only after its row: when an image is removed, when an unused image is cleaned, and when its session is deleted or expires; an object that cannot be deleted is tried again by the hourly cleaning. `database` stays the default. A new migration lets `attachments.bytes` be empty and adds the table `attachment_object_deletions`.
