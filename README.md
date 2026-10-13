# Story Canvas — 故事与文字创作白板

> **Local-First · High Performance · AI Native**  
> 面向小说家、故事架构师、散文与长文作者、以及创意写作者的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 核心架构与升级亮点

本项目在**100% 完整保留原有丰富业务逻辑与全量功能**（Markdown 三栏视图、正文选区直接分化子节点、BFS 上游语境追溯、动态提炼、世界观/角色设定提炼舱、双模窗口/侧栏、剪刀断线、快照撤销/重做、画布导入导出、暗黑/纯白/暖色三主题）的前提下，完成了工业级底层性能、多模态视觉创作与人机交互的全面升级：

| 模块 | 原有问题 / 痛点 | 升级后架构 | 收益与特性 |
| :--- | :--- | :--- | :--- |
| **生图模型管理** | 本地模型只能写死固定路径，更换存放磁盘极不方便 | **GUI 设置面板自定义路径 + 双轨持久化 + 零延迟显存常驻** | 在设置面板随时指定任意磁盘路径；支持候选路径一键填入；修改后即时热加载；日常生成无任何额外加载延迟 |
| **划选快速配图** | 划选生成配图只能使用默认 1:1 分辨率，比例不可控 | **选区气泡集成比例控制 (`AiImageGenMenuButton`)** | 划选正文后可直接下拉选择 `1:1`、`16:9`、`9:16`、`4:3`、`3:4` 等预设比例与分辨率一键生图 |
| **交互防出界** | 节点或画布靠近视口底部/右侧时，右键菜单出界不可见 | **视口边缘碰撞检测与智能反向折叠 (`ContextMenu`)** | 靠近屏幕下边缘时自动向上弹出，靠近右边缘时自动向左弹出，所有菜单项 100% 完整可见 |
| **端点磁吸操作** | 连线圆点在卡片内部容易误触、难以命中拖拽 | **圆点微调外凸 + 32px 超大磁吸操作热区** | 端点交互大幅优化，鼠标掠过即可轻松吸附连线，视觉边界分明 |
| **媒体存储** | 多兆图片 Base64 直接堆叠在 SQLite 中，导致卡死锁库 | **本地物理独立资产存储 (`storage.StorageManager`)** | 图片与媒体由 Sha256 哈希去重落盘，数据库精简 90%，读写秒级响应 |
| **并发与锁** | SQLite 单线程文件锁并发报错 `database is locked` | **WAL 模式 + busy_timeout (10s) + 全局写互斥锁 + 指数退避重试** | 彻底消除数据库锁定崩溃，高频拖拽保存平滑稳定 |
| **通信链路** | Linux WebKitGTK 拦截跨域与私有网络请求报错 | **同步监听 `127.0.0.1:8088` + 私有网络 CORS 预检直通** | 彻底解决 Linux 桌面 WebKit `Load failed` 跨域与私网拦截问题 |
| **画布渲染** | 全量 DOM 节点无裁剪渲染，大画布卡顿 | **ReactFlow 视口虚拟化 (`onlyRenderVisibleElements`) + 防抖批处理** | 画布平移、缩放与节点拖拽流畅稳定 60fps |
| **AI 推理流** | 普通文本输出无法分离思考链 | **流式 SSE + `<think>` 原生深度推理折叠呈现** | 思考链与正文分离，落库时自动保留纯净对话历史 |
| **多模态生图** | 缺少视觉配图能力，创作仅停留在文字层面 | **本地 Qwen-Image-2.1 高性能微服务 (`services/image_gen/`)** | 支持文生图、单图局部指令编辑、多参考图融合创作，RTX 5090 仅需 8~11 秒 |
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
│       ├── server.py           # FastAPI + Diffusers 推理服务端 (端口 8099，支持 /config 热重载)
│       ├── config.json         # 用户自定义模型路径持久化配置 (双写同步)
│       ├── start.sh            # 生图服务一键启动脚本
│       └── requirements.txt    # 生图服务 Python 依赖清单
│
├── internal/                   # 模块化后端核心 (Go)
│   ├── models/                 # 统一数据结构定义 (Node, Edge, Doc, Conversation, Asset 等)
│   ├── database/               # 全局库 + 项目隔离库管理器 (WAL + busy_timeout 防御锁)
│   ├── storage/                # 本地资产文件分发管理器 (Sha256 哈希去重存储)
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
    │   ├── api.ts              # HTTP API 客户端 (自动附加 JWT 与 Project-ID, 8088/8099 代理)
    │   ├── store.ts            # Zustand 全局工作区状态机
    │   ├── types.ts            # 前端 TypeScript 类型定义
    │   ├── components/
    │   │   ├── Toolbar.tsx     # 顶部智能收起工具栏 (平移/框选/新建/上传/主题/字号/导入导出)
    │   │   ├── Canvas.tsx      # 主画布 (端点磁吸直连/剪刀断线/快照撤销/文件拖拽入画/视口虚拟化)
    │   │   ├── ContextMenu.tsx # 节点与画布右键菜单 (带视口边界防溢出智能定位)
    │   │   ├── SidePanel.tsx   # 右侧面板 (Markdown 3-模式编辑器 / 选区配图 / 智能对话 / 挂机推演)
    │   │   ├── NodeModal.tsx   # 自由浮动窗口模式 (支持多开、角落缩放、拖拽移动)
    │   │   ├── ExtractModal.tsx# 设定提炼舱 (自由提炼人物小传与空间世界观设定)
    │   │   ├── PromptModal.tsx # 提示词管理与预设槽位
    │   │   ├── ImportDialog.tsx# 画布导入对话框 (合并/替换/追加)
    │   │   ├── SearchPanel.tsx # 全局全文字词搜索定位
    │   │   ├── SettingsPanel.tsx# 模型 Provider 配置、系统阈值与【本地 AI 生图模型路径配置】
    │   │   ├── ProjectList.tsx # 项目空间卡片式看板
    │   │   ├── WindowControls.tsx # 桌面窗口控制器 (最小化/最大化自适应/关闭)
    │   │   ├── AiImageGenMenuButton.tsx # 划选文本弹出式快捷生图与比例选择气泡组件
    │   │   └── nodes/          # 自定义节点渲染器
    │   │       ├── DocumentNode.tsx # 文档富文本节点
    │   │       ├── ChatNode.tsx     # AI 对话会话节点
    │   │       ├── ImageNode.tsx    # 纯本地图片上传展示节点 (精简纯净)
    │   │       ├── AiImageNode.tsx  # 独立 AI 配图工作台 (提示词/比例/参考图融合/悬浮岛)
    │   │       ├── GroupNode.tsx    # 故事线卡片群组容器
    │   │       └── ActionNode.tsx   # 快速动作节点
    │   └── utils/
    │       ├── imageGen.ts     # 图像生成比例与预设分辨率换算工具
    │       └── ...             # 布局、解析、导出、防抖重试工具库
```

---

## 三、 本地 AI 生图与多模态图像编辑

Story Canvas 内置了基于 **Qwen-Image-2.1** 的本地高性能图像生成服务，位于 `services/image_gen/` 目录。

### 1. 模型路径配置与热加载（支持任意存放位置）
无需拘泥于特定目录，你可以将模型权重放在机械硬盘、固态移动硬盘或任意分区中：

- **方式 A（推荐）：GUI 设置面板一键配置与热生效**
  1. 打开顶部右上角 **「⚙️ 设置」** 面板；
  2. 定位到 **【🎨 本地 AI 生图模型 (Qwen-Image-2.1)】** 配置项；
  3. 界面会实时检测微服务运行状态（🟢 已就绪并展示 GPU 型号 / 🟡 在线待加载 / ⚪ 未启动）；
  4. 支持直接输入任意绝对路径（如 `/home/guang/models/qwen2.1-turbo` 或 `D:/models/Qwen-Image-2.1`），或者点击系统自动嗅探出的**推荐候选路径胶囊**快速填入；
  5. 点击 **「保存并生效」**：系统自动双写存入 SQLite 数据库与 `services/image_gen/config.json`。若微服务在线，会立即释放旧缓存并热加载新模型，无需重启服务或客户端！
  6. **零额外推理延迟**：模型仅在启动或保存切换时加载至显存一次，之后的日常生成均直接在 GPU 显存内执行，推理响应丝毫不受磁盘路径影响。

- **方式 B：环境变量指定**
  ```bash
  export QWEN_MODEL_PATH="/path/to/your/Qwen-Image-2.1-Turbo"
  ```

- **路径嗅探优先级**：
  1. 用户在前端设置面板保存的自定义路径 (`config.json` / SQLite `system_settings`)
  2. 环境变量 `QWEN_MODEL_PATH`
  3. 常见候选目录扫描 (`/home/guang/models/qwen2.1-turbo` 等)

### 2. 启动生图服务
```bash
# 赋予执行权限并启动 (默认监听 127.0.0.1:8099)
chmod +x ./services/image_gen/start.sh
./services/image_gen/start.sh
```

### 3. 三大核心图像创作模式
1. **划选直接生图与比例定制**：
   - 在正文编辑器中划选任意文字段落，弹出悬浮菜单中不仅可一键触发「🎨 生成配图」，还可直接下拉自选画面比例（`1:1`、`16:9`、`9:16`、`4:3`、`3:4` 等），自动在画布创建对应比例的独立配图工作台。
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
