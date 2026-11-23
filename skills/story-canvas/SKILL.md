---
name: story-canvas
description: Deep integration with the user's local Story Canvas 2.0 whiteboard and ComfyUI image/video rendering engine (/home/guang/story-canvas on http://127.0.0.1:8088). Use when the user asks to read, create, edit, organize, or connect story documents, character sheets, storyboards, images, videos, or audio on Story Canvas; import/inspect/preview ComfyUI API workflows; or run end-to-end AI image and AI video generation (including multi-reference video/audio track control and multi-frame AddGuide keyframe videos) directly onto the canvas.
---

# Story Canvas 2.0 × ComfyUI Integration Skill

Story Canvas (`/home/guang/story-canvas`) is a local-first infinite canvas desktop app (Go + Wails + ReactFlow + SQLite) listening on `http://127.0.0.1:8088` and tightly integrated with the user's local ComfyUI server (`http://127.0.0.1:8188`).

It provides a local loopback agent channel (`X-Local-Agent: antigravity`) with **instant SSE live sync** (`/api/canvas/events`): every document, image, video, audio file, edge, group, or ComfyUI generation result pushed via `scripts/sc-agent.mjs` renders immediately on the user's open Story Canvas desktop app.

Always use the zero-dependency CLI bridge:
`node /home/guang/story-canvas/scripts/sc-agent.mjs <command> [options]`

---

## Core Orchestration Playbook (Antigravity × Story Canvas × ComfyUI)

When asked to turn a story/idea into storyboards, keyframe art, or AI videos on Story Canvas, follow this closed-loop workflow:

1. **Discover ComfyUI Capabilities First**
   - Run `comfy-status` to verify ComfyUI is online and check available GPU/VRAM.
   - Run `comfy-workflows` to inspect exact workflow names, categories (`t2i`, `edit`, `multi`, `universal`, `video`), `has_add_guide`, and `has_ref_to_video`. Never guess workflow names or node IDs.
2. **Read or Build Story Graph (`document` nodes)**
   - Use `canvas --project "<name>" --summary` for a compact map of existing nodes, media asset paths, and edges without huge base64 payloads.
   - Use `get-doc` / `context` to inspect upstream lore, character definitions, and storyboards; use `add-doc` or `batch-add-doc` to lay out scene/shot scripts.
3. **Generate & Visually Verify Images (`gen-image`)**
   - Prefer `gen-image` over `add-ai-image --auto-gen`: `gen-image` creates the `ai_image` node, connects upstream edges, runs ComfyUI directly, streams progress, saves the result onto the canvas node (with SSE push), and returns `asset_path` on disk.
   - **Visual QA Loop**: Inspect generated images directly with `view_file` on the returned `asset_path` to verify character identity, framing, and consistency. If an image needs refinement, re-run `gen-image --node <nodeId>` with an improved prompt, locked `--seed`, or `--overrides` until satisfied.
4. **Chain into Multimodal or Multi-Frame AI Videos (`gen-video`)**
   - **Before overriding workflow node params** (e.g. video duration, Lightning LoRA toggle, steps, resolution), run `comfy-preview <workflow> --images N --videos ...` to see the exact live node IDs and valid options.
   - **Multimodal Reference Video** (e.g. `MiniMax_H3_mr`): pass `--ref-images`, `--ref-videos "vid1:both,vid2:video"` (to keep video 1's picture+sound while using only video 2's motion/color with its audio disconnected), and `--ref-audio`.
   - **Multi-Frame Keyframe Video** (e.g. `MiniMax_H3_guide` / `video_minimax_h3_multiframe_reference`): pass 2–9 ordered `--ref-images` and `--guide-seconds "1.5,3.0,4.5"`. Story Canvas automatically clones `LoadImage + Frame Index (Second) + Math Expression + MiniMaxH3AddGuide` modules and wires them cleanly into `BasicGuider`.
   - **Prompt Convention for MiniMax H3**:
     - `<Picture 1>`, `<Video 1>`, `<Audio 1>` bind to inputs connected to `MiniMaxH3ReferenceToVideo` (`ref_images` / `ref_videos` / `ref_audios`) in connection order.
     - On `AddGuide` workflows, image 1 is `<Picture 1>` (0s first frame / identity anchor), and images 2..N anchor specific timestamps on the timeline (`guide_frame_seconds`).
5. **Keep the Canvas Clean & Navigable**
   - Use `group --title "<scene>" --nodes "id1,id2,..."` to frame a shot sequence neatly.
   - Use `focus <nodeId>` when you want the user's open desktop window to pan directly to the final output.

---

## CLI Command Reference (`sc-agent.mjs`)

Note: `--project` accepts **either the project name (e.g. `--project "AI生图实验项目"`) or its UUID**. `--workflow` accepts **either the workflow name (e.g. `--workflow "MiniMax_H3_mr"`), its UUID, or `auto`**.

### 1. Projects, Canvas & Search
```bash
# List all projects
node /home/guang/story-canvas/scripts/sc-agent.mjs projects

# Create a new project
node /home/guang/story-canvas/scripts/sc-agent.mjs create-project "赛博短片项目"

# Compact canvas summary (recommended before editing/linking)
node /home/guang/story-canvas/scripts/sc-agent.mjs canvas --project "<projectNameOrId>" --summary

# Full-text search across titles, docs, and AI chats
node /home/guang/story-canvas/scripts/sc-agent.mjs search "关键词" --project "<projectNameOrId>"

# Read a document's markdown text
node /home/guang/story-canvas/scripts/sc-agent.mjs get-doc <nodeId> --project "<projectNameOrId>"

# Preview assembled 4-tier upstream context XML
node /home/guang/story-canvas/scripts/sc-agent.mjs context <nodeId> --mode static --project "<projectNameOrId>"
```

### 2. ComfyUI Status, Workflows & Dynamic Node Preview
```bash
# Check ComfyUI health, GPU, VRAM, and workflow count
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-status

# List installed workflows (sorted: t2i -> edit -> multi -> universal -> video)
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-workflows [--category video|t2i|edit|multi]

# Import a ComfyUI Export (API) JSON directly into Story Canvas (auto-maps & classifies)
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-import \
  --file /path/to/workflow_api.json \
  --name "MiniMax_H3_guide" \
  --category auto

# Inspect static workflow nodes + live /object_info options
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-inspect "MiniMax_H3_mr"

# Preview the exact dynamically expanded/pruned ComfyUI graph before generation
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-preview "MiniMax_H3_guide" \
  --images 4 \
  --guide-seconds "1.5,3.0,4.5"

node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-preview "MiniMax_H3_mr" \
  --images 2 \
  --videos "both,video" \
  --audios 1
```

### 3. End-to-End AI Image Generation (`gen-image`)
```bash
# Text-to-image (auto-selects default t2i workflow)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-image \
  --project "<projectNameOrId>" \
  --title "分镜 01：雨夜天台" \
  --prompt "Cinematic wide shot, cyberpunk rooftops in pouring rain, neon reflections, 35mm film" \
  --from <scriptDocNodeId> \
  --ratio 16:9

# Reference / multi-image edit (specify --ref-images with canvas node IDs, asset URLs, or local files)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-image \
  --project "<projectNameOrId>" \
  --workflow "image_qwen_image_2_1_image_edit" \
  --title "角色换装定妆照" \
  --ref-images "<charImgNodeId>,<outfitImgNodeId>" \
  --prompt "保持<image1>的人物面部与发型，身穿<image2>的黑色机能风外套，棚拍冷暖对比光" \
  --overrides '{"13":{"aspect_ratio":"9:16 (Portrait Widescreen)"}}'

# Re-generate in place on an existing ai_image node (e.g. after visual QA)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-image \
  --project "<projectNameOrId>" \
  --node <existingAiImageNodeId> \
  --prompt "Refined prompt..." \
  --seed 12345678
```

### 4. End-to-End AI Video Generation (`gen-video`)
```bash
# A. Multimodal Reference Video (e.g. MiniMax_H3_mr: image + 2 videos with track control + audio)
#    --ref-videos supports per-clip track suffixes: :both (default), :video (mute audio), :audio (audio only)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-video \
  --project "<projectNameOrId>" \
  --workflow "MiniMax_H3_mr" \
  --title "多参融合视频：色彩+运镜" \
  --ref-images "<charImgNodeId>" \
  --ref-videos "<colorRefVidNodeId>:both,<motionRefVidNodeId>:video" \
  --ref-audio "<bgmAudioNodeId>" \
  --prompt "保持<Picture 1>的角色身份，采用<Video 1>的冷暖色调与环境音，沿用<Video 2>的低机位环绕运镜" \
  --overrides '{"132":{"value":5},"146":{"value":true}}'

# B. Multi-Frame Keyframe Video (e.g. MiniMax_H3_guide: 2~9 ordered images + timestamps in seconds)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-video \
  --project "<projectNameOrId>" \
  --workflow "MiniMax_H3_guide" \
  --title "四关键帧连贯长镜头" \
  --ref-images "<shot1NodeId>,<shot2NodeId>,<shot3NodeId>,<shot4NodeId>" \
  --guide-seconds "1.5,3.0,4.5" \
  --prompt "Starting from <Picture 1>, smooth cinematic transition across keyframes..." \
  --overrides '{"132":{"value":5}}'

# C. Re-generate an existing ai_video node (reuses its connected upstream refs unless overridden)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-video \
  --project "<projectNameOrId>" \
  --node <existingAiVideoNodeId> \
  --prompt "Updated camera motion and pacing..."
```

### 5. Documents, Media Uploads & Canvas Organization
```bash
# Create single or batch document nodes
node /home/guang/story-canvas/scripts/sc-agent.mjs add-doc \
  --project "<projectNameOrId>" \
  --title "第一场：雨夜审讯" \
  --summary "林默在旧警署审讯室发现怀表线索。" \
  --roles "林默,神秘证人" \
  --from "<outlineNodeId>" \
  --edge-type inherit \
  --content "# 第一场：雨夜审讯\n\n窗外暴雨如注..."

node /home/guang/story-canvas/scripts/sc-agent.mjs batch-add-doc \
  --project "<projectNameOrId>" \
  --json '[{"title":"分镜01","summary":"建立镜头","content":"..."},{"title":"分镜02","summary":"特写动作","content":"..."}]'

node /home/guang/story-canvas/scripts/sc-agent.mjs update-doc <nodeId> \
  --project "<projectNameOrId>" --title "..." --summary "..." --content "..."

# Upload local image / video / audio / text (auto-detects node type; aliases: add-image, add-video, add-audio)
node /home/guang/story-canvas/scripts/sc-agent.mjs add-media \
  --project "<projectNameOrId>" \
  --file /absolute/path/to/clip.mp4 \
  --title "运镜参考片段" \
  --from "<sceneDocNodeId>"

# Connect edges (types: inherit | reference | conflict | weak), group nodes, focus viewport, delete/update node
node /home/guang/story-canvas/scripts/sc-agent.mjs link <sourceId> <targetId> --project "<projectNameOrId>" --type reference --note "角色定妆"
node /home/guang/story-canvas/scripts/sc-agent.mjs group --project "<projectNameOrId>" --title "第一幕分镜" --nodes "id1,id2,id3"
node /home/guang/story-canvas/scripts/sc-agent.mjs focus <nodeId> --project "<projectNameOrId>"
node /home/guang/story-canvas/scripts/sc-agent.mjs delete-node <nodeId> --project "<projectNameOrId>"
node /home/guang/story-canvas/scripts/sc-agent.mjs assets-gc --project "<projectNameOrId>"
```

## Direct HTTP API Reference (`http://127.0.0.1:8088/api`)
If calling HTTP APIs directly, include:
- `X-Local-Agent: antigravity` (loopback auth bypass + automatic SSE canvas refresh on `POST`/`PUT`/`DELETE`)
- `X-Project-ID: <projectId>`
- `X-Highlight-Node: <nodeId>` (optional: pans & highlights the node in the open desktop UI)
