# Smart Alliance — 开发者与架构文档

> **Local-First · High Performance · AI Native**  
> 面向小说家、故事架构师、散文与长文作者、以及创意写作者的本地优先、图谱驱动 AI 辅助创作桌面工作台。

---

## 一、 核心架构与升级亮点

本项目在**完整保留丰富创作业务逻辑与全量功能**（Markdown 三栏视图、正文选区直接分化子节点、BFS 上游语境追溯、动态提炼、世界观/角色设定提炼舱、双模窗口/侧栏、剪刀断线、快照撤销/重做、含资产画布导入导出、暗黑/纯白/暖色三主题、桌面端重启重新验证隐私锁）的前提下，完成了底层性能、**原生 ComfyUI 工作流生图引擎**、资产闭环与工程化测试的全面升级：

| 模块 | 架构与特性 | 说明与收益 |
| :--- | :--- | :--- |
| **ComfyUI 原生工作流接入** | **零额外 Python 进程 + 复用 ComfyUI 极致显存优化 (`internal/comfy`)** | 彻底移除独立 Diffusers 常驻脚本，直接对接本地或局域网 ComfyUI (`http://127.0.0.1:8188`)；天然享受 ComfyUI 的 **Smart Memory Management / Tiled VAE / FP8 / GGUF**，生成 **2K 高清大图**与 **AI 视频**再无爆显存顾虑 |
| **全量节点检查与通用匹配** | **`universal` / `video` 自动分类 + `/object_info` 实时参数透视 + `SC_*` 约定** | 针对工作流自由度与结构差异：<br>1. **单工作流通吃 0/1/多图 (`universal`) & 视频拓扑排序**：适配 `QwenImage21PromptEnhancer` 与 `MiniMaxH3ReferenceToVideo -> AddGuide` 链式关键帧工作流，自动按拓扑序排列多图并旁路空闲 `AddGuide` / `LoadImage` 槽位；<br>2. **完整 ComfyUI 节点检查器**：自动拉取 ComfyUI `/object_info` 实时下拉选项、边界与连线拓扑，支持在设置及画布卡片内直接查看并自由覆写任意节点参数 (`param_overrides`)、📌 固定字段至卡片表面；<br>3. **拓扑穿透 & `SC_*` 标题约定**：自动逆向追踪采样器至源头文本/参考图槽位，并兼容可视化绑定与 `SC_PROMPT`/`SC_IMAGE_1` 标题 |
| **多模态生图与 AI 视频** | **图片 / 视频 / 音频多模态参考 + 异步后台脱离执行 + 零显存争抢播放** | 画布新增 **本地视频 (`video`)**、**本地音频 (`audio`)** 与 **AI 生视频 (`ai_video`)** 节点；支持参考图、参考视频 (`LoadVideo`) 与参考音频 (`LoadAudio`) 串联传入工作流；支持 `async: true` 后端脱离式异步生成、SSE 实时步进同步与一键锁种 (`Seed Lock`)；桌面端自动禁用 GStreamer `nvcodec` CUDA 硬解并采用**全局单活跃 `<video>` 解码器池 + 卸载强制销毁管道**，WebKit 显存占用恒为 `0 MB`，100% 释放显卡显存给 ComfyUI |
| **生图提示词润色** | **AI 润色扩写 (`POST /api/ai/rewrite-image-prompt`)** | 支持一键调用默认 LLM 将简短小说片段扩写为高细节视觉描述，并在多图融合时自动规范 `<image1>` / `<image2>` 指代标签 |
| **划选快速配图** | **选区气泡比例控制 (`AiImageGenMenuButton`) + 同步上游引用** | 划选正文直接选择 `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3` 触发出图；`autoGen` 同步采集上游连线参考图，彻底消除首帧挂载竞态 |
| **提示词框与连接点交互** | **三重滚轮事件隔离 + 近距感应精致锚点** | 提示词框内滚轮仅垂直滚动文字；节点左右连接点默认完全隐形（含选中态），仅在鼠标靠近或拖线时浮现，且与节点边缘 0 缝隙贴合 |
| **多图剪贴板导入** | **系统剪贴板文本/图片兼容提取 (`clipboard.ts`)** | Wails 原生 Runtime + 标准 Web API 双通道安全剪贴板读写 |
| **双轨缩略图与流媒体** | **512px 缩略图 LOD + `ffmpeg` 视频首帧海报表 + 48kHz Faststart 预览流** | 图像远景加载 512px 缩略图、放大 ≥1.5x 切高清原图（`.exr` 自动生成 `_preview.png`）；视频落盘自动抽取 `_thumb.jpg` 首帧海报并异步转封装 48kHz AAC + `+faststart` `_preview.mp4`，静止态仅渲染轻量 `<img>` 缩略图，彻底消除画布平移黑闪与 WebKit 播放卡顿 |
| **媒体资产闭环** | **全量独立资产落盘 + 安全 GC + 删项目物理清理** | 无论是本地上传图片还是 ComfyUI 生成结果，均由 Go 后端直接按 SHA-256 哈希去重落盘并同步生成 512px 缩略图；删节点保留资产以支撑 `Ctrl+Z` 撤销，支持 `POST /api/assets/gc` 回收孤儿文件；删项目彻底清理 `.db*` 与 `assets/` |
| **跨项目导入导出** | **内嵌资产包导出 + `merge` / `replace` / `append` 三模式导入** | 导出自动打包引用图片资产，导入自动落盘并重写节点内 `url`/`asset_id` 至目标项目，同时兼容扁平（v2）与旧版嵌套格式 |
| **AI 检索与上下文** | **二维拓扑排序 + 快速探针 + 全文/对话检索** | 修复同深度 Y 轴排序；动态模式大小写不敏感匹配且收敛间接图片注入；本地 Provider 增加 250ms TCP 探针与 30s 冷却避免阻塞；全局搜索同时覆盖节点标题、文档正文与 AI 对话历史（按 UTF-8 rune 安全截取） |
| **路径环境无关性** | **统一基准路径探测 (`internal/paths`)** | 支持 `SC_DATA_DIR` 环境变量与可执行文件相对目录自动探测，从任意工作目录启动二进制都能正确读写同一份数据 |
| **并发与通信链路** | **SQLite WAL + 写互斥退避 + 127.0.0.1:8088 私有网络 CORS 直通** | 彻底消除 `database is locked` 与 Linux WebKitGTK 私网拦截问题 |

---

## 二、 目录结构一览

```
smart-alliance/
├── main.go                           # Wails 桌面入口 + 禁用 GStreamer CUDA 硬解 + 127.0.0.1:8088 HTTP 服务
├── app.go                            # Wails App 跨语言生命周期外壳
├── embed.go                          # Go embed 前端静态资源分发
├── wails.json                        # Wails 项目配置
├── dev.sh / build.sh                 # 开发启动与一键构建脚本 (自动探测 webkit2gtk-4.0 / 4.1)
│
├── internal/                         # 模块化 Go 后端核心
│   ├── paths/paths.go                # CWD 无关的数据目录自动探测
│   ├── models/models.go              # 数据模型定义 (Node, Edge, Doc, Conversation, Asset, ComfyWorkflow 等)
│   ├── database/db.go                # 全局库 + 项目隔离库管理器 (WAL + 写锁 + comfy_workflows 表)
│   ├── comfy/                        # ComfyUI 原生工作流解析与执行引擎
│   │   ├── parser.go                 # API JSON 校验、三层启发式字段推导、连线穿透与空闲参考图断线
│   │   ├── schema.go                 # 并发拉取并缓存 ComfyUI /object_info 节点元数据与枚举约束
│   │   ├── client.go                 # /system_stats 探活、/upload/image、WS 进度监听、/prompt 与 /view 下载
│   │   ├── presets.go                # 内置标准文生图 / 单图编辑 / 多图融合预设工作流模板
│   │   └── comfy_test.go             # 解析器、连线穿透、全能断线、/object_info 与模拟端到端单测
│   ├── storage/                      # SHA-256 去重资产分发、512px 缩略图、ffmpeg 视频首帧/预览转封装与单测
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
│       ├── comfy_handlers.go         # ComfyUI 配置、工作流解析/inspect/CRUD、异步任务进度与端到端生图落盘
│       ├── provider_settings_handlers.go # LLM Provider 管理与系统设置
│       ├── search_export_handlers.go # 全局搜索 (含对话) 与含资产导入导出
│       └── handlers_test.go          # 端到端控制器单元测试
│
├── scripts/sc-agent.mjs              # 零依赖 Node.js Agent CLI 桥接脚本 (返回 asset_path 与 view_path)
├── skills/
│   ├── smart-alliance/SKILL.md       # Smart Alliance × ComfyUI 核心编排 Skill 定义
│   └── h3-prompt/                    # MiniMax H3 结构化提示词 (h3-prompt-writing) 与 8 个风格视频生成 Skill
│
└── frontend/                         # Vite + React 18 + TypeScript + ReactFlow 11 + Zustand
    └── src/
        ├── api.ts                    # HTTP 客户端 (8088 业务 API + /api/comfy/* 工作流生图 API)
        ├── store.ts                  # Zustand 全局状态管理
        ├── types.ts                  # TypeScript 类型定义
        ├── utils/                    # imageGen (1K/2K)、comfyWorkflow、export、clipboard、position、reactFlowInstance 等工具
        └── components/
            ├── Canvas.tsx / Toolbar.tsx / SidePanel.tsx / NodeModal.tsx
            ├── ContextMenu.tsx / EdgeContextMenu.tsx / ImportDialog.tsx / SearchPanel.tsx
            ├── SettingsPanel.tsx / ComfySettingsSection.tsx / ComfyNodeInspector.tsx # 设置与完整节点检查器
            ├── AiImageGenMenuButton.tsx / ExtractModal.tsx / PromptModal.tsx / ProjectList.tsx / LoginPage.tsx
            └── nodes/
                ├── DocumentNode.tsx / ChatNode.tsx / ImageNode.tsx / VideoNode.tsx / AudioNode.tsx / GroupNode.tsx / ActionNode.tsx
                ├── CanvasVideoPlayer.tsx # 全局单活跃视频解码器池 + 静态缩略图懒挂载 + 卸载强制销毁管道
                ├── AiImageNode.tsx   # AI 生图 / AI 生视频共享卡片 (工作流选择、固定参数、完整节点检查器、锁种)
                └── ai-image/         # AiImageNode 模块化子组件与同步上下文解析
                    ├── upstream.ts
                    ├── RefImagesBar.tsx
                    └── PromptControls.tsx
```

---

## 三、 ComfyUI 工作流接入与多模态生图指南

Smart Alliance 通过 Go 后端直接驱动 **ComfyUI**（默认地址 `http://127.0.0.1:8188`），支持任意自定义工作流（Flux、Qwen-Image、SDXL、SD3.5、ControlNet、IPAdapter 等）。

### 1. 如何导出 ComfyUI API 格式 JSON
1. 在 ComfyUI 网页端点击右上角设置齿轮 ⚙️，勾选 **「Enable Dev mode Options（启用开发模式选项）」**；
2. 点击菜单中的 **「Save (API Format)」** 或 **「Workflow -> Export (API)」** 导出 `.json` 文件；
3. 打开 Smart Alliance 右上角 **「⚙️ 设置」** → **「ComfyUI 生图与工作流引擎」** → 点击 **「导入 API JSON」**。

> 若不慎导入了普通 UI 格式的 JSON（含 `nodes`/`links` 数组），系统会自动拦截并给出清晰的导出指引。

### 2. 全能工作流与完整节点映射体系（自由且免繁琐匹配）
* **`universal` 全能通用模式（单工作流自适应 0 / 1 / 多图）**  
  针对 `QwenImage21PromptEnhancer` + `QwenImage21TextEncodeList` 等自带多图可选端口与 `Auto (by images)` 模式的工作流，导入时自动识别为 **「全能通用 (`universal`)」** 或可手动勾选 **「空闲 LoadImage 自动断线退化」**。在画布运行无图（T2I）、单图或少图任务时，后端会自动剥离多余的空闲 `LoadImage` 及其前处理节点并断开对应连线，**一套模板即可通吃全部生图场景**，无需拆成 3 份维护。
* **完整 ComfyUI 节点检查器（含实时 `/object_info` 元数据）**  
  在 **设置 → 工作流编辑** 或 **画布生图卡片 →「节点参数」** 中，系统会自动拉取本机 ComfyUI `/object_info/{class_type}` 接口，展示工作流内 **全部节点的上下游连线、真实下拉选项（采样器/调度器/Task/比例等）与数值边界**：
  * 可直接在设置里修改工作流默认值、一键快速指定 `词` / `+图槽` / `设为输出`，也可点击任意字段右侧的 **📌 图标** 将其固定到画布生图卡片表面；
  * 可在单张画布卡片中通过 `节点参数` 弹窗临时覆写任意节点参数（`param_overrides`）而不影响全局模板。
* **多跳连线穿透 & `SC_*` 标题约定**  
  导入 API JSON 时自动逆向穿透 `ReleaseTextEncoder`、`ShowText`、`PromptEnhancer`、`PrimitiveString` 等中间节点直达源头文本、宽高、`Aspect Ratio`、`Target Megapixels`、`PromptEnhancerLoadImage` 与 `SaveImage` / `H3SaveImage` / `PreviewImage`。在 ComfyUI 中将节点右键改名为 `SC_PROMPT`、`SC_NEG_PROMPT`、`SC_SIZE`、`SC_SAMPLER`、`SC_SEED`、`SC_IMAGE_1..N`、`SC_OUTPUT` 时同样享最高优先级自动绑定。

### 3. 画布多模态图像创作能力
1. **自动匹配与手动指定工作流**：按「精确分类自定义默认 → `全能通用 (universal)` 自定义默认 → 内置预设」顺序智能选型（无图 / 1 张编辑 / ≥2 张多图融合），也可在节点下拉框手动指定任意工作流。
2. **自适应尺寸与动态比例**：若工作流使用 `Aspect Ratio` + `Target Megapixels`，节点会自动提供 **「🤖 自动比例 (模型决定)」** 与 `1K (~1.0MP)` / `2K (~2.3MP)` 档位；若工作流无任何外部尺寸字段，节点自动显示 **「📐 宽高尺寸由工作流内置控制」**；生成后画布节点严格按返回原图真实比例自适应尺寸。
3. **采样步数 (`Steps`)、`CFG`、反向词与任意节点覆写 (`节点参数`)**：节点直接展示工作流内置默认 `Steps`、`CFG` 与固定展示的 `📌 exposed_params`；点击 **「节点参数」** 可查看并覆写当前工作流任意节点的任意超参。
4. **锁种微调 (`Seed Lock`) 与随机抽卡**：生成满意构图后，点击节点上的 **「🎲 随机 / 🔒 锁种」** 按钮即可锁定当前 `seed_used` 微调提示词或节点参数。

### 4. AI 视频多参融合与多帧关键帧引导
1. **多参融合工作流（如 `MiniMax_H3_mr`）**：支持同时连入最多 9 张参考图、3 段参考视频与 3 段独立音频（总计 ≤12 槽）；后端按实际连线数量动态扩缩容 `LoadImage` / `LoadVideo`（配对 `GetVideoComponents`） / `LoadAudio`，0 输入自动断开；每段参考视频支持独立切换 **画面** 与 **原声** 轨道（`:both` / `:video` / `:audio`）。
2. **多帧关键帧引导（如 `MiniMax_H3_guide`）**：支持 2~N 张有序图片，第 1 张进 `ref_images`（0 秒首帧与身份锁定 `<Picture 1>`），第 2~N 张动态克隆并串联 `LoadImage + Frame Index (Second) + Math Expression + MiniMaxH3AddGuide`；每张图可在卡片内独立设置 `⏱ 关键帧时间点 (秒)`，`节点参数` 面板通过 `/api/comfy/preview-nodes` 实时同步扩缩容后的完整节点图。

---

## 四、 本地开发、构建与测试

### 1. 启动开发环境
```bash
cd /home/guang/smart-alliance

# 启动 Wails 桌面开发模式 (确保本机或局域网 ComfyUI 已在 8188 端口运行)
./dev.sh
```

### 2. 仅调试后端 API（无桌面窗口）
```bash
go run -tags desktop .
```

### 3. 一键编译与桌面端打包
```bash
# 方式 A：构建前端 + Go 二进制 (输出 bin/smart-alliance)
./build.sh

# 方式 B：Wails 原生桌面打包 (输出 build/bin/Smart Alliance)
wails build
```

> 可通过 `SC_DATA_DIR` 环境变量显式指定数据目录路径；未指定时程序会自动探测仓库根目录或可执行文件同级目录，摆脱工作目录（CWD）限制。

### 4. 运行自动化测试
```bash
# Go 后端全量单测 (ComfyUI 拓扑穿透与模拟生图 / 上下文排序 / 资产落盘与缩略图 / 导入导出 / GC / 搜索)
go test -v -count=1 ./...

# 前端 TypeScript 类型检查与生产构建
cd frontend && bun run build
```

---

## 五、 AI Agent (Antigravity) × ComfyUI 本地深度联动与部署

Smart Alliance 内置了面向本地 AI 助手的环回直连通道（`127.0.0.1` + `X-Local-Agent: antigravity`）与 SSE 实时画布同步机制，通过 [`scripts/sc-agent.mjs`](../scripts/sc-agent.mjs) 可直接打通 **Antigravity → Smart Alliance → ComfyUI** 完整创作闭环（剧本分镜 → 资产出图 → 视觉质检迭代 → 多参/多帧 AI 生视频 → 实时落盘推送画布）。

### 1. AI 协作工作流分工与防误用规范（两层约定）

在日常使用 Antigravity 联动 ComfyUI 出图/出视频时，采用 **「默认资产先行管线 + 例外显式指定」** 两层约定，防止模型误选工作流、写错参考标签或盲目批量跑图浪费显存：

#### 第一层：固定默认工作流分工（常规任务默认遵守，无需每次重复说明）

整体遵循 **资产先行 → 多参主力出片 → 关键帧精准兜底** 的主流工业流程：

| 制作阶段 / 镜头类型 | 默认主用工作流（及备选） | 适用场景与核心要点 |
| :--- | :--- | :--- |
| **1. 角色 / 场景 / 道具从零生图** | **主用 `image_qwen_image_2_1_t2i`**<br>备选：`minimax_h3_image_t2i` | 先做出角色定妆照/三视图、核心场景参考图与关键道具图，作为全片复用资产 |
| **2. 改图 / 换装 / 角色进场景合成** | **主用 `image_qwen_image_2_1_image_edit`**<br>备选：`image_minimax_h3_image_edit` | 用于局部精修、服装道具替换，或为高要求核心镜头先合成精准的关键帧定妆图 |
| **3. 常规分镜视频（约 80% 镜头，默认主力）** | **默认 `MiniMax_H3_mr`**（多参视频） | 传入角色图 + 场景图（+ 可选参考运镜视频/音频），解耦身份与表演，适合对话、走位、日常表演与批量分镜 |
| **4. 强控构图 / 首尾帧 / 镜头续写（约 20% 镜头）** | **`MiniMax_H3_guide`**（多帧引导） | 仅在需要精确首尾帧过渡、指定时间点命中画面、或将前段视频末尾帧接入 `frame_idx=0` 续写时使用 |
| **5. 纯脑补无参考空镜** | **`video_minimax_h3_t2v`**（纯文生视频） | 仅在没有任何角色/场景/参考图资产时使用 |

#### 第二层：派活例外点名 + 批量生成前确认

1. **只说例外**：常规任务自动按第一层执行；需要切换模型（如指定换用 H3 Image 生图/改图）、强控时间点（如指定 `MiniMax_H3_guide` 卡 `1.5s / 3.0s / 4.5s`）、锁种微调或调整参数（时长、分辨率、加速 LoRA 开关）时，在对话中一句话点名即可。
2. **批量出图 / 出视频前先确认清单**：在真正触发 ComfyUI 批量渲染前，Agent 应先输出精简执行计划，待用户确认后再开跑：
   * 选用的**工作流名称**（显式指定 `--workflow`，并先通过 `comfy-workflows` / `comfy-preview` 核验）
   * 接入的**参考资产与顺序**（明确每张图对应的 `<Picture N>` / `<imageN>`、参考视频轨 `:both` / `:video` / `:audio`、关键帧秒数）
   * 核心 **Prompt 与参数覆写**（分辨率/比例、视频时长、是否开启加速等）

#### 配套避坑与提效补充

* **标签严格对齐 & H3 结构化提示词联动**：
  * Qwen Edit 系列按工作流规范使用 `<image1>` / `<image2>`；
  * MiniMax H3 系列按接入 `MiniMaxH3ReferenceToVideo` 的先后顺序使用 `<Picture 1>`、`<Video 1>`、`<Audio 1>`；
  * 在 `MiniMax_H3_guide` 中，仅第 1 张图接入 `ref_images`（绑定 `<Picture 1>`），第 2~N 张图仅作为 `AddGuide` 时间线锚点，**不要在 Prompt 中错误引用未接入 `ref_images` 的 `<Picture 2>`**；
  * 编写 MiniMax H3 视频提示词时，自动联动 [`skills/h3-prompt/h3-prompt-writing/SKILL.md`](../skills/h3-prompt/h3-prompt-writing/SKILL.md)（多参 `MiniMax_H3_mr` 采用 `ref-en.txt` 六段式结构，`MiniMax_H3_guide` / `video_minimax_h3_t2v` 采用 `base-en.txt` 三段式结构）；高动态动作戏优先拆为 **5 秒/段（单段仅 1～2 个镜头）** 并留足冲刺与过肩镜头（OTS）空间纵深。
* **先质检、先单测，且严禁 `.mp4` 原视频塞入主对话上下文**：
  * **图片质检**：Agent 应读取 `sc-agent.mjs` 返回的 **`view_path`**（自动将不可读的 `.exr` 映射为 `*_preview.png` / `*_thumb.jpg`）核验五官、画风与服装一致性，确认达标后再连入视频工作流；
  * **视频质检（防多模态上下文膨胀卡顿）**：**严禁在主对话直接对 `.mp4` 调用 `view_file`**（每段视频会给后续每轮推理叠加数 MB 多模态负担）；应通过 `ffmpeg` 抽取单张轻量九宫格/五连帧 `.jpg` 接触表（~100 KB）或委派一次性子 Agent 核验画面。
* **原地重抽优先，避免画布堆积废卡**：
  * 抽卡不满意微调 Prompt/种子时，默认使用 `--node <nodeId>` 在原节点原地覆盖重跑；仅当需要保留原版做版本对比时才新建节点。
* **全局视觉规范卡与资产分区**：
  * 新项目开工前建议先在画布建一张「全局视觉规范」文档卡（锁定画幅 `16:9` / `9:16`、画风基调、默认视频时长与加速开关），并将节点按「角色资产」「场景与道具」「剧本分镜」「视频成片」分 Group、统一标题前缀（如 `角色-主角-定妆`、`场景-雨夜巷口`、`S01-推镜对话`），便于 Agent 通过 `canvas --summary` 精准连线不出错。
* **多角色身高标定、光影同调与母版空镜一致性门禁**：
  * 凡涉及**多角色同框、三视图替换或同场景多机位衍生**，先锁定一张母版空镜（`场景00`）并通过 `image_edit` 同源衍生其他视角、严控植物与建筑风格统一，且采用「先占位锁比例与光影 → 再替换人物特征」两步法；
  * 同时自动联动 [`skills/smart-alliance-consistency-prep/SKILL.md`](../skills/smart-alliance-consistency-prep/SKILL.md)，通过 `uv run ./skills/smart-alliance-consistency-prep/scripts/asset_prep.py` 完成空白底身高像素标定（`inspect-sheets` / `calibrate-height`）、参考图与目标场景色温/明暗同调（`match-lighting`）以及按景别单视角裁切（`crop-views`: `thirds` / `upper` / `distant`），彻底避免“人物发亮贴片、比例倒挂、侧背/近远景走形”。

### 2. 常用 CLI 命令速查
```bash
# 查看 ComfyUI 状态、GPU/显存 与 已安装工作流
node ./scripts/sc-agent.mjs comfy-status
node ./scripts/sc-agent.mjs comfy-workflows

# 直接从磁盘导入 ComfyUI Export (API) 工作流（自动识别分类与节点映射）
node ./scripts/sc-agent.mjs comfy-import --file /path/to/MiniMax_H3_guide.json --name "MiniMax_H3_guide"

# 预览动态扩缩容后的 ComfyUI 节点图（查看 auto_guide_* / auto_vid_* 等真实节点 ID 与参数选项）
node ./scripts/sc-agent.mjs comfy-preview "MiniMax_H3_guide" --images 4 --guide-seconds "1.5,3.0,4.5"

# 精简查看项目画布拓扑（附带本地资产 asset_path 与可直接查看的 view_path）
node ./scripts/sc-agent.mjs canvas --project "AI生图实验项目" --summary

# 统一上传本地图片 / 视频 / 音频 / 文档并自动建卡连线
node ./scripts/sc-agent.mjs add-media --project "AI生图实验项目" --file /path/to/clip.mp4 --title "运镜参考"

# 端到端 AI 生图（自动创建节点、连线、调用 ComfyUI、流式输出步进、落盘推送画布并返回 view_path）
node ./scripts/sc-agent.mjs gen-image \
  --project "AI生图实验项目" \
  --workflow "image_qwen_image_2_1_image_edit" \
  --title "角色定妆分镜" \
  --ref-images "<charImgNodeId>,<sceneImgNodeId>" \
  --prompt "保持<image1>角色外貌，置于<image2>赛博雨夜街景中"

# 端到端 AI 生视频 —— 模式 A：多参融合（支持 :both / :video / :audio 音视频轨独立开关）
node ./scripts/sc-agent.mjs gen-video \
  --project "AI生图实验项目" \
  --workflow "MiniMax_H3_mr" \
  --title "多参视频：色彩+运镜" \
  --ref-images "<charImgNodeId>" \
  --ref-videos "<vid1NodeId>:both,<vid2NodeId>:video" \
  --ref-audio "<bgmNodeId>" \
  --prompt "保持<Picture 1>身份，采用<Video 1>色彩与环境音，参考<Video 2>运镜" \
  --overrides '{"132":{"value":5},"146":{"value":true}}'

# 端到端 AI 生视频 —— 模式 B：多帧关键帧（自动克隆 AddGuide 模块并注入每张图的秒数）
node ./scripts/sc-agent.mjs gen-video \
  --project "AI生图实验项目" \
  --workflow "MiniMax_H3_guide" \
  --title "四关键帧连贯镜头" \
  --ref-images "<shot1Id>,<shot2Id>,<shot3Id>,<shot4Id>" \
  --guide-seconds "1.5,3.0,4.5" \
  --prompt "Starting from <Picture 1>, smooth cinematic cuts across keyframes..." \
  --overrides '{"132":{"value":5}}'
```

### 3. 迁移到其他电脑部署
1. **克隆仓库与迁移数据**：克隆本仓库，若需保留历史画布与媒体资产，拷贝 `./data/` 目录即可；也可在客户端使用「导出整板」导出包含资产的 JSON 包，再在新环境「导入整板」（Linux 源码环境部署步骤详见 [`USER_SETUP.md`](../USER_SETUP.md)）。
2. **一键挂载全部 Skill 技能文件**（含 `smart-alliance`、`smart-alliance-consistency-prep` 与 `h3-prompt` 下全部 9 个子技能；`asset_prep.py` 依赖 [`uv`](https://docs.astral.sh/uv/)）：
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
   > 如需在新工作区长对话中进一步防止遗忘，可将一致性门禁规则写入工作区 `.agents/rules/story-canvas-consistency.md`（`trigger: always_on`）或全局 `~/.gemini/config/rules/story-canvas-consistency.md`（`trigger: model_decision`）。

---

## 六、 画布快捷键

节点创建快捷键与画布右键菜单的六个按钮共用同一套动作，未复制创建逻辑：`Canvas.tsx` 只派发事件，`ContextMenu.tsx` 复用同一套 `createNode` / `uploadSingleFile`。

| 快捷键 | 动作 | 行为 |
| :--- | :--- | :--- |
| `Q` | AI 图片 | 在鼠标位置创建 `ai_image` 节点（不自动打开面板） |
| `W` | AI 视频 | 在鼠标位置创建 `ai_video` 节点 |
| `E` | 上传文件 | 打开统一上传入口，自动识别文档/图片/视频/音频并创建节点 |
| `A` | 新建文档 | 创建 `document`，后端自动创建 Doc |
| `S` | 新建对话 | 创建 `chat`，后端自动创建 Conversation |
| `D` | 新建分组 | 创建空 `group`，自动分配分组色 |

其他画布快捷键：

| 快捷键 | 动作 |
| :--- | :--- |
| `Delete` / `Backspace` | 删除选中节点或连线 |
| `Ctrl/Cmd + C` / `V` | 复制 / 粘贴节点 |
| `Ctrl/Cmd + Z` | 撤销 |
| `Ctrl/Cmd + K` | 全局搜索 |
| `Space`（按住） | 临时平移画布 |
| `Esc` | 关闭菜单 / 面板 / 预览 |

触发规则：

- 仅在画布上下文生效；输入框、文档正文、弹窗、右键菜单、视频播放器、ReactFlow 控件内不响应。
- 不带 `Ctrl/Meta/Alt/Shift`；忽略输入法组合态（`isComposing`）和长按 repeat。
- 使用 `event.code`（`KeyQ` / `KeyW` / …）匹配，避免键盘布局与输入法差异。
- 节点落点为最后一次鼠标位置，无鼠标位置时使用窗口中心；`E` 在打开文件选择器前捕获位置。
- 空白处新建非分组节点默认以鼠标为中心放置，若会覆盖相邻节点或落点在已有节点上则垂直向下 / 水平向右顺延避让；分组内部屏蔽快捷键新建分组（`D`），避免组套组。
- 框选（框选模式左键 / 平移模式 `Shift + 左键`，右键在两种模式下均仅弹出菜单）：普通节点相交即选中，**分组节点仅在被框选区域完全框住时才选中**。
- **上传与分类素材包导出**：上传支持文档（`.txt/.md/.json/.csv`）、图片（含 `.exr` 自动探测宽高并生成 sRGB PNG 预览）、视频与音频；顶部「导出分类素材包」以及框选 / 分组右键「导出选中」可将文件直接按 `01_文档/`、`02_图片/`、`03_视频/`、`04_音频/` 与轻量 `<项目名>.json`（不含 Base64）流式导出到自选目录。

## 七、 平台差异与已知坑位

> 以下均为本项目实际踩过并在 WebKitGTK 2.52.x / ReactFlow 11 上验证过的行为，改动相关代码前先读。

### 1. ReactFlow 视口 API与状态更新

- 当前 React 18 + zustand 4.5 + reactflow 11 组合下，`useReactFlow()` 返回的视口方法可能是 `viewportInitialized=false` 的 noop：
  - `fitView()` 恒返回 `false`
  - `setViewport()` 不生效
  - `getViewport()` 恒为 `{x:0,y:0,zoom:1}`
  - `screenToFlowPosition()` 原样返回屏幕坐标
- 画布内统一使用 `<ReactFlow onInit>` 拿到的真实实例（`Canvas.tsx` 的 `rfInstanceRef`）。
- 画布外组件（右键菜单等）通过 `frontend/src/utils/reactFlowInstance.ts` 的 `setReactFlowInstance` / `toFlowPosition` 共享同一实例。
- 项目视口按 `sc-viewport:<projectId>` 存储，并通过 `<ReactFlow defaultViewport>` 在首帧应用；不要挂载后再 `setViewport`，否则会先按默认视口画一帧再跳，出现闪动。
- 受控模式下连续同步调用两次 `useReactFlow().setNodes(updater)` 时，第二次会读到尚未刷新的旧 `store` 快照从而覆盖前一次修改；组内插入节点并同步撑大组框等复合操作必须合并为单次 `setNodes`（见 `ContextMenu.tsx` 的 `insertNodeWithGroupExpansion`）。

### 2. WebKitGTK 视频播放

- **不要使用原生 `<video loop>`**：当前 WebKitGTK 对这类 MP4 开启 `loop` 后会在 0 秒处无限 `seeking → playing → seeked`。
- 循环改用结尾前预 seek：`startPreEndLoop()` 在 `duration - clamp(8%, 0.12s, 0.35s)` 处把 `currentTime` 设回 0，全程不调用 `play()`，避免带音轨视频被自动播放策略以 `NotAllowedError` 拒绝。
- **不要对 `<video>` 执行 `canvas.drawImage()` 抓封面**：WebKitGTK 2.52.x 会直接令 WebProcess 崩溃（播放中/暂停都会）。封面统一走后端 `?type=thumb` 缩略图。
- 音视频流响应必须显式 `Cache-Control: no-store, no-transform`，避免 SoupCache 缓存 Range 分片导致二次播放截断或卡死。
- 放大预览不要写死宽高（如 768×1344），使用 `width/height: auto` + `max-width/max-height` 跟随视频真实比例。
- 画布同时只保留一个活跃 `<video>` 解码管道；切换/关闭时调用 `releaseVideoElement`。

### 3. 大跨度画布

- 老项目节点坐标跨度可能达到 12000×19000，`minZoom` 保持 `0.02`；否则 `fitView` 会被最小缩放截断，部分节点仍落在视窗外。

### 4. Wails 桌面端文件对话框、导出与开发期监听

- **文件选择器过滤**：Linux WebKitGTK 在 `<input type="file" accept="...">` 混用 `image/*` 等通配符与 `.md`/`.txt` 扩展名时会隐藏文档；桌面端上传统一走 `app.go` 的 `SelectUploadFiles()`（`runtime.OpenMultipleFilesDialog` 通配符过滤），纯浏览器访问自动降级回 `<input>`。
- **JSON / 大项目导出**：Wails WebKitGTK 默认不处理 `<a download href="blob:...">` 下载；桌面端单文件 JSON 导出走 `SaveTextFile` / `ExportProjectToFile`（先弹窗再由 Go 直接流式写入磁盘，避免大资产 Base64 经过 JS 编解码与 IPC 拷贝）。
- **开发期 `wails dev` 闪屏**：`wails dev` 默认监听仓库目录文件变化，首次上传新素材在 `data/` 下新建文件会触发桌面端重载闪屏（打包版无此问题）；`dev.sh` 已使用 `wails dev -noreload` 禁用资源重载（仍保留 Go 自动重编与 Vite HMR）。
