# Smart Alliance 2.0 — Linux 源码部署指南

适用场景：**Linux 桌面环境，从 GitHub 拉取源码直接编译运行**。

---

## 一、安装基础依赖

### 1. 系统依赖与多媒体工具（Ubuntu / Debian）
```bash
sudo apt update
sudo apt install -y git build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.0-dev ffmpeg
```
> - **Ubuntu 24.04+** 若提示没有 `libwebkit2gtk-4.0-dev`，改装 `libwebkit2gtk-4.1-dev`，`build.sh` 会自动识别。
> - `ffmpeg` 用于加速生成视频首帧缩略图（防止视频拖入画布黑闪），建议保留安装。

### 2. 安装 Go（1.26+）与 Bun
- **Go**：确保 `go version` ≥ `1.26.0`（[官网安装](https://go.dev/dl/)）
- **Bun**：
  ```bash
  curl -fsSL https://bun.sh/install | bash
  ```

---

## 二、拉取源码并编译运行

```bash
git clone <你的GitHub仓库地址> smart-alliance
cd smart-alliance
./build.sh              # 自动安装前端依赖、识别 WebKitGTK 版本并编译
./bin/smart-alliance
```

---

## 三、首次启动配置

1. **创建本地主账号**：首次打开界面需设置用户名与密码（不少于 6 位），仅用于本机隐私锁定，不会上传任何数据。
2. **连接 AI 与 ComfyUI（按需）**：点击右上角 **⚙️ 设置**：
   - 可配置本地（`http://localhost:8080/v1` 等 OpenAI 兼容服务）或云端 LLM；
   - 如使用 AI 生图/生视频，确保 ComfyUI 已运行（默认 `http://127.0.0.1:8188`），并在 ComfyUI 开启「Enable Dev mode Options」后导出 `Save (API Format)` `.json` 导入即可。

---

## 四、数据目录与常见问题

- **数据保存位置**：默认在项目目录的 `data/` 下；如需存到其他硬盘，启动时指定：
  ```bash
  SC_DATA_DIR="/你的路径/smart-alliance-data" ./bin/smart-alliance
  ```
- **端口占用报错**：程序默认使用本地端口 `127.0.0.1:8088`，同时间只能运行一个主窗口实例。
- **更新代码**：
  ```bash
  git pull && cd frontend && bun install && cd .. && ./build.sh
  ```
