[English](../../code-tour/README.md) | 繁體中文

# 程式碼導覽

這份導覽帶你讀這個 repo 的程式。每一篇回答一個問題，先寫結論，再用 `檔案路徑#符號` 指到程式，說明讀那一段要看什麼、為什麼這樣設計。每篇最後一節列出規則和守住它的測試。

對照版本：`0cd9dd1`。用詞依照[名詞表](../glossary.md)。每個 `路徑#符號` 都由 `yarn check:docs` 檢查。

每篇的段落依序是：問題、結論、敘述、流程圖、逐步解釋、規則表、延伸。

| #   | 篇名                                                     | 這篇回答的問題                                                         |
| --- | -------------------------------------------------------- | ---------------------------------------------------------------------- |
| 01  | [程式地圖](01-map.md)                                    | 有哪些套件？每個套件怎麼分層？依賴可以往哪個方向走？                   |
| 02  | [一個 Run 的迴圈](02-run-loop.md)                        | 誰推著 Run 往前走？好幾個後端時，怎麼確定只有一個在寫？                |
| 03  | [核准和權限](03-approvals-and-permissions.md)            | 工具政策、核准和 Backstage 權限各在哪一層？                            |
| 04  | [串流和斷線重連](04-streaming-and-reconnect.md)          | 回覆怎麼送到頁面？斷線後怎麼接回來而不重複？                           |
| 05  | [佇列、插入訊息和多分頁](05-queue-and-tabs.md)           | Run 進行中的新訊息去哪裡？兩個分頁怎麼保持一致？                       |
| 06  | [長任務](06-async-tasks.md)                              | 長任務怎麼交出去、核准者怎麼證明、狀態怎麼讀回來？                     |
| 07  | [外部 runtime 模組](07-modules.md)                       | 模組怎麼把整個 Run 交給外部平台？哪些部分還是這個外掛負責？            |
| 08  | [模組：A2A](08-module-a2a.md)                            | 怎麼交給 A2A Agent？`input-required` 怎麼接回同一個任務？              |
| 09  | [模組：Workflow Webhook](09-module-workflow.md)          | 怎麼交給只會回 HTTP 的流程引擎？流程太慢時怎麼辦？                     |
| 10  | [模組：Dify](10-module-dify.md)                          | 怎麼交給 Dify 的對話 App？下一則訊息怎麼接回同一個 conversation？      |
| 11  | [測試和 CI](11-tests-and-ci.md)                          | 哪一層的測試會抓到問題？CI 的每一項在檢查什麼？                        |

## 建議的閱讀順序

1. 先讀 [01](01-map.md)，知道每個資料夾放什麼、誰可以 import 誰。
2. 再讀 [02](02-run-loop.md)。其他每一篇都建立在這個迴圈上。
3. 想改畫面或前端，接著讀 [04](04-streaming-and-reconnect.md) 和 [05](05-queue-and-tabs.md)。
4. 想改工具、權限或安全規則，接著讀 [03](03-approvals-and-permissions.md) 和 [06](06-async-tasks.md)。
5. 想寫或改外部 runtime 模組，先讀 [07](07-modules.md)，再讀要改的那個模組（[08](08-module-a2a.md)、[09](09-module-workflow.md) 或 [10](10-module-dify.md)）。三篇的深度一樣。
6. 送 PR 之前讀 [11](11-tests-and-ci.md)。

想先從使用者的角度看一則訊息怎麼跑，讀[一則訊息怎麼跑](../how-it-works.md)。
