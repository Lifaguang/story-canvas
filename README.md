# Smart Alliance

> **Local-First · Infinite Canvas · ComfyUI & AI Agent Native**  
> 面向故事创作者、分镜导演与 AI 视频工作流的本地优先无限画布创作工作台。

---

## 核心特性

- **无限图谱白板**：支持文档（Markdown 三栏视图）、对话、图片、视频、音频、AI 生图/生视频与分组节点，支持选区直出子节点、BFS 上游语境追溯、跨项目含资产导入导出与三套主题切换。
- **原生 ComfyUI 引擎直连**：零额外 Python 常驻进程，直接对接本机或局域网 ComfyUI（`http://127.0.0.1:8188`），支持导入任意 Export (API) JSON 工作流、`/object_info` 实时参数透视、节点参数固定（📌）与随机/锁种微调。
- **多模态生图与 AI 视频编排**：
  - `universal` 全能图像模板自适应 0 / 1 / 多参考图；
  - 支持参考图 + 多轨视频（`:both` / `:video` / `:audio`）+ 独立音频的多参视频（如 `MiniMax_H3_mr`），以及多帧关键帧引导视频（如 `MiniMax_H3_guide`）；
  - 双轨缩略图与轻量视频播放器设计，释放显卡显存给 ComfyUI。
- **AI Agent 深度联动**：内置本地环回通道与 [`scripts/sc-agent.mjs`](./scripts/sc-agent.mjs) CLI 桥接，配合 `skills/` 可让 Antigravity 等 AI 助手直接完成「剧本分镜 → 一致性预处理 → 出图质检 → 批量出片」闭环并实时同步到桌面画布。

---

## 快速开始

### 快速启动（手动创作）
1. 导入 ComfyUI 工作流（右上角 **⚙️ 设置 → ComfyUI 生图与工作流引擎 → 导入 API JSON**）
2. 启动你的 ComfyUI（默认 `http://127.0.0.1:8188`）
3. enjoy!!!

### AI 联动（Agent 自动编排）
1. 导入 ComfyUI 工作流
2. 启动你的 ComfyUI
3. 任意启动 **Antigravity / GPT / Claude / OpenClaw** 等任意一个 AI 助手，向它询问：
   > `怎么和 <你的本地路径>/smart-alliance 联动`
4. enjoy!!!

### 画布快捷键

| 快捷键 | 动作 |
| :--- | :--- |
| `Q` / `W` | 在鼠标位置新建 AI 图片 / AI 视频节点 |
| `E` | 上传文件（自动识别文档/图片/视频/音频） |
| `A` / `S` / `D` | 新建文档 / 对话 / 分组 |
| `Ctrl/Cmd + C` / `V` / `Z` | 复制 / 粘贴 / 撤销 |
| `Ctrl/Cmd + K` | 全局搜索 |
| `Delete` / `Backspace` | 删除选中节点或连线 |
| `Space`（按住） | 临时平移画布 |

---

### 安装与编译

#### 1. 环境准备
- **Go**（`1.26.0+`，见 [go.mod](./go.mod)）、**Bun**（前端依赖与构建，见 [dev.sh](./dev.sh) / [build.sh](./build.sh)）、**Wails CLI**（桌面端开发/打包）
- **ComfyUI**（推荐运行在 `http://127.0.0.1:8188`）
- **Node.js**（仅在启用 `scripts/sc-agent.mjs` AI 联动时需要）、**ffmpeg**（可选，用于视频首帧海报与预览流转封装）

#### 2. 启动桌面端
```bash
git clone https://github.com/SIAlliance/smart-alliance.git
cd smart-alliance

# 启动 Wails 开发模式（Linux 环境依赖详见 USER_SETUP.md）
./dev.sh
```

或编译为独立可执行文件：
```bash
./build.sh
# 或使用 Wails 原生打包
wails build
```

---

## ComfyUI 工作流接入

1. 在 ComfyUI 网页端开启 **Dev mode Options**，点击 **Save (API Format)** 导出 `.json`。
2. 打开 Smart Alliance 右上角 **⚙️ 设置 → ComfyUI 生图与工作流引擎 → 导入 API JSON**。
3. 在画布上将角色图、场景图、音频或视频连线至 AI 生图/生视频卡片，点击生成即可实时看到步进进度与落盘结果。

---

## 挂载 AI Agent Skill（可选）

如果你使用 Antigravity 等支持 `SKILL.md` 的 AI 助手，可将仓库内技能目录一键软链到本机（`asset_prep.py` 依赖 `uv`）：

```bash
mkdir -p ~/.gemini/config/skills ~/.agents/skills
for name in smart-alliance smart-alliance-consistency-prep; do
  ln -sfn "$(pwd)/skills/$name" "$HOME/.gemini/config/skills/$name"
  ln -sfn "$(pwd)/skills/$name" "$HOME/.agents/skills/$name"
done
for d in "$(pwd)"/skills/h3-prompt/*/; do
  name=$(basename "$d")
  ln -sfn "${d%/}" "$HOME/.gemini/config/skills/$name"
  ln -sfn "${d%/}" "$HOME/.agents/skills/$name"
done
```

---

## 仓库概览与开发文档

| 目录 | 说明 |
| :--- | :--- |
| `internal/` | Go 后端核心（SQLite WAL 存储、ComfyUI 工作流解析与执行、资产缩略图与 REST API） |
| `frontend/` | Vite + React 18 + TypeScript + ReactFlow 桌面前端 |
| `scripts/` | 零依赖 Agent CLI 桥接脚本（`sc-agent.mjs`） |
| `skills/` | Smart Alliance × ComfyUI 编排、一致性预处理与 H3 提示词技能集 |

- 完整架构说明、目录结构、自动化测试与 Agent CLI 速查表请见：**[`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md)**
- Linux 源码环境依赖说明请见：**[`USER_SETUP.md`](./USER_SETUP.md)**

---

## License

[GPL-3.0](./LICENSE)
