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

## Workflow Selection & Collaboration Rules (Mandatory)

Follow this **two-tier workflow governance** on every task to avoid picking the wrong ComfyUI workflow, misaligning reference tags, or wasting GPU time:

### Tier 1 — Fixed Default Workflow Matrix (Asset-First Pipeline)
Always build reusable character/scene/prop reference assets first, then generate storyboard videos. Unless the user explicitly asks for another workflow, **always pass `--workflow` explicitly** using these defaults:

| Stage / Task Type | Default Primary Workflow | Fallback / Exception | Notes |
| :--- | :--- | :--- | :--- |
| **1. Character / Scene / Prop T2I** | `image_qwen_image_2_1_t2i-cc` | `minimax_h3_image_t2i` | Build reusable character sheets, scenes, and props first. *(Note: `minimax_h3_image_t2i` injects prompts via `{input text}` placeholder substitution, so `prompt_ref: null` in `comfy-workflows` is normal.)* |
| **2. Image Edit / Outfit Swap / Multi-Ref Compositing** | `image_qwen_image_2_1_image_edit` | `image_minimax_h3_image_edit` | Local edits, outfit/prop swaps, or pre-compositing hero keyframes. Use `<image1>` / `<image2>` tags for Qwen Edit. |
| **3. Standard Storyboard Video (~80% of shots, Default)** | `MiniMax_H3_mr` | — | **Default video workflow.** Multimodal reference video (character + scene + optional prop/motion video/audio) using `<Picture N>`, `<Video N>`, `<Audio N>`. |
| **4. Precision Keyframe / Start-End / Continuation (~20%)** | `MiniMax_H3_guide` | — | Use **only** when exact timestamp anchoring, first-to-last frame transitions, or video continuation (`frame_idx=0`) is required. |
| **5. Pure Reference-Free T2V** | `video_minimax_h3_t2v` | — | Use **only** when no character/scene/prop visual references are involved. |

### Tier 2 — Explicit Exceptions & Mandatory Pre-Batch Confirmation
1. **Follow explicit user overrides**: Switch to fallback workflows (e.g. H3 Image), `MiniMax_H3_guide` timestamps, seed locks, or custom overrides whenever the user specifies them.
2. **Confirm before batch generation**: Before triggering batch ComfyUI image or video renders, present a short execution checklist and wait for user approval:
   - Exact **workflow name** (verified via `comfy-workflows` / `comfy-preview`).
   - Ordered **reference assets & tag mapping** (`<image1>/<image2>` or `<Picture 1>/<Video 1>/<Audio 1>`, video track modes `:both`/`:video`/`:audio`, and `guide-seconds` if using `MiniMax_H3_guide`).
   - Core **prompts & key `--overrides`** (aspect ratio/resolution, duration, acceleration LoRA toggle, etc.).

### Guardrails & Canvas Hygiene
- **Strict Prompt-Tag Alignment & H3 Structured Prompting**:
  - Qwen Edit uses `<image1>` / `<image2>`.
  - MiniMax H3 uses `<Picture 1>`, `<Video 1>`, `<Audio 1>` strictly in the connection order wired into `MiniMaxH3ReferenceToVideo`.
  - On `MiniMax_H3_guide`, only image 1 enters `ref_images` (`<Picture 1>`); images 2..N are `AddGuide` timeline anchors only — **never reference unattached `<Picture 2>`** in the prompt unless additional `ref_images` slots are wired.
  - When writing MiniMax H3 video prompts (`MiniMax_H3_mr`, `MiniMax_H3_guide`, `video_minimax_h3_t2v`), consult the **`h3-prompt-writing`** skill (`/home/guang/story-canvas/skills/h3-prompt/h3-prompt-writing/SKILL.md`): use `references/ref-en.txt` (`subject_definitions` / `summary` / `retention_analysis` / `detailed_description` / `overall_soundscape` / `non_diegetic_music`) for full-reference `MiniMax_H3_mr`, and `references/base-en.txt` (`integrated_multimodal_description` / `overall_soundscape` / `non_diegetic_music`) for `video_minimax_h3_t2v` / `MiniMax_H3_guide` (respecting the `MiniMax_H3_guide` single-`<Picture 1>` tag guardrail above). For genre-specific video projects (3D shorts, brand promos, product ads, MV subtitles, co-op game intros, hand-drawn live action, paper collage, papercraft stop-motion), consult the corresponding style skill under `/home/guang/story-canvas/skills/h3-prompt/`.
- **Visual QA & Pilot Shot First (Never Bloating Context with Heavy Media)**:
  - **Images (Anti-Latency Rule)**: **NEVER call `view_file` on raw `.exr` `asset_path` or multi-MB `*_preview.png` / original `.png` files in the main conversation** — accumulating multi-MB PNGs in context inflates every subsequent LLM call to 60–110+ seconds. `sc-agent.mjs` automatically returns a cached **≤960px JPEG** (~30–250 KB) in **`view_path`**. For routine or iterative QA, **delegate `view_file` on `view_path` to a one-off `invoke_subagent`** so only the concise text verdict enters the main conversation (zero image history buildup); only call `view_file` on `view_path` directly when a quick single-shot glance in the main thread is truly needed.
  - **Videos (Anti-Latency Rule)**: **NEVER call `view_file` directly on `.mp4` / `.webm` / `.mov` video files in the main conversation** — each 10s video adds 3–6 MB of multimodal video tokens that must be re-uploaded and re-encoded on every subsequent turn, causing 2–3+ minute delays per tool call. Instead, inspect videos by either: (a) extracting a single lightweight 4-frame or 6-frame JPEG contact sheet via `ffmpeg` (`-vf "fps=1,scale=360:-1,tile=3x2" -frames:v 1 -q:v 4 /tmp/qa_grid.jpg`, ~100 KB) and viewing that `.jpg` (prefer via a subagent for multi-round checks), or (b) delegating `.mp4` visual inspection to a one-off `invoke_subagent` that returns a concise text summary.
  - Before batch video rendering, prefer a single short/fast pilot clip to confirm identity and pacing.
- **Two-Step Keyframe Compositing & Multi-Shot Scene Consistency**:
  - For simple close-ups or plain backgrounds, one-step `gen-image` is fine.
  - For shots with **complex spatial perspective, strict character-to-architecture scale, or stylized ambient lighting** (e.g., stages, interiors, wide full-body shots), **do not composite a flat character 3-view sheet directly onto an empty background in one shot** (which frequently produces oversized characters or harsh, mismatched lighting). Use a two-step workflow instead:
    1. **Lock Layout, Scale & Lighting First**: Generate a storyboard frame containing a **roughly matching placeholder character** (via `t2i` for standalone shots, or via `image_edit` over a locked empty scene) to nail camera framing, character-to-building proportions, pose, shadows, and art style.
    2. **In-Place Character Swap**: Run `image_qwen_image_2_1_image_edit` with `<image1>` = the approved placeholder layout frame (anchoring scale, pose, and lighting) and `<image2>` = the character 3-view sheet (supplying identity, hair/accessories, and outfit), explicitly instructing the model to preserve `<image1>`'s proportions, lighting, and 2D/3D rendering style.
  - **Multi-Shot Scene Consistency**: When multiple shots share the **same environment/architecture**, first generate and lock a canonical **empty scene image** (`场景-*`), then paint the placeholder character onto that anchored scene in step 1 before running the step 2 character swap.
  - **Mandatory Consistency Gate (`story-canvas-consistency-prep`)**: Whenever a project involves **multiple characters, 3-view character sheet swaps, or multi-angle scene derivation**, read and follow **`story-canvas-consistency-prep`** (`/home/guang/story-canvas/skills/story-canvas-consistency-prep/SKILL.md`) first and run `scripts/asset_prep.py` (`inspect-sheets`, `calibrate-height`, `match-lighting`, `crop-views`) before step-2 character swaps or multi-character `gen-video` calls.
- **In-Place Retry by Default**: When refining an unsatisfactory image/video, regenerate in place via `--node <nodeId>` rather than spawning duplicate clutter nodes, unless the user requests side-by-side comparisons.
- **Global Style Card & Canvas Grouping**: For new projects, maintain a `全局视觉规范` document node (aspect ratio `16:9`/`9:16`, art style, default video duration, acceleration setting), group nodes cleanly (`角色资产`, `场景与道具`, `剧本分镜`, `视频成片`), and use clear title prefixes (e.g. `角色-林默-定妆`, `场景-雨夜巷口`, `S01-推镜对话`).

---

## Core Orchestration Playbook (Antigravity × Story Canvas × ComfyUI)

When asked to turn a story/idea into storyboards, keyframe art, or AI videos on Story Canvas, follow this closed-loop workflow:

1. **Discover ComfyUI Capabilities First**
   - Run `comfy-status` to verify ComfyUI is online and check available GPU/VRAM.
   - Run `comfy-workflows` to inspect exact workflow names, categories (`t2i`, `edit`, `multi`, `universal`, `video`), `has_add_guide`, and `has_ref_to_video`. Never guess workflow names or node IDs.
2. **Read or Build Story Graph (`document` nodes)**
   - Use `canvas --project "<name>" --summary` for a compact map of existing nodes, media asset paths, and edges without huge base64 payloads.
   - Use `get-doc` / `context` to inspect upstream lore, character definitions, and storyboards; use `add-doc` or `batch-add-doc` to lay out the `全局视觉规范` card and scene/shot scripts.
3. **Generate & Visually Verify Assets (`gen-image`)**
   - Default to `--workflow "image_qwen_image_2_1_t2i-cc"` (T2I) and `--workflow "image_qwen_image_2_1_image_edit"` (Edit/Compositing) unless the user specifies H3 Image.
   - Prefer `gen-image` over `add-ai-image --auto-gen`: `gen-image` creates the `ai_image` node, connects upstream edges, runs ComfyUI directly, streams progress, saves the result onto the canvas node (with SSE push), and returns `asset_path` on disk.
   - **Visual QA Loop**: Inspect generated images using the returned **`view_path`** (which `sc-agent.mjs` automatically converts to a cached **≤960px JPEG** under `/tmp/sc-qa/`, ~30–250 KB — **never `view_file` raw `.exr` `asset_path` or multi-MB `*_preview.png` / `.png` files**). Prefer delegating `view_file` on `view_path` to a disposable `invoke_subagent` (returning only text conclusions) so the main conversation accumulates zero image history across iterations. For generated videos, **never `view_file` the `.mp4` in the main thread** — use a lightweight `ffmpeg` tile contact-sheet `.jpg` or a disposable `invoke_subagent`. If an asset needs refinement, re-run `gen-image` / `gen-video --node <nodeId>` in place with an improved prompt, locked `--seed`, or `--overrides` until satisfied.
4. **Chain into Multimodal or Multi-Frame AI Videos (`gen-video`)**
   - **Before overriding workflow node params** (e.g. video duration, Lightning LoRA toggle, steps, resolution), run `comfy-preview <workflow> --images N --videos ...` to see the exact live node IDs and valid options.
   - **H3 Structured Video Prompts**: Format video prompts following **`h3-prompt-writing`** (`/home/guang/story-canvas/skills/h3-prompt/h3-prompt-writing/SKILL.md`), specifying shot cuts (`[Shot 1]`, `[Shot 2] At 00:03.500...`), camera motion (`Push In / Pull Out / Pan / Tracking...` + amplitude + speed), dialogue (`<d>...</d>`), `overall_soundscape`, and `non_diegetic_music`.
   - **Default Multimodal Reference Video** (`MiniMax_H3_mr`): pass `--workflow "MiniMax_H3_mr"`, `--ref-images`, optional `--ref-videos "vid1:both,vid2:video"` (to keep video 1's picture+sound while using only video 2's motion/color with its audio disconnected), and `--ref-audio`.
   - **Multi-Frame Keyframe Video** (`MiniMax_H3_guide`, only when precision keyframes/start-end/continuation are needed): pass 2–9 ordered `--ref-images` and `--guide-seconds "1.5,3.0,4.5"`. Story Canvas automatically clones `LoadImage + Frame Index (Second) + Math Expression + MiniMaxH3AddGuide` modules and wires them cleanly into `BasicGuider`.
   - **Zero-Token Async Waiting**: `gen-image` and `gen-video` submit `async: true` with `node_id` to Story Canvas's Go backend, which detaches ComfyUI execution from HTTP request cancellation, streams live step progress via SSE to the desktop card, automatically saves assets and updates `canvas_nodes` on completion even if clients disconnect, and lets `sc-agent.mjs` poll `/api/comfy/progress/:taskId` locally at zero LLM token cost (printing `[comfy]` lines to `stderr`). Let slow `gen-video` runs finish in the background instead of manually polling in agent turns; optionally pass `--no-wait` for fire-and-forget batch queuing.
5. **Keep the Canvas Clean & Navigable**
   - Use `group --title "<scene>" --nodes "id1,id2,..."` to frame asset and shot sequences neatly.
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

### 2. ComfyUI Status, Active Tasks, Workflows & Dynamic Node Preview
```bash
# Check ComfyUI health, GPU, VRAM, and workflow count
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-status

# Check active background ComfyUI tasks or a specific task's progress/result
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-tasks [--project "<projectNameOrId>"]
node /home/guang/story-canvas/scripts/sc-agent.mjs comfy-progress <taskId>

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
# Text-to-image (primary default: image_qwen_image_2_1_t2i-cc; fallback: minimax_h3_image_t2i)
node /home/guang/story-canvas/scripts/sc-agent.mjs gen-image \
  --project "<projectNameOrId>" \
  --workflow "image_qwen_image_2_1_t2i-cc" \
  --title "场景-雨夜天台" \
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
