#!/bin/zsh -li
cd "$(dirname "$0")" || exit 1
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' 2>/dev/null; then
  echo "需要 Node 24（至少 22.13），目前是：$(node -v 2>/dev/null || echo 沒有安裝)"
  echo "用 nvm 安裝：nvm install 24 && nvm alias default 24，然後再執行一次。"
  exit 1
fi
if [ ! -d node_modules/@anthropic-ai/sdk ]; then
  echo "第一次執行，安裝 AI 聊天需要的套件…"
  npm ci --no-fund --no-audit || echo "套件沒有裝好：網站仍可使用，但 AI 聊天不會回覆。"
fi
exec caffeinate -i node --disable-warning=ExperimentalWarning start.mjs
