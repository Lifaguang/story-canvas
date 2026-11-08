---
name: story-canvas
description: Interact directly with the user's local Story Canvas application (/home/guang/story-canvas on http://127.0.0.1:8088). Use when the user asks to read, create, edit, connect, or lay out story nodes, documents, character settings, storyboards, or images on their Story Canvas whiteboard.
---

# Story Canvas Integration Skill

Story Canvas (`/home/guang/story-canvas`) is a local-first infinite canvas application (Go + Wails + ReactFlow + SQLite) listening on `http://127.0.0.1:8088`.
It has a built-in local loopback agent channel (`X-Local-Agent: antigravity`) and real-time SSE synchronization (`/api/canvas/events`), so any nodes, documents, edges, or images you create or update via the CLI or HTTP API appear immediately on the user's open canvas without manual refresh.

## Quick CLI Commands (`sc-agent.mjs`)

Always prefer using `/home/guang/story-canvas/scripts/sc-agent.mjs`:

### 1. Inspect Projects & Canvas Topology
Note: `--project` accepts **either the project's Chinese/English name (e.g. `--project "国风"`) or its UUID**. You do NOT need to run `projects` or `canvas` first if the user already gave you the project name!
```bash
# List all projects (most recent first)
node /home/guang/story-canvas/scripts/sc-agent.mjs projects

# Get full canvas topology (nodes + edges) for a project (by name or ID)
node /home/guang/story-canvas/scripts/sc-agent.mjs canvas [--project "<projectNameOrId>"]

# Read a document node's full markdown text
node /home/guang/story-canvas/scripts/sc-agent.mjs get-doc <nodeId> [--project "<projectNameOrId>"]

# Preview assembled upstream context XML for any node (uses Story Canvas's 4-tier context engine)
node /home/guang/story-canvas/scripts/sc-agent.mjs context <nodeId> --mode static [--project "<projectNameOrId>"]
```

### 2. Create & Update Document Nodes (`document`)
When creating nodes, you do NOT need to query `canvas` for coordinates first—`add-doc` and `batch-add-doc` automatically place new nodes neatly to the right of the rightmost cluster on the canvas and auto-highlight them in the user's viewport.
```bash
# Create a single document node
node /home/guang/story-canvas/scripts/sc-agent.mjs add-doc \
  --project "国风" \
  --title "第一场：雨夜审讯" \
  --summary "林默在旧警署审讯室试探神秘证人，发现三十年前失踪案的怀表线索。" \
  --roles "林默,神秘证人" \
  --content "# 第一场：雨夜审讯\n\n窗外暴雨如注..."

# Batch-create multiple document nodes in a single command (stacked vertically & auto-positioned)
node /home/guang/story-canvas/scripts/sc-agent.mjs batch-add-doc \
  --project "<projectNameOrId>" \
  --json '[{"title":"节点1","summary":"提要1","roles":"角色A","content":"# 正文1"},{"title":"节点2","summary":"提要2","content":"# 正文2"}]'

# Update an existing document node
node /home/guang/story-canvas/scripts/sc-agent.mjs update-doc <nodeId> \
  --project "<projectNameOrId>" \
  --title "第一场：雨夜审讯（修订版）" \
  --summary "更新后的提要。" \
  --roles "林默,神秘证人" \
  --content "更新后的完整正文..."
```

### 3. Add Images & AI Storyboard Nodes (`image` / `ai_image`)
```bash
# Upload a local image file (e.g., generated via generate_image or local file) as an image card
node /home/guang/story-canvas/scripts/sc-agent.mjs add-image \
  --project "<projectNameOrId>" \
  --file /absolute/path/to/image.png \
  --title "分镜 01：雨夜街角" \
  --from <upstreamNodeId> \
  --edge-type reference

# Create an AI Image card on the canvas (pass --auto-gen to trigger local Qwen-Image generation in the UI)
node /home/guang/story-canvas/scripts/sc-agent.mjs add-ai-image \
  --project "<projectNameOrId>" \
  --prompt "Cinematic noir detective standing under neon streetlamp in heavy rain, 35mm film" \
  --ratio 16:9 \
  --title "AI 分镜：霓虹雨夜" \
  --from <upstreamNodeId> \
  --auto-gen
```

### 4. Connect Edges & Focus View
Edge types supported by Story Canvas:
- `inherit` (核心继承 — solid gold line, passes full context downstream)
- `reference` (参考设定 — blue line)
- `conflict` (矛盾冲突 — red line)
- `weak` (弱关联 — dashed animated line)

```bash
# Link two existing nodes
node /home/guang/story-canvas/scripts/sc-agent.mjs link <sourceNodeId> <targetNodeId> --project "<projectNameOrId>" --type inherit --note "伏笔回收"

# Pan/zoom the user's open Story Canvas viewport to highlight a specific node
node /home/guang/story-canvas/scripts/sc-agent.mjs focus <nodeId> --project "<projectNameOrId>"
```

## Direct HTTP API Reference (`http://127.0.0.1:8088/api`)
If making custom HTTP requests, pass headers:
- `X-Local-Agent: antigravity` (bypasses browser JWT on `127.0.0.1` loopback and triggers SSE auto-refresh on `POST`/`PUT`/`DELETE`)
- `X-Project-ID: <projectId>`
- `X-Highlight-Node: <nodeId>` (optional: pans & highlights the node on the user's open canvas)
