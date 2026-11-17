# Story Canvas — 故事与文字创作白板

> **Local-First · High Performance · AI Native**  
> 面向小说家、故事架构师、散文与长文作者、以及创意写作者的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 核心架构与升级亮点

本项目在**完整保留丰富创作业务逻辑与全量功能**（Markdown 三栏视图、正文选区直接分化子节点、BFS 上游语境追溯、动态提炼、世界观/角色设定提炼舱、双模窗口/侧栏、剪刀断线、快照撤销/重做、含资产画布导入导出、暗黑/纯白/暖色三主题、桌面端重启重新验证隐私锁）的前提下，完成了底层性能、多模态视觉创作、资产闭环与工程化测试的全面升级：

| 模块 | 架构与特性 | 说明与收益 |
| :--- | :--- | :--- |
| **生图双运行模式** | **⚡ GPU 8-bit 极速模式 + 💎 CPU bfloat16 纯血模式（支持热切换）** | **GPU 8-bit**：文本编码器 INT8 显存常驻 + VAE Tiling/Slicing 防爆显存；<br>**CPU bfloat16**：100% bfloat16 零量化常驻 CPU 计算词嵌入 + GPU 原生整图全局 VAE 解码；通过 `_wrap_cpu_prompt_embeds` 钩子完整保留 `image_pad_mask` 与条件图缩放，两种模式均完美支持图编辑与多图融合 |
| **Turbo / 40步 & 1K / 2K** | **模型调度自动识别 + 1K/2K 清晰度分级 + 步数/CFG 参数开放** | 根据 `model_index.json` 是否包含 `sample_sigmas` 自动识别 **🚀 Turbo（8 步快画）** 或 **🎨 标准版（默认 40 步，支持 20/28/40/50 步自定义）**；前端支持 **1K 快速预览 / 2K 原生精绘** 一键切换 |
| **生图提示词润色** | **AI 润色扩写 (`POST /api/ai/rewrite-image-prompt`)** | 参考官方 Qwen-Image-2.1 PE 规范，支持一键调用默认 LLM 将简短小说片段扩写为高细节视觉描述，并在多图融合时自动规范 `<image1>` / `<image2>` 指代标签 |
| **模型路径与配置合并** | **GUI 设置面板自定义路径 + 合并持久化** | 在设置面板随时指定磁盘路径与精度模式；Go 端 `config.json` 写入前先读取合并已有字段，服务离线保存也不会抹除 `precision_mode` |
| **划选快速配图** | **选区气泡比例控制 (`AiImageGenMenuButton`) + 同步上游引用** | 划选正文直接选择 `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3` 触发出图；`autoGen` 同步采集上游连线参考图，彻底消除首帧挂载竞态 |
| **提示词框交互** | **三重滚轮事件隔离 (`nowheel` + `stopPropagation` + `overscroll-behavior: contain`)** | 提示词框内滚轮仅垂直滚动文字，与画布缩放彻底解耦 |
| **多图剪贴板导入** | **系统剪贴板文本/图片兼容提取 (`clipboard.ts`)** | Wails 原生 Runtime + 标准 Web API 双通道安全剪贴板读写 |
| **双轨缩略图 LOD** | **512px PNG/JPEG 缩略图缓存 (`storage/thumbnail.go`)** | 含透明通道输出 PNG、不透明图像输出高质量 JPEG；远景平移加载缩略图，选中放大 ≥1.5x 平滑切换高清原图 |
| **媒体资产闭环** | **全量独立资产落盘 + 安全 GC + 删项目物理清理** | 无论是本地上传图片还是 AI 生图结果，均按 SHA-256 哈希去重落盘并生成缩略图（后端 `sanitizeImageNodeData` 自动拦截清洗历史/内联 Base64）；删节点保留资产以支撑 `Ctrl+Z` 撤销，支持 `POST /api/assets/gc` 回收孤儿文件；删项目彻底清理 `.db*` 与 `assets/` |
| **跨项目导入导出** | **内嵌资产包导出 + `merge` / `replace` / `append` 三模式导入** | 导出自动打包引用图片资产，导入自动落盘并重写节点内 `url`/`asset_id` 至目标项目，同时兼容扁平（v2）与旧版嵌套格式 |
| **AI 检索与上下文** | **二维拓扑排序 + 快速探针 + 全文/对话检索** | 修复同深度 Y 轴排序；动态模式大小写不敏感匹配且收敛间接图片注入；本地 Provider 增加 250ms TCP 探针与 30s 冷却避免阻塞；全局搜索同时覆盖节点标题、文档正文与 AI 对话历史（按 UTF-8 rune 安全截取） |
| **路径环境无关性** | **统一基准路径探测 (`internal/paths`)** | 支持 `SC_DATA_DIR` / `SC_IMAGE_CONFIG` 环境变量与可执行文件相对目录自动探测，从任意工作目录启动二进制都能正确读写同一份数据与生图配置 |
| **并发与通信链路** | **SQLite WAL + 写互斥退避 + 127.0.0.1:8088 私有网络 CORS 直通** | 彻底消除 `database is locked` 与 Linux WebKitGTK 私网拦截问题 |
| **AI 推理流与桌面态** | **SSE `<think>` 推理流分离 + 桌面启动密码锁 + 无边框自适应描边** | 思考链与正文分离落库；保留启动/刷新重新登录验证的轻量本地隐私锁 |

---

## 二、 目录结构一览

```
story-canvas/
├── main.go                           # Wails 桌面入口 + 127.0.0.1:8088 HTTP 服务 + CORS 拦截
├── app.go                            # Wails App 跨语言生命周期外壳
├── embed.go                          # Go embed 前端静态资源分发
├── wails.json                        # Wails 项目配置
├── dev.sh / build.sh                 # 开发启动与一键构建脚本
│
├── services/image_gen/               # Qwen-Image-2.1 本地生图与图像编辑微服务 (端口 8099)
│   ├── server.py                     # FastAPI + Diffusers (GPU 8-bit / CPU bfloat16 双模式, 1K/2K, Turbo/40步识别)
│   ├── test_server.py                # Python 单元测试 (调度识别 / 分辨率解析 / cpu_bfloat16 参考图链路)
│   ├── config.json                   # 模型路径与精度模式持久化配置 (被 .gitignore 忽略)
│   ├── start.sh                      # 生图服务启动脚本
│   └── requirements.txt              # Python 依赖清单 (含 torch / bitsandbytes / diffusers)
│
├── internal/                         # 模块化 Go 后端核心
│   ├── paths/paths.go                # CWD 无关的数据目录与生图配置路径探测
│   ├── models/models.go              # 数据模型定义 (Node, Edge, Doc, Conversation, Asset 等)
│   ├── database/db.go                # 全局库 + 项目隔离库管理器 (WAL + 写锁 + DeleteProjectFiles)
│   ├── storage/                      # SHA-256 去重资产分发、512px PNG/JPEG 缩略图、清理与单测
│   │   ├── storage.go
│   │   ├── thumbnail.go
│   │   └── storage_test.go
│   ├── auth/auth.go                  # HS256 JWT + bcrypt 认证 + 127.0.0.1 本地 Agent 免密通道
│   ├── ai/                           # 故事溯源、动态过滤、SSE 流式推理、实体提炼与提示词润色
│   │   ├── ai.go
│   │   └── ai_test.go
│   └── handlers/                     # 按业务域拆分的 REST API 控制器与集成单测
│       ├── router.go                 # 路由注册、CORS 与 SSE 画布同步广播
│       ├── auth_handlers.go          # 注册与登录
│       ├── project_handlers.go       # 项目 CRUD 与物理文件删除
│       ├── canvas_handlers.go        # 节点/连线 CRUD、上传、Base64 自动转存与 /api/assets/gc
│       ├── doc_chat_handlers.go      # 文档、对话、上下文预览、摘要、实体提取与 Prompt 润色
│       ├── provider_settings_handlers.go # LLM Provider 管理与系统设置
│       ├── search_export_handlers.go # 全局搜索 (含对话) 与含资产导入导出
│       └── handlers_test.go          # 端到端控制器单元测试
│
├── scripts/sc-agent.mjs              # 零依赖 Node.js Agent CLI 桥接脚本
├── skills/story-canvas/SKILL.md      # AI 助手 Skill 技能定义备份
│
└── frontend/                         # Vite + React 18 + TypeScript + ReactFlow 11 + Zustand
    └── src/
        ├── api.ts                    # HTTP 客户端 (8088 业务 API + 8099 生图 API)
        ├── store.ts                  # Zustand 全局状态管理
        ├── types.ts                  # TypeScript 类型定义
        ├── utils/                    # imageGen (1K/2K)、export、clipboard、position、retry 等工具
        └── components/
            ├── Canvas.tsx / Toolbar.tsx / SidePanel.tsx / NodeModal.tsx
            ├── ContextMenu.tsx / EdgeContextMenu.tsx / ImportDialog.tsx / SearchPanel.tsx / SettingsPanel.tsx
            ├── AiImageGenMenuButton.tsx / ExtractModal.tsx / PromptModal.tsx / ProjectList.tsx / LoginPage.tsx
            └── nodes/
                ├── DocumentNode.tsx / ChatNode.tsx / ImageNode.tsx / GroupNode.tsx / ActionNode.tsx
                ├── AiImageNode.tsx   # AI 配图工作台主节点
                └── ai-image/         # AiImageNode 模块化子组件与同步上下文解析
                    ├── upstream.ts
                    ├── RefImagesBar.tsx
                    └── PromptControls.tsx
```

---

## 三、 本地 AI 生图与多模态图像编辑

Story Canvas 内置基于 **Qwen-Image-2.1 / Qwen-Image-2.1-Turbo** 的本地推理微服务（`services/image_gen/server.py`，监听 `127.0.0.1:8099`）。

### 1. 模型版本自动识别（Turbo 8 步 vs 标准版 40 步）与 1K / 2K 清晰度
* **自动识别调度模式**：加载模型时自动读取 `model_index.json`。若包含 `sample_sigmas` 则识别为 **🚀 Turbo（8 步快画）**；否则识别为 **🎨 标准版（默认 40 步）**，并在前端 `AiImageNode` 与设置面板展示对应状态；标准版开放 `20 / 28 / 40 / 50` 步数档位选择。
* **1K / 2K 分辨率分级**：
  * **1K 快速模式**（默认）：`1024×1024`、`1344×768`、`1248×832` 等，适合高频草图与分镜排版；
  * **2K 原生高清**：`2048×2048`、`2752×1536`、`2528×1696` 等，对齐 Qwen-Image-2.1 官方原生 2K 尺寸。

### 2. 计算运行双模式与动态热切换

| 维度 | ⚡ **GPU 8-bit 极速高精度模式** (推荐) | 💎 **CPU bfloat16 纯血全精度模式** |
| :--- | :--- | :--- |
| **文本编码器位置** | **GPU (CUDA:0)**，BitsAndBytes INT8 量化 | **CPU 内存**，100% 原生 `bfloat16`（通过实例钩子返回 `cuda`，完整支持参考图编辑） |
| **DiT 生成核心** | GPU `bfloat16` | GPU `bfloat16` |
| **VAE 解码机制** | 开启 `Tiling & Slicing` 防爆显存 | 禁用 `Tiling/Slicing`，原生整图全局单次解码 |
| **热切换机制** | 设置面板保存时即时释放旧显存并重载，也可离线写入合并保存至 `config.json` | 同左 |

### 3. 模型路径配置与启动
* **推荐方式**：右上角 **「⚙️ 设置」** → **「本地 AI 生图模型」** → 选择计算模式与模型目录（支持一键点击候选路径）→ **「保存并生效」**。
* **环境变量覆盖**：
  ```bash
  export QWEN_MODEL_PATH="/path/to/your/Qwen-Image-2.1"
  export PRECISION_MODE="gpu_8bit"  # 或 "cpu_bfloat16"
  export QWEN_MODEL_CANDIDATES="/dir1:/dir2"  # 可选自定义候选扫描目录
  ```
* **启动生图服务**：
  ```bash
  chmod +x ./services/image_gen/start.sh
  ./services/image_gen/start.sh
  ```

### 4. 核心图像创作能力
1. **划选正文快速配图**：在文档编辑器中划选段落即可通过悬浮菜单选择比例触发出图，或直接在节点内点击 **「✨ AI 润色」** 扩写提示词。
2. **单图指令编辑**：上游连入任意图片节点即可二创编辑，并支持 `original`（保持参考图比例）。
3. **多参考图融合**：连入多张上游图片节点，界面自动标注 `<image1>`、`<image2>` 等引用标签（兼容 `"图1"` 指代），支持单张参考图临时排除/恢复。

---

## 四、 本地开发、构建与测试

### 1. 启动开发环境
```bash
cd /home/guang/story-canvas

# 启动 Wails 桌面开发模式
./dev.sh

# 如需使用本地生图功能，在另一终端启动生图微服务
./services/image_gen/start.sh
```

### 2. 仅调试后端 API（无桌面窗口）
```bash
go run -tags desktop .
```

### 3. 一键编译与桌面端打包
```bash
# 方式 A：构建前端 + Go 二进制 (输出 bin/story-canvas)
./build.sh

# 方式 B：Wails 原生桌面打包 (输出 build/bin/Story Canvas)
wails build
```

> 可通过 `SC_DATA_DIR` 与 `SC_IMAGE_CONFIG` 环境变量显式指定数据目录和生图配置文件路径；未指定时程序会自动探测仓库根目录或可执行文件同级目录，摆脱工作目录（CWD）限制。

### 4. 运行自动化测试
```bash
# Go 后端核心单测 (上下文排序与过滤 / 资产落盘与缩略图 / 导入导出 / GC / 配置合并 / 搜索)
go test -v ./...

# Python 生图服务单测 (Turbo 与 40 步识别 / 1K & 2K 分辨率 / cpu_bfloat16 参考图 mask 保留)
./services/image_gen/.venv/bin/python -m unittest discover -s services/image_gen -p "test_*.py" -v

# 前端 TypeScript 类型检查与生产构建
cd frontend && bun run build
```

---

## 五、 AI Agent (Antigravity) 本地直连与跨机器部署

Story Canvas 内置了面向本地 AI 编程助手的环回直连通道（`127.0.0.1` + `X-Local-Agent: antigravity`）与 SSE 实时画布同步机制。

### 1. 常用 CLI 命令速查
```bash
# 查看所有项目列表
node ./scripts/sc-agent.mjs projects

# 批量创建多个文档节点（支持直接传项目名称，自动纵向排列并聚焦）
node ./scripts/sc-agent.mjs batch-add-doc \
  --project "国风" \
  --json '[{"title":"标题1","summary":"提要1","roles":"角色A","content":"# 正文1"},{"title":"标题2","summary":"提要2","content":"# 正文2"}]'

# 创建单个文档节点并挂载连线
node ./scripts/sc-agent.mjs add-doc \
  --project "国风" \
  --title "新场次" \
  --summary "场次摘要" \
  --content "# 正文内容" \
  --from <上游节点ID> --edge-type inherit

# 上传本地图片并连线
node ./scripts/sc-agent.mjs add-image \
  --project "AI生图实验项目" \
  --file /path/to/image.jpg \
  --title "分镜图 01" \
  --from <上游节点ID> --edge-type reference

# 创建 AI 生图卡片（若带 --from 与 --auto-gen，会先确保连线建立再触发前端自动生图）
node ./scripts/sc-agent.mjs add-ai-image \
  --project "AI生图实验项目" \
  --title "AI 分镜" \
  --prompt "Cinematic cyberpunk..." \
  --ratio 16:9 \
  --from <上游节点ID> \
  --auto-gen
```

### 2. 迁移到其他电脑部署
1. **克隆仓库与迁移数据**：克隆本仓库，若需保留历史画布与图片资产，拷贝 `./data/` 目录即可；也可在客户端使用「导出整板」导出包含图片资产的 JSON 包，再在新环境「导入整板」。
2. **挂载 Skill 技能文件**：将 [`skills/story-canvas/SKILL.md`](./skills/story-canvas/SKILL.md) 复制或软链接到目标助手的技能目录（如 `~/.gemini/config/skills/story-canvas/SKILL.md`），如有路径差异替换其中项目路径即可。
