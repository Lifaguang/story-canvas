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
