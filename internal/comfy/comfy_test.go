package comfy

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"smart-alliance/internal/models"
)

const sampleAPIT2IWorkflow = `{
  "3": {
    "class_type": "KSampler",
    "inputs": {
      "seed": 12345,
      "steps": 28,
      "cfg": 3.5,
      "sampler_name": "euler",
      "scheduler": "simple",
      "denoise": 1.0,
      "model": ["4", 0],
      "positive": ["6", 0],
      "negative": ["7", 0],
      "latent_image": ["5", 0]
    },
    "_meta": { "title": "KSampler" }
  },
  "5": {
    "class_type": "EmptySD3LatentImage",
    "inputs": { "width": 1024, "height": 1024, "batch_size": 1 },
    "_meta": { "title": "Empty Latent" }
  },
  "6": {
    "class_type": "CLIPTextEncode",
    "inputs": { "text": ["45", 0], "clip": ["4", 1] },
    "_meta": { "title": "Positive Encode" }
  },
  "7": {
    "class_type": "CLIPTextEncode",
    "inputs": { "text": "low quality", "clip": ["4", 1] },
    "_meta": { "title": "Negative Encode" }
  },
  "9": {
    "class_type": "SaveImage",
    "inputs": { "filename_prefix": "StoryCanvas", "images": ["8", 0] },
    "_meta": { "title": "Save Image" }
  },
  "14": {
    "class_type": "LoadImage",
    "inputs": { "image": "example1.png" },
    "_meta": { "title": "SC_IMAGE_1" }
  },
  "19": {
    "class_type": "LoadImage",
    "inputs": { "image": "example2.png" },
    "_meta": { "title": "SC_IMAGE_2" }
  },
  "45": {
    "class_type": "PrimitiveString",
    "inputs": { "value": "initial prompt" },
    "_meta": { "title": "Prompt Source" }
  }
}`

func TestRejectUIFormatJSON(t *testing.T) {
	uiJSON := `{"last_node_id": 10, "nodes": [{"id": 1, "type": "KSampler"}], "links": [[1, 1, 0, 2, 0, "LATENT"]]}`
	_, err := ParseAndAnalyzeWorkflow(uiJSON)
	if err == nil || !strings.Contains(err.Error(), "Export (API)") {
		t.Fatalf("expected UI format rejection error, got: %v", err)
	}
}

func TestParseAndAutoDetectWithLinkPenetration(t *testing.T) {
	summary, err := ParseAndAnalyzeWorkflow(sampleAPIT2IWorkflow)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}
	if summary.SuggestedCategory != "multi" {
		t.Fatalf("expected suggested_category='multi' (2 LoadImage nodes), got %q", summary.SuggestedCategory)
	}

	m := summary.SuggestedMapping
	// 节点 6 的 text 连到了节点 45 的 value，应自动穿透识别到 45.value
	if m.Prompt == nil || m.Prompt.NodeID != "45" || m.Prompt.Field != "value" {
		t.Fatalf("expected penetrative prompt mapping to 45.value, got %+v", m.Prompt)
	}
	if m.NegativePrompt == nil || m.NegativePrompt.NodeID != "7" || m.NegativePrompt.Field != "text" {
		t.Fatalf("expected negative prompt mapping to 7.text, got %+v", m.NegativePrompt)
	}
	if m.Width == nil || m.Width.NodeID != "5" || m.Height == nil || m.Height.NodeID != "5" {
		t.Fatalf("expected width/height mapping on node 5, got w=%+v h=%+v", m.Width, m.Height)
	}
	if m.Seed == nil || m.Seed.NodeID != "3" || m.Steps == nil || m.Steps.NodeID != "3" {
		t.Fatalf("expected seed/steps mapping on node 3, got seed=%+v steps=%+v", m.Seed, m.Steps)
	}
	if len(m.Images) != 2 || m.Images[0].NodeID != "14" || m.Images[1].NodeID != "19" {
		t.Fatalf("expected 2 LoadImage mappings [14, 19], got %+v", m.Images)
	}
	if m.OutputNodeID != "9" {
		t.Fatalf("expected OutputNodeID='9', got %q", m.OutputNodeID)
	}

	// 测试注入执行参数（含随机 seed 生成与多图注入）
	graph, seedUsed, err := BuildExecutablePrompt(sampleAPIT2IWorkflow, m, ExecParams{
		Prompt:         "水墨仙侠少年",
		NegativePrompt: "模糊，畸形",
		Width:          1344,
		Height:         768,
		Steps:          40,
		CFG:            4.5,
		Seed:           -1,
		UploadedImages: []string{"up_1.png", "up_2.png"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt failed: %v", err)
	}
	if seedUsed <= 0 {
		t.Fatalf("expected positive random seed, got %d", seedUsed)
	}

	n45 := graph["45"].(map[string]any)["inputs"].(map[string]any)
	if n45["value"] != "水墨仙侠少年" {
		t.Fatalf("expected prompt injected into 45.value, got %v", n45["value"])
	}
	n14 := graph["14"].(map[string]any)["inputs"].(map[string]any)
	n19 := graph["19"].(map[string]any)["inputs"].(map[string]any)
	if n14["image"] != "up_1.png" || n19["image"] != "up_2.png" {
		t.Fatalf("expected uploaded images injected, got %v, %v", n14["image"], n19["image"])
	}
}

func TestQwenImage21PEWorkflowMultiHopAndDynamicSize(t *testing.T) {
	const qwenJSON = `{
  "107": {"inputs": {"text": "initial"}, "class_type": "Text", "_meta": {"title": "user prompt"}},
  "140": {"inputs": {"images": ["191", 0]}, "class_type": "PreviewImage", "_meta": {"title": "预览图像"}},
  "167": {"inputs": {"clip_name": "qwen3vl_8b_bf16.safetensors", "type": "qwen_image"}, "class_type": "CLIPLoader"},
  "168": {"inputs": {"vae_name": "qwen_image_2.1_vae_bf16.safetensors"}, "class_type": "VAELoader"},
  "186": {"inputs": {"unet_name": "qwen_image_2.1_bf16.safetensors"}, "class_type": "UNETLoader"},
  "189": {"inputs": {"noise_seed": 157837549079443, "steps": 25, "cfg": 1, "model": ["186", 0], "positive": ["241", 0], "negative": ["242", 1], "latent_image": ["242", 2]}, "class_type": "KSamplerAdvanced"},
  "191": {"inputs": {"samples": ["189", 0], "vae": ["168", 0]}, "class_type": "VAEDecode"},
  "213": {"inputs": {"Prompt": ["107", 0], "Task": "Auto (by images)", "Seed": -1, "Target Megapixels": 2.3, "Aspect Ratio": "Auto (model decides)"}, "class_type": "QwenImage21PromptEnhancer"},
  "241": {"inputs": {"conditioning": ["242", 0], "clip": ["167", 0]}, "class_type": "PromptEnhancerReleaseTextEncoder"},
  "242": {"inputs": {"prompts": ["256", 0], "negative_prompt": "", "resolution": 1024, "width": ["213", 4], "height": ["213", 5], "clip": ["167", 0], "vae": ["168", 0]}, "class_type": "QwenImage21TextEncodeList"},
  "256": {"inputs": {"text_0": "", "text": ["213", 0]}, "class_type": "ShowText|pysssss"}
}`

	summary, err := ParseAndAnalyzeWorkflow(qwenJSON)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed on Qwen PE workflow: %v", err)
	}

	m := summary.SuggestedMapping
	// 1. 验证 4 跳连线穿透：189(KSamplerAdvanced) -> 241 -> 242 -> 256(ShowText) -> 213(PE) -> 107(Text "user prompt")
	if m.Prompt == nil || m.Prompt.NodeID != "107" || m.Prompt.Field != "text" {
		t.Fatalf("expected multi-hop positive prompt traced to 107.text, got %+v", m.Prompt)
	}
	// 2. 验证反向提示词识别到 242.negative_prompt
	if m.NegativePrompt == nil || m.NegativePrompt.NodeID != "242" || m.NegativePrompt.Field != "negative_prompt" {
		t.Fatalf("expected negative prompt traced to 242.negative_prompt, got %+v", m.NegativePrompt)
	}
	// 3. 验证无固定数值 width/height 时不会误绑连线，但自动识别出 213 的 Aspect Ratio 与 Target Megapixels
	if m.Width != nil || m.Height != nil {
		t.Fatalf("expected nil fixed Width/Height for dynamic PE workflow, got w=%+v h=%+v", m.Width, m.Height)
	}
	if m.AspectRatio == nil || m.AspectRatio.NodeID != "213" || m.AspectRatio.Field != "Aspect Ratio" {
		t.Fatalf("expected AspectRatio mapped to 213.Aspect Ratio, got %+v", m.AspectRatio)
	}
	if m.Megapixels == nil || m.Megapixels.NodeID != "213" || m.Megapixels.Field != "Target Megapixels" {
		t.Fatalf("expected Megapixels mapped to 213.Target Megapixels, got %+v", m.Megapixels)
	}
	// 4. 验证采样器优先绑定到 189.noise_seed / steps / cfg（而非 213.Seed=-1）
	if m.Seed == nil || m.Seed.NodeID != "189" || m.Seed.Field != "noise_seed" {
		t.Fatalf("expected Seed mapped to 189.noise_seed, got %+v", m.Seed)
	}
	if m.Steps == nil || m.Steps.NodeID != "189" || m.CFG == nil || m.CFG.NodeID != "189" {
		t.Fatalf("expected Steps/CFG mapped to node 189, got steps=%+v cfg=%+v", m.Steps, m.CFG)
	}
	if m.OutputNodeID != "140" {
		t.Fatalf("expected OutputNodeID='140' (PreviewImage), got %q", m.OutputNodeID)
	}

	// 5. 测试执行注入：不传 Steps/CFG 时保留工作流原生的 25 步与 CFG=1；传入 16:9 与 1k 时自动更新 213 节点
	graph, _, err := BuildExecutablePrompt(qwenJSON, m, ExecParams{
		Prompt:      "孤舟蓑笠翁，独钓寒江雪",
		AspectRatio: "16:9",
		SizeTier:    "1k",
		Seed:        888888,
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt failed: %v", err)
	}

	n107 := graph["107"].(map[string]any)["inputs"].(map[string]any)
	if n107["text"] != "孤舟蓑笠翁，独钓寒江雪" {
		t.Fatalf("expected 107.text updated, got %v", n107["text"])
	}
	n213 := graph["213"].(map[string]any)["inputs"].(map[string]any)
	if n213["Aspect Ratio"] != "16:9" || n213["Target Megapixels"] != 1.0 {
		t.Fatalf("expected 213 Aspect Ratio='16:9' and Target Megapixels=1.0, got ar=%v mp=%v", n213["Aspect Ratio"], n213["Target Megapixels"])
	}
	n189 := graph["189"].(map[string]any)["inputs"].(map[string]any)
	if n189["steps"] != float64(25) || n189["cfg"] != float64(1) {
		t.Fatalf("expected workflow default steps=25 and cfg=1 preserved when not overridden, got steps=%v cfg=%v", n189["steps"], n189["cfg"])
	}
}

func TestSpecialWorkflowWithoutSizeStepsCFG(t *testing.T) {
	const minimalNoSizeNoStepCfg = `{
  "10": {
    "class_type": "Text",
    "inputs": { "text": "initial text" },
    "_meta": { "title": "SC_PROMPT" }
  },
  "20": {
    "class_type": "CustomBlackBoxImageNode",
    "inputs": {
      "prompt": ["10", 0],
      "seed": 1111
    },
    "_meta": { "title": "黑盒生图节点" }
  },
  "30": {
    "class_type": "PreviewImage",
    "inputs": { "images": ["20", 0] },
    "_meta": { "title": "预览" }
  }
}`
	summary, err := ParseAndAnalyzeWorkflow(minimalNoSizeNoStepCfg)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}
	m := summary.SuggestedMapping
	if m.Prompt == nil || m.Prompt.NodeID != "10" {
		t.Fatalf("expected prompt mapped to 10.text, got %+v", m.Prompt)
	}
	if m.Width != nil || m.Height != nil || m.AspectRatio != nil || m.Megapixels != nil {
		t.Fatalf("expected all size mappings nil for size-less workflow, got %+v", m)
	}
	if m.Steps != nil || m.CFG != nil {
		t.Fatalf("expected Steps and CFG mappings nil when node lacks them, got steps=%+v cfg=%+v", m.Steps, m.CFG)
	}
	if m.Seed == nil || m.Seed.NodeID != "20" || m.Seed.Field != "seed" {
		t.Fatalf("expected Seed mapped to 20.seed, got %+v", m.Seed)
	}

	graph, seedUsed, err := BuildExecutablePrompt(minimalNoSizeNoStepCfg, m, ExecParams{
		Prompt:      "水墨江湖",
		AspectRatio: "16:9",
		Width:       1344,
		Height:      768,
		Steps:       30,
		CFG:         7.0,
		Seed:        -1,
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt failed: %v", err)
	}
	if seedUsed <= 0 {
		t.Fatalf("expected valid positive seed")
	}
	n10 := graph["10"].(map[string]any)["inputs"].(map[string]any)
	if n10["text"] != "水墨江湖" {
		t.Fatalf("expected prompt injected, got %v", n10["text"])
	}
	n20 := graph["20"].(map[string]any)["inputs"].(map[string]any)
	if _, hasW := n20["width"]; hasW {
		t.Fatalf("must not inject non-existent width field")
	}
	if _, hasSteps := n20["steps"]; hasSteps {
		t.Fatalf("must not inject non-existent steps field")
	}
	if _, hasCfg := n20["cfg"]; hasCfg {
		t.Fatalf("must not inject non-existent cfg field")
	}
}

func TestUniversalWorkflowDetachUnusedImagesAndParamOverrides(t *testing.T) {
	const universalJSON = `{
  "10": {
    "class_type": "Text",
    "inputs": { "text": "base" },
    "_meta": { "title": "SC_PROMPT" }
  },
  "30": {
    "class_type": "LoadImage",
    "inputs": { "image": "old_ref1.png" },
    "_meta": { "title": "SC_IMAGE_1" }
  },
  "31": {
    "class_type": "ImageScaleToTotalPixels",
    "inputs": { "image": ["30", 0], "megapixels": 1.0 }
  },
  "32": {
    "class_type": "LoadImage",
    "inputs": { "image": "old_ref2.png" },
    "_meta": { "title": "SC_IMAGE_2" }
  },
  "213": {
    "class_type": "QwenImage21PromptEnhancer",
    "inputs": {
      "Prompt": ["10", 0],
      "Task": "Auto (by images)",
      "Output Language": "Auto (official)",
      "image1": ["31", 0],
      "image2": ["32", 0]
    }
  },
  "189": {
    "class_type": "KSamplerAdvanced",
    "inputs": {
      "noise_seed": 12345,
      "steps": 25,
      "cfg": 1,
      "sampler_name": "euler",
      "scheduler": "simple",
      "positive": ["213", 0]
    }
  },
  "140": {
    "class_type": "PreviewImage",
    "inputs": { "images": ["189", 0] }
  }
}`

	summary, err := ParseAndAnalyzeWorkflow(universalJSON)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}
	m := summary.SuggestedMapping
	if len(m.Images) != 2 {
		t.Fatalf("expected 2 LoadImage slots, got %+v", m.Images)
	}

	// 验证解析出了完整 Value
	for _, n := range summary.Nodes {
		if n.ID == "189" {
			foundSampler := false
			for _, f := range n.Fields {
				if f.Name == "sampler_name" && f.Value == "euler" {
					foundSampler = true
				}
			}
			if !foundSampler {
				t.Fatalf("expected full scalar Value='euler' on node 189 sampler_name")
			}
		}
	}

	// Case A: 0 张参考图 -> 自动剥离 30/31/32 节点及其在 213 上的可选连线，同时自由覆盖任意参数
	graph0, _, err := BuildExecutablePrompt(universalJSON, m, ExecParams{
		Category:       "universal",
		Prompt:         "雪夜孤城",
		Seed:           999,
		UploadedImages: nil,
		ParamOverrides: map[string]map[string]any{
			"189": {"sampler_name": "dpmpp_2m", "scheduler": "karras"},
			"213": {"Output Language": "Chinese"},
		},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt 0-img failed: %v", err)
	}
	if _, exists30 := graph0["30"]; exists30 {
		t.Fatalf("expected unused LoadImage #30 removed in universal 0-img mode")
	}
	if _, exists31 := graph0["31"]; exists31 {
		t.Fatalf("expected downstream scaler #31 removed when #30 unused")
	}
	if _, exists32 := graph0["32"]; exists32 {
		t.Fatalf("expected unused LoadImage #32 removed in universal 0-img mode")
	}
	n213_0 := graph0["213"].(map[string]any)["inputs"].(map[string]any)
	if _, hasImg1 := n213_0["image1"]; hasImg1 {
		t.Fatalf("expected detached image1 input on 213, still present: %v", n213_0["image1"])
	}
	if _, hasImg2 := n213_0["image2"]; hasImg2 {
		t.Fatalf("expected detached image2 input on 213, still present: %v", n213_0["image2"])
	}
	if n213_0["Output Language"] != "Chinese" {
		t.Fatalf("expected ParamOverrides Output Language='Chinese', got %v", n213_0["Output Language"])
	}
	n189_0 := graph0["189"].(map[string]any)["inputs"].(map[string]any)
	if n189_0["sampler_name"] != "dpmpp_2m" || n189_0["scheduler"] != "karras" {
		t.Fatalf("expected ParamOverrides on 189 applied, got sampler=%v scheduler=%v", n189_0["sampler_name"], n189_0["scheduler"])
	}

	// Case B: 1 张参考图 -> 保留 30 & 31 并注入 ref1.png，仅剥离未使用的 32 & 213.image2
	graph1, _, err := BuildExecutablePrompt(universalJSON, m, ExecParams{
		Category:       "universal",
		Prompt:         "将人物换成红衣",
		Seed:           1001,
		UploadedImages: []string{"uploaded_1.png"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt 1-img failed: %v", err)
	}
	n30_1 := graph1["30"].(map[string]any)["inputs"].(map[string]any)
	if n30_1["image"] != "uploaded_1.png" {
		t.Fatalf("expected 30.image='uploaded_1.png', got %v", n30_1["image"])
	}
	if _, exists31 := graph1["31"]; !exists31 {
		t.Fatalf("expected scaler #31 preserved when #30 used")
	}
	if _, exists32 := graph1["32"]; exists32 {
		t.Fatalf("expected unused LoadImage #32 removed in 1-img mode")
	}
	n213_1 := graph1["213"].(map[string]any)["inputs"].(map[string]any)
	if _, hasImg1 := n213_1["image1"]; !hasImg1 {
		t.Fatalf("expected 213.image1 preserved in 1-img mode")
	}
	if _, hasImg2 := n213_1["image2"]; hasImg2 {
		t.Fatalf("expected unused 213.image2 removed in 1-img mode")
	}
}

func TestObjectInfoEnrichmentMock(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/object_info/KSampler" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"KSampler": {
					"display_name": "K采样器",
					"category": "sampling",
					"input": {
						"required": {
							"sampler_name": [["euler", "dpmpp_2m"]],
							"cfg": ["FLOAT", {"default": 8.0, "min": 0.0, "max": 30.0, "step": 0.5}]
						},
						"optional": {}
					}
				}
			}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	summary, err := ParseAndAnalyzeWorkflow(`{
		"3": {
			"class_type": "KSampler",
			"inputs": { "sampler_name": "euler", "cfg": 7.0 }
		}
	}`)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	enriched := EnrichNodesWithObjectInfo(srv.URL, summary.Nodes)
	if len(enriched) != 1 || enriched[0].DisplayName != "K采样器" {
		t.Fatalf("expected DisplayName='K采样器', got %+v", enriched)
	}
	var gotCombo, gotCfg bool
	for _, f := range enriched[0].Fields {
		if f.Name == "sampler_name" && f.Type == "combo" && len(f.Options) == 2 {
			gotCombo = true
		}
		if f.Name == "cfg" && f.Min != nil && *f.Min == 0 && f.Max != nil && *f.Max == 30 && f.Step != nil && *f.Step == 0.5 {
			gotCfg = true
		}
	}
	if !gotCombo || !gotCfg {
		t.Fatalf("expected enriched combo & cfg bounds, got %+v", enriched[0].Fields)
	}
}

func TestComfyClientEndToEndMockServer(t *testing.T) {
	var pngBuf bytes.Buffer
	img := image.NewNRGBA(image.Rect(0, 0, 32, 32))
	img.SetNRGBA(0, 0, color.NRGBA{R: 80, G: 160, B: 240, A: 255})
	_ = png.Encode(&pngBuf, img)
	pngBytes := pngBuf.Bytes()

	mux := http.NewServeMux()
	mux.HandleFunc("/system_stats", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"system": map[string]any{"comfyui_version": "0.3.12"},
			"devices": []map[string]any{
				{"name": "NVIDIA RTX 5090", "vram_total": 34359738368.0, "vram_free": 25769803776.0},
			},
		})
	})
	mux.HandleFunc("/upload/image", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"name": "uploaded_ref.png", "subfolder": ""})
	})
	mux.HandleFunc("/prompt", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"prompt_id": "pid-001"})
	})
	mux.HandleFunc("/history/pid-001", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"pid-001": map[string]any{
				"status": map[string]any{"status_str": "success", "completed": true},
				"outputs": map[string]any{
					"9": map[string]any{
						"images": []map[string]any{
							{"filename": "ComfyUI_00001_.png", "subfolder": "", "type": "output"},
						},
					},
				},
			},
		})
	})
	mux.HandleFunc("/view", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(pngBytes)
	})

	srv := httptest.NewServer(mux)
	defer srv.Close()

	health := CheckHealth(srv.URL)
	if health.Status != "ready" || health.GPU != "NVIDIA RTX 5090" {
		t.Fatalf("unexpected health: %+v", health)
	}

	upName, err := UploadImage(srv.URL, "ref.png", pngBytes)
	if err != nil || upName != "uploaded_ref.png" {
		t.Fatalf("UploadImage failed: name=%q err=%v", upName, err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	outBytes, outFile, err := ExecuteWorkflow(ctx, srv.URL, map[string]any{}, "9", "task-test-1")
	if err != nil {
		t.Fatalf("ExecuteWorkflow failed: %v", err)
	}
	if outFile != "ComfyUI_00001_.png" || len(outBytes) != len(pngBytes) {
		t.Fatalf("unexpected output image: file=%q len=%d", outFile, len(outBytes))
	}
}

func TestRejectUploadedImagesWithoutLoadImageAndQwenEditPreset(t *testing.T) {
	const t2iJSON = `{
  "107": {"inputs": {"text": "base"}, "class_type": "Text", "_meta": {"title": "user prompt"}},
  "189": {"inputs": {"noise_seed": 1, "steps": 25, "cfg": 1, "positive": ["213", 0]}, "class_type": "KSamplerAdvanced"},
  "213": {"inputs": {"Prompt": ["107", 0], "Task": "Auto (by images)"}, "class_type": "QwenImage21PromptEnhancer"},
  "140": {"inputs": {"images": ["189", 0]}, "class_type": "PreviewImage"}
}`
	t2iSummary, err := ParseAndAnalyzeWorkflow(t2iJSON)
	if err != nil {
		t.Fatalf("parse t2iJSON failed: %v", err)
	}
	if _, _, err := BuildExecutablePrompt(t2iJSON, t2iSummary.SuggestedMapping, ExecParams{
		Prompt:         "使用image1生成",
		UploadedImages: []string{"uploaded_ref.png"},
		Seed:           42,
	}); err == nil {
		t.Fatalf("expected error when passing reference images to a pure T2I workflow with 0 LoadImage slots")
	}

	const edit10JSON = `{
  "107": {"inputs": {"text": "base"}, "class_type": "Text", "_meta": {"title": "user prompt"}},
  "213": {"inputs": {
    "Image 1": ["257", 0], "Image 2": ["258", 0], "Image 3": ["259", 0], "Image 4": ["260", 0], "Image 5": ["261", 0],
    "Image 6": ["262", 0], "Image 7": ["263", 0], "Image 8": ["264", 0], "Image 9": ["265", 0], "Image 10": ["266", 0],
    "Prompt": ["107", 0], "Task": "Auto (by images)"
  }, "class_type": "QwenImage21PromptEnhancer"},
  "242": {"inputs": {
    "prompts": ["213", 0], "negative_prompt": "",
    "image_1": ["257", 0], "image_2": ["258", 0], "image_3": ["259", 0], "image_4": ["260", 0], "image_5": ["261", 0],
    "image_6": ["262", 0], "image_7": ["263", 0], "image_8": ["264", 0], "image_9": ["265", 0], "image_10": ["266", 0]
  }, "class_type": "QwenImage21TextEncodeList"},
  "189": {"inputs": {"noise_seed": 1, "steps": 25, "cfg": 1, "positive": ["242", 0]}, "class_type": "KSamplerAdvanced"},
  "140": {"inputs": {"images": ["189", 0]}, "class_type": "PreviewImage"},
  "257": {"inputs": {"image": "r1.png"}, "class_type": "LoadImage"},
  "258": {"inputs": {"image": "r2.png"}, "class_type": "LoadImage"},
  "259": {"inputs": {"image": "r3.png"}, "class_type": "LoadImage"},
  "260": {"inputs": {"image": "r4.png"}, "class_type": "LoadImage"},
  "261": {"inputs": {"image": "r5.png"}, "class_type": "LoadImage"},
  "262": {"inputs": {"image": "r6.png"}, "class_type": "LoadImage"},
  "263": {"inputs": {"image": "r7.png"}, "class_type": "LoadImage"},
  "264": {"inputs": {"image": "r8.png"}, "class_type": "LoadImage"},
  "265": {"inputs": {"image": "r9.png"}, "class_type": "LoadImage"},
  "266": {"inputs": {"image": "r10.png"}, "class_type": "LoadImage"}
}`
	editSummary, err := ParseAndAnalyzeWorkflow(edit10JSON)
	if err != nil {
		t.Fatalf("parse edit10JSON failed: %v", err)
	}
	editMapping := editSummary.SuggestedMapping
	editMapping.DetachUnusedImages = true
	if len(editMapping.Images) != 10 {
		t.Fatalf("expected 10 LoadImage slots, got %d", len(editMapping.Images))
	}

	// 1 张参考图：自动注入 257，自动剥离空闲 258~266
	g1, _, err := BuildExecutablePrompt(edit10JSON, editMapping, ExecParams{
		Category:       "edit",
		Prompt:         "将 <image1> 人物置于竹林黄昏",
		UploadedImages: []string{"ref_one.png"},
		Seed:           100,
	})
	if err != nil {
		t.Fatalf("1-img failed: %v", err)
	}
	if g1["257"].(map[string]any)["inputs"].(map[string]any)["image"] != "ref_one.png" {
		t.Fatalf("expected 257.image='ref_one.png'")
	}
	if _, exists258 := g1["258"]; exists258 {
		t.Fatalf("expected unused LoadImage 258 detached when only 1 ref image supplied")
	}
	if _, exists266 := g1["266"]; exists266 {
		t.Fatalf("expected unused LoadImage 266 detached when only 1 ref image supplied")
	}
	if _, hasImg2 := g1["213"].(map[string]any)["inputs"].(map[string]any)["Image 2"]; hasImg2 {
		t.Fatalf("expected Image 2 link detached on 213")
	}

	// 9 张参考图：全部注入 257~265，仅剥离空闲 266
	nineImgs := []string{"r1.png", "r2.png", "r3.png", "r4.png", "r5.png", "r6.png", "r7.png", "r8.png", "r9.png"}
	g9, _, err := BuildExecutablePrompt(edit10JSON, editMapping, ExecParams{
		Category:       "edit",
		Prompt:         "融合 9 张参考图",
		UploadedImages: nineImgs,
		Seed:           101,
	})
	if err != nil {
		t.Fatalf("9-img failed: %v", err)
	}
	if g9["265"].(map[string]any)["inputs"].(map[string]any)["image"] != "r9.png" {
		t.Fatalf("expected 265.image='r9.png'")
	}
	if _, exists266 := g9["266"]; exists266 {
		t.Fatalf("expected unused LoadImage 266 detached when 9 ref images supplied")
	}
	if _, hasImg10 := g9["242"].(map[string]any)["inputs"].(map[string]any)["image_10"]; hasImg10 {
		t.Fatalf("expected image_10 link detached on 242 for 9 images")
	}

	// 10 张参考图：全部保留 257~266
	tenImgs := append(nineImgs, "r10.png")
	g10, _, err := BuildExecutablePrompt(edit10JSON, editMapping, ExecParams{
		Category:       "edit",
		Prompt:         "融合 10 张参考图",
		UploadedImages: tenImgs,
		Seed:           102,
	})
	if err != nil {
		t.Fatalf("10-img failed: %v", err)
	}
	if g10["266"].(map[string]any)["inputs"].(map[string]any)["image"] != "r10.png" {
		t.Fatalf("expected 266.image='r10.png'")
	}
}

func TestPreviewAnyComfySwitchAndResolutionSelector(t *testing.T) {
	const switchWorkflow = `{
  "13": {
    "class_type": "ResolutionSelector",
    "inputs": { "aspect_ratio": "16:9 (Widescreen)", "megapixels": 2, "multiple": 8 }
  },
  "459:452": {
    "class_type": "TextEncodeQwenImage21",
    "inputs": { "prompt": ["459:472", 0], "negative_prompt": "dim", "resolution": 1024 }
  },
  "459:472": {
    "class_type": "PreviewAny",
    "inputs": { "source": ["459:474", 0] }
  },
  "459:474": {
    "class_type": "ComfySwitchNode",
    "inputs": { "switch": false, "on_false": "original prompt", "on_true": ["459:471", 0] }
  },
  "459:471": {
    "class_type": "TextGenerate",
    "inputs": { "prompt": "ignored" }
  },
  "459:458": {
    "class_type": "KSampler",
    "inputs": { "seed": 111, "steps": 25, "cfg": 1, "positive": ["459:452", 0], "negative": ["459:452", 1] }
  },
  "489": {
    "class_type": "SaveImage",
    "inputs": { "images": ["459:458", 0] }
  }
}`
	summary, err := ParseAndAnalyzeWorkflow(switchWorkflow)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}
	m := summary.SuggestedMapping
	if m.Prompt == nil || m.Prompt.NodeID != "459:474" || m.Prompt.Field != "on_false" {
		t.Fatalf("expected Prompt traced to 459:474.on_false, got %+v", m.Prompt)
	}

	// auto 比例下应保留 ResolutionSelector 原有效枚举 "16:9 (Widescreen)"，不注入无效的 "Auto (model decides)"
	gAuto, _, err := BuildExecutablePrompt(switchWorkflow, m, ExecParams{
		Prompt:      "雨夜古街",
		AspectRatio: "auto",
		Seed:        42,
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt auto failed: %v", err)
	}
	if gAuto["13"].(map[string]any)["inputs"].(map[string]any)["aspect_ratio"] != "16:9 (Widescreen)" {
		t.Fatalf("expected ResolutionSelector aspect_ratio preserved under auto, got %v", gAuto["13"])
	}
	if gAuto["459:474"].(map[string]any)["inputs"].(map[string]any)["on_false"] != "雨夜古街" {
		t.Fatalf("expected prompt injected into 459:474.on_false")
	}

	// 显式选择 9:16 应映射为 "9:16 (Portrait Widescreen)"
	g916, _, err := BuildExecutablePrompt(switchWorkflow, m, ExecParams{
		Prompt:      "雨夜古街",
		AspectRatio: "9:16",
		Seed:        43,
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt 9:16 failed: %v", err)
	}
	if g916["13"].(map[string]any)["inputs"].(map[string]any)["aspect_ratio"] != "9:16 (Portrait Widescreen)" {
		t.Fatalf("expected 9:16 mapped to '9:16 (Portrait Widescreen)', got %v", g916["13"])
	}
}

func TestExecuteWorkflowFailFastOnNodeErrorsAndNoImage(t *testing.T) {
	// 1. /prompt 返回 HTTP 200 但带 node_errors 时立即报错
	srv1 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/prompt" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"prompt_id":   "pid-err",
				"node_errors": map[string]any{"13": map[string]any{"errors": []string{"Value not in list"}}},
			})
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv1.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if _, _, err := ExecuteWorkflow(ctx, srv1.URL, map[string]any{}, "489", "t-ne"); err == nil || !strings.Contains(err.Error(), "节点校验失败") {
		t.Fatalf("expected immediate node_errors failure, got %v", err)
	}

	// 2. ComfyUI completed=true 但仅输出文本节点（无图像）时立即报错，不死等超时
	srv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/prompt":
			_ = json.NewEncoder(w).Encode(map[string]any{"prompt_id": "pid-text-only"})
		case "/history/pid-text-only":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"pid-text-only": map[string]any{
					"status":  map[string]any{"status_str": "success", "completed": true},
					"outputs": map[string]any{"459:472": map[string]any{"text": []string{"only text"}}},
				},
			})
		}
	}))
	defer srv2.Close()

	ctx2, cancel2 := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel2()
	if _, _, err := ExecuteWorkflow(ctx2, srv2.URL, map[string]any{}, "489", "t-noimg"); err == nil || !strings.Contains(err.Error(), "未产生任何媒体输出") {
		t.Fatalf("expected immediate no-image failure, got %v", err)
	}
}

func TestObjectInfoV3DynamicComboSubFields(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/object_info/SaveImageAdvanced" {
			_, _ = w.Write([]byte(`{
				"SaveImageAdvanced": {
					"display_name": "Save Image Advanced",
					"category": "image",
					"input": {
						"required": {
							"format": ["COMFY_DYNAMICCOMBO_V3", {
								"options": [
									{
										"key": "png",
										"inputs": {
											"required": {
												"bit_depth": ["COMBO", {"options": ["8-bit", "16-bit"]}],
												"input_color_space": ["COMBO", {"options": ["sRGB"]}]
											}
										}
									},
									{
										"key": "exr",
										"inputs": {
											"required": {
												"bit_depth": ["COMBO", {"options": ["16-bit float", "32-bit float"]}],
												"input_color_space": ["COMBO", {"options": ["sRGB", "HDR"]}]
											}
										}
									}
								]
							}]
						}
					}
				}
			}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	nodes := []models.ComfyNodeInfo{{
		ID:        "489",
		ClassType: "SaveImageAdvanced",
		Fields: []models.ComfyNodeFieldInfo{
			{Name: "format", Type: "string", Value: "exr"},
			{Name: "format.bit_depth", Type: "string", Value: "32-bit float"},
			{Name: "format.input_color_space", Type: "string", Value: "HDR"},
		},
	}}
	enriched := EnrichNodesWithObjectInfo(srv.URL, nodes)
	fMap := map[string]models.ComfyNodeFieldInfo{}
	for _, f := range enriched[0].Fields {
		fMap[f.Name] = f
	}
	if fMap["format"].Type != "combo" || len(fMap["format"].Options) != 2 {
		t.Fatalf("expected format combo options [png, exr], got %+v", fMap["format"])
	}
	if fMap["format.bit_depth"].Type != "combo" || len(fMap["format.bit_depth"].Options) != 2 || fMap["format.bit_depth"].Options[1] != "32-bit float" {
		t.Fatalf("expected active exr branch options [16-bit float, 32-bit float] for format.bit_depth, got %+v", fMap["format.bit_depth"])
	}
	if fMap["format.input_color_space"].Type != "combo" || len(fMap["format.input_color_space"].Options) != 2 {
		t.Fatalf("expected active exr branch options [sRGB, HDR] for format.input_color_space, got %+v", fMap["format.input_color_space"])
	}
	if pngDepth := fMap["format.bit_depth"].BranchOptions["png"]; len(pngDepth) != 2 || pngDepth[0] != "8-bit" || pngDepth[1] != "16-bit" {
		t.Fatalf("expected png branch_options [8-bit, 16-bit] for format.bit_depth, got %+v", fMap["format.bit_depth"].BranchOptions)
	}
	if pngCS := fMap["format.input_color_space"].BranchOptions["png"]; len(pngCS) != 1 || pngCS[0] != "sRGB" {
		t.Fatalf("expected png branch_options [sRGB] for format.input_color_space, got %+v", fMap["format.input_color_space"].BranchOptions)
	}
}

func TestBypassIgnoredNodeRewiresLinks(t *testing.T) {
	wfJSON := `{
		"1": {
			"class_type": "CLIPTextEncode",
			"inputs": {"text": "hello"}
		},
		"459": {
			"class_type": "VAEDecode",
			"inputs": {}
		},
		"485": {
			"class_type": "ImageSDRToHDR",
			"inputs": {
				"image": ["459", 0],
				"algorithm": "reinhard"
			}
		},
		"489": {
			"class_type": "SaveImageAdvanced",
			"inputs": {
				"images": ["485", 0],
				"format": "png"
			}
		},
		"99": {
			"class_type": "OptionalStyle",
			"inputs": {"style": "cinematic"}
		},
		"100": {
			"class_type": "Consumer",
			"inputs": {"extra": ["99", 0], "main": ["459", 0]}
		}
	}`

	mapping := models.ComfyWorkflowMapping{
		Prompt:       &models.ComfyFieldRef{NodeID: "1", Field: "text"},
		OutputNodeID: "489",
		IgnoredNodes: []string{"485"},
	}
	out, _, err := BuildExecutablePrompt(wfJSON, mapping, ExecParams{
		Prompt:       "test prompt",
		IgnoredNodes: []string{"99"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt failed: %v", err)
	}

	if _, exists := out["485"]; exists {
		t.Fatalf("expected ignored node 485 to be removed from graph")
	}
	if _, exists := out["99"]; exists {
		t.Fatalf("expected ignored node 99 to be removed from graph")
	}

	node489, ok := out["489"].(map[string]any)
	if !ok {
		t.Fatalf("expected node 489 in graph")
	}
	inputs489 := node489["inputs"].(map[string]any)
	imgLink, ok := inputs489["images"].([]any)
	if !ok || len(imgLink) != 2 || imgLink[0] != "459" {
		t.Fatalf("expected node 489 images to be rewired to [459, 0], got %#v", inputs489["images"])
	}

	node100, ok := out["100"].(map[string]any)
	if !ok {
		t.Fatalf("expected node 100 in graph")
	}
	inputs100 := node100["inputs"].(map[string]any)
	if _, stillHasExtra := inputs100["extra"]; stillHasExtra {
		t.Fatalf("expected dangling input 'extra' referencing sourceless ignored node 99 to be deleted, got %#v", inputs100)
	}
	if _, hasMain := inputs100["main"]; !hasMain {
		t.Fatalf("expected unrelated input 'main' on node 100 to remain intact")
	}
}

func TestSingleSlotAutoExpandDynamicPorts(t *testing.T) {
	wfJSON := `{
		"1": {"class_type": "PrimitiveStringMultiline", "inputs": {"value": "edit"}},
		"470": {"class_type": "LoadImage", "inputs": {"image": "placeholder.png"}},
		"520": {
			"class_type": "TextGenerateV2",
			"inputs": {
				"prompt": ["1", 0],
				"images.image1": ["470", 0]
			}
		},
		"535": {
			"class_type": "TextEncodeQwenImage21",
			"inputs": {
				"prompt": ["520", 0],
				"images.image_1": ["470", 0]
			}
		},
		"461": {
			"class_type": "SaveImageAdvanced",
			"inputs": {"images": ["535", 0]}
		}
	}`

	summary, err := ParseAndAnalyzeWorkflow(wfJSON)
	if err != nil {
		t.Fatalf("ParseWorkflowJSON failed: %v", err)
	}
	if len(summary.SuggestedMapping.Images) != 1 || summary.SuggestedMapping.Images[0].NodeID != "470" {
		t.Fatalf("expected 1 LoadImage mapping [470], got %+v", summary.SuggestedMapping.Images)
	}

	out, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "multi",
		Prompt:         "merge three images",
		UploadedImages: []string{"a.png", "b.png", "c.png"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt failed: %v", err)
	}

	node470 := out["470"].(map[string]any)["inputs"].(map[string]any)
	if node470["image"] != "a.png" {
		t.Fatalf("expected 470 to have a.png, got %v", node470["image"])
	}
	nodeImg2 := out["auto_img_2"].(map[string]any)["inputs"].(map[string]any)
	if nodeImg2["image"] != "b.png" {
		t.Fatalf("expected auto_img_2 to have b.png, got %v", nodeImg2["image"])
	}
	nodeImg3 := out["auto_img_3"].(map[string]any)["inputs"].(map[string]any)
	if nodeImg3["image"] != "c.png" {
		t.Fatalf("expected auto_img_3 to have c.png, got %v", nodeImg3["image"])
	}

	inputs520 := out["520"].(map[string]any)["inputs"].(map[string]any)
	if l2, ok := inputs520["images.image2"].([]any); !ok || l2[0] != "auto_img_2" {
		t.Fatalf("expected 520 images.image2 -> auto_img_2, got %#v", inputs520["images.image2"])
	}
	if l3, ok := inputs520["images.image3"].([]any); !ok || l3[0] != "auto_img_3" {
		t.Fatalf("expected 520 images.image3 -> auto_img_3, got %#v", inputs520["images.image3"])
	}

	inputs535 := out["535"].(map[string]any)["inputs"].(map[string]any)
	if l2, ok := inputs535["images.image_2"].([]any); !ok || l2[0] != "auto_img_2" {
		t.Fatalf("expected 535 images.image_2 -> auto_img_2, got %#v", inputs535["images.image_2"])
	}
	if l3, ok := inputs535["images.image_3"].([]any); !ok || l3[0] != "auto_img_3" {
		t.Fatalf("expected 535 images.image_3 -> auto_img_3, got %#v", inputs535["images.image_3"])
	}
}

func TestMultiSlotOrderedAndAutoPruneWithoutZeroDetach(t *testing.T) {
	wfJSON := `{
		"1": {"class_type": "PrimitiveStringMultiline", "inputs": {"value": "edit"}},
		"470": {"class_type": "LoadImage", "inputs": {"image": "p1.png"}},
		"475": {"class_type": "LoadImage", "inputs": {"image": "p2.png"}},
		"523": {"class_type": "LoadImage", "inputs": {"image": "p3.png"}},
		"528": {"class_type": "LoadImage", "inputs": {"image": "p5.png"}},
		"526": {"class_type": "LoadImage", "inputs": {"image": "p6.png"}},
		"535": {
			"class_type": "TextEncodeQwenImage21",
			"inputs": {
				"prompt": ["1", 0],
				"images.image_1": ["470", 0],
				"images.image_2": ["475", 0],
				"images.image_3": ["523", 0],
				"images.image_4": ["528", 0],
				"images.image_5": ["526", 0]
			}
		},
		"461": {"class_type": "SaveImageAdvanced", "inputs": {"images": ["535", 0]}}
	}`

	summary, err := ParseAndAnalyzeWorkflow(wfJSON)
	if err != nil {
		t.Fatalf("ParseWorkflowJSON failed: %v", err)
	}
	imgs := summary.SuggestedMapping.Images
	if len(imgs) != 5 || imgs[3].NodeID != "528" || imgs[4].NodeID != "526" {
		t.Fatalf("expected slot-ordered images [470,475,523,528,526], got %+v", imgs)
	}

	// 传入 2 张图：保留 470, 475，自动剥离 523, 528, 526
	out2, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "multi",
		Prompt:         "two images",
		UploadedImages: []string{"u1.png", "u2.png"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt(2) failed: %v", err)
	}
	if _, exists := out2["523"]; exists {
		t.Fatalf("expected unused slot 523 to be detached")
	}
	if _, exists := out2["528"]; exists {
		t.Fatalf("expected unused slot 528 to be detached")
	}
	inputs535 := out2["535"].(map[string]any)["inputs"].(map[string]any)
	if _, exists := inputs535["images.image_3"]; exists {
		t.Fatalf("expected images.image_3 link to be removed")
	}

	// 传入 0 张图（非 universal）：不剥离 LoadImage 槽位
	out0, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "multi",
		Prompt:         "zero images",
		UploadedImages: nil,
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt(0) failed: %v", err)
	}
	if _, exists := out0["470"]; !exists {
		t.Fatalf("expected 470 to remain when 0 images passed to non-universal workflow")
	}
}

func TestVideoWorkflowDetectionAndGuideChainOrder(t *testing.T) {
	wfJSON := `{
		"164": {"class_type": "LoadImage", "inputs": {"image": "f0.png"}},
		"157": {"class_type": "LoadImage", "inputs": {"image": "f1.png"}},
		"159": {"class_type": "LoadImage", "inputs": {"image": "f2.png"}},
		"167": {"class_type": "LoadImage", "inputs": {"image": "f3.png"}},
		"170": {"class_type": "LoadVideo", "inputs": {"file": "orig.mp4"}},
		"171": {"class_type": "LoadAudio", "inputs": {"audio": "orig.mp3"}},
		"165": {
			"class_type": "MiniMaxH3ReferenceToVideo",
			"inputs": {
				"prompt": "camera orbit",
				"image": ["164", 0],
				"video": ["170", 0],
				"audio": ["171", 0]
			}
		},
		"168": {
			"class_type": "MiniMaxH3AddGuide",
			"inputs": {
				"previous_guide": ["165", 0],
				"image": ["157", 0],
				"frame_idx": 30
			}
		},
		"169": {
			"class_type": "MiniMaxH3AddGuide",
			"inputs": {
				"previous_guide": ["168", 0],
				"image": ["159", 0],
				"frame_idx": 60
			}
		},
		"166": {
			"class_type": "MiniMaxH3AddGuide",
			"inputs": {
				"previous_guide": ["169", 0],
				"image": ["167", 0],
				"frame_idx": 90
			}
		},
		"160": {
			"class_type": "SaveVideo",
			"inputs": {
				"video": ["166", 0],
				"filename_prefix": "minimax"
			}
		}
	}`

	summary, err := ParseAndAnalyzeWorkflow(wfJSON)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}
	if summary.SuggestedCategory != "video" {
		t.Fatalf("expected suggested_category 'video', got %q", summary.SuggestedCategory)
	}
	if summary.SuggestedMapping.OutputNodeID != "160" {
		t.Fatalf("expected output_node_id '160', got %q", summary.SuggestedMapping.OutputNodeID)
	}
	imgs := summary.SuggestedMapping.Images
	if len(imgs) != 4 || imgs[0].NodeID != "164" || imgs[1].NodeID != "157" || imgs[2].NodeID != "159" || imgs[3].NodeID != "167" {
		t.Fatalf("expected guide-chain topological order [164,157,159,167], got %+v", imgs)
	}

	out, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "video",
		Prompt:         "sunset shot",
		UploadedImages: []string{"u0.png", "u1.png"},
		UploadedVideos: []string{"ref.mp4"},
		UploadedAudio:  []string{"bgm.wav"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt failed: %v", err)
	}
	if out["164"].(map[string]any)["inputs"].(map[string]any)["image"] != "u0.png" {
		t.Fatalf("expected 164 image u0.png")
	}
	if out["157"].(map[string]any)["inputs"].(map[string]any)["image"] != "u1.png" {
		t.Fatalf("expected 157 image u1.png")
	}
	if _, exists := out["159"]; exists {
		t.Fatalf("expected unused LoadImage 159 to be detached")
	}
	if _, exists := out["167"]; exists {
		t.Fatalf("expected unused LoadImage 167 to be detached")
	}
	if _, exists := out["169"]; exists {
		t.Fatalf("expected bypassed AddGuide 169 to be removed")
	}
	if _, exists := out["166"]; exists {
		t.Fatalf("expected bypassed AddGuide 166 to be removed")
	}
	// SaveVideo 160 should now link directly to 168 (the last active AddGuide)
	saveVideoLink, ok := out["160"].(map[string]any)["inputs"].(map[string]any)["video"].([]any)
	if !ok || len(saveVideoLink) == 0 || saveVideoLink[0] != "168" {
		t.Fatalf("expected SaveVideo 160 to rewire to 168, got %#v", out["160"])
	}
	if out["170"].(map[string]any)["inputs"].(map[string]any)["file"] != "ref.mp4" {
		t.Fatalf("expected LoadVideo 170 file to be ref.mp4, got %#v", out["170"])
	}
	if out["171"].(map[string]any)["inputs"].(map[string]any)["audio"] != "bgm.wav" {
		t.Fatalf("expected LoadAudio 171 audio to be bgm.wav, got %#v", out["171"])
	}
}

func TestCheckHistoryOutputVideosAndGifs(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/history/p-vid" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"p-vid": {
					"status": {"completed": true},
					"outputs": {
						"160": {
							"videos": [{"filename": "clip.mp4", "subfolder": "video", "type": "output"}]
						}
					}
				}
			}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	ref, completed, err := checkHistoryOutput(context.Background(), srv.Client(), srv.URL, "p-vid", "160")
	if err != nil {
		t.Fatalf("checkHistoryOutput failed: %v", err)
	}
	if !completed || ref == nil {
		t.Fatalf("expected completed with video output, got completed=%v ref=%+v", completed, ref)
	}
	if ref.Filename != "clip.mp4" || ref.Subfolder != "video" {
		t.Fatalf("unexpected video ref: %+v", ref)
	}
}

func TestMultiVideoAudioExpansionAndTrackIsolation(t *testing.T) {
	wfJSON := `{
		"149": {"class_type": "LoadImage", "inputs": {"image": "f0.png"}},
		"147": {"class_type": "LoadVideo", "inputs": {"file": "v0.mp4"}},
		"148": {"class_type": "GetVideoComponents", "inputs": {"video": ["147", 0]}},
		"152": {"class_type": "LoadAudio", "inputs": {"audio": "a0.mp3"}},
		"136": {
			"class_type": "MiniMaxH3ReferenceToVideo",
			"inputs": {
				"prompt": "test",
				"ref_images.ref_image_0": ["149", 0],
				"ref_videos.ref_video_0": ["148", 0],
				"ref_video_audios.ref_video_audio_0": ["148", 1],
				"ref_audios.ref_audio_0": ["152", 0]
			}
		},
		"92": {"class_type": "SaveVideo", "inputs": {"video": ["136", 0]}}
	}`

	summary, err := ParseAndAnalyzeWorkflow(wfJSON)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}

	// Case A: 2 videos (video 1 keeps video+audio, video 2 keeps video only / disconnects audio), 0 standalone audios
	outA, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "video",
		Prompt:         "mix two videos",
		UploadedImages: []string{"img1.png"},
		UploadedVideoSpecs: []VideoInputSpec{
			{Filename: "color.mp4", IncludeVideo: true, IncludeAudio: true},
			{Filename: "motion.mp4", IncludeVideo: true, IncludeAudio: false},
		},
		UploadedAudio: nil,
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt Case A failed: %v", err)
	}

	inputs136A := outA["136"].(map[string]any)["inputs"].(map[string]any)
	if _, ok := inputs136A["ref_videos.ref_video_0"]; !ok {
		t.Fatalf("expected ref_videos.ref_video_0 to be connected")
	}
	if _, ok := inputs136A["ref_video_audios.ref_video_audio_0"]; !ok {
		t.Fatalf("expected ref_video_audios.ref_video_audio_0 to be connected")
	}
	if _, ok := inputs136A["ref_videos.ref_video_1"]; !ok {
		t.Fatalf("expected ref_videos.ref_video_1 to be auto-expanded")
	}
	if _, ok := inputs136A["ref_video_audios.ref_video_audio_1"]; ok {
		t.Fatalf("expected ref_video_audios.ref_video_audio_1 to be disconnected")
	}
	if _, ok := outA["152"]; ok {
		t.Fatalf("expected unused LoadAudio 152 to be removed when 0 audios supplied")
	}
	if _, ok := inputs136A["ref_audios.ref_audio_0"]; ok {
		t.Fatalf("expected ref_audios.ref_audio_0 link to be removed when 0 audios supplied")
	}

	// Case B: 0 videos, 2 standalone audios -> strip LoadVideo/GetVideoComponents, expand LoadAudio to 2
	outB, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "video",
		Prompt:         "two audios only",
		UploadedImages: []string{"img1.png"},
		UploadedAudio:  []string{"bgm1.wav", "bgm2.wav"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt Case B failed: %v", err)
	}
	if _, ok := outB["147"]; ok {
		t.Fatalf("expected LoadVideo 147 to be removed when 0 videos supplied")
	}
	if _, ok := outB["148"]; ok {
		t.Fatalf("expected GetVideoComponents 148 to be removed when 0 videos supplied")
	}
	inputs136B := outB["136"].(map[string]any)["inputs"].(map[string]any)
	if _, ok := inputs136B["ref_videos.ref_video_0"]; ok {
		t.Fatalf("expected ref_videos.ref_video_0 to be removed")
	}
	if _, ok := inputs136B["ref_audios.ref_audio_0"]; !ok {
		t.Fatalf("expected ref_audios.ref_audio_0 to be connected")
	}
	if _, ok := inputs136B["ref_audios.ref_audio_1"]; !ok {
		t.Fatalf("expected ref_audios.ref_audio_1 to be auto-expanded")
	}
}

func TestMiniMaxH3MRPromptDetection(t *testing.T) {
	wfJSON := `{
		"92": {"class_type": "SaveVideo", "inputs": {"video": ["130", 0]}},
		"125": {"class_type": "SamplerCustomAdvanced", "inputs": {"guider": ["126", 0]}},
		"126": {"class_type": "BasicGuider", "inputs": {"conditioning": ["136", 0]}},
		"130": {"class_type": "CreateVideo", "inputs": {"images": ["122", 0]}},
		"136": {
			"class_type": "MiniMaxH3ReferenceToVideo",
			"inputs": {
				"prompt": ["138", 0],
				"ref_images.ref_image_0": ["149", 0],
				"ref_videos.ref_video_0": ["148", 0],
				"ref_video_audios.ref_video_audio_0": ["148", 1],
				"ref_audios.ref_audio_0": ["152", 0]
			}
		},
		"138": {
			"class_type": "PrimitiveStringMultiline",
			"inputs": {"value": "orig prompt"},
			"_meta": {"title": "Input Text (Prompt)"}
		},
		"147": {"class_type": "LoadVideo", "inputs": {"file": "a.mp4"}},
		"148": {"class_type": "GetVideoComponents", "inputs": {"video": ["147", 0]}},
		"149": {"class_type": "LoadImage", "inputs": {"image": "a.png"}},
		"152": {"class_type": "LoadAudio", "inputs": {"audio": "a.mp3"}}
	}`

	summary, err := ParseAndAnalyzeWorkflow(wfJSON)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}
	if summary.SuggestedMapping.Prompt == nil || summary.SuggestedMapping.Prompt.NodeID != "138" || summary.SuggestedMapping.Prompt.Field != "value" {
		t.Fatalf("expected prompt mapped to 138.value, got %+v", summary.SuggestedMapping.Prompt)
	}
}

func TestMiniMaxH3GuideScaleUpAndScaleDown(t *testing.T) {
	wfJSON := `{
		"92": {"class_type": "SaveVideo", "inputs": {"video": ["130", 0]}},
		"119": {"class_type": "VAELoader", "inputs": {"vae_name": "v.safetensors"}},
		"120": {"class_type": "VAELoader", "inputs": {"vae_name": "a.safetensors"}},
		"125": {"class_type": "SamplerCustomAdvanced", "inputs": {"guider": ["126", 0], "latent_image": ["136", 1]}},
		"126": {"class_type": "BasicGuider", "inputs": {"conditioning": ["147", 0]}},
		"130": {"class_type": "CreateVideo", "inputs": {"images": ["122", 0]}},
		"131": {"class_type": "ComfyMathExpression", "inputs": {"expression": "round(a*24)", "values.a": ["132", 0]}},
		"132": {"class_type": "PrimitiveFloat", "inputs": {"value": 3}},
		"136": {
			"class_type": "MiniMaxH3ReferenceToVideo",
			"inputs": {
				"prompt": ["138", 0],
				"length": ["131", 1],
				"ref_images.ref_image_0": ["164", 0]
			}
		},
		"138": {"class_type": "PrimitiveStringMultiline", "inputs": {"value": "orig"}, "_meta": {"title": "Input Text (Prompt)"}},
		"147": {
			"class_type": "MiniMaxH3AddGuide",
			"inputs": {
				"frame_idx": ["153", 1],
				"positive": ["136", 0],
				"latent": ["136", 1],
				"vae": ["119", 0],
				"audio_vae": ["120", 0],
				"image": ["157", 0]
			}
		},
		"153": {"class_type": "ComfyMathExpression", "inputs": {"expression": "round(a*24)", "values.a": ["154", 0]}},
		"154": {"class_type": "PrimitiveFloat", "inputs": {"value": 1.5}},
		"157": {"class_type": "LoadImage", "inputs": {"image": "f2.png"}},
		"164": {"class_type": "LoadImage", "inputs": {"image": "f1.png"}}
	}`

	summary, err := ParseAndAnalyzeWorkflow(wfJSON)
	if err != nil {
		t.Fatalf("ParseAndAnalyzeWorkflow failed: %v", err)
	}

	// Case A: Scale UP from 2 images to 4 images with custom GuideFrameSeconds
	outUp, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:          "video",
		Prompt:            "four keyframes",
		UploadedImages:    []string{"k1.png", "k2.png", "k3.png", "k4.png"},
		GuideFrameSeconds: []float64{1.2, 2.4, 3.0},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt(4) failed: %v", err)
	}
	if outUp["154"].(map[string]any)["inputs"].(map[string]any)["value"] != 1.2 {
		t.Fatalf("expected 154 sec value 1.2, got %#v", outUp["154"])
	}
	if outUp["auto_guide_sec_1"].(map[string]any)["inputs"].(map[string]any)["value"] != 2.4 {
		t.Fatalf("expected auto_guide_sec_1 value 2.4, got %#v", outUp["auto_guide_sec_1"])
	}
	if outUp["auto_guide_sec_2"].(map[string]any)["inputs"].(map[string]any)["value"] != 3.0 {
		t.Fatalf("expected auto_guide_sec_2 value 3.0, got %#v", outUp["auto_guide_sec_2"])
	}
	if outUp["164"].(map[string]any)["inputs"].(map[string]any)["image"] != "k1.png" {
		t.Fatalf("expected 164 image k1.png")
	}
	if outUp["157"].(map[string]any)["inputs"].(map[string]any)["image"] != "k2.png" {
		t.Fatalf("expected 157 image k2.png")
	}
	if _, ok := outUp["auto_guide_1"]; !ok {
		t.Fatalf("expected auto_guide_1 to be cloned")
	}
	if _, ok := outUp["auto_guide_2"]; !ok {
		t.Fatalf("expected auto_guide_2 to be cloned")
	}
	g2Inputs := outUp["auto_guide_2"].(map[string]any)["inputs"].(map[string]any)
	if posLink, _ := g2Inputs["positive"].([]any); len(posLink) == 0 || posLink[0] != "auto_guide_1" {
		t.Fatalf("expected auto_guide_2 positive linked to auto_guide_1, got %#v", g2Inputs["positive"])
	}
	if _, hasAudio := g2Inputs["audio"]; hasAudio {
		t.Fatalf("expected cloned AddGuide audio to remain empty")
	}
	guiderCond := outUp["126"].(map[string]any)["inputs"].(map[string]any)["conditioning"].([]any)
	if guiderCond[0] != "auto_guide_2" {
		t.Fatalf("expected BasicGuider 126 conditioning wired to auto_guide_2, got %#v", guiderCond)
	}

	// Case B: Scale DOWN from 2 images to 1 image -> BasicGuider must wire to ["136", 0] (positive), NOT ["136", 1] (latent)!
	outDown, _, err := BuildExecutablePrompt(wfJSON, summary.SuggestedMapping, ExecParams{
		Category:       "video",
		Prompt:         "single keyframe",
		UploadedImages: []string{"only1.png"},
	})
	if err != nil {
		t.Fatalf("BuildExecutablePrompt(1) failed: %v", err)
	}
	if _, exists := outDown["157"]; exists {
		t.Fatalf("expected 157 to be removed")
	}
	if _, exists := outDown["147"]; exists {
		t.Fatalf("expected 147 AddGuide to be bypassed/removed")
	}
	downCond := outDown["126"].(map[string]any)["inputs"].(map[string]any)["conditioning"].([]any)
	if len(downCond) < 2 || downCond[0] != "136" || int(downCond[1].(float64)) != 0 {
		t.Fatalf("expected BasicGuider 126 conditioning wired to [136, 0], got %#v", downCond)
	}
}




