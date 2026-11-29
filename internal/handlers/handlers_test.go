package handlers

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"smart-alliance/internal/database"
	"smart-alliance/internal/storage"
)

func setupTestEnv(t *testing.T) (*RouterHandler, string) {
	t.Helper()
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	cfgPath := filepath.Join(tmp, "services", "image_gen", "config.json")
	t.Setenv("SC_DATA_DIR", dataDir)
	t.Setenv("SC_IMAGE_CONFIG", cfgPath)

	if err := database.InitDatabase(dataDir); err != nil {
		t.Fatalf("InitDatabase failed: %v", err)
	}
	t.Cleanup(func() {
		if database.GlobalDB != nil {
			_ = database.GlobalDB.Close()
		}
	})

	mgr := storage.NewStorageManager(dataDir)
	router := NewRouterHandler(mgr)
	return router, tmp
}

func doJSONReq(t *testing.T, router http.Handler, method, path, projectID string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if projectID != "" {
		req.Header.Set("X-Project-ID", projectID)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func makeSampleDataURI() string {
	img := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	img.SetNRGBA(0, 0, color.NRGBA{R: 255, G: 100, B: 50, A: 255})
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
}

func TestImageBase64AutoSavedAndOrphanCleaned(t *testing.T) {
	router, tmp := setupTestEnv(t)

	// 创建项目
	pRec := doJSONReq(t, router, "POST", "/api/projects", "", map[string]string{"name": "测试项目"})
	if pRec.Code != 200 {
		t.Fatalf("create project status=%d body=%s", pRec.Code, pRec.Body.String())
	}
	var proj struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(pRec.Body.Bytes(), &proj)

	// 创建 ai_image 节点后更新内联 base64，验证后端自动转为 url + asset_id 落盘
	nRec := doJSONReq(t, router, "POST", "/api/nodes", proj.ID, map[string]any{
		"id":    "ai-1",
		"type":  "ai_image",
		"title": "分镜1",
		"data":  `{"prompt":"雨夜街道"}`,
	})
	if nRec.Code != 200 {
		t.Fatalf("create node status=%d body=%s", nRec.Code, nRec.Body.String())
	}

	nodeDataWithB64, _ := json.Marshal(map[string]any{
		"prompt": "雨夜街道",
		"base64": makeSampleDataURI(),
	})
	uRec := doJSONReq(t, router, "PUT", "/api/nodes/ai-1", proj.ID, map[string]any{
		"data": string(nodeDataWithB64),
	})
	if uRec.Code != 200 {
		t.Fatalf("update node status=%d body=%s", uRec.Code, uRec.Body.String())
	}

	var uResp struct {
		Data string `json:"data"`
	}
	_ = json.Unmarshal(uRec.Body.Bytes(), &uResp)
	if strings.Contains(uResp.Data, `"base64"`) {
		t.Fatalf("expected base64 stripped from saved node data, got: %s", uResp.Data)
	}
	if !strings.Contains(uResp.Data, "/api/projects/"+proj.ID+"/assets/") {
		t.Fatalf("expected asset URL in saved node data, got: %s", uResp.Data)
	}

	// 验证磁盘文件存在
	assetFile := extractAssetFileFromNodeData(uResp.Data)
	assetPath := filepath.Join(tmp, "data", "projects", proj.ID, "assets", assetFile)
	if _, err := os.Stat(assetPath); err != nil {
		t.Fatalf("expected asset file on disk: %v", err)
	}

	// 删除节点后，资产暂保留以支撑 Ctrl+Z 撤销恢复；调用 /api/assets/gc 后应回收孤儿资产
	dRec := doJSONReq(t, router, "DELETE", "/api/nodes/ai-1", proj.ID, nil)
	if dRec.Code != 200 {
		t.Fatalf("delete node status=%d", dRec.Code)
	}
	if _, err := os.Stat(assetPath); err != nil {
		t.Fatalf("expected asset kept right after node delete for undo safety: %v", err)
	}
	gcRec := doJSONReq(t, router, "POST", "/api/assets/gc", proj.ID, nil)
	if gcRec.Code != 200 || !strings.Contains(gcRec.Body.String(), `"removed":1`) {
		t.Fatalf("expected GC removed=1, got code=%d body=%s", gcRec.Code, gcRec.Body.String())
	}
	if _, err := os.Stat(assetPath); !os.IsNotExist(err) {
		t.Fatalf("expected orphan asset file cleaned up after GC")
	}

	// 删除项目后应彻底删除项目 DB 和项目目录
	delProj := doJSONReq(t, router, "DELETE", "/api/projects/"+proj.ID, "", nil)
	if delProj.Code != 200 {
		t.Fatalf("delete project status=%d", delProj.Code)
	}
	if _, err := os.Stat(filepath.Join(tmp, "data", "projects", proj.ID+".db")); !os.IsNotExist(err) {
		t.Fatalf("expected project db removed on project delete")
	}
	if _, err := os.Stat(filepath.Join(tmp, "data", "projects", proj.ID)); !os.IsNotExist(err) {
		t.Fatalf("expected project folder removed on project delete")
	}
}

func TestExportAndImportCrossProjectPreservesAssets(t *testing.T) {
	router, _ := setupTestEnv(t)

	// 创建源项目与目标项目
	p1Rec := doJSONReq(t, router, "POST", "/api/projects", "", map[string]string{"name": "源项目"})
	var p1 struct{ ID string `json:"id"` }
	_ = json.Unmarshal(p1Rec.Body.Bytes(), &p1)

	p2Rec := doJSONReq(t, router, "POST", "/api/projects", "", map[string]string{"name": "目标项目"})
	var p2 struct{ ID string `json:"id"` }
	_ = json.Unmarshal(p2Rec.Body.Bytes(), &p2)

	// 源项目创建图片节点与文档节点
	imgPayload, _ := json.Marshal(map[string]any{"base64": makeSampleDataURI()})
	doJSONReq(t, router, "POST", "/api/nodes", p1.ID, map[string]any{
		"id": "n-img", "type": "ai_image", "title": "角色立绘", "data": string(imgPayload),
	})
	doJSONReq(t, router, "POST", "/api/nodes", p1.ID, map[string]any{
		"id": "n-doc", "type": "document", "title": "序章", "data": "{}",
	})
	doJSONReq(t, router, "PUT", "/api/docs/n-doc", p1.ID, map[string]any{
		"title": "序章", "content": "深夜雨巷的孤影",
	})

	// 导出源项目
	expRec := doJSONReq(t, router, "GET", "/api/canvas/export", p1.ID, nil)
	if expRec.Code != 200 {
		t.Fatalf("export status=%d body=%s", expRec.Code, expRec.Body.String())
	}
	var exported map[string]any
	_ = json.Unmarshal(expRec.Body.Bytes(), &exported)

	// 导入到目标项目 (replace 模式)
	impRec := doJSONReq(t, router, "POST", "/api/canvas/import?mode=replace", p2.ID, exported)
	if impRec.Code != 200 {
		t.Fatalf("import status=%d body=%s", impRec.Code, impRec.Body.String())
	}

	// 检查目标项目画布：图片 URL 应被重写为目标项目 ID，且文件可读
	cRec := doJSONReq(t, router, "GET", "/api/canvas", p2.ID, nil)
	var canvas struct {
		Nodes []struct {
			Type string `json:"type"`
			Data string `json:"data"`
		} `json:"nodes"`
	}
	_ = json.Unmarshal(cRec.Body.Bytes(), &canvas)

	foundRewritten := false
	for _, n := range canvas.Nodes {
		if n.Type == "ai_image" {
			if !strings.Contains(n.Data, "/api/projects/"+p2.ID+"/assets/") {
				t.Fatalf("expected rewritten URL for target project %s, got: %s", p2.ID, n.Data)
			}
			foundRewritten = true
		}
	}
	if !foundRewritten {
		t.Fatalf("expected imported ai_image node in target project")
	}

	// 检查目标项目搜索可搜到文档与对话
	doJSONReq(t, router, "POST", "/api/nodes", p2.ID, map[string]any{
		"id": "n-chat", "type": "chat", "title": "讨论", "data": "{}",
	})
	doJSONReq(t, router, "PUT", "/api/chat/n-chat", p2.ID, map[string]any{
		"messages": `[{"role":"user","content":"询问雨巷剧情"},{"role":"assistant","content":"<think>思考中</think>这是设定回答"}]`,
	})
	sRec := doJSONReq(t, router, "GET", "/api/search?q=雨巷", p2.ID, nil)
	if sRec.Code != 200 || !strings.Contains(sRec.Body.String(), "chat") || !strings.Contains(sRec.Body.String(), "document") {
		t.Fatalf("expected both document and chat hits in search, got: %s", sRec.Body.String())
	}
}

func TestComfyWorkflowsAndEndToEndGenerate(t *testing.T) {
	router, tmp := setupTestEnv(t)

	// 1. 启动模拟 ComfyUI 服务端
	mockComfy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/system_stats":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"system":{"comfyui_version":"0.3.12"},"devices":[{"name":"NVIDIA RTX 4090","vram_total":25769803776,"vram_free":21474836480}]}`))
		case r.URL.Path == "/upload/image" && r.Method == http.MethodPost:
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"name":"uploaded_ref.png","subfolder":"","type":"input"}`))
		case r.URL.Path == "/prompt" && r.Method == http.MethodPost:
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"prompt_id":"pid-e2e-1"}`))
		case r.URL.Path == "/history/pid-e2e-1":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"pid-e2e-1": {
					"status": {"completed": true},
					"outputs": {
						"8": {
							"images": [{"filename":"comfy_out.png","subfolder":"","type":"output"}]
						}
					}
				}
			}`))
		case r.URL.Path == "/view":
			img := image.NewNRGBA(image.Rect(0, 0, 64, 64))
			img.SetNRGBA(10, 10, color.NRGBA{R: 20, G: 200, B: 120, A: 255})
			w.Header().Set("Content-Type", "image/png")
			_ = png.Encode(w, img)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mockComfy.Close()

	// 2. 更新 ComfyUI 地址并验证在线探活
	cfgRec := doJSONReq(t, router, "PUT", "/api/comfy/config", "", map[string]string{
		"base_url": mockComfy.URL,
	})
	if cfgRec.Code != 200 || !strings.Contains(cfgRec.Body.String(), `"online":true`) {
		t.Fatalf("expected comfy config online=true, got status=%d body=%s", cfgRec.Code, cfgRec.Body.String())
	}

	// 3. 验证初始无冗余内置预设（干净列表）并支持用户导入自定义工作流
	wfRec := doJSONReq(t, router, "GET", "/api/comfy/workflows", "", nil)
	if wfRec.Code != 200 || strings.TrimSpace(wfRec.Body.String()) != "[]" {
		t.Fatalf("expected clean empty workflows before import, got status=%d body=%s", wfRec.Code, wfRec.Body.String())
	}

	// 4. 验证 UI 格式 JSON 被友好拦截
	badParse := doJSONReq(t, router, "POST", "/api/comfy/parse-workflow", "", map[string]string{
		"workflow_json": `{"nodes":[{"id":1}],"links":[]}`,
	})
	if badParse.Code != 400 {
		t.Fatalf("expected 400 for non-API workflow JSON, got %d", badParse.Code)
	}

	// 4.5 导入自定义单图编辑工作流并设为默认
	createWfRec := doJSONReq(t, router, "POST", "/api/comfy/workflows", "", map[string]any{
		"name":       "我的单图编辑工作流",
		"category":   "edit",
		"is_default": true,
		"workflow_json": `{
			"1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "model.safetensors"}},
			"2": {"class_type": "LoadImage", "inputs": {"image": "init.png"}, "_meta": {"title": "SC_IMAGE_1"}},
			"4": {"class_type": "CLIPTextEncode", "inputs": {"text": "base", "clip": ["1", 1]}, "_meta": {"title": "SC_PROMPT"}},
			"6": {"class_type": "KSampler", "inputs": {"seed": 1, "steps": 20, "cfg": 7, "positive": ["4", 0]}},
			"8": {"class_type": "SaveImage", "inputs": {"images": ["6", 0]}, "_meta": {"title": "SC_OUTPUT"}}
		}`,
	})
	if createWfRec.Code != 200 {
		t.Fatalf("create workflow failed status=%d body=%s", createWfRec.Code, createWfRec.Body.String())
	}
	var createdWf struct {
		Workflow struct {
			ID string `json:"id"`
		} `json:"workflow"`
	}
	_ = json.Unmarshal(createWfRec.Body.Bytes(), &createdWf)
	if createdWf.Workflow.ID == "" {
		t.Fatalf("expected created workflow id, got body=%s", createWfRec.Body.String())
	}

	// 5. 创建项目并测试端到端 /api/comfy/generate（含参考图上传 + 资产自动落盘）
	pRec := doJSONReq(t, router, "POST", "/api/projects", "", map[string]string{"name": "Comfy测试项目"})
	var proj struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(pRec.Body.Bytes(), &proj)

	genRec := doJSONReq(t, router, "POST", "/api/comfy/generate", proj.ID, map[string]any{
		"prompt":       "电影感赛博朋克雨夜特写",
		"aspect_ratio": "16:9",
		"size":         "2k",
		"image_urls":   []string{makeSampleDataURI()},
	})
	if genRec.Code != 200 {
		t.Fatalf("comfy generate failed status=%d body=%s", genRec.Code, genRec.Body.String())
	}
	var genResp struct {
		Success      bool   `json:"success"`
		URL          string `json:"url"`
		AssetID      string `json:"asset_id"`
		Width        int    `json:"width"`
		Height       int    `json:"height"`
		WorkflowID   string `json:"workflow_id"`
		WorkflowName string `json:"workflow_name"`
	}
	_ = json.Unmarshal(genRec.Body.Bytes(), &genResp)
	if !genResp.Success || genResp.AssetID == "" || !strings.Contains(genResp.URL, "/api/projects/"+proj.ID+"/assets/") {
		t.Fatalf("unexpected generate response: %+v", genResp)
	}
	if genResp.WorkflowID != createdWf.Workflow.ID {
		t.Fatalf("expected auto-selected custom edit workflow %s, got %s", createdWf.Workflow.ID, genResp.WorkflowID)
	}
	assetOnDisk := filepath.Join(tmp, "data", "projects", proj.ID, "assets", genResp.AssetID)
	if _, err := os.Stat(assetOnDisk); err != nil {
		t.Fatalf("expected generated comfy image saved to project assets: %v", err)
	}

	// 5.5 测试异步 /api/comfy/generate + 脱离 HTTP 请求自动写回画布节点 + /api/comfy/progress 轮询
	createAsyncNode := doJSONReq(t, router, "POST", "/api/nodes", proj.ID, map[string]any{
		"id":    "ai-async-1",
		"type":  "ai_image",
		"title": "AI 生图",
		"data":  `{"prompt":"霓虹雨夜","workflow_id":"auto"}`,
	})
	if createAsyncNode.Code != 200 {
		t.Fatalf("create async node failed status=%d body=%s", createAsyncNode.Code, createAsyncNode.Body.String())
	}

	asyncTaskID := "test-async-task-1"
	asyncRec := doJSONReq(t, router, "POST", "/api/comfy/generate", proj.ID, map[string]any{
		"task_id":      asyncTaskID,
		"async":        true,
		"node_id":      "ai-async-1",
		"prompt":       "霓虹雨夜街景特写镜头",
		"aspect_ratio": "16:9",
		"image_urls":   []string{makeSampleDataURI()},
	})
	if asyncRec.Code != http.StatusAccepted {
		t.Fatalf("expected 202 Accepted for async generate, got status=%d body=%s", asyncRec.Code, asyncRec.Body.String())
	}

	deadline := time.Now().Add(5 * time.Second)
	var finalProg struct {
		Status string         `json:"status"`
		Result map[string]any `json:"result"`
		Error  string         `json:"error"`
	}
	for time.Now().Before(deadline) {
		pStatusRec := doJSONReq(t, router, "GET", "/api/comfy/progress/"+asyncTaskID, proj.ID, nil)
		if pStatusRec.Code != 200 {
			t.Fatalf("progress poll failed status=%d", pStatusRec.Code)
		}
		_ = json.Unmarshal(pStatusRec.Body.Bytes(), &finalProg)
		if finalProg.Status == "completed" || finalProg.Status == "error" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if finalProg.Status != "completed" || finalProg.Result == nil || finalProg.Result["asset_id"] == "" {
		t.Fatalf("expected async task completed with asset result, got: %+v", finalProg)
	}

	canvasRec := doJSONReq(t, router, "GET", "/api/canvas", proj.ID, nil)
	if canvasRec.Code != 200 || !strings.Contains(canvasRec.Body.String(), `"ai-async-1"`) || !strings.Contains(canvasRec.Body.String(), finalProg.Result["asset_id"].(string)) {
		t.Fatalf("expected async generated asset persisted on canvas node, got: %s", canvasRec.Body.String())
	}

	// 6. max_nodes 与 max_upstream_nodes 双字段兼容
	mRec := doJSONReq(t, router, "PUT", "/api/settings/max-nodes", "", map[string]int{"max_nodes": 42})
	if mRec.Code != 200 || !strings.Contains(mRec.Body.String(), "42") {
		t.Fatalf("unexpected max-nodes response: %s", mRec.Body.String())
	}
}

