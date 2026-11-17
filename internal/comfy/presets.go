package comfy

import "story-canvas/internal/models"

// BuiltinWorkflowPresets returns starter ComfyUI API workflow templates
// that users can immediately inspect, customize, or replace with their own exported API JSONs.
func BuiltinWorkflowPresets() []models.ComfyWorkflow {
	return []models.ComfyWorkflow{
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
