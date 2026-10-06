# Story Canvas 2.0 — 高性能戏剧与小说创作白板

> **Local-First · High Performance · AI Native**  
> 面向小说创作者、编剧与文学架构师的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 为什么重塑：核心升级亮点

本项目在**100% 完整保留原有业务逻辑与核心算法**（BFS 向上溯源、二维导演剪辑排序、动态提炼、剧本清洗、多项目隔离）的前提下，参考工业级创作工作台（BeefTV）完成了全量底层重构：

| 模块 | 旧版实现 (v1.0) | 升级后架构 (v2.0) | 收益 |
| :--- | :--- | :--- | :--- |
| **桌面通信** | 环回 TCP `127.0.0.1:8088` + 频繁 CORS 预检 | **Wails 进程内直通 (`AssetServer.Handler`)** | 消除 TCP 握手与 CORS 开销，调用延迟降低至 ~0ms |
| **媒体存储** | 多兆图片 Base64 直接写死在 SQLite 字段中 | **本地独立资产分发 (`storage.StorageManager`)** | 彻底剥离 Base64，数据库体积精简 90%，读写秒级响应 |
| **前端样式** | 手写 4 万多行单体 `App.css` | **Tailwind CSS + 现代暗黑工作台设计系统** | 现代化毛玻璃 HUD 顶栏、精美卡片阴影与响应式布局 |
| **画布渲染** | 全量 DOM 监听与高频 React 重排 | **ReactFlow 视口裁剪 (`onlyRenderVisibleElements`) + 防抖批处理** | 画布平移、缩放与节点拖拽流畅稳定 60fps |
| **AI 思考流** | 普通文本输出 | **DeepSeek 原生推理流 (`reasoning_content`) 折叠面板** | 思考链与正式回复分流呈现，持久化保持历史纯净 |

---

## 二、 目录结构一览

```
story-canvas/
├── main.go                     # Wails 桌面入口 + 进程内路由配置 + 备用端口监听
├── app.go                      # Wails App 跨语言绑定外壳
├── embed.go                    # Go 1.16+ 嵌入式静态文件分发
├── wails.json                  # Wails 项目配置文件
├── build.sh / build.bat        # Linux / Windows 一键构建脚本
│
├── internal/                   # 模块化后端核心
│   ├── models/                 # 统一数据结构定义 (Node, Edge, Doc, Conversation, Asset 等)
│   ├── database/               # 全局库 + 项目物理隔离库管理器 (WAL + busy_timeout 防御锁)
│   ├── storage/                # 本地资产文件分发管理器 (Sha256 哈希去重存储)
│   ├── auth/                   # HS256 JWT 签发/校验与 bcrypt 哈希安全认证
│   ├── ai/                     # 戏剧溯源核心：
│   │   ├── upstream.go         #   - BFS 上游追溯 + 二维导演剪辑排序 (Depth 降序, Y 轴升序)
│   │   ├── dynamic_filter.go   #   - 智能关键词提纯与上游知识库撞库过滤
│   │   ├── stream.go           #   - SSE 流式推送 + <think> 推理流分离
│   │   └── extraction.go       #   - 戏剧角色生态 (现场/对白/提及) & 场景清洗母版
│   └── handlers/               # REST API 控制器 (节点/连线/文档/对话/Provider/导入导出)
│
└── frontend/                   # 现代化前端工程 (Vite + React 18 + Tailwind CSS)
    ├── src/
    │   ├── api/                # 进程内相对路径 API 客户端
    │   ├── stores/             # Zustand 全局工作区状态机
    │   ├── components/
    │   │   ├── layout/         # 悬浮毛玻璃 CommandBar 顶栏
    │   │   ├── canvas/         # 视口裁剪画布 (ReactFlow)
    │   │   │   └── nodes/      # 5 类精美节点 (Document, Chat, Image, Group, Action)
    │   │   ├── sidepanel/      # 剧本文档 Markdown 编辑器 + AI 溯源流式对话室
    │   │   └── modals/         # 角色清洗舱、提示词军火库、模型设置、全局搜索、项目档案库
    │   └── types/              # 前端 TypeScript 类型定义
```

---

## 三、 本地开发与构建

### 1. 开发模式 (Hot Reload)

```bash
# 启动前端热重载
cd frontend
bun run dev

# 启动后端 (另一个终端)
cd /home/guang/story-canvas
go run .
```

### 2. 生产环境构建

```bash
# Linux
./build.sh

# Windows
build.bat
```
构建产物将输出在 `bin/` 目录下（单文件绿色可执行程序，体积仅 ~17MB）。
