# Story Canvas 2.0 — Linux 源码部署指南（开发者）

适用场景：Linux 桌面，从 GitHub 拉取源码编译运行。使用者精简版见 [USER_SETUP.md](USER_SETUP.md)。

## 一、上传到 GitHub

`data/`、`node_modules/`、`bin/` 已在 [`.gitignore`](.gitignore) 中，不会上传。

```bash
gh auth login
gh repo create story-canvas --private --source=. --remote=origin --push
# 或：git remote add origin <地址> && git push -u origin master
```

> 历史里含一个旧二进制 `bin/Story Canvas`（约 17MB），推送前可用 `git filter-repo --path "bin/Story Canvas" --invert-paths` 清理。

## 二、依赖

```bash
sudo apt update
sudo apt install -y git build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.0-dev ffmpeg
# Ubuntu 24.04+ 改装 libwebkit2gtk-4.1-dev，脚本会自动识别并加 -tags webkit2gtk_41
```

- **Go** ≥ 1.26（见 [`go.mod`](go.mod)）
- **Bun**：`curl -fsSL https://bun.sh/install | bash`
- **Wails CLI**（仅 `./dev.sh` 热开发需要）：`go install github.com/wailsapp/wails/v2/cmd/wails@latest`
- **ffmpeg**：用于视频首帧缩略图，缺失时前端自动回退
- **ComfyUI**：AI 生图/生视频按需，默认 `http://127.0.0.1:8188`

## 三、构建与运行

```bash
git clone <仓库地址> story-canvas && cd story-canvas
./build.sh              # 自动 bun install（若缺）、构建前端、编译 bin/story-canvas
./bin/story-canvas

./dev.sh                # 开发热更新（wails dev）
go test ./internal/...  # 后端单测
```

## 四、数据

- 默认保存在项目目录 `data/`；用 `SC_DATA_DIR`（或 `STORY_CANVAS_DATA_DIR`）指定其他位置（见 [`paths.go`](internal/paths/paths.go)）。
- 迁移：关闭程序后整体复制 `data/`；或用软件内项目导出/导入。
