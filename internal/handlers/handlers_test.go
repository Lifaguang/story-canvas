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

	"story-canvas/internal/database"
	"story-canvas/internal/storage"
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

func TestConfigMergeAndMaxNodesCompatibility(t *testing.T) {
	router, tmp := setupTestEnv(t)

	// 预写入包含 precision_mode 的 config.json
	cfgPath := filepath.Join(tmp, "services", "image_gen", "config.json")
	_ = os.MkdirAll(filepath.Dir(cfgPath), 0755)
	_ = os.WriteFile(cfgPath, []byte(`{"model_path":"/old/path","precision_mode":"cpu_bfloat16"}`), 0644)

	// 仅更新 model_path，不应抹掉 precision_mode
	uRec := doJSONReq(t, router, "PUT", "/api/settings/image-model", "", map[string]string{
		"model_path": "/new/path",
	})
	if uRec.Code != 200 {
		t.Fatalf("update image-model status=%d", uRec.Code)
	}
	rawCfg, _ := os.ReadFile(cfgPath)
	if !strings.Contains(string(rawCfg), `"cpu_bfloat16"`) || !strings.Contains(string(rawCfg), `"/new/path"`) {
		t.Fatalf("expected merged config preserving precision_mode, got: %s", string(rawCfg))
	}

	// max_nodes 与 max_upstream_nodes 双字段兼容
	mRec := doJSONReq(t, router, "PUT", "/api/settings/max-nodes", "", map[string]int{"max_nodes": 42})
	if mRec.Code != 200 || !strings.Contains(mRec.Body.String(), "42") {
		t.Fatalf("unexpected max-nodes response: %s", mRec.Body.String())
	}
}
