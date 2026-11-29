#!/bin/bash
set -e

echo "========================================"
echo "  Smart Alliance 2.0 — 一键构建脚本"
echo "========================================"

# 仅有 WebKitGTK 4.1（如 Ubuntu 24.04+）时自动启用对应构建标签
GO_TAGS=""
if ! pkg-config --exists webkit2gtk-4.0 2>/dev/null && pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  GO_TAGS="-tags webkit2gtk_41"
  echo "检测到 webkit2gtk-4.1，启用 -tags webkit2gtk_41"
fi

echo "[1/2] 构建现代化前端..."
cd frontend
if [ ! -d node_modules ]; then
  bun install
fi
bun run build
cd ..

echo "[2/2] 编译桌面可执行文件..."
mkdir -p bin
go build $GO_TAGS -ldflags="-s -w" -o "bin/smart-alliance" .

echo "========================================"
echo "  构建成功: bin/smart-alliance"
echo "========================================"
