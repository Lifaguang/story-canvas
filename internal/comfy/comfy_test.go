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
	presets := BuiltinWorkflowPresets()
	var qwenJSON string
	for _, p := range presets {
		if p.ID == "preset-qwen21-pe-gguf" {
			qwenJSON = p.WorkflowJSON
			break
		}
	}
	if qwenJSON == "" {
		t.Fatalf("missing preset-qwen21-pe-gguf in BuiltinWorkflowPresets")
	}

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
