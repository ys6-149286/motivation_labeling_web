# Motivation Labeling Demo

Use Node.js 24+ to run the local server and FFmpeg on your PATH to generate video covers. The project has no npm dependencies.

From the repository directory, pass the local folder that contains your numbered MP4s:

```sh
node serve.mjs 8771 --video-dir "/path/to/my videos"
```

Open [the local demo](http://127.0.0.1:8771/). A relative folder path is resolved from your terminal's current directory. If you omit `--video-dir`, the server uses `SFV_DIRECTORY` when set, or `~/Downloads/SFV` otherwise. The default port is `8765`.

The server scans the specified folder when you open or reload the page. It reads numbered files such as `1.mp4` and `120.mp4` from that folder, with Next video following numeric filename order. Enter the number or full filename in the search box to jump to a clip. The conversation panel shows a still frame from the same file and sample suggestions.

Each user runs the server on the computer that holds their videos. It listens on loopback, so the demo is accessible from that computer. Keep videos in your own folder. The repository contains the server and web UI.

## Collect experiment responses

Use the local Node server for collection. The public GitHub Pages preview has no database. The right panel simulates a conversation. The server saves each response locally before displaying “Sent”.

The ID in the header defaults to a random UUID kept in the current tab across reloads. Click it to enter an assigned ID or generate a new one, then select Apply. Switch IDs between participants sharing a computer. Use the same assigned ID if a participant continues on another computer. Use consistent filenames for the same videos across devices.

Click a suggestion to send it immediately, or enter a message and press Send or Enter. Shift+Enter adds a line break. If a save fails, keep the tab open, restore the server with the same database and folder, and click Retry. The original event ID prevents duplicate writes. Scroll up to revisit sent messages and their video covers. Select a cover to replay in a separate player. Each participant has a separate chat in the current tab, retained across reloads. Closing the tab ends the chat cache. The SQLite collection remains persistent.

By default the SQLite file is `data/messages.sqlite` beside the server. To use one file per workstation, start the server with a distinct filename:

```sh
node serve.mjs 8771 --video-dir "/path/to/videos" --db data/station-A.sqlite
```

The `messages` table appends one row per send. It stores `video_id` (filename stem as text), `motivation`, `user_id`, `sent_at` (UTC server time), `source` (suggested or typed), `suggestion_rank` (1–3 or NULL for typed), and `event_id` (UUID). Repeating the same message intentionally creates a new event.

Stop collection with Ctrl+C before copying each computer's database. Give the copies unique names. Merge them in the project directory:

```sh
node merge.mjs data/combined.sqlite data/station-A.sqlite data/station-B.sqlite
```

The output can be reused for later batches. Matching event IDs with identical records are skipped. Conflicting records abort the whole batch. Keep data files out of public repositories.
