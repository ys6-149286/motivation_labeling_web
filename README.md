# Relay：手機版短影音分享實驗

需要 Node.js 24 以上和 FFmpeg。AI 聊天另外需要一個 npm 套件（`npm ci` 安裝；用 `start.command` 啟動會自動安裝）。

```sh
npm ci
node serve.mjs 8771 --video-dir ../SFV2 --db data/test.sqlite --lan
```

電腦開啟 http://127.0.0.1:8771/ 。影片檔名需為「數字.mp4」。按 Ctrl+C 停止。

## 用手機開

手機和電腦連同一個 Wi-Fi，開啟終端機顯示的「Phone on the same Wi-Fi」網址。macOS 詢問是否允許連入時請選允許。

`--lan` 會讓同一個網路的人都能開啟網頁、影片，並用 ID 查到聊天紀錄，請只在信任的網路使用。不加 `--lan` 就只有這台電腦能開。

### 不在同一個 Wi-Fi

先安裝一次 `brew install cloudflared`，再按兩下 `start.command`（或在終端機執行 `./start.command`）。終端機會顯示兩個網址：一個給這台 Mac，一個給別人的手機。按 Ctrl+C 停止。

- 預設用連接埠 8771，被占用就自動往下找（8772、8773…）。
- 影片讀取旁邊的 `../SFV2`（H.264 轉檔，加上指向 `~/Downloads/SFV` 原檔的連結），紀錄寫入 `data/records.sqlite`，重新啟動後會接著寫。收到的訊息會即時顯示在終端機。
- 預設每次啟動都會換新的網址和 key；要固定不變，見下方「固定網址」。對外網址也存在 `link.txt`（停止時刪除，不會提交到 repo）。
- 拿到完整網址的人都能看到影片和聊天紀錄，只傳給要測試的人。同一支手機 24 小時內不用再輸入 key。
- 對外網址只限台灣的 IP 連入（依 Cloudflare 判斷的國家，對應 `serve.mjs` 的 `--country TW`）。使用國外 VPN、iCloud 私密轉送或國外門號漫遊的人可能會被擋下。
- 使用時 Mac 要開著、連著網路，不要闔上螢幕。

#### 固定網址

需要一個放在 Cloudflare 的網域。只要設定一次：

```sh
cloudflared tunnel login
cloudflared tunnel create relay
cloudflared tunnel route dns relay relay.你的網域
```

再把這兩行加進 `.env`（`TUNNEL_ID` 是 `create` 顯示的 ID）：

```text
PUBLIC_HOST=relay.你的網域
TUNNEL_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

之後每次啟動，網址和 key 都不變。key 存在 `data/link-key.txt`；連結外流時刪掉這個檔案再重新啟動，舊連結就失效。同一條 tunnel 一次只在一台電腦上執行。

## 操作

1. 上滑隨機播放下一支，下滑回到上一支。全部看過一輪才會重複。
2. 按「分享」，選好友1、好友2 或 AI，會直接進入和對方的聊天視窗。分享給 AI 時，它會像朋友一樣回覆。
3. 「聊天」分頁會直接顯示三句建議，點一句就送出，三句隨即消失；也可以自己輸入。沒有分享影片時，從右上角的訊息進去一樣能聊天。
4. 好友聊天裡的「AI」分頁是一般的 AI 聊天。每個用戶只有一段 AI 對話，從好友的分頁或從訊息裡的 AI 進去都一樣。
5. 右上角的訊息圖示可看兩個好友和 AI 的歷史紀錄。
6. 左上角的 ID 可更換用戶，也能輸入影片編號直接前往。

影片一開始是靜音，按「開聲音」後會一直保持。電腦上可用滾輪、上下鍵和空白鍵。

## AI 聊天

預設使用 Claude API，需要自己的 API 帳號。兩種設定方式擇一：

- 安裝 Anthropic 的 `ant` 指令（`brew install anthropics/tap/ant`），執行 `ant auth login`，在瀏覽器登入。
- 在這個資料夾建立 `.env`，內容是 `ANTHROPIC_API_KEY=你的金鑰`。`.env` 已列入 `.gitignore`，不要提交。

要改用 Gemini，在 [Google AI Studio](https://aistudio.google.com/) 建立金鑰，把 `GEMINI_API_KEY=你的金鑰` 加進 `.env` 後重新啟動，再把 `config.json` 的 `provider` 改成 `gemini`。專案沒有開啟計費時使用免費額度，用完會顯示「AI 現在太忙或額度用完了」，不會收費。**免費額度的內容會被 Google 用來改善產品，也可能由人工檢視，Google 要求不要送出個人或敏感資料，所以不適合正式收集受試者資料。**

沒有設定時網站其他功能照常，AI 分頁會顯示「AI 還沒設定好」。

設定都在 `config.json`，存檔後下一則訊息就生效，不用重新啟動：

| 欄位 | 意思 |
|---|---|
| `dailyLimit` | 每個用戶 ID 每天能問幾次，台灣時間午夜重算。AI 沒有成功回覆的不算 |
| `dailyLimitAllUsers` | 所有用戶合計每天能問幾次，用來限制花費 |
| `provider` | 使用哪一家：`claude` 或 `gemini` |
| `models` | 各家使用的模型。Claude 只接受 Haiku（`claude-haiku-` 開頭），填別的會被拒絕並沿用原本的設定 |
| `effort` | 思考程度，`low` 最快最省 |
| `maxReplyTokens` | 單次回覆上限（含思考） |
| `rememberedTurns` | 每次帶給 AI 的前幾輪對話，越多越貴 |
| `systemPrompt` | 給 AI 的固定指示 |
| `sharePrompt` | 有影片分享給 AI 之後另外加上的指示，決定它像朋友一樣回覆的語氣 |

分享影片給 AI 時，送給它的是 `data/motivation.sqlite` 裡那支影片的分類和摘要（`videos`）、所選建議句的動機，以及使用者送出的話。影片檔和畫面都不會送出。沒有摘要的影片，AI 只知道分類。每次分享算一次提問。

兩種次數都由伺服器檢查，用完就不會呼叫 AI。`dailyLimit` 依用戶 ID 計算，換 ID 會重新計算，但仍受 `dailyLimitAllUsers` 限制。建議在 Claude Console 另外設定花費上限。要再加別家的 AI，主要改 `ai.mjs`。

## 資料庫

| 檔案 | 內容 |
|---|---|
| `data/motivation.sqlite` | 影片、動機、概念和句子。網頁只讀取，不會修改。**不在這個 repo**，請向專案成員索取 |
| `--db` 指定的檔案 | 實驗收集到的訊息和操作 |

沒有 `data/motivation.sqlite` 時網頁仍可啟動，但每支影片都顯示相同的通用句。也可以用 `--motivation-db` 指定其他位置。`data/` 和 `*.sqlite*` 已列入 `.gitignore`，收集到的資料和研究資料都不要提交到公開 repo。

影片對應句子用這個檢視表查：

```sql
SELECT recipient, rank, motivation, text FROM v_video_motivation_sentence WHERE video_id = '334';
```

`messages` 每送出一次新增一列：`event_id`、`video_id`（沒有分享影片的訊息是空的）、`user_id`、`motivation`（訊息內容）、`sent_at`、`source`（suggested 或 typed）、`suggestion_rank`、`recipient`、`goal_id`、`sentence_id`。前七欄和原版相同，用舊版收集的資料庫可以直接接著用。

`interactions` 記錄每次操作：`view`（看到哪支影片，依時間就是隨機出現的順序）、`share_open`、`recipient`（選了誰）、`ai_chat_open`（打開 AI 聊天；舊資料的 `ai_open` 是打開舊版會顯示三句的 AI 分頁）、`share_close`、喜歡和收藏。可以看出有人打開分享卻沒有送出，或看了 AI 句子後仍自己打。舊版的資料庫會自動升級，原有資料保留。

`recipient` 現在是 `friend1` 或 `friend2`，兩人都使用資料庫裡寫給好友的句子。舊資料的 `partner`、`family`、`friend` 保留不動；網頁上 `friend` 的舊訊息顯示在好友1，另外兩種不顯示。

`ai_chats` 每問 AI 一次新增一列：`event_id`、`user_id`、`prompt`（問題）、`reply`（回覆）、`status`（pending、done、refused、failed）、`asked_at`、`replied_at`、`video_id` 和 `recipient`（`ai` 加上影片編號是把影片分享給 AI；好友加上影片編號只表示從哪裡進到 AI 分頁）、`source`、`suggestion_rank`、`goal_id`、`sentence_id`（分享給 AI 時選了哪一句，和 `messages` 相同）、`model`、`input_tokens`、`output_tokens`。

合併多台電腦的資料：`node merge.mjs data/combined.sqlite data/A.sqlite data/B.sqlite`
