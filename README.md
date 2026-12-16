# Relay：手機版短影音分享實驗

需要 Node.js 24 以上和 FFmpeg，沒有 npm 套件。

```sh
node serve.mjs 8771 --video-dir ~/Downloads/SFV --db data/test.sqlite --lan
```

電腦開啟 http://127.0.0.1:8771/ 。影片檔名需為「數字.mp4」。按 Ctrl+C 停止。

## 用手機開

手機和電腦連同一個 Wi-Fi，開啟終端機顯示的「Phone on the same Wi-Fi」網址。macOS 詢問是否允許連入時請選允許。

`--lan` 會讓同一個網路的人都能開啟網頁、影片，並用 ID 查到聊天紀錄，請只在信任的網路使用。不加 `--lan` 就只有這台電腦能開。

### 不在同一個 Wi-Fi

先安裝一次 `brew install cloudflared`，再按兩下 `start.command`（或在終端機執行 `./start.command`）。終端機會顯示兩個網址：一個給這台 Mac，一個給別人的手機。按 Ctrl+C 停止。

- 預設用連接埠 8771，被占用就自動往下找（8772、8773…）。
- 影片讀取 `~/Downloads/SFV`，紀錄寫入 `data/records.sqlite`，重新啟動後會接著寫。收到的訊息會即時顯示在終端機。
- 每次啟動都會換新的網址和 key，對外網址也存在 `link.txt`（停止時刪除，不會提交到 repo）。
- 拿到完整網址的人都能看到影片和聊天紀錄，只傳給要測試的人。同一支手機 24 小時內不用再輸入 key。
- 對外網址只限台灣的 IP 連入（依 Cloudflare 判斷的國家，對應 `serve.mjs` 的 `--country TW`）。使用國外 VPN、iCloud 私密轉送或國外門號漫遊的人可能會被擋下。
- 使用時 Mac 要開著、連著網路，不要闔上螢幕。

## 操作

1. 上滑隨機播放下一支，下滑回到上一支。全部看過一輪才會重複。
2. 按「分享」，選伴侶、好友或家人，會直接進入和對方的聊天視窗。
3. 在「聊天」分頁可以自己輸入。切到「AI」分頁會自動出現三句，點一句就送出並回到「聊天」。
4. 右上角的訊息圖示可看三個人的歷史紀錄。
5. 左上角的 ID 可更換用戶，也能輸入影片編號直接前往。

影片一開始是靜音，按「開聲音」後會一直保持。電腦上可用滾輪、上下鍵和空白鍵。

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

`messages` 每送出一次新增一列：`event_id`、`video_id`、`user_id`、`motivation`（訊息內容）、`sent_at`、`source`（suggested 或 typed）、`suggestion_rank`、`recipient`、`goal_id`、`sentence_id`。前七欄和原版相同，用舊版收集的資料庫可以直接接著用。

`interactions` 記錄每次操作：`view`（看到哪支影片，依時間就是隨機出現的順序）、`share_open`、`recipient`（選了誰）、`ai_open`（打開 AI 分頁）、`share_close`、喜歡和收藏。可以看出有人打開分享卻沒有送出，或看了 AI 句子後仍自己打。舊版的資料庫會自動升級，原有資料保留。

合併多台電腦的資料：`node merge.mjs data/combined.sqlite data/A.sqlite data/B.sqlite`
