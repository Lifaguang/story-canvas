#!/bin/bash
set -e

echo "========================================"
echo "  Story Canvas 2.0 — 一键构建脚本"
echo "========================================"

echo "[1/2] 构建现代化前端..."
cd frontend
bun run build
cd ..

echo "[2/2] 编译桌面可执行文件..."
mkdir -p bin
go build -ldflags="-s -w" -o "bin/story-canvas" .

echo "========================================"
echo "  构建成功: bin/story-canvas"
echo "========================================"
