package comfy

import "story-canvas/internal/models"

// BuiltinWorkflowPresets returns starter ComfyUI API workflow templates
// that users can immediately inspect, customize, or replace with their own exported API JSONs.
func BuiltinWorkflowPresets() []models.ComfyWorkflow {
	return []models.ComfyWorkflow{
		{
			ID:          "preset-qwen21-pe-gguf",
			Name:        "Qwen-Image-2.1 + PE 智能润色文生图 (GGUF)",
			Category:    "t2i",
			Description: "内置 QwenImage21PromptEnhancer 动态计算宽高比例与 2.3MP 分辨率，支持显存自动释放",
			IsDefault:   false,
			WorkflowJSON: `{
  "107": {
    "inputs": {
      "text": "Hyper-realistic AAA game cinematic screenshot, shot on 35mm lens, deep atmospheric perspective."
    },
    "class_type": "Text",
    "_meta": {
      "title": "user prompt"
    }
  },
  "140": {
    "inputs": {
      "images": ["191", 0]
    },
    "class_type": "PreviewImage",
    "_meta": {
      "title": "预览图像"
    }
  },
  "167": {
    "inputs": {
      "clip_name": "qwen3vl_8b_bf16.safetensors",
      "type": "qwen_image",
      "device": "default"
    },
    "class_type": "CLIPLoader",
    "_meta": {
      "title": "加载CLIP"
    }
  },
  "168": {
    "inputs": {
      "vae_name": "qwen_image_2.1_vae_bf16.safetensors"
    },
    "class_type": "VAELoader",
    "_meta": {
      "title": "加载VAE"
    }
  },
  "186": {
    "inputs": {
      "unet_name": "qwen_image_2.1_bf16.safetensors",
      "weight_dtype": "default"
    },
    "class_type": "UNETLoader",
    "_meta": {
      "title": "UNet加载器"
    }
  },
  "189": {
    "inputs": {
      "add_noise": "enable",
      "noise_seed": 157837549079443,
      "steps": 25,
      "cfg": 1,
      "sampler_name": "euler",
      "scheduler": "simple",
      "start_at_step": 0,
      "end_at_step": 9999,
      "return_with_leftover_noise": "disable",
      "model": ["186", 0],
      "positive": ["241", 0],
      "negative": ["242", 1],
      "latent_image": ["242", 2]
    },
    "class_type": "KSamplerAdvanced",
    "_meta": {
      "title": "K采样器（高级）"
    }
  },
  "191": {
    "inputs": {
      "samples": ["189", 0],
      "vae": ["168", 0]
    },
    "class_type": "VAEDecode",
    "_meta": {
      "title": "VAE解码"
    }
  },
  "213": {
    "inputs": {
      "Prompt": ["107", 0],
      "Task": "Auto (by images)",
      "Seed": -1,
      "Use Cache": true,
      "Target Megapixels": 2.3,
      "Aspect Ratio": "Auto (model decides)",
      "Prompt Count": 1,
      "Output Language": "Auto (official)",
      "pe_model": ["235", 0]
    },
    "class_type": "QwenImage21PromptEnhancer",
    "_meta": {
      "title": "Qwen Image 2.1 Prompt Enhancer"
    }
  },
  "235": {
    "inputs": {
      "T2I GGUF": "GGUF/prithivMLmods/Qwen-Image-2.1-PE-T2I-GGUF/Qwen-Image-2.1-PE-T2I.BF16.gguf",
      "I2I GGUF": "GGUF/prithivMLmods/Qwen-Image-2.1-PE-I2I-GGUF/Qwen-Image-2.1-PE-I2I.BF16.gguf",
      "Vision Model": "Qwen-Image-2.1-PE-I2I.mmproj-bf16.gguf",
      "GPU Offload Layers": 256,
      "Context Length": "16384",
      "System Prompt File": "",
      "Thinking": true,
      "Unload Model After Generation": true,
      "Plan Tokens": 799
    },
    "class_type": "QwenImage21PELoaderGGUF",
    "_meta": {
      "title": "Qwen Image 2.1 PE Loader (GGUF)"
    }
  },
  "241": {
    "inputs": {
      "conditioning": ["242", 0],
      "clip": ["167", 0]
    },
    "class_type": "PromptEnhancerReleaseTextEncoder",
    "_meta": {
      "title": "Release Text Encoder (VRAM)"
    }
  },
  "242": {
    "inputs": {
      "prompts": ["256", 0],
      "negative_prompt": "",
      "resolution": 1024,
      "width": ["213", 4],
      "height": ["213", 5],
      "clip": ["167", 0],
      "vae": ["168", 0]
    },
    "class_type": "QwenImage21TextEncodeList",
    "_meta": {
      "title": "Text Encode Qwen Image 2.1 (List)"
    }
  },
  "256": {
    "inputs": {
      "text_0": "",
      "text": ["213", 0]
    },
    "class_type": "ShowText|pysssss",
    "_meta": {
      "title": "Show Text 🐍"
    }
  }
}`,
			Mapping: models.ComfyWorkflowMapping{
				Prompt:         &models.ComfyFieldRef{NodeID: "107", Field: "text"},
				NegativePrompt: &models.ComfyFieldRef{NodeID: "242", Field: "negative_prompt"},
				AspectRatio:    &models.ComfyFieldRef{NodeID: "213", Field: "Aspect Ratio"},
				Megapixels:     &models.ComfyFieldRef{NodeID: "213", Field: "Target Megapixels"},
				Seed:           &models.ComfyFieldRef{NodeID: "189", Field: "noise_seed"},
				Steps:          &models.ComfyFieldRef{NodeID: "189", Field: "steps"},
				CFG:            &models.ComfyFieldRef{NodeID: "189", Field: "cfg"},
				OutputNodeID:   "140",
			},
		},
		{
			ID:          "preset-qwen21-pe-edit",
			Name:        "Qwen-Image-2.1 + PE 参考图编辑 / 融合 (GGUF)",
			Category:    "edit",
			Description: "与文生图分开的独立多模态编辑工作流：内置 10 路 LoadImage 连线至 Image 1~10 与 image_1~10（自动适配 1~10 张参考图，空闲槽位自动断线跳过）",
			IsDefault:   false,
			WorkflowJSON: `{
  "107": {
    "inputs": {
      "text": "Keep the character appearance consistent with <image1>, place them in a cinematic bamboo forest at dusk."
    },
    "class_type": "Text",
    "_meta": {
      "title": "user prompt"
    }
  },
  "140": {
    "inputs": {
      "images": ["191", 0]
    },
    "class_type": "PreviewImage",
    "_meta": {
      "title": "预览图像"
    }
  },
  "167": {
    "inputs": {
      "clip_name": "qwen3vl_8b_bf16.safetensors",
      "type": "qwen_image",
      "device": "default"
    },
    "class_type": "CLIPLoader",
    "_meta": {
      "title": "加载CLIP"
    }
  },
  "168": {
    "inputs": {
      "vae_name": "qwen_image_2.1_vae_bf16.safetensors"
    },
    "class_type": "VAELoader",
    "_meta": {
      "title": "加载VAE"
    }
  },
  "186": {
    "inputs": {
      "unet_name": "qwen_image_2.1_bf16.safetensors",
      "weight_dtype": "default"
    },
    "class_type": "UNETLoader",
    "_meta": {
      "title": "UNet加载器"
    }
  },
  "189": {
    "inputs": {
      "add_noise": "enable",
      "noise_seed": 157837549079443,
      "steps": 25,
      "cfg": 1,
      "sampler_name": "euler",
      "scheduler": "simple",
      "start_at_step": 0,
      "end_at_step": 9999,
      "return_with_leftover_noise": "disable",
      "model": ["186", 0],
      "positive": ["241", 0],
      "negative": ["242", 1],
      "latent_image": ["242", 2]
    },
    "class_type": "KSamplerAdvanced",
    "_meta": {
      "title": "K采样器（高级）"
    }
  },
  "191": {
    "inputs": {
      "samples": ["189", 0],
      "vae": ["168", 0]
    },
    "class_type": "VAEDecode",
    "_meta": {
      "title": "VAE解码"
    }
  },
  "213": {
    "inputs": {
      "Image 1": ["257", 0],
      "Image 2": ["258", 0],
      "Image 3": ["259", 0],
      "Image 4": ["260", 0],
      "Image 5": ["261", 0],
      "Image 6": ["262", 0],
      "Image 7": ["263", 0],
      "Image 8": ["264", 0],
      "Image 9": ["265", 0],
      "Image 10": ["266", 0],
      "Prompt": ["107", 0],
      "Task": "Auto (by images)",
      "Seed": -1,
      "Use Cache": true,
      "Target Megapixels": 2.3,
      "Aspect Ratio": "Auto (model decides)",
      "Prompt Count": 1,
      "Output Language": "Auto (official)",
      "pe_model": ["235", 0]
    },
    "class_type": "QwenImage21PromptEnhancer",
    "_meta": {
      "title": "Qwen Image 2.1 Prompt Enhancer"
    }
  },
  "235": {
    "inputs": {
      "T2I GGUF": "GGUF/prithivMLmods/Qwen-Image-2.1-PE-T2I-GGUF/Qwen-Image-2.1-PE-T2I.BF16.gguf",
      "I2I GGUF": "GGUF/prithivMLmods/Qwen-Image-2.1-PE-I2I-GGUF/Qwen-Image-2.1-PE-I2I.BF16.gguf",
      "Vision Model": "Qwen-Image-2.1-PE-I2I.mmproj-bf16.gguf",
      "GPU Offload Layers": 256,
      "Context Length": "16384",
      "System Prompt File": "",
      "Thinking": true,
      "Unload Model After Generation": true,
      "Plan Tokens": 799
    },
    "class_type": "QwenImage21PELoaderGGUF",
    "_meta": {
      "title": "Qwen Image 2.1 PE Loader (GGUF)"
    }
  },
  "241": {
    "inputs": {
      "conditioning": ["242", 0],
      "clip": ["167", 0]
    },
    "class_type": "PromptEnhancerReleaseTextEncoder",
    "_meta": {
      "title": "Release Text Encoder (VRAM)"
    }
  },
  "242": {
    "inputs": {
      "prompts": ["256", 0],
      "negative_prompt": "",
      "resolution": 1024,
      "width": ["213", 4],
      "height": ["213", 5],
      "clip": ["167", 0],
      "vae": ["168", 0],
      "image_1": ["257", 0],
      "image_2": ["258", 0],
      "image_3": ["259", 0],
      "image_4": ["260", 0],
      "image_5": ["261", 0],
      "image_6": ["262", 0],
      "image_7": ["263", 0],
      "image_8": ["264", 0],
      "image_9": ["265", 0],
      "image_10": ["266", 0]
    },
    "class_type": "QwenImage21TextEncodeList",
    "_meta": {
      "title": "Text Encode Qwen Image 2.1 (List)"
    }
  },
  "256": {
    "inputs": {
      "text_0": "",
      "text": ["213", 0]
    },
    "class_type": "ShowText|pysssss",
    "_meta": {
      "title": "Show Text 🐍"
    }
  },
  "257": { "inputs": { "image": "ref1.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_1" } },
  "258": { "inputs": { "image": "ref2.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_2" } },
  "259": { "inputs": { "image": "ref3.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_3" } },
  "260": { "inputs": { "image": "ref4.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_4" } },
  "261": { "inputs": { "image": "ref5.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_5" } },
  "262": { "inputs": { "image": "ref6.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_6" } },
  "263": { "inputs": { "image": "ref7.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_7" } },
  "264": { "inputs": { "image": "ref8.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_8" } },
  "265": { "inputs": { "image": "ref9.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_9" } },
  "266": { "inputs": { "image": "ref10.png", "upload": "image" }, "class_type": "LoadImage", "_meta": { "title": "SC_IMAGE_10" } }
}`,
			Mapping: models.ComfyWorkflowMapping{
				Prompt:             &models.ComfyFieldRef{NodeID: "107", Field: "text"},
				NegativePrompt:     &models.ComfyFieldRef{NodeID: "242", Field: "negative_prompt"},
				AspectRatio:        &models.ComfyFieldRef{NodeID: "213", Field: "Aspect Ratio"},
				Megapixels:         &models.ComfyFieldRef{NodeID: "213", Field: "Target Megapixels"},
				Seed:               &models.ComfyFieldRef{NodeID: "189", Field: "noise_seed"},
				Steps:              &models.ComfyFieldRef{NodeID: "189", Field: "steps"},
				CFG:                &models.ComfyFieldRef{NodeID: "189", Field: "cfg"},
				Images: []models.ComfyFieldRef{
					{NodeID: "257", Field: "image"},
					{NodeID: "258", Field: "image"},
					{NodeID: "259", Field: "image"},
					{NodeID: "260", Field: "image"},
					{NodeID: "261", Field: "image"},
					{NodeID: "262", Field: "image"},
					{NodeID: "263", Field: "image"},
					{NodeID: "264", Field: "image"},
					{NodeID: "265", Field: "image"},
					{NodeID: "266", Field: "image"},
				},
				DetachUnusedImages: true,
				OutputNodeID:       "140",
			},
		},
		{
			ID:        "preset-t2i-standard",
			Name:      "标准文生图模板 (KSampler / Qwen / Flux)",
			Category:  "t2i",
			IsDefault: true,
			WorkflowJSON: `{
  "1": {
    "class_type": "CheckpointLoaderSimple",
    "inputs": {
      "ckpt_name": "v1-5-pruned-emaonly.safetensors"
    },
    "_meta": {
      "title": "加载基础模型"
    }
  },
  "2": {
    "class_type": "CLIPTextEncode",
    "inputs": {
      "text": "masterpiece, best quality, cinematic lighting",
      "clip": ["1", 1]
    },
    "_meta": {
      "title": "SC_PROMPT"
    }
  },
  "3": {
    "class_type": "CLIPTextEncode",
    "inputs": {
      "text": "low quality, blurry, watermark, deformed",
      "clip": ["1", 1]
    },
    "_meta": {
      "title": "SC_NEG_PROMPT"
    }
  },
  "4": {
    "class_type": "EmptySD3LatentImage",
    "inputs": {
      "width": 1024,
      "height": 1024,
      "batch_size": 1
    },
    "_meta": {
      "title": "SC_SIZE"
    }
  },
  "5": {
    "class_type": "KSampler",
    "inputs": {
      "seed": 123456789,
      "steps": 28,
      "cfg": 4.0,
      "sampler_name": "euler",
      "scheduler": "simple",
      "denoise": 1.0,
      "model": ["1", 0],
      "positive": ["2", 0],
      "negative": ["3", 0],
      "latent_image": ["4", 0]
    },
    "_meta": {
      "title": "SC_SAMPLER"
    }
  },
  "6": {
    "class_type": "VAEDecode",
    "inputs": {
      "samples": ["5", 0],
      "vae": ["1", 2]
    },
    "_meta": {
      "title": "VAE解码"
    }
  },
  "7": {
    "class_type": "SaveImage",
    "inputs": {
      "filename_prefix": "StoryCanvas_T2I",
      "images": ["6", 0]
    },
    "_meta": {
      "title": "SC_OUTPUT"
    }
  }
}`,
			Mapping: models.ComfyWorkflowMapping{
				Prompt:         &models.ComfyFieldRef{NodeID: "2", Field: "text"},
				NegativePrompt: &models.ComfyFieldRef{NodeID: "3", Field: "text"},
				Width:          &models.ComfyFieldRef{NodeID: "4", Field: "width"},
				Height:         &models.ComfyFieldRef{NodeID: "4", Field: "height"},
				Seed:           &models.ComfyFieldRef{NodeID: "5", Field: "seed"},
				Steps:          &models.ComfyFieldRef{NodeID: "5", Field: "steps"},
				CFG:            &models.ComfyFieldRef{NodeID: "5", Field: "cfg"},
				OutputNodeID:   "7",
			},
		},
		{
			ID:        "preset-edit-single",
			Name:      "单图参考 / 编辑模板 (LoadImage + 图生图)",
			Category:  "edit",
			IsDefault: true,
			WorkflowJSON: `{
  "1": {
    "class_type": "CheckpointLoaderSimple",
    "inputs": {
      "ckpt_name": "v1-5-pruned-emaonly.safetensors"
    },
    "_meta": {
      "title": "加载基础模型"
    }
  },
  "2": {
    "class_type": "LoadImage",
    "inputs": {
      "image": "example.png",
      "upload": "image"
    },
    "_meta": {
      "title": "SC_IMAGE_1"
    }
  },
  "3": {
    "class_type": "VAEEncode",
    "inputs": {
      "pixels": ["2", 0],
      "vae": ["1", 2]
    },
    "_meta": {
      "title": "VAE编码参考图"
    }
  },
  "4": {
    "class_type": "CLIPTextEncode",
    "inputs": {
      "text": "keep character consistency, cinematic scene",
      "clip": ["1", 1]
    },
    "_meta": {
      "title": "SC_PROMPT"
    }
  },
  "5": {
    "class_type": "CLIPTextEncode",
    "inputs": {
      "text": "low quality, blurry, bad anatomy",
      "clip": ["1", 1]
    },
    "_meta": {
      "title": "SC_NEG_PROMPT"
    }
  },
  "6": {
    "class_type": "KSampler",
    "inputs": {
      "seed": 987654321,
      "steps": 28,
      "cfg": 4.0,
      "sampler_name": "euler",
      "scheduler": "simple",
      "denoise": 0.75,
      "model": ["1", 0],
      "positive": ["4", 0],
      "negative": ["5", 0],
      "latent_image": ["3", 0]
    },
    "_meta": {
      "title": "SC_SAMPLER"
    }
  },
  "7": {
    "class_type": "VAEDecode",
    "inputs": {
      "samples": ["6", 0],
      "vae": ["1", 2]
    },
    "_meta": {
      "title": "VAE解码"
    }
  },
  "8": {
    "class_type": "SaveImage",
    "inputs": {
      "filename_prefix": "StoryCanvas_Edit",
      "images": ["7", 0]
    },
    "_meta": {
      "title": "SC_OUTPUT"
    }
  }
}`,
			Mapping: models.ComfyWorkflowMapping{
				Prompt:         &models.ComfyFieldRef{NodeID: "4", Field: "text"},
				NegativePrompt: &models.ComfyFieldRef{NodeID: "5", Field: "text"},
				Seed:           &models.ComfyFieldRef{NodeID: "6", Field: "seed"},
				Steps:          &models.ComfyFieldRef{NodeID: "6", Field: "steps"},
				CFG:            &models.ComfyFieldRef{NodeID: "6", Field: "cfg"},
				Images: []models.ComfyFieldRef{
					{NodeID: "2", Field: "image"},
				},
				OutputNodeID: "8",
			},
		},
		{
			ID:        "preset-multi-ref",
			Name:      "多参考图融合模板 (双 LoadImage + Qwen/Flux Edit)",
			Category:  "multi",
			IsDefault: true,
			WorkflowJSON: `{
  "1": {
    "class_type": "CheckpointLoaderSimple",
    "inputs": {
      "ckpt_name": "v1-5-pruned-emaonly.safetensors"
    },
    "_meta": {
      "title": "加载基础模型"
    }
  },
  "2": {
    "class_type": "LoadImage",
    "inputs": {
      "image": "ref1.png",
      "upload": "image"
    },
    "_meta": {
      "title": "SC_IMAGE_1"
    }
  },
  "3": {
    "class_type": "LoadImage",
    "inputs": {
      "image": "ref2.png",
      "upload": "image"
    },
    "_meta": {
      "title": "SC_IMAGE_2"
    }
  },
  "4": {
    "class_type": "EmptySD3LatentImage",
    "inputs": {
      "width": 1024,
      "height": 1024,
      "batch_size": 1
    },
    "_meta": {
      "title": "SC_SIZE"
    }
  },
  "5": {
    "class_type": "CLIPTextEncode",
    "inputs": {
      "text": "combine character from image 1 and scene from image 2",
      "clip": ["1", 1]
    },
    "_meta": {
      "title": "SC_PROMPT"
    }
  },
  "6": {
    "class_type": "CLIPTextEncode",
    "inputs": {
      "text": "low quality, blurry, distorted",
      "clip": ["1", 1]
    },
    "_meta": {
      "title": "SC_NEG_PROMPT"
    }
  },
  "7": {
    "class_type": "KSampler",
    "inputs": {
      "seed": 135792468,
      "steps": 28,
      "cfg": 4.0,
      "sampler_name": "euler",
      "scheduler": "simple",
      "denoise": 1.0,
      "model": ["1", 0],
      "positive": ["5", 0],
      "negative": ["6", 0],
      "latent_image": ["4", 0]
    },
    "_meta": {
      "title": "SC_SAMPLER"
    }
  },
  "8": {
    "class_type": "VAEDecode",
    "inputs": {
      "samples": ["7", 0],
      "vae": ["1", 2]
    },
    "_meta": {
      "title": "VAE解码"
    }
  },
  "9": {
    "class_type": "SaveImage",
    "inputs": {
      "filename_prefix": "StoryCanvas_Multi",
      "images": ["8", 0]
    },
    "_meta": {
      "title": "SC_OUTPUT"
    }
  }
}`,
			Mapping: models.ComfyWorkflowMapping{
				Prompt:         &models.ComfyFieldRef{NodeID: "5", Field: "text"},
				NegativePrompt: &models.ComfyFieldRef{NodeID: "6", Field: "text"},
				Width:          &models.ComfyFieldRef{NodeID: "4", Field: "width"},
				Height:         &models.ComfyFieldRef{NodeID: "4", Field: "height"},
				Seed:           &models.ComfyFieldRef{NodeID: "7", Field: "seed"},
				Steps:          &models.ComfyFieldRef{NodeID: "7", Field: "steps"},
				CFG:            &models.ComfyFieldRef{NodeID: "7", Field: "cfg"},
				Images: []models.ComfyFieldRef{
					{NodeID: "2", Field: "image"},
					{NodeID: "3", Field: "image"},
				},
				OutputNodeID: "9",
			},
		},
	}
}
