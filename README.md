# Motivation Labeling Demo

Use Node.js 20+ to run the local server and FFmpeg on your PATH to generate video covers. The project has no npm dependencies.

From the repository directory, pass the local folder that contains your numbered MP4s:

```sh
node serve.mjs 8771 --video-dir "/path/to/my videos"
```

Open [the local demo](http://127.0.0.1:8771/). A relative folder path is resolved from your terminal's current directory. If you omit `--video-dir`, the server uses `SFV_DIRECTORY` when set, or `~/Downloads/SFV` otherwise. The default port is `8765`.

The server scans the specified folder when you open or reload the page. It reads numbered files such as `1.mp4` and `120.mp4` from that folder, with Next video following numeric filename order. Enter the number or full filename in the search box to jump to a clip. The conversation panel shows a still frame from the same file and sample suggestions.

Each user runs the server on the computer that holds their videos. It listens on loopback, so the demo is accessible from that computer. Keep videos in your own folder. The repository contains the server and web UI.
