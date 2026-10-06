# Story Canvas — 故事与文字创作白板

> **Local-First · High Performance · AI Native**  
> 面向小说家、故事架构师、散文与长文作者、以及创意写作者的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 核心架构与升级亮点

本项目在**100% 完整保留原有丰富业务逻辑与全量功能**（Markdown 三栏视图、正文选区直接分化子节点、BFS 上游语境追溯、动态提炼、世界观/角色设定提炼舱、双模窗口/侧栏、剪刀断线、快照撤销/重做、画布导入导出、暗黑/纯白/暖色三主题）的前提下，参考工业级创作工作台（BeefTV）完成了全量底层性能优化：

| 模块 | 旧版问题 | 升级后架构 | 收益 |
| :--- | :--- | :--- | :--- |
| **媒体存储** | 多兆图片 Base64 直接堆叠在 SQLite 中，导致卡死锁库 | **本地物理独立资产存储 (`storage.StorageManager`)** | 图片与媒体由 Sha256 哈希去重落盘，数据库精简 90%，读写秒级响应 |
| **并发与锁** | SQLite 单线程文件锁并发报错 `database is locked` | **WAL 模式 + busy_timeout (10s) + 全局写互斥锁 + 指数退避重试** | 彻底消除数据库锁定崩溃，高频拖拽保存平滑稳定 |
| **通信链路** | Linux WebKitGTK 拦截跨域与私有网络请求报错 | **同步监听 `127.0.0.1:8088` + 私有网络 CORS 预检直通** | 彻底解决 Linux 桌面 WebKit `Load failed` 问题 |
| **画布渲染** | 全量 DOM 节点无裁剪渲染，大画布卡顿 | **ReactFlow 视口虚拟化 (`onlyRenderVisibleElements`) + 防抖批处理** | 画布平移、缩放与节点拖拽流畅稳定 60fps |
| **AI 推理流** | 普通文本输出无法分离思考链 | **流式 SSE + `<think>` 原生深度推理折叠呈现** | 思考链与正文分离，落库时自动保留纯净对话历史 |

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
├── internal/                   # 模块化后端核心
│   ├── models/                 # 统一数据结构定义 (Node, Edge, Doc, Conversation, Asset 等)
│   ├── database/               # 全局库 + 项目隔离库管理器 (WAL + busy_timeout 防御锁)
│   ├── storage/                # 本地资产文件分发管理器 (Sha256 哈希去重存储)
│   ├── auth/                   # HS256 JWT 签发/校验与 bcrypt 哈希安全认证
│   ├── ai/                     # 故事溯源核心：
│   │   ├── upstream.go         #   - BFS 上游追溯 + 二维空间排序 (Depth 降序, Y 轴升序)
│   │   ├── dynamic_filter.go   #   - 智能关键词提纯与上游知识库撞库过滤
│   │   ├── stream.go           #   - SSE 流式推送 + <think> 推理流分离
│   │   └── extraction.go       #   - 人物/角色生态圈 & 空间设定/核心概念提炼母版
│   └── handlers/               # REST API 控制器 (节点/连线/文档/对话/Provider/导入导出)
│
└── frontend/                   # 现代化前端工程 (Vite + React 18 + ReactFlow + Zustand)
    ├── src/
    │   ├── api.ts              # HTTP API 客户端 (自动附加 JWT 与 Project-ID)
    │   ├── store.ts            # Zustand 全局工作区状态机
    │   ├── types.ts            # 前端 TypeScript 类型定义
    │   ├── components/
    │   │   ├── Toolbar.tsx     # 顶部智能收起工具栏 (平移/框选/新建/上传/主题/字号/导入导出)
    │   │   ├── Canvas.tsx      # 主画布 (剪刀断线/端点拖拽直连/快照撤销/文件拖拽入画/视口虚拟化)
    │   │   ├── SidePanel.tsx   # 右侧面板 (Markdown 3-模式编辑器 / 选区创建子节点 / 智能对话 / 挂机推演)
    │   │   ├── NodeModal.tsx   # 自由浮动窗口模式 (支持多开、nw/se 角落缩放、拖拽移动)
    │   │   ├── ExtractModal.tsx# 设定提炼舱 (自由提炼人物小传与空间世界观设定)
    │   │   ├── PromptModal.tsx # 提示词管理与预设槽位
    │   │   ├── ImportDialog.tsx# 画布导入对话框 (合并/替换/追加)
    │   │   ├── SearchPanel.tsx # 全局全文字词搜索定位
    │   │   ├── SettingsPanel.tsx# 模型 Provider 配置与溯源节点深度设置
    │   │   ├── ProjectList.tsx # 项目空间卡片式看板
    │   │   └── nodes/          # 自定义节点渲染器 (Document, Chat, Image, Group, Action)
    │   └── utils/              # 布局、解析、导出、防抖重试工具库
```

---

## 三、 本地开发与构建

### 1. 一键启动开发环境 (推荐)

Wails 应用包含桌面窗口宿主及特定构建标签，请使用 `wails dev` 或提供的辅助脚本：

```bash
cd /home/guang/story-canvas
./dev.sh
# 或者直接执行：
wails dev
```

> **提示**：直接执行纯 `go run .` 会因缺少 Wails 构建标签而报错。如果仅调试后端 API，可执行：
> ```bash
> go run -tags desktop .
> ```

### 2. 生产环境编译打包

```bash
cd /home/guang/story-canvas
wails build
```

编译生成的高性能单文件桌面可执行程序位于：
```bash
./build/bin/Story Canvas
```
直接运行该二进制即可启动桌面应用。
