#!/bin/bash
set -e

echo "正在启动 Smart Alliance 开发环境..."

# 仅有 WebKitGTK 4.1（如 Ubuntu 24.04+）时自动启用对应构建标签
WAILS_TAGS=""
if ! pkg-config --exists webkit2gtk-4.0 2>/dev/null && pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  WAILS_TAGS="-tags webkit2gtk_41"
fi

if [ ! -d frontend/node_modules ]; then
  (cd frontend && bun install)
fi

wails dev -reloaddirs internal $WAILS_TAGS
