---
name: smart-alliance-consistency-prep
description: >-
  Enforce multi-character height calibration, ambient scene lighting/RGB matching,
  single-view/framing-matched turnaround cropping, and canonical scene anchoring
  before two-step keyframe compositing and multi-shot video generation on Smart
  Alliance. Use whenever a Smart Alliance project involves multiple characters,
  3-view character sheet swaps, or multi-angle scene derivation.
---

# Smart Alliance Visual Consistency Prep

## Overview

Prevents the four most common multi-shot visual consistency failures in Smart Alliance + ComfyUI (`image_qwen_image_2_1_image_edit` / `MiniMax_H3_mr`) pipelines:

1. **Blank-canvas character height distortion** (e.g., shorter characters accidentally occupying more vertical pixels than taller characters in turnaround sheets).
2. **Studio-bright character sticker glare** (bright studio turnaround sheets pasted into darker, warm-toned scenes or overly bright upward sky shots).
3. **Pose/framing pull from full 3-view turnaround sheets** (front-view figures twisting a side-profile shot, waist-up close-ups pulling back to full-body, or distant figures enlarging).
4. **Cross-shot botanical and architectural drift** (species changing between ginkgo/maple/osmanthus or wall/tile styles drifting across camera angles).

## Dependencies

- **`smart-alliance`** (`$SMART_ALLIANCE_DIR/skills/smart-alliance/SKILL.md`): Provides `sc-agent.mjs` canvas operations, two-step keyframe compositing, and ComfyUI `gen-image` / `gen-video`.
- **`h3-prompt-writing`** (`$SMART_ALLIANCE_DIR/skills/h3-prompt/h3-prompt-writing/SKILL.md`): Provides 6-section `Ref2VA` prompt formatting for `MiniMax_H3_mr`.
- **`uv`**: Required to run `scripts/asset_prep.py` via `uv run`.

## Quick Start

Always run the mandatory inspection & calibration gate before two-step character swaps or multi-character `gen-video` calls:

```bash
export SMART_ALLIANCE_DIR="${SMART_ALLIANCE_DIR:-$HOME/smart-alliance}"

# 1. Inspect character sheet pixel heights and RGB gap vs. canonical scene
uv run $SMART_ALLIANCE_DIR/skills/smart-alliance-consistency-prep/scripts/asset_prep.py \
  inspect-sheets \
  --sheets "/path/to/charA.png,/path/to/charB.png" \
  --scene "/path/to/scene00.png" \
  --bg-threshold 12.0 \
  --output /tmp/sc-prep/inspect.json

# 2. Calibrate shorter character sheet to exact physical height ratio (e.g. 1.58m vs 1.65m)
uv run $SMART_ALLIANCE_DIR/skills/smart-alliance-consistency-prep/scripts/asset_prep.py \
  calibrate-height \
  --ref-sheet "/path/to/charA.png" \
  --target-sheet "/path/to/charB.png" \
  --ref-height 1.65 \
  --target-height 1.58 \
  --bg-threshold 12.0 \
  --out-image /tmp/sc-prep/charB_158.png \
  --output /tmp/sc-prep/calibrate.json
```

## Utility Scripts

All programmatic preprocessing is handled by `scripts/asset_prep.py` (invoked with `uv run`; writes structured JSON reports to `--output`):

### `inspect-sheets`
Measures each turnaround sheet's thirds (`front`, `side`, `back`) bounding boxes, height ratios, and mean RGB, and compares exposure against `--scene`.
```bash
uv run $SMART_ALLIANCE_DIR/skills/smart-alliance-consistency-prep/scripts/asset_prep.py \
  inspect-sheets --sheets "a.png,b.png" --scene "scene.png" --bg-threshold 12.0 --output /tmp/sc-prep/inspect.json
```

### `calibrate-height`
Scales `--target-sheet` (the shorter character) proportionally to `--target-height / --ref-height` relative to `--ref-sheet`, aligns feet onto the exact same baseline on a seamless grain-matched canvas, and outputs the calibrated sheet PNG.
```bash
uv run $SMART_ALLIANCE_DIR/skills/smart-alliance-consistency-prep/scripts/asset_prep.py \
  calibrate-height --ref-sheet "a.png" --target-sheet "b.png" \
  --ref-height 1.65 --target-height 1.58 --bg-threshold 12.0 \
  --out-image /tmp/sc-prep/b_cal.png --output /tmp/sc-prep/cal.json
```

### `match-lighting`
Applies a warm/ambient gamma curve and bounded per-channel RGB scaling toward `--scene` so reference sheets (or bright upward sky scenes like `S01`) blend naturally into courtyard shadows without bright white glare.
```bash
uv run $SMART_ALLIANCE_DIR/skills/smart-alliance-consistency-prep/scripts/asset_prep.py \
  match-lighting --input "/tmp/sc-prep/charA.png" --scene "/path/to/scene00.png" \
  --strength 0.85 --gamma 1.10 \
  --out-image /tmp/sc-prep/charA_warm.png --output /tmp/sc-prep/lit_a.json
```

### `crop-views`
Splits or reframes reference sheets to match the exact shot camera angle and scale before `image_qwen_image_2_1_image_edit`:
- `--mode thirds`: Splits a 3-view sheet into `_front.png`, `_side.png`, `_back.png`.
- `--mode upper --upper-ratio 0.56`: Crops waist-up upper body so close-up edits do not zoom out to full body.
- `--mode distant --scale-ratio 0.16`: Places a shrunk back/distant figure on a matched blank canvas so wide-shot edits do not enlarge distant figures.
```bash
uv run $SMART_ALLIANCE_DIR/skills/smart-alliance-consistency-prep/scripts/asset_prep.py \
  crop-views --input /tmp/sc-prep/charB_warm.png --mode thirds \
  --out-dir /tmp/sc-prep/views --output /tmp/sc-prep/crop_b.json
```

## Mandatory Workflow Gate

1. **Canonical Scene & Botanical Lock**: Generate and QA one canonical empty master scene (`场景00`) first. Derive all other angles (`S01` upward, `S02` downward, `S05` low-angle sky) from `场景00` via `image_qwen_image_2_1_image_edit`, locking a single plant species and negative-prompting competing species.
2. **Height Calibration on Blank Sheets**: Run `inspect-sheets` on all character 3-view sheets. If height ratios on the blank canvas disagree with character specs, run `calibrate-height` and upload the calibrated sheet back to Smart Alliance (`add-image` / replace) **before** keyframe swaps or `MiniMax_H3_mr` video calls.
3. **Two-Step Keyframe Compositing with Lighting & View Matching**:
   - **Step 1**: Generate placeholder layout frames on the locked empty scene to nail architectural scale, relative height, and pose.
   - **Step 2**: Before swapping character identities onto Step 1 frames, run `match-lighting` against the target scene (whenever `needs_lighting_match: true`) and `crop-views` matching the exact shot framing (`thirds` for profile/back, `upper` for waist-up, `distant` for wide landscape). Never feed an untoned full 3-view sheet into a shaded or tight/distant edit.
4. **Exposure Check Across Empty Shots**: Run `inspect-sheets` / `match-lighting` on derived sky/upward shots (e.g. `S01`) if their mean RGB exceeds the master courtyard by >25–30 points.

## Common Mistakes

- **Passing bright studio 3-view sheets directly into shaded scene edits**: Copies bright white studio highlights onto characters, making them look pasted on. Always run `match-lighting` first.
- **Ignoring blank-canvas pixel height in turnaround sheets**: Both `image_edit` and `MiniMax_H3_mr` infer relative character height directly from how tall each figure is inside its blank-ground reference image. Always verify and calibrate feet-aligned heights via `calibrate-height`.
- **Feeding a full 3-view sheet into a side-profile, waist-up, or tiny distant shot**: Causes front-pose twisting, unwanted zoom-outs, or oversized distant figures. Always run `crop-views` (`thirds`, `upper`, or `distant`) to supply only the matching angle and scale.
