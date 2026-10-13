#!/bin/bash
DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$DIR"

echo "[*] 正在启动 Qwen-Image 本地生图服务 (端口 8099)..."
exec "$DIR/.venv/bin/python" "$DIR/server.py"
