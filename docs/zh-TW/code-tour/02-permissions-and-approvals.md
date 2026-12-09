[English](../../code-tour/02-permissions-and-approvals.md) | 繁體中文

# 02 — 權限與寫入工具核准閘門

- **Covered paths**: `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts`, `plugins/ai-chat-common/src/permissions.ts`
- **Reference commit**: `main`
- **Reading depth**: 核心流程

## Question

後端如何保證寫入工具在未取得綁定精準 `callId` 的擁有者核准前絕不執行？

## Summary

Harness 會將所有寫入工具（`readOnly: false`）暫停於 `waiting_approval`，並由 `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway` 在每次呼叫時記錄 Backstage Auditor 事件。

## Narrative

即使 `aiChat.policy` 將工具設為 `allow`，Harness 仍強制要求 `readOnly: false` 工具先經過人工核准。Run 會停在執行前並等待擁有者呼叫 `POST /sessions/{id}/tool-calls/{callId}/decision`；未匹配精準 `callId` 的重播一律零執行。

## Diagram

![權限與寫入工具核准閘門](../images/code-tour-02-approvals.excalidraw.svg)

## Step-by-step

1. 模型發出標記為 `readOnly: false` 的工具呼叫。
2. Harness 寫入 `tool_call` 並將 Run 狀態轉為 `waiting_approval`，不呼叫工具閘道。
3. Session 擁有者送出 `POST /sessions/{id}/tool-calls/{callId}/decision`（`allow` 或 `deny`）。
4. 後端寫入 `approval` 項目並記錄 `tool-call-approve` 稽核事件。
5. 續跑時若精準 `callId` 具 `allow` 紀錄，`plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway` 執行該工具一次並記錄 `tool-call-invoke`。

## Rules

- 缺少核准、核准為 `deny` 或 `callId` 不符時，寫入工具執行次數必須為 0。
- 工具集暴露給 Session 前必須通過 `plugins/ai-chat-common/src/permissions.ts#aiChatToolsetUsePermission` 檢查。

## Related

- [權限參考](../reference/permissions.md)
- [安全參考](../reference/security.md)
