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

def load_saved_model_path() -> str:
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                p = data.get("model_path", "").strip()
                if p:
                    return os.path.expanduser(p)
        except Exception as e:
            print(f"[!] 读取 config.json 失败: {e}")
    return ""

def save_model_path(path: str):
    try:
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump({"model_path": path.strip()}, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"[!] 保存 config.json 失败: {e}")

# 默认候选检测模型目录
CANDIDATE_PATHS = [
    "/home/guang/models/qwen2.1-turbo",
    "/home/guang/models/Qwen-Image-2.1-Turbo",
    "/run/media/guang/新加卷/models/qwen2.1 turbo",
]

def find_model_path():
    # 1. 最高优先级：用户在设置中自定义保存的路径
    saved = load_saved_model_path()
    if saved and os.path.exists(saved):
        return saved

    # 2. 其次：环境变量指定
    env_path = os.environ.get("QWEN_MODEL_PATH")
    if env_path and os.path.exists(env_path):
        return env_path

    # 3. 最后：扫描常规候选目录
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

pipe = None
model_loaded_path = None

def get_pipeline():
    global pipe, model_loaded_path
    if pipe is not None:
        return pipe

    model_dir = find_model_path()
    if not model_dir:
        raise HTTPException(
            status_code=500,
            detail=f"未找到 Qwen-Image 模型目录，请在设置中配置有效路径。候选路径: {CANDIDATE_PATHS}"
        )

    print(f"[*] 正在从本地路径加载 Qwen-Image-2.1-Turbo (原生 bfloat16 全精度架构): {model_dir}")
    from diffusers import QwenImage21Pipeline

    # 1. 采用原生 bfloat16 加载 Pipeline (零量化、零精度损失)
    pipe = QwenImage21Pipeline.from_pretrained(
        model_dir,
        dtype=torch.bfloat16,
    )
    # 2. 文本编码器 (16.34GB bfloat16) 卸载至 CPU 内存，完全不占显存空间
    pipe.text_encoder.to("cpu")
    # 3. 图像生成器 DiT Transformer (13.88GB) 与 VAE (0.5GB) 常驻 GPU 显存
    pipe.transformer.to("cuda")
    pipe.vae.to("cuda")
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    model_loaded_path = model_dir
    print(f"[+] 原生 bfloat16 全精度架构加载就绪！(TextEncoder 100% bfloat16, DiT+VAE 100% bfloat16, 无 tiling/无 slicing 原生解码)")
    return pipe

class GenerateRequest(BaseModel):
    prompt: str
    aspect_ratio: str = "1:1"  # "1:1", "16:9", "9:16", "3:4", "4:3", "original"
    seed: int = -1
    images: list[str] | None = None  # 支持单张或多张参考图片 (base64 data-URL / HTTP URL / 本地文件路径)
    offload_mode: str = "cpu_direct"  # "cpu_direct" (CPU直算避免PCIe搬运) 或 "gpu_swap" (编码时上显卡，编码后卸载)

class ConfigRequest(BaseModel):
    model_path: str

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
    return {
        "status": "ready" if pipe is not None else "standby",
        "model_path": model_loaded_path or find_model_path(),
        "configured_path": load_saved_model_path(),
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "None",
        "text_encoder_dtype": "bfloat16 (原生全精度)",
        "default_offload_mode": os.environ.get("TEXT_ENCODER_OFFLOAD", "cpu_direct"),
    }

@app.get("/config")
def get_config():
    current_path = model_loaded_path or find_model_path() or ""
    return {
        "status": "ready" if pipe is not None else "standby",
        "model_path": current_path,
        "configured_path": load_saved_model_path(),
        "exists": os.path.exists(current_path) if current_path else False,
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "None",
        "text_encoder_dtype": "bfloat16 (原生全精度)",
        "default_offload_mode": os.environ.get("TEXT_ENCODER_OFFLOAD", "cpu_direct"),
        "candidate_paths": [p for p in CANDIDATE_PATHS if os.path.exists(p)],
    }

@app.post("/config")
def update_config(req: ConfigRequest):
    new_path = req.model_path.strip()
    if not new_path:
        raise HTTPException(status_code=400, detail="模型路径不能为空")
    
    expanded = os.path.expanduser(new_path)
    if not os.path.exists(expanded):
        raise HTTPException(status_code=400, detail=f"指定的路径不存在: {new_path}")
    if not os.path.isdir(expanded):
        raise HTTPException(status_code=400, detail=f"指定的路径必须是一个文件夹目录: {new_path}")

    # 保存配置到 config.json
    save_model_path(new_path)

    # 释放已有显存并热加载新模型
    global pipe, model_loaded_path
    try:
        if pipe is not None:
            del pipe
            pipe = None
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        get_pipeline()
        return {
            "ok": True,
            "model_path": model_loaded_path,
            "message": f"模型已成功从 {new_path} 加载并就绪！",
        }
    except Exception as e:
        print(f"[-] 切换模型失败: {e}")
        raise HTTPException(status_code=500, detail=f"路径已保存，但加载模型失败: {str(e)}")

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
                mode = (req.offload_mode or os.environ.get("TEXT_ENCODER_OFFLOAD", "cpu_direct")).lower()
                if mode == "gpu_swap":
                    # 1. 若 DiT 在 GPU，先移到 CPU 腾出显存空间容纳 16GB 的 bfloat16 文本编码器
                    if pipeline.transformer.device.type == "cuda":
                        pipeline.transformer.to("cpu")
                        pipeline.vae.to("cpu")
                        torch.cuda.empty_cache()

                    # 2. 将纯血 bfloat16 文本编码器移入 GPU 极速编码
                    pipeline.text_encoder.to("cuda")
                    p_emb, p_mask, _ = pipeline._get_qwen_prompt_embeds(
                        prompt=call_kwargs.get("prompt"),
                        image=call_kwargs.get("image"),
                        device=torch.device("cuda"),
                    )

                    # 3. 编码完成后立即卸载回 CPU 释放 16GB 显存
                    pipeline.text_encoder.to("cpu")
                    torch.cuda.empty_cache()

                    # 4. 换入 DiT 与 VAE 到 GPU 满血执行去噪与原生 VAE 解码
                    pipeline.transformer.to("cuda")
                    pipeline.vae.to("cuda")
                else:
                    # CPU 直算模式 (CPU 直接执行 bfloat16 词嵌入矩阵乘，免去 PCIe 搬运)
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
