package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"smart-alliance/internal/comfy"
	"smart-alliance/internal/database"
	"smart-alliance/internal/storage"
)

var canvasEventClients sync.Map

func pushSSEPayload(payload string) {
	canvasEventClients.Range(func(key, _ any) bool {
		ch := key.(chan string)
		select {
		case ch <- payload:
		default:
		}
		return true
	})
}

// BroadcastCanvasEvent 向所有已连接的前端画布推送实时刷新与聚焦事件
func BroadcastCanvasEvent(projectID string, highlightNodeID string) {
	msg, _ := json.Marshal(map[string]any{
		"type":              "canvas_refresh",
		"project_id":        projectID,
		"highlight_node_id": highlightNodeID,
		"ts":                time.Now().UnixMilli(),
	})
	pushSSEPayload(string(msg))
}

// BroadcastComfyProgress 向前端画布推送后台 ComfyUI 任务实时步进与完成事件（不触发整板刷新）
func BroadcastComfyProgress(p comfy.TaskProgress) {
	if p.CanvasNodeID == "" {
		return
	}
	msg, _ := json.Marshal(map[string]any{
		"type":       "comfy_progress",
		"project_id": p.ProjectID,
		"node_id":    p.CanvasNodeID,
		"task_id":    p.TaskID,
		"status":     p.Status,
		"step":       p.Step,
		"max_steps":  p.MaxSteps,
		"message":    p.Message,
		"error":      p.Error,
		"ts":         time.Now().UnixMilli(),
	})
	pushSSEPayload(string(msg))
}

type RouterHandler struct {
	storageMgr      *storage.StorageManager
	mux             *http.ServeMux
	nativeSaveImage func(assetURL, base64Data, suggestedTitle string) (string, error)
}

func NewRouterHandler(storageMgr *storage.StorageManager) *RouterHandler {
	h := &RouterHandler{
		storageMgr: storageMgr,
		mux:        http.NewServeMux(),
	}
	h.registerRoutes()
	comfy.SetProgressObserver(BroadcastComfyProgress)
	return h
}

func (h *RouterHandler) SetNativeSaveImageFunc(fn func(assetURL, base64Data, suggestedTitle string) (string, error)) {
	h.nativeSaveImage = fn
}

func (h *RouterHandler) handleSaveImageDialog(w http.ResponseWriter, r *http.Request) {
	if h.nativeSaveImage == nil {
		jsonErr(w, "desktop save dialog unavailable", http.StatusNotImplemented)
		return
	}
	var req struct {
		URL    string `json:"url"`
		Base64 string `json:"base64"`
		Title  string `json:"title"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "invalid JSON", http.StatusBadRequest)
		return
	}
	savedPath, err := h.nativeSaveImage(req.URL, req.Base64, req.Title)
	if err != nil {
		jsonErr(w, err.Error(), http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"saved_path": savedPath})
}

func (h *RouterHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// CORS 兜底处理（主要支持开发模式直接浏览器调试）
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Project-ID, X-Local-Agent, X-Highlight-Node, Range")
	w.Header().Set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, Content-Length")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	h.mux.ServeHTTP(w, r)

	// 外部本地 Agent 修改画布后自动推送 SSE 实时同步事件（生成与预览接口由后台进度/完成事件精确推送）
	if r.Header.Get("X-Local-Agent") != "" &&
		r.URL.Path != "/api/canvas/notify" &&
		r.URL.Path != "/api/comfy/generate" &&
		r.URL.Path != "/api/comfy/preview-nodes" &&
		(r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodDelete) {
		BroadcastCanvasEvent(r.Header.Get("X-Project-ID"), r.Header.Get("X-Highlight-Node"))
	}
}

func jsonOK(w http.ResponseWriter, data any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(data)
}

func jsonErr(w http.ResponseWriter, msg string, code int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func getProjectIDFromRequest(r *http.Request) string {
	projectID := r.Header.Get("X-Project-ID")
	if projectID == "" {
		projectID = r.PathValue("projectId")
	}
	return projectID
}

func getProjectDBFromRequest(r *http.Request) (*sql.DB, error) {
	projectID := getProjectIDFromRequest(r)
	if projectID == "" {
		return nil, fmt.Errorf("缺少 X-Project-ID 请求头")
	}
	if !database.EnsureProjectExists(projectID) {
		return nil, fmt.Errorf("项目不存在")
	}
	return database.ProjectManager.GetProjectDB(projectID)
}

func (h *RouterHandler) registerRoutes() {
	m := h.mux

	// 认证（公开）
	m.HandleFunc("POST /api/auth/register", h.handleRegister)
	m.HandleFunc("POST /api/auth/login", h.handleLogin)

	// 资产静态文件流分发、Base64 落盘与孤儿清理接口
	m.HandleFunc("GET /api/projects/{projectId}/assets/{file}", h.handleGetAsset)
	m.HandleFunc("POST /api/assets/from-base64", h.handleUploadBase64Asset)
	m.HandleFunc("POST /api/assets/gc", h.handleGCAssets)
	m.HandleFunc("POST /api/assets/save-dialog", h.handleSaveImageDialog)

	// 项目管理
	m.HandleFunc("GET /api/projects", h.handleListProjects)
	m.HandleFunc("POST /api/projects", h.handleCreateProject)
	m.HandleFunc("PUT /api/projects/{id}", h.handleUpdateProject)
	m.HandleFunc("DELETE /api/projects/{id}", h.handleDeleteProject)

	// Provider 管理
	m.HandleFunc("GET /api/providers", h.handleGetProviders)
	m.HandleFunc("POST /api/providers", h.handleCreateProvider)
	m.HandleFunc("PUT /api/providers/{id}", h.handleUpdateProvider)
	m.HandleFunc("DELETE /api/providers/{id}", h.handleDeleteProvider)
	m.HandleFunc("POST /api/providers/test", h.handleTestProvider)
	m.HandleFunc("POST /api/providers/{id}/test", h.handleTestProvider)
	m.HandleFunc("POST /api/providers/models", h.handleGetModels)
	m.HandleFunc("GET /api/providers/{id}/models", h.handleGetModels)

	// 设置
	m.HandleFunc("GET /api/settings/max-nodes", h.handleGetMaxNodes)
	m.HandleFunc("PUT /api/settings/max-nodes", h.handleUpdateMaxNodes)

	// ComfyUI 工作流与生图引擎
	m.HandleFunc("GET /api/comfy/config", h.handleGetComfyConfig)
	m.HandleFunc("PUT /api/comfy/config", h.handleUpdateComfyConfig)
	m.HandleFunc("POST /api/comfy/parse-workflow", h.handleParseComfyWorkflow)
	m.HandleFunc("GET /api/comfy/workflows", h.handleListComfyWorkflows)
	m.HandleFunc("POST /api/comfy/workflows", h.handleCreateComfyWorkflow)
	m.HandleFunc("GET /api/comfy/workflows/{id}/inspect", h.handleInspectComfyWorkflow)
	m.HandleFunc("POST /api/comfy/preview-nodes", h.handlePreviewComfyNodes)
	m.HandleFunc("PUT /api/comfy/workflows/{id}", h.handleUpdateComfyWorkflow)
	m.HandleFunc("DELETE /api/comfy/workflows/{id}", h.handleDeleteComfyWorkflow)
	m.HandleFunc("GET /api/comfy/progress/{taskId}", h.handleGetComfyProgress)
	m.HandleFunc("GET /api/comfy/tasks", h.handleListComfyTasks)
	m.HandleFunc("POST /api/comfy/generate", h.handleComfyGenerate)

	// 搜索
	m.HandleFunc("GET /api/search", h.handleSearch)

	// 画布核心 CRUD（需 X-Project-ID）
	m.HandleFunc("GET /api/canvas", h.handleGetCanvas)
	m.HandleFunc("POST /api/nodes", h.handleCreateNode)
	m.HandleFunc("POST /api/nodes/batch-update", h.handleBatchUpdateNodes)
	m.HandleFunc("POST /api/nodes/upload", h.handleUploadNode)
	m.HandleFunc("PUT /api/nodes/{id}", h.handleUpdateNode)
	m.HandleFunc("DELETE /api/nodes/{id}", h.handleDeleteNode)
	m.HandleFunc("POST /api/nodes/{id}/ai-summary", h.handleAISummary)
	m.HandleFunc("POST /api/nodes/{id}/ai-extract-roles", h.handleAIExtractRoles)

	// 连线
	m.HandleFunc("POST /api/edges", h.handleCreateEdge)
	m.HandleFunc("PUT /api/edges/{id}", h.handleUpdateEdge)
	m.HandleFunc("DELETE /api/edges/{id}", h.handleDeleteEdge)

	// 文档、对话与生图提示词润色
	m.HandleFunc("GET /api/docs", h.handleGetDoc)
	m.HandleFunc("POST /api/docs", h.handleCreateDoc)
	m.HandleFunc("PUT /api/docs/{id}", h.handleUpdateDoc)
	m.HandleFunc("DELETE /api/docs/{id}", h.handleDeleteDoc)
	m.HandleFunc("GET /api/chat/{nodeId}", h.handleGetConversation)
	m.HandleFunc("PUT /api/chat/{nodeId}", h.handleUpdateConversation)
	m.HandleFunc("POST /api/chat", h.handleChat)
	m.HandleFunc("POST /api/chat/preview", h.handlePreviewContext)
	m.HandleFunc("POST /api/ai/rewrite-image-prompt", h.handleRewriteImagePrompt)

	// 导入导出与实时同步
	m.HandleFunc("GET /api/canvas/export", h.handleExportCanvas)
	m.HandleFunc("POST /api/canvas/import", h.handleImportCanvas)
	m.HandleFunc("GET /api/canvas/events", h.handleCanvasEvents)
	m.HandleFunc("POST /api/canvas/notify", h.handleCanvasNotify)
}

func (h *RouterHandler) handleCanvasEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "SSE unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ch := make(chan string, 16)
	canvasEventClients.Store(ch, struct{}{})
	defer canvasEventClients.Delete(ch)

	_, _ = fmt.Fprintf(w, ": connected\n\n")
	flusher.Flush()

	for {
		select {
		case <-r.Context().Done():
			return
		case msg := <-ch:
			_, _ = fmt.Fprintf(w, "data: %s\n\n", msg)
			flusher.Flush()
		}
	}
}

func (h *RouterHandler) handleCanvasNotify(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ProjectID       string `json:"project_id"`
		HighlightNodeID string `json:"highlight_node_id"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.ProjectID == "" {
		req.ProjectID = r.Header.Get("X-Project-ID")
	}
	BroadcastCanvasEvent(req.ProjectID, req.HighlightNodeID)
	jsonOK(w, map[string]string{"status": "ok"})
}
