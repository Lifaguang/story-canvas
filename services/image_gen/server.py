import os
import sys
import json
import base64
import threading
import warnings
from io import BytesIO
import urllib.request
warnings.filterwarnings("ignore", message=".*MatMul8bitLt.*")
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import torch
from PIL import Image

CONFIG_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")

def load_saved_config() -> dict:
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            print(f"[!] 读取 config.json 失败: {e}")
    return {}

def save_saved_config(model_path: str = None, precision_mode: str = None):
    cfg = load_saved_config()
    if model_path is not None and model_path.strip():
        cfg["model_path"] = model_path.strip()
    if precision_mode is not None and precision_mode.strip():
        cfg["precision_mode"] = precision_mode.strip()
    try:
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"[!] 保存 config.json 失败: {e}")

def load_saved_model_path() -> str:
    cfg = load_saved_config()
    p = cfg.get("model_path", "").strip()
    return os.path.expanduser(p) if p else ""

def get_current_precision_mode() -> str:
    cfg = load_saved_config()
    mode = cfg.get("precision_mode") or os.environ.get("PRECISION_MODE") or "gpu_8bit"
    if mode not in ("gpu_8bit", "cpu_bfloat16"):
        mode = "gpu_8bit"
    return mode

# 默认候选检测模型目录
CANDIDATE_PATHS = [
    "/home/guang/models/qwen2.1-turbo",
    "/home/guang/models/Qwen-Image-2.1-Turbo",
    "/run/media/guang/新加卷/models/qwen2.1 turbo",
    "/run/media/guang/新加卷/models/qwen2.1",
]

def find_model_path():
    saved = load_saved_model_path()
    if saved and os.path.exists(saved):
        return saved

    env_path = os.environ.get("QWEN_MODEL_PATH")
    if env_path and os.path.exists(env_path):
        return env_path

    for p in CANDIDATE_PATHS:
        if os.path.exists(p):
            return p
    return saved if saved else None

app = FastAPI(title="Story Canvas Qwen-Image Generator")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

import gc
from diffusers import QwenImage21Pipeline

pipe = None
model_loaded_path = None
loaded_precision_mode = None

def get_pipeline(force_reload: bool = False):
    global pipe, model_loaded_path, loaded_precision_mode
    current_mode = get_current_precision_mode()

    if pipe is not None and not force_reload and loaded_precision_mode == current_mode:
        return pipe

    model_dir = find_model_path()
    if not model_dir:
        raise HTTPException(
            status_code=500,
            detail=f"未找到 Qwen-Image 模型目录，请在设置中配置有效路径。候选路径: {CANDIDATE_PATHS}"
        )

    # 释放现有显存
    if pipe is not None:
        print("[*] 正在释放旧显存资源...")
        del pipe
        pipe = None
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    if current_mode == "gpu_8bit":
        print(f"[*] 正在加载 Qwen-Image (⚡ GPU 8-bit 极速高精度模式): {model_dir}")
        from transformers import BitsAndBytesConfig, Qwen3VLForConditionalGeneration
        bnb_config = BitsAndBytesConfig(load_in_8bit=True)
        text_encoder_path = os.path.join(model_dir, "text_encoder")
        te_kwargs = {}
        if not os.path.exists(text_encoder_path):
            te_kwargs["subfolder"] = "text_encoder"
            target_te_path = model_dir
        else:
            target_te_path = text_encoder_path

        text_encoder_quant = Qwen3VLForConditionalGeneration.from_pretrained(
            target_te_path,
            quantization_config=bnb_config,
            device_map="cuda:0",
            **te_kwargs
        )
        pipe = QwenImage21Pipeline.from_pretrained(
            model_dir,
            text_encoder=text_encoder_quant,
            dtype=torch.bfloat16,
        )
        pipe.transformer.to("cuda")
        pipe.vae.to("cuda")
        if hasattr(pipe.vae, "disable_tiling"):
            pipe.vae.disable_tiling()
        if hasattr(pipe.vae, "disable_slicing"):
            pipe.vae.disable_slicing()
        print(f"[+] ⚡ GPU 8-bit 极速高精度模式就绪！(TextEncoder 8-bit GPU 0.2s, DiT bf16, 原生整图全局 VAE 解码)")
    else:
        print(f"[*] 正在加载 Qwen-Image (💎 CPU bfloat16 纯血全精度模式): {model_dir}")
        pipe = QwenImage21Pipeline.from_pretrained(
            model_dir,
            dtype=torch.bfloat16,
        )
        pipe.text_encoder.to("cpu")
        pipe.transformer.to("cuda")
        pipe.vae.to("cuda")
        if hasattr(pipe.vae, "disable_tiling"):
            pipe.vae.disable_tiling()
        if hasattr(pipe.vae, "disable_slicing"):
            pipe.vae.disable_slicing()
        print(f"[+] 💎 CPU bfloat16 纯血全精度模式就绪！(TextEncoder 100% bfloat16 CPU, DiT bf16, 原生整图全局解码)")

    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    model_loaded_path = model_dir
    loaded_precision_mode = current_mode
    return pipe

class GenerateRequest(BaseModel):
    prompt: str
    aspect_ratio: str = "1:1"  # "1:1", "16:9", "9:16", "3:4", "4:3", "original"
    seed: int = -1
    images: list[str] | None = None  # 支持单张或多张参考图片 (base64 data-URL / HTTP URL / 本地文件路径)
    offload_mode: str = "cpu_direct"  # "cpu_direct" (CPU直算) 或 "gpu_swap" (编码时上显卡，编码后卸载)

class ConfigRequest(BaseModel):
    model_path: str | None = None
    precision_mode: str | None = None

ASPECT_RATIOS = {
    "1:1": (1024, 1024),
    "16:9": (1344, 768),
    "9:16": (768, 1344),
    "4:3": (1152, 896),
    "3:4": (896, 1152),
    "3:2": (1248, 832),
    "2:3": (832, 1248),
}

@app.get("/health")
def health():
    current_mode = loaded_precision_mode or get_current_precision_mode()
    return {
        "status": "ready" if pipe is not None else "standby",
        "model_path": model_loaded_path or find_model_path(),
        "configured_path": load_saved_model_path(),
        "precision_mode": current_mode,
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "None",
        "text_encoder_dtype": "8-bit (INT8 GPU)" if current_mode == "gpu_8bit" else "bfloat16 (原生 CPU 全精度)",
        "default_offload_mode": os.environ.get("TEXT_ENCODER_OFFLOAD", "cpu_direct"),
    }

@app.get("/config")
def get_config():
    current_path = model_loaded_path or find_model_path() or ""
    current_mode = loaded_precision_mode or get_current_precision_mode()
    return {
        "status": "ready" if pipe is not None else "standby",
        "model_path": current_path,
        "configured_path": load_saved_model_path(),
        "precision_mode": current_mode,
        "exists": os.path.exists(current_path) if current_path else False,
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "None",
        "text_encoder_dtype": "8-bit (INT8 GPU)" if current_mode == "gpu_8bit" else "bfloat16 (原生 CPU 全精度)",
        "default_offload_mode": os.environ.get("TEXT_ENCODER_OFFLOAD", "cpu_direct"),
        "candidate_paths": [p for p in CANDIDATE_PATHS if os.path.exists(p)],
    }

@app.post("/config")
def update_config(req: ConfigRequest):
    new_path = req.model_path.strip() if req.model_path else None
    new_mode = req.precision_mode.strip() if req.precision_mode else None

    if not new_path and not new_mode:
        raise HTTPException(status_code=400, detail="请至少提供 model_path 或 precision_mode 中的一项进行配置")

    if new_path:
        expanded = os.path.expanduser(new_path)
        if not os.path.exists(expanded):
            raise HTTPException(status_code=400, detail=f"指定的路径不存在: {new_path}")
        if not os.path.isdir(expanded):
            raise HTTPException(status_code=400, detail=f"指定的路径必须是一个文件夹目录: {new_path}")

    if new_mode:
        if new_mode not in ("gpu_8bit", "cpu_bfloat16"):
            raise HTTPException(status_code=400, detail=f"不支持的精度模式: {new_mode}，仅支持 gpu_8bit 或 cpu_bfloat16")

    # 保存配置到 config.json
    save_saved_config(model_path=new_path, precision_mode=new_mode)

    # 释放已有显存并热加载新模式/模型
    global pipe, model_loaded_path, loaded_precision_mode
    try:
        get_pipeline(force_reload=True)
        mode_desc = "⚡ GPU 8-bit 极速高精度" if loaded_precision_mode == "gpu_8bit" else "💎 CPU bfloat16 纯血全精度"
        return {
            "ok": True,
            "model_path": model_loaded_path,
            "precision_mode": loaded_precision_mode,
            "message": f"配置已更新并热加载就绪！当前运行于: {mode_desc}模式",
        }
    except Exception as e:
        print(f"[-] 切换配置/热加载失败: {e}")
        raise HTTPException(status_code=500, detail=f"配置已保存，但加载模型失败: {str(e)}")

generation_lock = threading.Lock()

@app.post("/generate")
def generate_image(req: GenerateRequest):
    if not req.prompt or not req.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt 不能为空")

    pipeline = get_pipeline()

    # 解析参考图 (用于单图编辑、图像转换、多图融合创作)
    pil_images = []
    if req.images:
        for idx, item in enumerate(req.images):
            if not item or not isinstance(item, str):
                continue
            item = item.strip()
            if not item:
                continue
            try:
                if item.startswith("data:"):
                    b64_part = item.split(",", 1)[1] if "," in item else item
                    raw = base64.b64decode(b64_part)
                    img = Image.open(BytesIO(raw))
                    pil_images.append(img.convert("RGBA"))
                elif item.startswith("http://") or item.startswith("https://"):
                    resp = urllib.request.urlopen(item, timeout=15)
                    img = Image.open(BytesIO(resp.read()))
                    pil_images.append(img.convert("RGBA"))
                elif os.path.exists(item):
                    img = Image.open(item)
                    pil_images.append(img.convert("RGBA"))
            except Exception as err:
                print(f"[-] 解码参考图 [{idx}] 失败: {err}")

    condition_image = pil_images if len(pil_images) > 0 else None

    generator = None
    if req.seed >= 0:
        generator = torch.Generator("cpu").manual_seed(req.seed)

    call_kwargs = {
        "prompt": req.prompt.strip(),
        "use_kv_cache": True,
        "generator": generator,
    }

    if req.aspect_ratio == "original" and condition_image:
        # 当选择保持原图比例时，交给 Pipeline 动态计算最佳尺寸
        call_kwargs["width"] = None
        call_kwargs["height"] = None
    else:
        w, h = ASPECT_RATIOS.get(req.aspect_ratio, (1024, 1024))
        call_kwargs["width"] = w
        call_kwargs["height"] = h

    if condition_image:
        call_kwargs["image"] = condition_image
        print(f"[*] 收到图片编辑/参考图生成请求 ({len(pil_images)} 张参考图): {req.prompt[:60]}...")
    else:
        w = call_kwargs["width"]
        h = call_kwargs["height"]
        print(f"[*] 收到纯文生图请求: {req.prompt[:60]}... ({w}x{h})")

    with generation_lock:
        with torch.no_grad():
            try:
                if loaded_precision_mode == "gpu_8bit":
                    # ⚡ GPU 8-bit 极速高精度模式：文本编码器常驻 GPU (8-bit 量化)，直接端到端生成，0.2 秒完成 prompt 编码
                    image = pipeline(**call_kwargs).images[0]
                else:
                    # 💎 CPU bfloat16 纯血全精度模式：文本编码器纯血 bfloat16 驻留 CPU 内存
                    # 词嵌入在 CPU 计算后将向量送入 GPU，DiT 与原生 VAE 在 GPU 高性能计算
                    p_emb, p_mask, _ = pipeline._get_qwen_prompt_embeds(
                        prompt=call_kwargs.get("prompt"),
                        image=call_kwargs.get("image"),
                        device=torch.device("cpu"),
                    )
                    p_emb = p_emb.to("cuda")
                    p_mask = p_mask.to("cuda") if p_mask is not None else None

                    call_kwargs["prompt_embeds"] = p_emb
                    call_kwargs["prompt_embeds_mask"] = p_mask
                    call_kwargs.pop("prompt", None)

                    image = pipeline(**call_kwargs).images[0]

                buf = BytesIO()
                if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
                    image.save(buf, format="PNG")
                    mime = "image/png"
                else:
                    image.convert("RGB").save(buf, format="JPEG", quality=92)
                    mime = "image/jpeg"
                img_b64 = f"data:{mime};base64," + base64.b64encode(buf.getvalue()).decode("utf-8")
                return {
                    "success": True,
                    "image": img_b64,
                    "width": image.width,
                    "height": image.height,
                    "is_edit": bool(condition_image),
                    "ref_images_count": len(pil_images),
                }
            except Exception as e:
                print(f"[-] 生图/编辑失败: {e}")
                raise HTTPException(status_code=500, detail=str(e))
            finally:
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()

if __name__ == "__main__":
    import uvicorn
    # 提前预热模型
    try:
        get_pipeline()
    except Exception as e:
        print(f"[!] 启动预加载提示: {e}")
    uvicorn.run(app, host="127.0.0.1", port=8099)
