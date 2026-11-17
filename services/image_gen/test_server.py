import json
import os
import sys
import tempfile
import unittest
from io import BytesIO
from unittest.mock import MagicMock, patch

import torch
from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server


class DummyPipeline:
    def __init__(self):
        self.calls = []
        self.text_encoder = MagicMock()
        self.transformer = MagicMock()
        self.vae = MagicMock()

    def _get_qwen_prompt_embeds(self, prompt=None, image=None, device=None):
        dev = device or torch.device("cpu")
        embeds = torch.ones((1, 4, 8), device=dev)
        mask = torch.ones((1, 4), dtype=torch.long, device=dev)
        pad_mask = torch.zeros((1, 4), dtype=torch.bool, device=dev)
        return embeds, mask, pad_mask

    def encode_prompt(self, prompt=None, image=None, device=None):
        embeds, mask, pad_mask = self._get_qwen_prompt_embeds(prompt=prompt, image=image, device=device)
        if image is not None and pad_mask is None:
            raise ValueError("missing image_pad_mask")
        return embeds, mask, pad_mask

    def __call__(self, **kwargs):
        self.calls.append(kwargs)
        # 模拟 Diffusers encode_prompt 校验 image_pad_mask
        self.encode_prompt(
            prompt=kwargs.get("prompt"),
            image=kwargs.get("image"),
            device=torch.device("cpu"),
        )
        out = MagicMock()
        out.images = [Image.new("RGB", (64, 64), color=(120, 180, 200))]
        return out


class TestImageGenServer(unittest.TestCase):
    def setUp(self):
        server.pipe = None
        server.model_loaded_path = None
        server.loaded_precision_mode = None
        server.loaded_is_turbo = False
        server.loaded_default_steps = 40

    def test_inspect_model_schedule_turbo_vs_base(self):
        with tempfile.TemporaryDirectory() as tmp:
            turbo_dir = os.path.join(tmp, "turbo")
            base_dir = os.path.join(tmp, "base")
            os.makedirs(turbo_dir)
            os.makedirs(base_dir)
            with open(os.path.join(turbo_dir, "model_index.json"), "w") as f:
                json.dump({"sample_sigmas": [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.2]}, f)
            with open(os.path.join(base_dir, "model_index.json"), "w") as f:
                json.dump({"_class_name": "QwenImage21Pipeline"}, f)

            self.assertEqual(server.inspect_model_schedule(turbo_dir), (True, 8))
            self.assertEqual(server.inspect_model_schedule(base_dir), (False, 40))

    def test_resolve_dimensions_1k_and_2k(self):
        self.assertEqual(server.resolve_dimensions("16:9", "1k", False), (1344, 768, 1024))
        self.assertEqual(server.resolve_dimensions("16:9", "2k", False), (2752, 1536, 2048))
        self.assertEqual(server.resolve_dimensions("original", "2k", True), (None, None, 2048))
        self.assertEqual(server.resolve_dimensions("original", "1k", False), (1024, 1024, 1024))

    def test_cpu_bfloat16_wrapper_preserves_image_pad_mask(self):
        dummy = DummyPipeline()
        server._wrap_cpu_prompt_embeds(dummy)

        server.pipe = dummy
        server.loaded_precision_mode = "cpu_bfloat16"
        server.loaded_is_turbo = False
        server.loaded_default_steps = 40

        buf = BytesIO()
        Image.new("RGB", (32, 32), color=(255, 0, 0)).save(buf, format="PNG")
        b64 = "data:image/png;base64," + __import__("base64").b64encode(buf.getvalue()).decode()

        client = TestClient(server.app)
        with patch.object(server, "get_pipeline", return_value=dummy):
            resp = client.post("/generate", json={
                "prompt": "把图1背景改成夜景",
                "aspect_ratio": "original",
                "resolution_tier": "2k",
                "num_inference_steps": 30,
                "negative_prompt": "blurry",
                "images": [b64],
            })

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["success"])
        self.assertTrue(body["is_edit"])
        self.assertEqual(body["steps_used"], 30)
        self.assertEqual(body["resolution_tier"], "2k")
        call_kwargs = dummy.calls[0]
        self.assertEqual(call_kwargs["output_resolution"], 2048)
        self.assertEqual(call_kwargs["num_inference_steps"], 30)
        self.assertEqual(call_kwargs["negative_prompt"], "blurry")
        self.assertEqual(call_kwargs["true_cfg_scale"], 4.0)
        self.assertEqual(len(call_kwargs["image"]), 1)


if __name__ == "__main__":
    unittest.main()
