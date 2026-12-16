# Relay：按分享才出現動機句子

需要 Node.js 24 以上和 FFmpeg，沒有 npm 套件。

```sh
node serve.mjs 8771 --video-dir ~/Downloads/SFV --db data/test.sqlite
```

開啟 http://127.0.0.1:8771/ 。影片檔名需為「數字.mp4」。按 Ctrl+C 停止。

## 操作

1. 左側播放影片，右側是聊天紀錄。一開始沒有推薦句。
2. 按「分享」才會出現三句。上方可切換伴侶、家人、朋友，句子會換口氣。
3. 點一句就送出，也可以自己寫一句。再按一次「分享」會收起。
4. 換影片後推薦句會自動收起。點聊天中的影片截圖可重播。
5. 右上角可換用戶 ID。歷史紀錄從 SQLite 讀回，關掉分頁後仍在。

鍵盤上下鍵換影片，空白鍵播放或暫停。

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

`interactions` 記錄分享面板開關、換對象、喜歡和收藏，可以看出有人打開分享卻沒有送出。

合併多台電腦的資料：`node merge.mjs data/combined.sqlite data/A.sqlite data/B.sqlite`
