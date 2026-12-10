English | [繁體中文](../zh-TW/user-guide/07-configure-storage-and-retention.md)

# 07 — Configure Storage and Retention

## Goal

Configure PostgreSQL for multi-replica deployments, optional S3 attachment storage, and automatic session retention.

## Prerequisites

- PostgreSQL 16 configured under `backend.database` in Backstage.
- An S3-compatible bucket if you offload binary attachments from PostgreSQL.

## Steps

1. Point `backend.database` to PostgreSQL 16 so all backend replicas share session leases and `ItemLog` rows.
2. Configure S3 attachment storage under `aiChat.attachments` if you store large uploads outside PostgreSQL:

   ```yaml
   aiChat:
     attachments:
       store: s3
       s3:
         bucket: backstage-ai-chat-attachments
         region: us-east-1
   ```

3. Configure session expiration under `aiChat.retention`:

   <!-- check-docs: skip-config -->

   ```yaml
   aiChat:
     retention:
       sessionTtlDays: 90
       keepExpiredSnapshotDays: 30
   ```

4. Restart all backend replicas.

## Result

Knex migrations create the schema automatically. Active runs stay fenced across replicas, attachments stream from S3, and expired sessions clean up on schedule.

## Troubleshooting

- If an S3 upload fails, check `ai_chat.storage.operations` metrics and verify bucket IAM permissions.
- If a rolling deploy disconnects SSE clients, clients automatically reconnect with `Last-Event-ID` / `afterSeq` and replay missed items.

---

Previous: [06 — Connect External Agent Runtimes](06-connect-external-agent-runtimes.md) | Back to [User Guide](README.md)
