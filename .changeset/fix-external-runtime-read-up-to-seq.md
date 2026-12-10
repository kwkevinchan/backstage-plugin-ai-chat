---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Fix external `AgentRuntime` runs (`a2a`, `dify`, `workflow-webhook`, and custom runtimes) repeatedly re-entering `runTurn` up to 21 times and ending as `failed`. `ExternalRuntimeRunner` now stamps `readUpToSeq` on persisted `agent_message`, `tool_call`, and `reasoning` items (aligned with the built-in harness) so `runs.read_up_to_seq` advances before `RunSupervisor.settle` checks for unread user messages.
