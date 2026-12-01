#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "pillow>=10.0.0",
#   "numpy>=1.24.0",
# ]
# ///
"""
Smart Alliance Consistency Prep CLI (`asset_prep.py`)

Deterministic local image-prep utilities for multi-character and multi-shot
Smart Alliance / ComfyUI pipelines:
  - inspect-sheets   : Measure blank-ground pixel heights, feet baselines, and RGB exposure gaps vs. target scene.
  - calibrate-height : Scale a character turnaround sheet proportionally (e.g. 1.58m vs 1.65m) with aligned feet baseline.
  - match-lighting   : Match reference sheet RGB luminance & warmth to a target courtyard/scene image.
  - crop-views       : Extract single-view thirds, waist-up crops, or distant-scale reference canvases.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image


def _fail(msg: str) -> None:
    print(f"Error: {msg}", file=sys.stderr)
    sys.exit(1)


def _require_file(path_str: str, label: str) -> Path:
    p = Path(path_str).expanduser().resolve()
    if not p.is_file():
        _fail(f"{label} not found: {p}")
    return p


def _write_json(out_path: str, payload: dict[str, Any]) -> Path:
    p = Path(out_path).expanduser().resolve()
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    return p


def _measure_thirds(arr: np.ndarray, bg_threshold: float) -> list[dict[str, Any]]:
    """Measure foreground bounding boxes for left/middle/right thirds of a turnaround sheet."""
    h, w, _ = arr.shape
    bg = arr[:16, :16, :].mean(axis=(0, 1))
    third_w = w // 3
    labels = ["front", "side", "back"]
    results: list[dict[str, Any]] = []
    for idx, label in enumerate(labels):
        x0 = idx * third_w
        x1 = (idx + 1) * third_w if idx < 2 else w
        sub = arr[:, x0:x1, :]
        diff = np.linalg.norm(sub - bg, axis=2) > bg_threshold
        ys = np.where(diff.any(axis=1))[0]
        xs = np.where(diff.any(axis=0))[0]
        if len(ys) == 0 or len(xs) == 0:
            results.append(
                {
                    "view": label,
                    "found": False,
                    "y_min": None,
                    "y_max": None,
                    "height_px": 0,
                    "height_ratio": 0.0,
                    "width_px": 0,
                }
            )
            continue
        y_min, y_max = int(ys.min()), int(ys.max())
        x_min, x_max = int(xs.min()), int(xs.max())
        results.append(
            {
                "view": label,
                "found": True,
                "y_min": y_min,
                "y_max": y_max,
                "height_px": y_max - y_min,
                "height_ratio": round((y_max - y_min) / float(h), 4),
                "width_px": x_max - x_min,
            }
        )
    return results


def _measure_single(arr: np.ndarray, bg_threshold: float) -> dict[str, Any]:
    """Measure foreground bounding box for a single-figure image."""
    h, w, _ = arr.shape
    bg = arr[:16, :16, :].mean(axis=(0, 1))
    diff = np.linalg.norm(arr - bg, axis=2) > bg_threshold
    ys = np.where(diff.any(axis=1))[0]
    xs = np.where(diff.any(axis=0))[0]
    if len(ys) == 0 or len(xs) == 0:
        return {"found": False, "y_min": None, "y_max": None, "height_px": 0, "height_ratio": 0.0}
    y_min, y_max = int(ys.min()), int(ys.max())
    return {
        "found": True,
        "y_min": y_min,
        "y_max": y_max,
        "height_px": y_max - y_min,
        "height_ratio": round((y_max - y_min) / float(h), 4),
        "width_px": int(xs.max() - xs.min()),
    }


def _mean_rgb(arr: np.ndarray) -> list[float]:
    vals = arr.mean(axis=(0, 1))
    return [round(float(vals[0]), 2), round(float(vals[1]), 2), round(float(vals[2]), 2)]


def cmd_inspect_sheets(args: argparse.Namespace) -> None:
    sheet_paths = [_require_file(s.strip(), "sheet") for s in args.sheets.split(",") if s.strip()]
    if not sheet_paths:
        _fail("--sheets must contain at least one file path")

    scene_info = None
    if args.scene:
        sp = _require_file(args.scene, "scene")
        s_arr = np.asarray(Image.open(sp).convert("RGB"), dtype=np.float32)
        s_mean = _mean_rgb(s_arr)
        scene_info = {"path": str(sp), "size": [s_arr.shape[1], s_arr.shape[0]], "mean_rgb": s_mean}

    sheets_out = []
    for sp in sheet_paths:
        arr = np.asarray(Image.open(sp).convert("RGB"), dtype=np.float32)
        h, w, _ = arr.shape
        m_rgb = _mean_rgb(arr)
        views = _measure_thirds(arr, args.bg_threshold) if w >= h * 1.3 else [_measure_single(arr, args.bg_threshold)]
        entry: dict[str, Any] = {
            "path": str(sp),
            "size": [w, h],
            "mean_rgb": m_rgb,
            "views": views,
        }
        if scene_info is not None:
            sc_rgb = scene_info["mean_rgb"]
            entry["rgb_delta_vs_scene"] = [round(m_rgb[i] - sc_rgb[i], 2) for i in range(3)]
            entry["needs_lighting_match"] = any(abs(m_rgb[i] - sc_rgb[i]) > 18.0 for i in range(3))
        sheets_out.append(entry)

    payload = {"scene": scene_info, "bg_threshold": args.bg_threshold, "sheets": sheets_out}
    out_json = _write_json(args.output, payload)
    print(f"Success! Inspection report written to: {out_json}")


def _build_seamless_paper_canvas(src_arr: np.ndarray, width: int, height: int) -> Image.Image:
    """Create a smooth vertical gradient + subtle grain Xuan-paper canvas matching src borders."""
    top_col = src_arr[:20, :, :].mean(axis=(0, 1))
    bot_col = src_arr[-20:, :, :].mean(axis=(0, 1))
    grad = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None, None]
    canvas_arr = np.broadcast_to(top_col * (1.0 - grad) + bot_col * grad, (height, width, 3)).copy()
    rng = np.random.default_rng(42)
    noise = rng.normal(0.0, 1.8, size=canvas_arr.shape).astype(np.float32)
    return Image.fromarray(np.clip(canvas_arr + noise, 0, 255).astype(np.uint8))


def cmd_calibrate_height(args: argparse.Namespace) -> None:
    if args.ref_height <= 0 or args.target_height <= 0:
        _fail("--ref-height and --target-height must be positive numbers")

    ref_path = _require_file(args.ref_sheet, "ref-sheet")
    tgt_path = _require_file(args.target_sheet, "target-sheet")

    ref_im = Image.open(ref_path).convert("RGB")
    tgt_im = Image.open(tgt_path).convert("RGB")
    ref_arr = np.asarray(ref_im, dtype=np.float32)
    tgt_arr = np.asarray(tgt_im, dtype=np.float32)

    ref_views = _measure_thirds(ref_arr, args.bg_threshold) if ref_im.width >= ref_im.height * 1.3 else [_measure_single(ref_arr, args.bg_threshold)]
    tgt_views = _measure_thirds(tgt_arr, args.bg_threshold) if tgt_im.width >= tgt_im.height * 1.3 else [_measure_single(tgt_arr, args.bg_threshold)]

    ref_valid = [v for v in ref_views if v["found"]]
    tgt_valid = [v for v in tgt_views if v["found"]]
    if not ref_valid or not tgt_valid:
        _fail("Could not detect foreground figure in ref-sheet or target-sheet; adjust --bg-threshold")

    ref_h_px = ref_valid[0]["height_px"]
    ref_feet_y = ref_valid[0]["y_max"]
    tgt_h_px = tgt_valid[0]["height_px"]
    tgt_feet_y = tgt_valid[0]["y_max"]

    desired_ratio = args.target_height / args.ref_height
    scale = (ref_h_px * desired_ratio) / float(tgt_h_px)
    if scale <= 0.1 or scale > 1.0:
        _fail(
            f"Computed scale={scale:.4f} is outside safe shrink range (0.1, 1.0]. "
            "Pass the taller character as --ref-sheet and the shorter character as --target-sheet."
        )

    w, h = tgt_im.size
    nw, nh = int(round(w * scale)), int(round(h * scale))
    scaled = tgt_im.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = _build_seamless_paper_canvas(tgt_arr, w, h)
    # Match ref feet baseline proportionally inside tgt canvas height
    target_baseline_y = int(round(ref_feet_y * (h / float(ref_im.height))))
    y_off = max(0, min(h - nh, target_baseline_y - int(round(tgt_feet_y * scale))))
    x_off = (w - nw) // 2

    fade = min(40, nw // 6, nh // 6)
    m_arr = np.full((nh, nw), 255.0, dtype=np.float32)
    for i in range(fade):
        factor = i / float(fade)
        m_arr[i, :] *= factor
        m_arr[-1 - i, :] *= factor
        m_arr[:, i] *= factor
        m_arr[:, -1 - i] *= factor
    mask = Image.fromarray(m_arr.astype(np.uint8))

    canvas.paste(scaled, (x_off, y_off), mask)
    out_img_path = Path(args.out_image).expanduser().resolve()
    out_img_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_img_path)

    payload = {
        "ref_sheet": str(ref_path),
        "target_sheet": str(tgt_path),
        "out_image": str(out_img_path),
        "ref_height_m": args.ref_height,
        "target_height_m": args.target_height,
        "ref_foreground_px": ref_h_px,
        "target_foreground_px_before": tgt_h_px,
        "target_foreground_px_after": int(round(tgt_h_px * scale)),
        "scale_applied": round(scale, 4),
        "feet_baseline_y": target_baseline_y,
    }
    out_json = _write_json(args.output, payload)
    print(f"Success! Calibrated sheet saved to {out_img_path} (scale={scale:.4f}); report written to: {out_json}")


def cmd_match_lighting(args: argparse.Namespace) -> None:
    if not (0.0 < args.strength <= 1.0):
        _fail("--strength must be in (0.0, 1.0]")
    if args.gamma <= 0.0:
        _fail("--gamma must be positive")

    src_path = _require_file(args.input, "input")
    sc_path = _require_file(args.scene, "scene")

    src_arr = np.asarray(Image.open(src_path).convert("RGB"), dtype=np.float32) / 255.0
    sc_arr = np.asarray(Image.open(sc_path).convert("RGB"), dtype=np.float32) / 255.0

    src_before = _mean_rgb(src_arr * 255.0)
    sc_rgb = _mean_rgb(sc_arr * 255.0)

    toned = np.power(src_arr, args.gamma)
    toned_mean = toned.mean(axis=(0, 1)) * 255.0
    multipliers = []
    for c in range(3):
        ratio = sc_rgb[c] / max(float(toned_mean[c]), 1.0)
        mul = 1.0 + (ratio - 1.0) * args.strength
        mul = float(np.clip(mul, 0.45, 1.15))
        toned[..., c] = np.clip(toned[..., c] * mul, 0.0, 1.0)
        multipliers.append(round(mul, 4))

    out_arr = (toned * 255.0).astype(np.uint8)
    out_img_path = Path(args.out_image).expanduser().resolve()
    out_img_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(out_arr).save(out_img_path)

    src_after = _mean_rgb(toned * 255.0)
    payload = {
        "input": str(src_path),
        "scene": str(sc_path),
        "out_image": str(out_img_path),
        "strength": args.strength,
        "gamma": args.gamma,
        "channel_multipliers": multipliers,
        "mean_rgb_before": src_before,
        "mean_rgb_scene": sc_rgb,
        "mean_rgb_after": src_after,
    }
    out_json = _write_json(args.output, payload)
    print(f"Success! Lighting-matched image saved to {out_img_path}; report written to: {out_json}")


def cmd_crop_views(args: argparse.Namespace) -> None:
    src_path = _require_file(args.input, "input")
    im = Image.open(src_path).convert("RGB")
    w, h = im.size
    out_dir = Path(args.out_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = src_path.stem

    outputs: dict[str, Any] = {"mode": args.mode, "input": str(src_path), "files": []}
    if args.mode == "thirds":
        tw = w // 3
        crops = [("front", (0, 0, tw, h)), ("side", (tw, 0, 2 * tw, h)), ("back", (2 * tw, 0, w, h))]
        for label, box in crops:
            p = out_dir / f"{stem}_{label}.png"
            im.crop(box).save(p)
            outputs["files"].append({"view": label, "path": str(p), "size": [box[2] - box[0], h]})
    elif args.mode == "upper":
        if not (0.2 <= args.upper_ratio <= 0.9):
            _fail("--upper-ratio must be between 0.2 and 0.9")
        ch = int(round(h * args.upper_ratio))
        p = out_dir / f"{stem}_upper.png"
        im.crop((0, 0, w, ch)).save(p)
        outputs["files"].append({"view": "upper", "path": str(p), "size": [w, ch]})
    elif args.mode == "distant":
        if not (0.05 <= args.scale_ratio <= 0.5):
            _fail("--scale-ratio must be between 0.05 and 0.5")
        cw, ch = args.canvas_width, args.canvas_height
        bg = tuple(int(x) for x in im.getpixel((10, 10)))
        canvas = Image.new("RGB", (cw, ch), bg)
        target_h = int(round(ch * args.scale_ratio))
        target_w = int(round(target_h * w / float(h)))
        small = im.resize((target_w, target_h), Image.Resampling.LANCZOS)
        canvas.paste(small, ((cw - target_w) // 2, int(round(ch * 0.56))))
        p = out_dir / f"{stem}_distant.png"
        canvas.save(p)
        outputs["files"].append(
            {"view": "distant", "path": str(p), "size": [cw, ch], "figure_size": [target_w, target_h]}
        )
    else:
        _fail(f"Unsupported mode: {args.mode}")

    out_json = _write_json(args.output, outputs)
    print(f"Success! Cropped {len(outputs['files'])} file(s) into {out_dir}; report written to: {out_json}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Smart Alliance visual consistency preprocessing CLI (height calibration, lighting match, view cropping)."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_ins = sub.add_parser("inspect-sheets", help="Measure character pixel heights and RGB gap vs. scene.")
    p_ins.add_argument("--sheets", required=True, help="Comma-separated paths to character reference sheets.")
    p_ins.add_argument("--scene", required=False, default="", help="Optional target scene image path.")
    p_ins.add_argument("--bg-threshold", required=True, type=float, help="Euclidean RGB diff threshold (e.g. 12.0).")
    p_ins.add_argument("--output", required=True, help="Output JSON report path.")
    p_ins.set_defaults(func=cmd_inspect_sheets)

    p_cal = sub.add_parser("calibrate-height", help="Scale shorter character sheet to match real height ratio.")
    p_cal.add_argument("--ref-sheet", required=True, help="Reference (taller) character sheet path.")
    p_cal.add_argument("--target-sheet", required=True, help="Target (shorter) character sheet path to scale.")
    p_cal.add_argument("--ref-height", required=True, type=float, help="Reference character height in meters (e.g. 1.65).")
    p_cal.add_argument("--target-height", required=True, type=float, help="Target character height in meters (e.g. 1.58).")
    p_cal.add_argument("--bg-threshold", required=True, type=float, help="Euclidean RGB diff threshold (e.g. 12.0).")
    p_cal.add_argument("--out-image", required=True, help="Output calibrated PNG path.")
    p_cal.add_argument("--output", required=True, help="Output JSON report path.")
    p_cal.set_defaults(func=cmd_calibrate_height)

    p_lit = sub.add_parser("match-lighting", help="Match character/scene reference exposure and warmth to target scene.")
    p_lit.add_argument("--input", required=True, help="Source reference image path.")
    p_lit.add_argument("--scene", required=True, help="Target scene image path.")
    p_lit.add_argument("--strength", required=True, type=float, help="Blend strength in (0.0, 1.0], e.g. 0.85.")
    p_lit.add_argument("--gamma", required=True, type=float, help="Warm tone gamma curve, e.g. 1.10.")
    p_lit.add_argument("--out-image", required=True, help="Output lighting-matched PNG path.")
    p_lit.add_argument("--output", required=True, help="Output JSON report path.")
    p_lit.set_defaults(func=cmd_match_lighting)

    p_crp = sub.add_parser("crop-views", help="Crop turnaround sheets into single views, upper-body, or distant scale.")
    p_crp.add_argument("--input", required=True, help="Source reference image path.")
    p_crp.add_argument("--mode", required=True, choices=["thirds", "upper", "distant"], help="Cropping mode.")
    p_crp.add_argument("--out-dir", required=True, help="Output directory for cropped images.")
    p_crp.add_argument("--output", required=True, help="Output JSON report path.")
    p_crp.add_argument("--upper-ratio", type=float, default=0.56, help="Vertical fraction for mode=upper (e.g. 0.56).")
    p_crp.add_argument("--scale-ratio", type=float, default=0.16, help="Height fraction for mode=distant (e.g. 0.16).")
    p_crp.add_argument("--canvas-width", type=int, default=600, help="Canvas width for mode=distant.")
    p_crp.add_argument("--canvas-height", type=int, default=1000, help="Canvas height for mode=distant.")
    p_crp.set_defaults(func=cmd_crop_views)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
