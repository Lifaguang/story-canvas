# Story Canvas — 故事与文字创作白板

> **Local-First · High Performance · AI Native**  
> 面向小说家、故事架构师、散文与长文作者、以及创意写作者的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 核心架构与升级亮点

本项目在**完整保留丰富创作业务逻辑与全量功能**（Markdown 三栏视图、正文选区直接分化子节点、BFS 上游语境追溯、动态提炼、世界观/角色设定提炼舱、双模窗口/侧栏、剪刀断线、快照撤销/重做、含资产画布导入导出、暗黑/纯白/暖色三主题、桌面端重启重新验证隐私锁）的前提下，完成了底层性能、**原生 ComfyUI 工作流生图引擎**、资产闭环与工程化测试的全面升级：

| 模块 | 架构与特性 | 说明与收益 |
| :--- | :--- | :--- |
| **ComfyUI 原生工作流接入** | **零额外 Python 进程 + 复用 ComfyUI 极致显存优化 (`internal/comfy`)** | 彻底移除独立 Diffusers 常驻脚本，直接对接本地或局域网 ComfyUI (`http://127.0.0.1:8188`)；天然享受 ComfyUI 的 **Smart Memory Management / Tiled VAE / FP8 / GGUF**，生成 **2K 高清大图**再无爆显存顾虑 |
| **三层工作流 JSON 映射** | **拓扑连线穿透推导 + 可视化节点/字段绑定器 + `SC_*` 标题约定** | 针对不同工作流结构差异：<br>1. **启发式拓扑与连线穿透**：自动逆向追踪采样器 `positive`/`negative` 连线（哪怕经过 `PrimitiveNode`/`ShowText` 中转也能穿透定位原始文本槽位）；<br>2. **设置面板可视化映射器**：导入任意 `Export (API)` JSON 后直接下拉绑定正反向词、宽高、种子、步数与多张 `LoadImage` 槽位，配置一次永久生效；<br>3. **`SC_*` 标题标记**：支持在 ComfyUI 内将节点标题改名为 `SC_PROMPT`、`SC_IMAGE_1` 等实现 100% 零配置精准识别 |
| **多模态生图与实时步进** | **自动上传参考图 (`/upload/image`) + WebSocket 实时采样步数 + 锁种微调** | 根据画布上游连线参考图数量自动匹配 **文生图 (`t2i`) / 单图编辑 (`edit`) / 多图融合 (`multi`)** 模板；支持节点内实时显示 `ComfyUI 采样中 X / Y 步...`、随机抽卡与一键锁定种子 (`Seed Lock`) |
| **生图提示词润色** | **AI 润色扩写 (`POST /api/ai/rewrite-image-prompt`)** | 支持一键调用默认 LLM 将简短小说片段扩写为高细节视觉描述，并在多图融合时自动规范 `<image1>` / `<image2>` 指代标签 |
| **划选快速配图** | **选区气泡比例控制 (`AiImageGenMenuButton`) + 同步上游引用** | 划选正文直接选择 `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3` 触发出图；`autoGen` 同步采集上游连线参考图，彻底消除首帧挂载竞态 |
| **提示词框与连接点交互** | **三重滚轮事件隔离 + 近距感应精致锚点** | 提示词框内滚轮仅垂直滚动文字；节点左右连接点默认完全隐形（含选中态），仅在鼠标靠近或拖线时浮现，且与节点边缘 0 缝隙贴合 |
| **多图剪贴板导入** | **系统剪贴板文本/图片兼容提取 (`clipboard.ts`)** | Wails 原生 Runtime + 标准 Web API 双通道安全剪贴板读写 |
| **双轨缩略图 LOD** | **512px PNG/JPEG 缩略图缓存 (`storage/thumbnail.go`)** | 含透明通道输出 PNG、不透明图像输出高质量 JPEG；远景平移加载缩略图，选中放大 ≥1.5x 平滑切换高清原图 |
| **媒体资产闭环** | **全量独立资产落盘 + 安全 GC + 删项目物理清理** | 无论是本地上传图片还是 ComfyUI 生成结果，均由 Go 后端直接按 SHA-256 哈希去重落盘并同步生成 512px 缩略图；删节点保留资产以支撑 `Ctrl+Z` 撤销，支持 `POST /api/assets/gc` 回收孤儿文件；删项目彻底清理 `.db*` 与 `assets/` |
| **跨项目导入导出** | **内嵌资产包导出 + `merge` / `replace` / `append` 三模式导入** | 导出自动打包引用图片资产，导入自动落盘并重写节点内 `url`/`asset_id` 至目标项目，同时兼容扁平（v2）与旧版嵌套格式 |
| **AI 检索与上下文** | **二维拓扑排序 + 快速探针 + 全文/对话检索** | 修复同深度 Y 轴排序；动态模式大小写不敏感匹配且收敛间接图片注入；本地 Provider 增加 250ms TCP 探针与 30s 冷却避免阻塞；全局搜索同时覆盖节点标题、文档正文与 AI 对话历史（按 UTF-8 rune 安全截取） |
| **路径环境无关性** | **统一基准路径探测 (`internal/paths`)** | 支持 `SC_DATA_DIR` 环境变量与可执行文件相对目录自动探测，从任意工作目录启动二进制都能正确读写同一份数据 |
| **并发与通信链路** | **SQLite WAL + 写互斥退避 + 127.0.0.1:8088 私有网络 CORS 直通** | 彻底消除 `database is locked` 与 Linux WebKitGTK 私网拦截问题 |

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
├── internal/                         # 模块化 Go 后端核心
│   ├── paths/paths.go                # CWD 无关的数据目录自动探测
│   ├── models/models.go              # 数据模型定义 (Node, Edge, Doc, Conversation, Asset, ComfyWorkflow 等)
│   ├── database/db.go                # 全局库 + 项目隔离库管理器 (WAL + 写锁 + comfy_workflows 表)
│   ├── comfy/                        # ComfyUI 原生工作流解析与执行引擎
│   │   ├── parser.go                 # API JSON 校验、三层启发式字段推导、连线穿透注入
│   │   ├── client.go                 # /system_stats 探活、/upload/image、WS 进度监听、/prompt 与 /view 下载
│   │   ├── presets.go                # 内置标准文生图 / 单图编辑 / 多图融合预设工作流模板
│   │   └── comfy_test.go             # 解析器、连线穿透与模拟 ComfyUI 服务端端到端单测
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
│       ├── comfy_handlers.go         # ComfyUI 配置、工作流解析/CRUD、实时进度与端到端生图落盘
│       ├── provider_settings_handlers.go # LLM Provider 管理与系统设置
│       ├── search_export_handlers.go # 全局搜索 (含对话) 与含资产导入导出
│       └── handlers_test.go          # 端到端控制器单元测试
│
├── scripts/sc-agent.mjs              # 零依赖 Node.js Agent CLI 桥接脚本
├── skills/story-canvas/SKILL.md      # AI 助手 Skill 技能定义备份
│
└── frontend/                         # Vite + React 18 + TypeScript + ReactFlow 11 + Zustand
    └── src/
        ├── api.ts                    # HTTP 客户端 (8088 业务 API + /api/comfy/* 工作流生图 API)
        ├── store.ts                  # Zustand 全局状态管理
        ├── types.ts                  # TypeScript 类型定义
        ├── utils/                    # imageGen (1K/2K)、export、clipboard、position、retry 等工具
        └── components/
            ├── Canvas.tsx / Toolbar.tsx / SidePanel.tsx / NodeModal.tsx
            ├── ContextMenu.tsx / EdgeContextMenu.tsx / ImportDialog.tsx / SearchPanel.tsx
            ├── SettingsPanel.tsx / ComfySettingsSection.tsx # 设置面板与 ComfyUI 可视化工作流映射器
            ├── AiImageGenMenuButton.tsx / ExtractModal.tsx / PromptModal.tsx / ProjectList.tsx / LoginPage.tsx
            └── nodes/
                ├── DocumentNode.tsx / ChatNode.tsx / ImageNode.tsx / GroupNode.tsx / ActionNode.tsx
                ├── AiImageNode.tsx   # AI 配图工作台主节点 (支持工作流选择、实时步数、锁种微调)
                └── ai-image/         # AiImageNode 模块化子组件与同步上下文解析
                    ├── upstream.ts
                    ├── RefImagesBar.tsx
                    └── PromptControls.tsx
```

---

## 三、 ComfyUI 工作流接入与多模态生图指南

Story Canvas 通过 Go 后端直接驱动 **ComfyUI**（默认地址 `http://127.0.0.1:8188`），支持任意自定义工作流（Flux、Qwen-Image、SDXL、SD3.5、ControlNet、IPAdapter 等）。

### 1. 如何导出 ComfyUI API 格式 JSON
1. 在 ComfyUI 网页端点击右上角设置齿轮 ⚙️，勾选 **「Enable Dev mode Options（启用开发模式选项）」**；
2. 点击菜单中的 **「Save (API Format)」** 或 **「Workflow -> Export (API)」** 导出 `.json` 文件；
3. 打开 Story Canvas 右上角 **「⚙️ 设置」** → **「ComfyUI 生图与工作流引擎」** → 点击 **「导入 API JSON」**。

> 若不慎导入了普通 UI 格式的 JSON（含 `nodes`/`links` 数组），系统会自动拦截并给出清晰的导出指引。

### 2. 三层字段映射机制（兼容任意千奇百怪的工作流）
* **第一层：多跳拓扑与连线穿透推导（零配置）**  
  导入 API JSON 时，后端会自动分析 `KSampler` / `KSamplerAdvanced` / `SamplerCustom` 的 `positive` 与 `negative` 输入链，支持多跳穿透 `ReleaseTextEncoder`、`ShowText`、`PromptEnhancer`、`PrimitiveString` 等中间节点直达源头文本槽位；同时自动识别固定 `width`/`height`、`Aspect Ratio` + `Target Megapixels`（适配 `QwenImage21PromptEnhancer` 等无固定宽高工作流）、`LoadImage` 参考图槽位与 `SaveImage`/`PreviewImage` 输出节点。
* **第二层：设置面板可视化节点/字段绑定器（一劳永逸）**  
  在设置面板点击任意工作流的 **「映射/编辑」**，即可通过下拉菜单直观绑定正反向提示词、固定宽高、动态比例、百万像素 (`Megapixels`)、种子、采样步数 (`Steps`)、`CFG`、多张参考图槽位与输出节点；若特殊工作流本身无宽高/步数/CFG 参数，对应槽位留空即可沿用工作流内置逻辑。
* **第三层：ComfyUI 节点标题标记约定（高阶玩家可选）**  
  在 ComfyUI 中将对应节点右键改名为以下标记，导入时 100% 最高优先级自动绑定：
  * `SC_PROMPT`（或 `user prompt`）：正向提示词节点
  * `SC_NEG_PROMPT`：反向提示词节点
  * `SC_SIZE`：宽高尺寸节点
  * `SC_SAMPLER` / `SC_SEED`：采样器与种子节点
  * `SC_IMAGE_1`、`SC_IMAGE_2`、`SC_IMAGE_3`：第 1、2、3 张参考图 `LoadImage` 节点
  * `SC_OUTPUT`：最终保存/预览输出节点

### 3. 画布多模态图像创作能力
1. **自动匹配与手动指定工作流**：无参考图连线时自动选用 `文生图 (T2I)` 默认模板（内置标准模板与 `Qwen-Image-2.1 + PE GGUF` 模板），连入 1 张参考图自动切换 `单图编辑`，连入 ≥2 张参考图自动切换 `多图融合`；也可在节点下拉框手动指定任意工作流。
2. **自适应尺寸与动态比例**：若工作流使用 `Aspect Ratio` + `Target Megapixels`，节点会自动提供 **「🤖 自动比例 (模型决定)」** 与 `1K (~1.0MP)` / `2K (~2.3MP)` 档位；若工作流无任何外部尺寸字段，节点自动显示 **「📐 宽高尺寸由工作流内置控制」**；生成后画布节点严格按返回原图真实比例自适应尺寸。
3. **采样步数 (`Steps`)、`CFG` 与反向词调节**：节点直接展示工作流内置默认 `Steps` 与 `CFG`（留空即沿用内置，填入数值即可临时覆盖；无对应字段时自动显示 `内置` 状态），并支持一键展开反向提示词输入。
4. **锁种微调 (`Seed Lock`) 与随机抽卡**：生成满意构图后，点击节点上的 **「🎲 随机 / 🔒 锁种」** 按钮即可锁定当前 `seed_used` 微调提示词。

---

## 四、 本地开发、构建与测试

### 1. 启动开发环境
```bash
cd /home/guang/story-canvas

# 启动 Wails 桌面开发模式 (确保本机或局域网 ComfyUI 已在 8188 端口运行)
./dev.sh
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

> 可通过 `SC_DATA_DIR` 环境变量显式指定数据目录路径；未指定时程序会自动探测仓库根目录或可执行文件同级目录，摆脱工作目录（CWD）限制。

### 4. 运行自动化测试
```bash
# Go 后端全量单测 (ComfyUI 拓扑穿透与模拟生图 / 上下文排序 / 资产落盘与缩略图 / 导入导出 / GC / 搜索)
go test -v -count=1 ./...

# 前端 TypeScript 类型检查与生产构建
cd frontend && npm run build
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

# 创建 AI 生图卡片（若带 --from 与 --auto-gen，会先确保连线建立再触发前端自动调用 ComfyUI 生图）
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
