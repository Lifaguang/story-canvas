# Story Canvas — 故事与文字创作白板

> **Local-First · High Performance · AI Native**  
> 面向小说家、故事架构师、散文与长文作者、以及创意写作者的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 核心架构与升级亮点

本项目在**100% 完整保留原有丰富业务逻辑与全量功能**（Markdown 三栏视图、正文选区直接分化子节点、BFS 上游语境追溯、动态提炼、世界观/角色设定提炼舱、双模窗口/侧栏、剪刀断线、快照撤销/重做、画布导入导出、暗黑/纯白/暖色三主题）的前提下，完成了工业级底层性能、多模态视觉创作与人机交互的全面升级：

| 模块 | 原有问题 / 痛点 | 升级后架构 | 收益与特性 |
| :--- | :--- | :--- | :--- |
| **生图双运行模式** | 模式单一；全精度放显卡导致 OOM，而 CPU 全量直算长文本编码耗时达 15s+ | **⚡ GPU 8-bit 极速模式 + 💎 CPU bfloat16 纯血模式 (双模式并存，支持热切换)** | **GPU 8-bit**：文本编码器 INT8 显存常驻，长短文本均 0.2 秒编码，总耗时 3.2~4.2 秒；<br>**CPU bfloat16**：纯血 100% bfloat16 零量化无损，常驻 CPU 内存直算；设置面板一键即时热重载 |
| **VAE 显存与画质** | 全局解码在 GPU 权重常驻时易超出 32GB 显存，而全开切片无法兼顾极致纯净 | **双模式分流：GPU 8-bit 内置 Tiling/Slicing 防爆显存；CPU 纯血模式原生整图全局单次解码** | 8-bit 极速模式显存锁定在 23.8GB 永不爆显存；纯血全精度模式依托 12GB 显存余量享受 100% 纯净无拼缝整图全局解码 |
| **生图模型管理** | 本地模型只能写死固定路径，更换存放磁盘极不方便 | **GUI 设置面板自定义路径 + 双轨持久化 + 零延迟显存常驻** | 在设置面板随时指定任意磁盘路径；支持候选路径一键填入；修改后即时热重载；日常生成无任何额外加载延迟 |
| **划选快速配图** | 划选生成配图只能使用默认 1:1 分辨率，比例不可控 | **选区气泡集成比例控制 + 新增 3:2 / 2:3 预设 (`AiImageGenMenuButton`)** | 划选正文后可直接下拉选择 `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3` 等预设比例与分辨率一键直发生图 |
| **提示词框交互** | 鼠标在节点提示词输入框内滑动滚轮时意外触发整张画布缩放，长文难以翻看 | **三重滚轮事件隔离 (`nowheel` + `stopPropagation` + `overscroll-behavior: contain`)** | 提示词框内滚轮仅专用于垂直滚动文字内容，与画布缩放彻底解耦，长文本输入与阅读体验丝滑 |
| **多图剪贴板导入**| 只能一张张手动拖拽上传或点选文件，批量导入低效 | **系统剪贴板原生多图提取与网格自动排版 (`clipboard.ts`)** | 支持操作系统内批量复制多张图片后直接在画布 `Ctrl+V`，自动多图并行提取并智能并排卡片排版 |
| **画布缩放性能** | 多张高清 2K/4K 图像节点导致缩放与拖动画布严重卡顿 | **双轨缩略图 LOD 渲染体系 (`storage/thumbnail.go`)** | 远景视口自动动态切换轻量级 WebP 缩略图，近景按需加载高清原图，海量多图大画布丝滑平移缩放 60fps |
| **图片上传与比例** | 上传图片后偶发性空白不显示，且图片被硬编码尺寸强行裁剪破坏自然构图 | **原始自然比例自适应解析 + 同步缩略落盘 + 状态化多级容灾 (`ImageNode` / `storage`)** | 无论通过工具栏、右键菜单、文件拖拽还是空卡片上传，均 100% 稳定秒显；节点根据图片自然尺寸精准等比缩放，配合 `contain` 与 `onLoad` 动态校准，彻底杜绝图片被裁剪 |
| **交互防出界** | 节点或画布靠近视口底部/右侧时，右键菜单出界不可见 | **视口边缘碰撞检测与智能反向折叠 (`ContextMenu`)** | 靠近屏幕下边缘时自动向上弹出，靠近右边缘时自动向左弹出，所有菜单项 100% 完整可见 |
| **端点磁吸操作** | 连线圆点在卡片内部容易误触、难以命中拖拽 | **圆点微调外凸 + 32px 超大磁吸操作热区** | 端点交互大幅优化，鼠标掠过即可轻松吸附连线，视觉边界分明 |
| **媒体存储** | 多兆图片 Base64 直接堆叠在 SQLite 中，导致卡死锁库 | **本地物理独立资产存储 (`storage.StorageManager`)** | 图片与媒体由 Sha256 哈希去重落盘，数据库精简 90%，读写秒级响应 |
| **并发与锁** | SQLite 单线程文件锁并发报错 `database is locked` | **WAL 模式 + busy_timeout (10s) + 全局写互斥锁 + 指数退避重试** | 彻底消除数据库锁定崩溃，高频拖拽保存平滑稳定 |
| **通信链路** | Linux WebKitGTK 拦截跨域与私有网络请求报错 | **同步监听 `127.0.0.1:8088` + 私有网络 CORS 预检直通** | 彻底解决 Linux 桌面 WebKit `Load failed` 跨域与私网拦截问题 |
| **AI 推理流** | 普通文本输出无法分离思考链 | **流式 SSE + `<think>` 原生深度推理折叠呈现** | 思考链与正文分离，落库时自动保留纯净对话历史 |
| **桌面视效** | Wails 无边框窗口在暗色桌面上缺失边缘线 | **全屏自适应 1px 主题外边缘描边与立体阴影** | 浮动窗口边界精致分明，全屏/最大化自动无缝贴合屏幕 |

---

## 二、 目录结构一览

```
story-canvas/
├── main.go                     # Wails 桌面入口 + 进程内路由配置 + 本地端口监听
├── app.go                      # Wails App 跨语言绑定外壳
├── embed.go                    # Go 1.16+ 嵌入式静态文件分发
├── wails.json                  # Wails 项目配置文件
├── dev.sh                      # 一键启动开发环境脚本
│
├── services/                   # 独立微服务模块
│   └── image_gen/              # Qwen-Image 本地多模态生图与图像编辑微服务
│       ├── server.py           # FastAPI + Diffusers 推理服务端 (端口 8099，支持 GPU 8-bit 与 CPU bf16 双模式热重载)
│       ├── config.json         # 用户自定义模型路径与精度模式持久化配置 (双写同步)
│       ├── start.sh            # 生图服务一键启动脚本
│       └── requirements.txt    # 生图服务 Python 依赖清单
│
├── internal/                   # 模块化后端核心 (Go)
│   ├── models/                 # 统一数据结构定义 (Node, Edge, Doc, Conversation, Asset 等)
│   ├── database/               # 全局库 + 项目隔离库管理器 (WAL + busy_timeout 防御锁)
│   ├── storage/                # 本地资产文件分发管理器 (Sha256 哈希去重存储)
│   │   └── thumbnail.go        # 双轨缩略图动态生成器 (自适应高保真 WebP/JPEG 缩略缓存，加速画布 LOD)
│   ├── auth/                   # HS256 JWT 签发/校验与 bcrypt 哈希安全认证
│   ├── ai/                     # 故事溯源核心：
│   │   ├── upstream.go         #   - BFS 上游追溯 + 二维空间排序 (Depth 降序, Y 轴升序)
│   │   ├── dynamic_filter.go   #   - 智能关键词提纯与上游知识库撞库过滤
│   │   ├── stream.go           #   - SSE 流式推送 + <think> 推理流分离
│   │   └── extraction.go       #   - 人物/角色生态圈 & 空间设定/核心概念提炼母版
│   └── handlers/               # REST API 控制器 (节点/连线/文档/对话/Provider/系统设置/导入导出)
│
└── frontend/                   # 现代化前端工程 (Vite + React 18 + ReactFlow + Zustand)
    ├── src/
    │   ├── api.ts              # HTTP API 客户端 (自动附加 JWT 与 Project-ID, 8088/8099 代理，支持精度模式配置)
    │   ├── store.ts            # Zustand 全局工作区状态机
    │   ├── types.ts            # 前端 TypeScript 类型定义
    │   ├── components/
    │   │   ├── Toolbar.tsx     # 顶部智能收起工具栏 (平移/框选/新建/上传/主题/字号/导入导出)
    │   │   ├── Canvas.tsx      # 主画布 (端点磁吸直连/剪刀断线/快照撤销/剪贴板多图粘贴/视口 LOD 虚拟化)
    │   │   ├── ContextMenu.tsx # 节点与画布右键菜单 (带视口边界防溢出智能定位 + 比例直发生图)
    │   │   ├── SidePanel.tsx   # 右侧面板 (Markdown 3-模式编辑器 / 选区配图 / 智能对话 / 挂机推演)
    │   │   ├── NodeModal.tsx   # 自由浮动窗口模式 (支持多开、角落缩放、拖拽移动)
    │   │   ├── ExtractModal.tsx# 设定提炼舱 (自由提炼人物小传与空间世界观设定)
    │   │   ├── PromptModal.tsx # 提示词管理与预设槽位
    │   │   ├── ImportDialog.tsx# 画布导入对话框 (合并/替换/追加)
    │   │   ├── SearchPanel.tsx # 全局全文字词搜索定位
    │   │   ├── SettingsPanel.tsx# 模型 Provider 配置、系统阈值、【本地 AI 生图模型路径与双模式切换】
    │   │   ├── ProjectList.tsx # 项目空间卡片式看板
    │   │   ├── WindowControls.tsx # 桌面窗口控制器 (最小化/最大化自适应/关闭)
    │   │   ├── AiImageGenMenuButton.tsx # 划选文本弹出式快捷生图与比例选择气泡组件 (支持 3:2 / 2:3)
    │   │   └── nodes/          # 自定义节点渲染器
    │   │       ├── DocumentNode.tsx # 文档富文本节点
    │   │       ├── ChatNode.tsx     # AI 对话会话节点
    │   │       ├── ImageNode.tsx    # 纯本地图片上传展示节点 (支持 LOD 视口缩略图)
    │   │       ├── AiImageNode.tsx  # 独立 AI 配图工作台 (提示词/比例/参考图融合/悬浮岛)
    │   │       ├── GroupNode.tsx    # 故事线卡片群组容器
    │   │       └── ActionNode.tsx   # 快速动作节点
    │   └── utils/
    │       ├── clipboard.ts    # 系统剪贴板原生多图提取与网格化排版落画
    │       ├── imageGen.ts     # 图像生成比例与预设分辨率换算工具 (包含 3:2 / 2:3 黄金比例)
    │       └── ...             # 布局、解析、导出、防抖重试工具库
```

---

## 三、 本地 AI 生图与多模态图像编辑

Story Canvas 内置了基于 **Qwen-Image-2.1** 的本地高性能图像生成服务，位于 `services/image_gen/` 目录。

### 1. 计算运行双模式与动态热切换

服务原生内置**两种共存的计算运行模式**，可随时在前端设置面板自由选择并热生效，无需重启：

| 维度 | ⚡ **GPU 8-bit 极速高精度模式** (推荐) | 💎 **CPU bfloat16 纯血全精度模式** |
| :--- | :--- | :--- |
| **文本编码器位置** | **GPU (CUDA:0)** | **CPU 内存** (完全不占用显存) |
| **量化状态** | INT8 权重量化 (BitsAndBytes 8-bit) | **100% 纯血 bfloat16 (零量化、无损)** |
| **Prompt 编码耗时** | **~0.2 秒** (无论短词还是数百字长文) | 短词约 3~6 秒，长文本约 15 秒以上 |
| **DiT 生成核心** | GPU bfloat16 | GPU bfloat16 |
| **VAE 解码机制** | **开启 Tiling & Slicing (防爆显存安全锁)** | **原生整图全局单次解码 (已禁用 Tiling/Slicing)** |
| **整图生成总耗时 (RTX 5090)** | **约 3.2~4.2 秒** (Turbo 8 步) | 约 6~18 秒 (取决于文本提示词长度) |
| **峰值显存占用** | 约 **23.8 GiB** (稳定剩余约 8.8 GiB，永不 OOM) | 约 **20.4 GiB** (稳定剩余约 12.2 GiB) |
| **适用场景** | 日常小说配图、分镜快速批量生成、长提示词创作 | 对文本语义极端挑剔、追求绝对零量化与原生整图零拼接伪影的精绘 |

> **画质与显存说明**：  
> - **⚡ GPU 8-bit 模式**：内置启用 `enable_tiling()` 与 `enable_slicing()`，将峰值显存牢牢锁定在 **23.8GB**，预留近 9GB 显存，无论生成任何比例或连续高频生图，绝不发生 OOM。  
> - **💎 CPU bfloat16 模式**：由于文本编码器完全在 CPU 运行，显存空闲充裕（>12GB），因此该模式下**彻底禁用 Tiling 与 Slicing**，实现原生整图单次全局 VAE 解码，达到 100% 纯净画质。

### 2. 模型路径配置与热生效（支持任意存放位置）
无需拘泥于特定目录，你可以将模型权重放在机械硬盘、固态移动硬盘或任意分区中：

- **方式 A（推荐）：GUI 设置面板一键配置与热生效**
  1. 打开顶部右上角 **「⚙️ 设置」** 面板；
  2. 定位到 **【🎨 本地 AI 生图模型 (Qwen-Image-2.1)】** 配置区；
  3. 界面会实时检测微服务运行状态（🟢 已就绪并展示 GPU 型号 / 🟡 在线待加载 / ⚪ 未启动）；
  4. **选择计算模式**：直接点击选择 **⚡ GPU 8-bit 极速模式** 或 **💎 CPU bfloat16 纯血模式**；
  5. **输入/选择模型路径**：支持输入绝对路径，或直接点击系统自动嗅探出的**推荐候选路径胶囊**快速填入；
  6. 点击 **「保存并生效」**：系统自动双写存入 SQLite 数据库与 `services/image_gen/config.json`。若微服务在线，将在 3~5 秒内自动释放旧显存并热加载新模式/模型，无需重启服务或客户端！
  7. **零额外推理延迟**：模型仅在启动或切换时加载至显存一次，之后的日常生成均直接在 GPU 显存内执行，推理响应丝毫不受磁盘路径影响。

- **方式 B：环境变量指定**
  ```bash
  export QWEN_MODEL_PATH="/path/to/your/Qwen-Image-2.1-Turbo"
  export PRECISION_MODE="gpu_8bit"  # 或 "cpu_bfloat16"
  ```

- **路径嗅探优先级**：
  1. 用户在前端设置面板保存的自定义路径 (`config.json` / SQLite `system_settings`)
  2. 环境变量 `QWEN_MODEL_PATH`
  3. 常见候选目录扫描 (`/home/guang/models/qwen2.1-turbo` 等)

### 3. 启动生图服务
```bash
# 赋予执行权限并启动 (默认监听 127.0.0.1:8099)
chmod +x ./services/image_gen/start.sh
./services/image_gen/start.sh
```

### 4. 三大核心图像创作模式
1. **划选直接生图与比例定制**：
   - 在正文编辑器中划选任意文字段落，弹出悬浮菜单中不仅可一键触发「🎨 生成配图」，还可直接下拉自选画面比例（`1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3` 等），自动在画布创建对应比例的独立配图工作台。
2. **单图指令编辑 (Image Editing)**：
   - 画布连线自动识别上游输入图片，结合提示词进行无缝二次创作（如“将背景改为雨夜街道”），自动保持原图构图比例。
3. **多参考图融合创作 (Multi-Reference Composition)**：
   - 支持将多个上游图片（普通图片或已生成卡片）同时连入 AI 配图卡片，提示词中可直接指代“图1的角色穿上图2的盔甲”，实现多元素角色与场景融合。

---

## 四、 本地开发与构建

### 1. 启动桌面开发环境 (推荐)

Wails 桌面应用结合了后端 Go 进程与前端 Vite 页面：

```bash
cd /home/guang/story-canvas

# 1. 启动桌面应用主服务
./dev.sh
# 或直接执行：
wails dev
```

> **提示**：若需使用 AI 配图与图像编辑功能，请在另一终端窗口中启动生图微服务：
> ```bash
> ./services/image_gen/start.sh
> ```

### 2. 仅调试后端 API (无需桌面窗口)

```bash
go run -tags desktop .
```

### 3. 生产环境单文件编译打包

```bash
cd /home/guang/story-canvas
wails build
```

编译生成的高性能桌面可执行程序位于：
```bash
./build/bin/Story Canvas
```
直接运行该可执行文件即可启动桌面应用。

---

## 五、 AI Agent (Antigravity) 本地直连与跨机器部署

Story Canvas 内置了面向本地 AI 编程助手（如 Antigravity）的免登录环回通道与实时画布同步机制，支持在对话中通过一句话直接读写项目、批量创建剧本/提示词节点、上传生成图片并自动排版聚焦。

### 1. 架构与涉及文件
1. **后端免密通道与 SSE 广播 (`internal/handlers/handlers.go`)**：
   - 当请求来自本机环回地址 (`127.0.0.1`) 且携带 `X-Local-Agent: antigravity` 请求头时，自动豁免浏览器 JWT 校验。
   - 任何携带 `X-Local-Agent` 的写操作（`POST` / `PUT` / `DELETE`）完成后，会自动通过 `/api/canvas/events` 向前端广播 `canvas_updated` 事件（若携带 `X-Highlight-Node: <nodeId>`，前端画布将自动平滑平移并高亮聚焦该节点）。
2. **CLI 桥接脚本 (`scripts/sc-agent.mjs`)**：
   - 基于原生 Node.js 编写（零第三方依赖），默认连接 `http://127.0.0.1:8088/api`（可通过环境变量 `SC_BASE_URL` 覆盖）。
   - 支持直接按**项目名称**（如 `--project "国风"`）或项目 UUID 定向操作，并提供自动就近纵向排版。
3. **Skill 技能定义备份 (`skills/story-canvas/SKILL.md`)**：
   - 仓库内自带技能说明文件备份，供挂载到 AI 助手的全局或工作区技能目录中。

### 2. 常用 CLI 命令速查
```bash
# 查看所有项目列表
node ./scripts/sc-agent.mjs projects

# 批量创建多个文档节点（支持直接传项目名称，自动在画布最右侧纵向排列并聚焦）
node ./scripts/sc-agent.mjs batch-add-doc \
  --project "国风" \
  --json '[{"title":"标题1","summary":"提要1","roles":"角色A","content":"# 正文1"},{"title":"标题2","summary":"提要2","content":"# 正文2"}]'

# 创建单个文档节点（可通过 --from 挂载到指定上游节点右侧并自动连线）
node ./scripts/sc-agent.mjs add-doc \
  --project "国风" \
  --title "新场次" \
  --summary "场次摘要" \
  --content "# 正文内容" \
  --from <上游节点ID> --edge-type inherit

# 将本地图片（或 AI 工具生成的图片）上传为图片卡片并连线到上游节点
node ./scripts/sc-agent.mjs add-image \
  --project "AI生图实验项目" \
  --file /path/to/image.jpg \
  --title "分镜图 01" \
  --from <上游节点ID> --edge-type inherit

# 在画布创建 AI 生图卡片（加 --auto-gen 可立即触发本地生图微服务）
node ./scripts/sc-agent.mjs add-ai-image \
  --project "AI生图实验项目" \
  --title "AI 分镜" \
  --prompt "Cinematic cyberpunk..." \
  --ratio 16:9 \
  --from <上游节点ID>
```

### 3. 迁移到其他电脑部署时的配置步骤
1. **克隆仓库与迁移数据**：
   - 将本仓库克隆到新机器（若需保留原有项目画布数据与图片素材，将 `./data/` 目录一并拷贝过去即可）。
   - 启动 Story Canvas 服务（确保后端监听在 `127.0.0.1:8088`）。
2. **挂载 Skill 技能文件**：
   - 将仓库内的 [`skills/story-canvas/SKILL.md`](./skills/story-canvas/SKILL.md) 复制或软链接到新机器对应 AI 助手的全局技能扫描目录（例如 Antigravity 默认全局技能目录为 `~/.gemini/config/skills/story-canvas/SKILL.md`）。
   - 如果新机器上本项目的存放路径不是 `/home/guang/story-canvas`，只需将 `SKILL.md` 中的 `/home/guang/story-canvas` 替换为新机器上的实际绝对路径即可。

