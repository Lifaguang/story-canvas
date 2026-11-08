package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"story-canvas/internal/ai"
	"story-canvas/internal/auth"
	"story-canvas/internal/database"
	"story-canvas/internal/models"
	"story-canvas/internal/storage"

	"github.com/google/uuid"
)

var canvasEventClients sync.Map

// BroadcastCanvasEvent 向所有已连接的前端画布推送实时刷新与聚焦事件
func BroadcastCanvasEvent(projectID string, highlightNodeID string) {
	msg, _ := json.Marshal(map[string]any{
		"project_id":        projectID,
		"highlight_node_id": highlightNodeID,
		"ts":                time.Now().UnixMilli(),
	})
	payload := string(msg)
	canvasEventClients.Range(func(key, _ any) bool {
		ch := key.(chan string)
		select {
		case ch <- payload:
		default:
		}
		return true
	})
}

type RouterHandler struct {
	storageMgr *storage.StorageManager
	mux        *http.ServeMux
}

func NewRouterHandler(storageMgr *storage.StorageManager) *RouterHandler {
	h := &RouterHandler{
		storageMgr: storageMgr,
		mux:        http.NewServeMux(),
	}
	h.registerRoutes()
	return h
}

func (h *RouterHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// CORS 兜底处理（主要支持开发模式直接浏览器调试）
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Project-ID, X-Local-Agent, X-Highlight-Node")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	h.mux.ServeHTTP(w, r)

	// 外部本地 Agent 修改画布后自动推送 SSE 实时同步事件
	if r.Header.Get("X-Local-Agent") != "" && r.URL.Path != "/api/canvas/notify" &&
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

func getProjectDBFromRequest(r *http.Request) (*sql.DB, error) {
	projectID := r.Header.Get("X-Project-ID")
	if projectID == "" {
		projectID = r.PathValue("projectId")
	}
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

	// 资产静态文件流分发
	m.HandleFunc("GET /api/projects/{projectId}/assets/{file}", h.handleGetAsset)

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
	m.HandleFunc("GET /api/settings/image-model", h.handleGetImageModel)
	m.HandleFunc("PUT /api/settings/image-model", h.handleUpdateImageModel)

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

	// 文档与对话详情
	m.HandleFunc("GET /api/docs", h.handleGetDoc)
	m.HandleFunc("POST /api/docs", h.handleCreateDoc)
	m.HandleFunc("PUT /api/docs/{id}", h.handleUpdateDoc)
	m.HandleFunc("DELETE /api/docs/{id}", h.handleDeleteDoc)
	m.HandleFunc("GET /api/chat/{nodeId}", h.handleGetConversation)
	m.HandleFunc("PUT /api/chat/{nodeId}", h.handleUpdateConversation)
	m.HandleFunc("POST /api/chat", h.handleChat)
	m.HandleFunc("POST /api/chat/preview", h.handlePreviewContext)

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

// ── 认证逻辑 ──

func (h *RouterHandler) handleRegister(w http.ResponseWriter, r *http.Request) {
	var count int
	_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM users").Scan(&count)
	if count > 0 {
		jsonErr(w, "系统已注册主账号，单用户模式禁止新注册", http.StatusForbidden)
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "参数格式错误", 400)
		return
	}
	if strings.TrimSpace(req.Username) == "" || len(req.Password) < 6 {
		jsonErr(w, "密码不能少于6位", 400)
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		jsonErr(w, "密码加密失败", 500)
		return
	}

	id := uuid.New().String()
	_, err = database.ExecWrite(database.GlobalDB, "INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)", id, req.Username, hash)
	if err != nil {
		jsonErr(w, "创建用户失败", 500)
		return
	}

	token, _ := auth.GenerateToken(id)
	jsonOK(w, map[string]any{"token": token, "user": map[string]string{"id": id, "username": req.Username}})
}

func (h *RouterHandler) handleLogin(w http.ResponseWriter, r *http.Request) {
	var count int
	_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM users").Scan(&count)
	if count == 0 {
		// 没有用户时提示去注册
		jsonErr(w, "系统尚未注册，请先注册主账号", http.StatusNotFound)
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "参数错误", 400)
		return
	}

	var u models.User
	err := database.GlobalDB.QueryRow("SELECT id, username, password_hash FROM users WHERE username = ?", req.Username).
		Scan(&u.ID, &u.Username, &u.PasswordHash)
	if err != nil || !auth.CheckPassword(u.PasswordHash, req.Password) {
		jsonErr(w, "用户名或密码错误", http.StatusUnauthorized)
		return
	}

	token, _ := auth.GenerateToken(u.ID)
	jsonOK(w, map[string]any{"token": token, "user": map[string]string{"id": u.ID, "username": u.Username}})
}

// ── 项目管理 ──

func populateProjectNodeStats(p *models.Project) {
	if p == nil || p.ID == "" {
		return
	}
	projectDB, err := database.ProjectManager.GetProjectDB(p.ID)
	if err != nil || projectDB == nil {
		return
	}
	rows, err := projectDB.Query("SELECT type, COUNT(*) FROM canvas_nodes GROUP BY type")
	if err != nil {
		return
	}
	defer rows.Close()

	for rows.Next() {
		var nodeType string
		var cnt int
		if err := rows.Scan(&nodeType, &cnt); err == nil {
			switch nodeType {
			case "document":
				p.DocCount += cnt
			case "image", "ai_image":
				p.ImageCount += cnt
			case "chat":
				p.ChatCount += cnt
			}
		}
	}
	p.NodeCount = p.DocCount + p.ImageCount + p.ChatCount
}

func (h *RouterHandler) handleListProjects(w http.ResponseWriter, r *http.Request) {
	rows, err := database.GlobalDB.Query("SELECT id, name, x, y, created_at FROM projects ORDER BY created_at DESC")
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	defer rows.Close()

	list := make([]models.Project, 0)
	for rows.Next() {
		var p models.Project
		if err := rows.Scan(&p.ID, &p.Name, &p.X, &p.Y, &p.CreatedAt); err == nil {
			list = append(list, p)
		}
	}

	// 🛡️ 如果是新安装无任何项目，自动初始化一个默认故事项目，确保新用户立刻能进入创作
	if len(list) == 0 {
		defaultID := uuid.New().String()
		defaultName := "我的创作项目"
		_, err := database.GlobalDB.Exec("INSERT INTO projects (id, name, x, y) VALUES (?, ?, ?, ?)", defaultID, defaultName, 100, 100)
		if err == nil {
			database.EnsureProjectExists(defaultID)
			list = append(list, models.Project{
				ID:        defaultID,
				Name:      defaultName,
				X:         100,
				Y:         100,
				CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
			})
		}
	}

	for i := range list {
		populateProjectNodeStats(&list[i])
	}

	jsonOK(w, list)
}

func (h *RouterHandler) handleCreateProject(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string  `json:"name"`
		X    float64 `json:"x"`
		Y    float64 `json:"y"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if strings.TrimSpace(req.Name) == "" {
		req.Name = "新项目"
	}
	p := models.Project{
		ID:        uuid.New().String(),
		Name:      req.Name,
		X:         req.X,
		Y:         req.Y,
		CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
	}

	_, err := database.ExecWrite(database.GlobalDB, "INSERT INTO projects (id, name, x, y) VALUES (?, ?, ?, ?)", p.ID, p.Name, p.X, p.Y)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}

	// 提前初始化该项目的独立数据库
	_, _ = database.ProjectManager.GetProjectDB(p.ID)
	jsonOK(w, p)
}

func (h *RouterHandler) handleUpdateProject(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		Name string  `json:"name"`
		X    float64 `json:"x"`
		Y    float64 `json:"y"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	_, err := database.ExecWrite(database.GlobalDB, "UPDATE projects SET name=?, x=?, y=? WHERE id=?", req.Name, req.X, req.Y, id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleDeleteProject(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	database.ProjectManager.CloseProjectDB(id)
	_, _ = database.ExecWrite(database.GlobalDB, "DELETE FROM projects WHERE id=?", id)
	jsonOK(w, map[string]string{"status": "ok"})
}

// ── 资产静态分发与上传 ──

func (h *RouterHandler) handleGetAsset(w http.ResponseWriter, r *http.Request) {
	projectID := r.PathValue("projectId")
	file := r.PathValue("file")
	h.storageMgr.ServeAsset(w, r, projectID, file)
}

func (h *RouterHandler) handleUploadNode(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := r.Header.Get("X-Project-ID")

	if err := r.ParseMultipartForm(50 << 20); err != nil {
		jsonErr(w, "解析上传表单失败: "+err.Error(), 400)
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		jsonErr(w, "未收到上传文件", 400)
		return
	}
	defer file.Close()

	xVal := 200.0
	yVal := 200.0
	fmt.Sscanf(r.FormValue("x"), "%f", &xVal)
	fmt.Sscanf(r.FormValue("y"), "%f", &yVal)

	widthVal := 0.0
	heightVal := 0.0
	fmt.Sscanf(r.FormValue("width"), "%f", &widthVal)
	fmt.Sscanf(r.FormValue("height"), "%f", &heightVal)

	contentType := header.Header.Get("Content-Type")
	filename := header.Filename

	// 判断是否为图片
	isImage := strings.HasPrefix(contentType, "image/") ||
		strings.HasSuffix(strings.ToLower(filename), ".png") ||
		strings.HasSuffix(strings.ToLower(filename), ".jpg") ||
		strings.HasSuffix(strings.ToLower(filename), ".jpeg") ||
		strings.HasSuffix(strings.ToLower(filename), ".webp") ||
		strings.HasSuffix(strings.ToLower(filename), ".gif")

	nodeID := strings.TrimSpace(r.FormValue("id"))
	if nodeID == "" {
		nodeID = strings.TrimSpace(r.FormValue("node_id"))
	}

	titleVal := strings.TrimSpace(r.FormValue("title"))
	if titleVal == "" {
		ext := filepath.Ext(filename)
		titleVal = strings.TrimSuffix(filename, ext)
	}

	if isImage {
		asset, err := h.storageMgr.SaveUploadedFile(projectID, filename, file)
		if err != nil {
			jsonErr(w, "保存图片失败: "+err.Error(), 500)
			return
		}

		// 若前端未显式传递有效宽高，则基于探测到的图片原始自然尺寸自适应计算，确保不被裁切
		if widthVal <= 0 || heightVal <= 0 {
			if asset.Width > 0 && asset.Height > 0 {
				ratio := float64(asset.Width) / float64(asset.Height)
				widthVal = 320.0
				heightVal = math.Round(widthVal / ratio)
			} else {
				widthVal = 320.0
				heightVal = 240.0
			}
		}

		dataJSON, _ := json.Marshal(map[string]any{
			"url":      asset.URL,
			"asset_id": asset.ID,
			"filename": asset.FileName,
			"size":     asset.Size,
			"width":    asset.Width,
			"height":   asset.Height,
		})

		// 检查是否为已有空图片节点上传更新
		var existingCount int
		if nodeID != "" {
			_ = projectDB.QueryRow("SELECT COUNT(*) FROM canvas_nodes WHERE id = ?", nodeID).Scan(&existingCount)
		}

		if existingCount > 0 {
			_, err = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET width=?, height=?, title=?, data=? WHERE id=?",
				widthVal, heightVal, titleVal, string(dataJSON), nodeID)
			if err != nil {
				jsonErr(w, err.Error(), 500)
				return
			}
			var node models.CanvasNode
			_ = projectDB.QueryRow("SELECT id, type, x, y, width, height, title, data, collapsed, group_id FROM canvas_nodes WHERE id = ?", nodeID).
				Scan(&node.ID, &node.Type, &node.X, &node.Y, &node.Width, &node.Height, &node.Title, &node.Data, &node.Collapsed, &node.GroupID)
			jsonOK(w, node)
			return
		}

		if nodeID == "" {
			nodeID = uuid.New().String()
		}

		node := models.CanvasNode{
			ID:     nodeID,
			Type:   "image",
			X:      xVal,
			Y:      yVal,
			Width:  widthVal,
			Height: heightVal,
			Title:  titleVal,
			Data:   string(dataJSON),
		}

		_, err = database.ExecWrite(projectDB, "INSERT INTO canvas_nodes (id, type, x, y, width, height, title, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
			node.ID, node.Type, node.X, node.Y, node.Width, node.Height, node.Title, node.Data)
		if err != nil {
			jsonErr(w, err.Error(), 500)
			return
		}
		jsonOK(w, node)
		return
	}

	// 否则作为文档卡片读入正文
	contentBytes, err := io.ReadAll(file)
	if err != nil {
		jsonErr(w, "读取文件失败", 500)
		return
	}
	content := string(contentBytes)

	node := models.CanvasNode{
		ID:     nodeID,
		Type:   "document",
		X:      xVal,
		Y:      yVal,
		Width:  280,
		Height: 180,
		Title:  filename,
		Data:   "{}",
	}

	err = database.WithWriteTx(projectDB, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO canvas_nodes (id, type, x, y, width, height, title, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
			node.ID, node.Type, node.X, node.Y, node.Width, node.Height, node.Title, node.Data)
		if err != nil {
			return err
		}
		_, err = tx.Exec("INSERT INTO docs (node_id, title, content) VALUES (?, ?, ?)", node.ID, node.Title, content)
		return err
	})
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, node)
}

// ── 画布节点与连线 CRUD ──

func (h *RouterHandler) handleGetCanvas(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	nodes, err := database.GetAllNodes(projectDB)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	edges, err := database.GetAllEdges(projectDB)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}

	if nodes == nil {
		nodes = []models.CanvasNode{}
	}
	if edges == nil {
		edges = []models.CanvasEdge{}
	}

	jsonOK(w, map[string]any{"nodes": nodes, "edges": edges})
}

func (h *RouterHandler) handleCreateNode(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	var node models.CanvasNode
	if err := json.NewDecoder(r.Body).Decode(&node); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	if node.ID == "" {
		node.ID = uuid.New().String()
	}
	if node.Width == 0 {
		node.Width = 260
	}
	if node.Height == 0 {
		node.Height = 160
	}

	err = database.WithWriteTx(projectDB, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO canvas_nodes (id, type, x, y, width, height, title, data, collapsed, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			node.ID, node.Type, node.X, node.Y, node.Width, node.Height, node.Title, node.Data, node.Collapsed, node.GroupID)
		if err != nil {
			return err
		}

		if node.Type == "document" {
			_, err = tx.Exec("INSERT INTO docs (node_id, title, content) VALUES (?, ?, '')", node.ID, node.Title)
		} else if node.Type == "chat" {
			_, err = tx.Exec("INSERT INTO conversations (id, node_id, title) VALUES (?, ?, ?)", uuid.New().String(), node.ID, node.Title)
		}
		return err
	})

	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, node)
}

func (h *RouterHandler) handleBatchUpdateNodes(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	var req struct {
		Nodes []struct {
			ID        string   `json:"id"`
			X         *float64 `json:"x"`
			Y         *float64 `json:"y"`
			Width     *float64 `json:"width"`
			Height    *float64 `json:"height"`
			GroupID   *string  `json:"group_id"`
			Collapsed *bool    `json:"collapsed"`
		} `json:"nodes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	err = database.WithWriteTx(projectDB, func(tx *sql.Tx) error {
		for _, up := range req.Nodes {
			query := "UPDATE canvas_nodes SET "
			var updates []string
			var args []any

			if up.X != nil {
				updates = append(updates, "x=?")
				args = append(args, *up.X)
			}
			if up.Y != nil {
				updates = append(updates, "y=?")
				args = append(args, *up.Y)
			}
			if up.Width != nil {
				updates = append(updates, "width=?")
				args = append(args, *up.Width)
			}
			if up.Height != nil {
				updates = append(updates, "height=?")
				args = append(args, *up.Height)
			}
			if up.GroupID != nil {
				updates = append(updates, "group_id=?")
				args = append(args, *up.GroupID)
			}
			if up.Collapsed != nil {
				updates = append(updates, "collapsed=?")
				args = append(args, *up.Collapsed)
			}
			if len(updates) == 0 {
				continue
			}

			query += strings.Join(updates, ", ") + " WHERE id=?"
			args = append(args, up.ID)
			if _, err := tx.Exec(query, args...); err != nil {
				return err
			}
		}
		return nil
	})

	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleUpdateNode(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	id := r.PathValue("id")

	var req map[string]any
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	allowedCols := map[string]bool{
		"x": true, "y": true, "width": true, "height": true,
		"title": true, "data": true, "collapsed": true, "group_id": true,
	}

	var updates []string
	var args []any
	for k, v := range req {
		if allowedCols[k] {
			updates = append(updates, k+"=?")
			args = append(args, v)
		}
	}

	if len(updates) > 0 {
		q := "UPDATE canvas_nodes SET " + strings.Join(updates, ", ") + " WHERE id=?"
		args = append(args, id)
		_, err = database.ExecWrite(projectDB, q, args...)
		if err != nil {
			jsonErr(w, err.Error(), 500)
			return
		}
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleDeleteNode(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	id := r.PathValue("id")

	err = database.WithWriteTx(projectDB, func(tx *sql.Tx) error {
		_, _ = tx.Exec("DELETE FROM canvas_nodes WHERE id=?", id)
		_, _ = tx.Exec("DELETE FROM canvas_edges WHERE source=? OR target=?", id, id)
		_, _ = tx.Exec("DELETE FROM docs WHERE node_id=?", id)
		_, _ = tx.Exec("DELETE FROM conversations WHERE node_id=?", id)
		return nil
	})
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleCreateEdge(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	var edge models.CanvasEdge
	if err := json.NewDecoder(r.Body).Decode(&edge); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	if edge.ID == "" {
		edge.ID = uuid.New().String()
	}
	if edge.Type == "" {
		edge.Type = "inherit"
	}

	_, err = database.ExecWrite(projectDB, "INSERT INTO canvas_edges (id, source, target, type, note) VALUES (?, ?, ?, ?, ?)",
		edge.ID, edge.Source, edge.Target, edge.Type, edge.Note)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, edge)
}

func (h *RouterHandler) handleUpdateEdge(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	id := r.PathValue("id")

	var req struct {
		Type string `json:"type"`
		Note string `json:"note"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	_, err = database.ExecWrite(projectDB, "UPDATE canvas_edges SET type=?, note=? WHERE id=?", req.Type, req.Note, id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleDeleteEdge(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	id := r.PathValue("id")
	_, err = database.ExecWrite(projectDB, "DELETE FROM canvas_edges WHERE id=?", id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

// ── 文档与对话 ──

func (h *RouterHandler) handleGetDoc(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	nodeID := r.URL.Query().Get("nodeId")
	if nodeID == "" {
		nodeID = r.URL.Query().Get("node_id")
	}
	doc, err := database.GetDocByNodeID(projectDB, nodeID)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	if doc == nil {
		jsonOK(w, models.Doc{NodeID: nodeID})
		return
	}
	// 自动清洗历史遗留的 <!--ai-summary--> 标签，保持文档正文纯净
	if strings.Contains(doc.Content, "<!--ai-summary-->") {
		cleanBody, legacySummary := ai.StripSummaryMarkers(doc.Content)
		doc.Content = cleanBody
		_, _ = database.ExecWrite(projectDB, "UPDATE docs SET content=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", cleanBody, doc.ID)
		if legacySummary != "" {
			syncNodeSummaryData(projectDB, nodeID, legacySummary, "")
		}
	}
	jsonOK(w, doc)
}

func syncDocPreviewToNode(projectDB *sql.DB, nodeID string, content string, newTitle string) {
	if nodeID == "" {
		return
	}
	var rawData string
	err := projectDB.QueryRow("SELECT data FROM canvas_nodes WHERE id=?", nodeID).Scan(&rawData)
	if err != nil {
		return
	}
	dataMap := map[string]any{}
	if strings.TrimSpace(rawData) != "" {
		_ = json.Unmarshal([]byte(rawData), &dataMap)
	}
	if newTitle != "" {
		dataMap["title"] = newTitle
	}
	existingSummary, _ := dataMap["summary"].(string)
	if strings.TrimSpace(existingSummary) == "" && content != "" {
		flat := strings.Join(strings.Fields(content), " ")
		runes := []rune(flat)
		if len(runes) > 60 {
			flat = string(runes[:60]) + "..."
		}
		dataMap["preview"] = flat
	}
	b, err := json.Marshal(dataMap)
	if err != nil {
		return
	}
	if newTitle != "" {
		_, _ = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET title=?, data=? WHERE id=?", newTitle, string(b), nodeID)
	} else {
		_, _ = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET data=? WHERE id=?", string(b), nodeID)
	}
}

func (h *RouterHandler) handleCreateDoc(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	var doc models.Doc
	if err := json.NewDecoder(r.Body).Decode(&doc); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	doc.Content, _ = ai.StripSummaryMarkers(doc.Content)
	_, err = database.ExecWrite(projectDB, `INSERT INTO docs (node_id, title, content, html, updated_at) 
		VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(node_id) DO UPDATE SET title=excluded.title, content=excluded.content, html=excluded.html, updated_at=CURRENT_TIMESTAMP`,
		doc.NodeID, doc.Title, doc.Content, doc.HTML)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	syncDocPreviewToNode(projectDB, doc.NodeID, doc.Content, doc.Title)
	jsonOK(w, doc)
}

func (h *RouterHandler) handleUpdateDoc(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	idParam := r.PathValue("id")

	var up map[string]any
	if err := json.NewDecoder(r.Body).Decode(&up); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	if rawContent, ok := up["content"].(string); ok {
		cleanContent, _ := ai.StripSummaryMarkers(rawContent)
		up["content"] = cleanContent
	}

	allowed := map[string]bool{"title": true, "content": true, "html": true}
	var setClauses []string
	var args []any
	for k, v := range up {
		if allowed[k] {
			setClauses = append(setClauses, k+"=?")
			args = append(args, v)
		}
	}
	setClauses = append(setClauses, "updated_at=CURRENT_TIMESTAMP")

	args = append(args, idParam, idParam)
	q := fmt.Sprintf("UPDATE docs SET %s WHERE id=? OR node_id=?", strings.Join(setClauses, ", "))
	res, err := database.ExecWrite(projectDB, q, args...)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	rowsAff, _ := res.RowsAffected()
	if rowsAff == 0 {
		title, _ := up["title"].(string)
		content, _ := up["content"].(string)
		html, _ := up["html"].(string)
		_, err = database.ExecWrite(projectDB,
			"INSERT INTO docs (node_id, title, content, html, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)",
			idParam, title, content, html)
		if err != nil {
			jsonErr(w, err.Error(), 500)
			return
		}
	}

	var targetNodeID string
	_ = projectDB.QueryRow("SELECT node_id FROM docs WHERE id=? OR node_id=? LIMIT 1", idParam, idParam).Scan(&targetNodeID)
	if targetNodeID == "" {
		targetNodeID = idParam
	}
	titleStr, _ := up["title"].(string)
	contentStr, _ := up["content"].(string)
	syncDocPreviewToNode(projectDB, targetNodeID, contentStr, titleStr)
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleDeleteDoc(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	id := r.PathValue("id")
	_, err = database.ExecWrite(projectDB, "DELETE FROM docs WHERE id=? OR node_id=?", id, id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]bool{"ok": true})
}

func (h *RouterHandler) handleGetConversation(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	nodeID := r.PathValue("nodeId")
	conv, err := database.GetConvByNodeID(projectDB, nodeID)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	if conv == nil {
		jsonOK(w, models.Conversation{NodeID: nodeID, Messages: "[]"})
		return
	}
	jsonOK(w, conv)
}

func (h *RouterHandler) handleUpdateConversation(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	nodeID := r.PathValue("nodeId")

	var up map[string]any
	if err := json.NewDecoder(r.Body).Decode(&up); err != nil {
		jsonErr(w, "解析请求体失败", 400)
		return
	}

	allowed := map[string]bool{"title": true, "provider_id": true, "system_prompt": true, "messages": true}
	var setClauses []string
	var args []any
	for k, v := range up {
		if allowed[k] {
			setClauses = append(setClauses, k+"=?")
			args = append(args, v)
		}
	}

	if len(setClauses) > 0 {
		args = append(args, nodeID)
		q := fmt.Sprintf("UPDATE conversations SET %s WHERE node_id=?", strings.Join(setClauses, ", "))
		res, err := database.ExecWrite(projectDB, q, args...)
		if err != nil {
			jsonErr(w, err.Error(), 500)
			return
		}
		rowsAff, _ := res.RowsAffected()
		if rowsAff == 0 {
			title, _ := up["title"].(string)
			providerID, _ := up["provider_id"].(string)
			systemPrompt, _ := up["system_prompt"].(string)
			messages, _ := up["messages"].(string)
			if messages == "" {
				messages = "[]"
			}
			_, err = database.ExecWrite(projectDB,
				"INSERT INTO conversations (id, node_id, title, provider_id, system_prompt, messages) VALUES (?, ?, ?, ?, ?, ?)",
				uuid.New().String(), nodeID, title, providerID, systemPrompt, messages)
			if err != nil {
				jsonErr(w, err.Error(), 500)
				return
			}
		}
	}

	if t, ok := up["title"].(string); ok && t != "" {
		_, _ = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET title=? WHERE id=?", t, nodeID)
	}

	jsonOK(w, map[string]string{"status": "ok"})
}

// ── AI 聊天与预览 ──

func (h *RouterHandler) handlePreviewContext(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	var req models.ChatRequest
	_ = json.NewDecoder(r.Body).Decode(&req)

	mode := req.ContextMode
	if mode == "" {
		mode = "static"
	}
	xml, imgs := ai.CollectContextAndImages(projectDB, req.NodeID, mode, req.Message)
	jsonOK(w, map[string]any{"xml": xml, "image_count": len(imgs)})
}

func (h *RouterHandler) handleChat(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	var req models.ChatRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	conv, _ := database.GetConvByNodeID(projectDB, req.NodeID)
	var prov *models.APIProvider
	if conv != nil && conv.ProviderID != "" {
		prov, _ = database.GetProviderByID(conv.ProviderID)
	}
	if prov == nil {
		prov, _ = database.GetDefaultProvider()
	}
	if prov == nil || prov.Model == "" {
		jsonErr(w, "未配置可用的 AI 模型，请前往设置配置 Provider", 500)
		return
	}

	mode := req.ContextMode
	if mode == "" {
		mode = "static"
	}
	xmlContext, imageMsgs := ai.CollectContextAndImages(projectDB, req.NodeID, mode, req.Message)

	systemPrompt := ""
	if conv != nil {
		systemPrompt = conv.SystemPrompt
	}
	if systemPrompt == "" {
		systemPrompt = "你是一个高水准的文学创作与戏剧编剧助手。请基于上游背景上下文提供精准、充满张力的回答。"
	}

	var payloadMessages []ai.LLMMessage
	// 桶 1：System 设定 + XML 上下文
	fullSys := systemPrompt
	if xmlContext != "" {
		fullSys += "\n\n以下是剧本的前序上下文设定：\n" + xmlContext
	}
	payloadMessages = append(payloadMessages, ai.LLMMessage{Role: "system", Content: fullSys})

	// 桶 2：多模态视觉参考
	payloadMessages = append(payloadMessages, imageMsgs...)

	// 桶 3：纯净历史对话
	var history []ai.LLMMessage
	if conv != nil && conv.Messages != "" && conv.Messages != "[]" {
		_ = json.Unmarshal([]byte(conv.Messages), &history)
		payloadMessages = append(payloadMessages, history...)
	}

	// 桶 4：本次用户发问
	payloadMessages = append(payloadMessages, ai.LLMMessage{Role: "user", Content: req.Message})

	// 执行 SSE 流式生成
	fullResponse, err := ai.StreamChatCompletion(w, r, prov, payloadMessages)
	if err != nil {
		return
	}

	// 纯净历史持久化：仅追加本次 user 和 assistant
	history = append(history, ai.LLMMessage{Role: "user", Content: req.Message})
	history = append(history, ai.LLMMessage{Role: "assistant", Content: fullResponse})

	historyJSON, _ := json.Marshal(history)
	_, _ = database.ExecWrite(projectDB, `UPDATE conversations SET messages=? WHERE node_id=?`, string(historyJSON), req.NodeID)
}

func isNewUntitledDocTitle(title string) bool {
	t := strings.TrimSpace(title)
	switch t {
	case "", "新文档", "未命名", "未命名文档", "新建文档", "未命名文档...", "标题...":
		return true
	default:
		return false
	}
}

func cleanLLMThinkAndTags(raw string) string {
	s := raw
	for {
		tStart := strings.Index(s, "<think>")
		if tStart == -1 {
			break
		}
		tEnd := strings.Index(s[tStart:], "</think>")
		if tEnd >= 0 {
			s = s[:tStart] + s[tStart+tEnd+len("</think>"):]
		} else {
			s = s[:tStart]
			break
		}
	}
	s, _ = ai.StripSummaryMarkers(s)
	s = strings.ReplaceAll(s, "<!--ai-summary-->", "")
	s = strings.ReplaceAll(s, "<!--/ai-summary-->", "")
	return strings.TrimSpace(s)
}

func sanitizeGeneratedTitle(t string) string {
	t = strings.TrimSpace(t)
	for _, prefix := range []string{"标题：", "标题:", "题目：", "题目:", "名称：", "名称:", "**", "#"} {
		t = strings.TrimSpace(strings.TrimPrefix(t, prefix))
	}
	t = strings.Trim(t, " \t\r\n\"'“”‘’《》【】[]*#*-—")
	// 若包含换行，只取第一行
	if idx := strings.IndexAny(t, "\r\n"); idx >= 0 {
		t = strings.TrimSpace(t[:idx])
	}
	return t
}

func sanitizeGeneratedSummary(s string) string {
	s = cleanLLMThinkAndTags(s)
	for _, prefix := range []string{"内容提要：", "内容提要:", "提要：", "提要:", "摘要：", "摘要:", "【内容提要】", "【摘要】"} {
		s = strings.TrimSpace(strings.TrimPrefix(s, prefix))
	}
	s = strings.Trim(s, " \t\r\n\"'“”*`")
	if s != "" {
		lastRune := []rune(s)[len([]rune(s))-1]
		if lastRune != '。' && lastRune != '！' && lastRune != '？' && lastRune != '…' && lastRune != '.' && lastRune != '!' && lastRune != '?' {
			s += "。"
		}
	}
	return s
}

func parseSummaryAndTitle(raw string, wantTitle bool) (title string, summary string) {
	cleaned := cleanLLMThinkAndTags(raw)
	if !wantTitle {
		return "", sanitizeGeneratedSummary(cleaned)
	}

	// 1. 尝试 JSON 解析（兼容模型返回 JSON 的情况）
	if jStart := strings.Index(cleaned, "{"); jStart >= 0 {
		if jEnd := strings.LastIndex(cleaned, "}"); jEnd > jStart {
			var parsed struct {
				Title   string `json:"title"`
				Summary string `json:"summary"`
			}
			if err := json.Unmarshal([]byte(cleaned[jStart:jEnd+1]), &parsed); err == nil && (parsed.Summary != "" || parsed.Title != "") {
				return sanitizeGeneratedTitle(parsed.Title), sanitizeGeneratedSummary(parsed.Summary)
			}
		}
	}

	// 2. 按行解析 "标题：..." 与 "提要：..." / "摘要：..."
	lines := strings.Split(cleaned, "\n")
	var summaryLines []string
	for _, line := range lines {
		l := strings.TrimSpace(line)
		if l == "" || strings.HasPrefix(l, "```") {
			continue
		}
		lClean := strings.TrimLeft(l, "*#- ")
		if strings.HasPrefix(lClean, "标题：") || strings.HasPrefix(lClean, "标题:") ||
			strings.HasPrefix(lClean, "题目：") || strings.HasPrefix(lClean, "题目:") {
			if title == "" {
				title = sanitizeGeneratedTitle(lClean)
			}
			continue
		}
		if strings.HasPrefix(lClean, "提要：") || strings.HasPrefix(lClean, "提要:") ||
			strings.HasPrefix(lClean, "内容提要：") || strings.HasPrefix(lClean, "内容提要:") ||
			strings.HasPrefix(lClean, "摘要：") || strings.HasPrefix(lClean, "摘要:") {
			summaryLines = append(summaryLines, sanitizeGeneratedSummary(lClean))
			continue
		}
		summaryLines = append(summaryLines, l)
	}

	if title == "" && len(summaryLines) >= 2 {
		firstRunes := []rune(strings.TrimSpace(summaryLines[0]))
		if len(firstRunes) >= 2 && len(firstRunes) <= 14 {
			title = sanitizeGeneratedTitle(summaryLines[0])
			summaryLines = summaryLines[1:]
		}
	}

	summary = sanitizeGeneratedSummary(strings.Join(summaryLines, " "))
	return title, summary
}

func syncNodeSummaryData(projectDB *sql.DB, nodeID string, summary string, newTitle string) {
	var rawData string
	err := projectDB.QueryRow("SELECT data FROM canvas_nodes WHERE id=?", nodeID).Scan(&rawData)
	if err != nil {
		return
	}
	dataMap := map[string]any{}
	if strings.TrimSpace(rawData) != "" {
		_ = json.Unmarshal([]byte(rawData), &dataMap)
	}
	if summary != "" {
		dataMap["summary"] = summary
		dataMap["preview"] = summary
	}
	if newTitle != "" {
		dataMap["title"] = newTitle
	}
	b, err := json.Marshal(dataMap)
	if err != nil {
		return
	}
	if newTitle != "" {
		_, _ = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET title=?, data=? WHERE id=?", newTitle, string(b), nodeID)
	} else {
		_, _ = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET data=? WHERE id=?", string(b), nodeID)
	}
}

func (h *RouterHandler) handleAISummary(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	nodeID := r.PathValue("id")

	var req struct {
		Content string `json:"content"`
		Title   string `json:"title"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	doc, _ := database.GetDocByNodeID(projectDB, nodeID)
	isDocNode := doc != nil
	rawContent := ""
	currentTitle := strings.TrimSpace(req.Title)

	if strings.TrimSpace(req.Content) != "" {
		rawContent = req.Content
		isDocNode = true
	} else if doc != nil && strings.TrimSpace(doc.Content) != "" {
		rawContent = doc.Content
	} else {
		conv, _ := database.GetConvByNodeID(projectDB, nodeID)
		if conv != nil && strings.TrimSpace(conv.Messages) != "" && conv.Messages != "[]" {
			rawContent = conv.Messages
		}
	}

	cleanBody, _ := ai.StripSummaryMarkers(rawContent)
	if strings.TrimSpace(cleanBody) == "" {
		jsonErr(w, "文档没有正文内容", 400)
		return
	}

	if currentTitle == "" && doc != nil {
		currentTitle = strings.TrimSpace(doc.Title)
	}
	if currentTitle == "" {
		_ = projectDB.QueryRow("SELECT title FROM canvas_nodes WHERE id=?", nodeID).Scan(&currentTitle)
		currentTitle = strings.TrimSpace(currentTitle)
	}

	// 若文档中含有历史遗留的 <!--ai-summary--> 注释标签，或前端传入了最新正文，立即将纯净正文持久化落库
	if isDocNode {
		if doc != nil {
			if doc.Content != cleanBody {
				_, _ = database.ExecWrite(projectDB, "UPDATE docs SET content=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", cleanBody, doc.ID)
			}
		} else {
			_, _ = database.ExecWrite(projectDB,
				`INSERT INTO docs (node_id, title, content, html, updated_at) VALUES (?, ?, ?, '', CURRENT_TIMESTAMP)
				 ON CONFLICT(node_id) DO UPDATE SET content=excluded.content, updated_at=CURRENT_TIMESTAMP`,
				nodeID, currentTitle, cleanBody)
		}
	}

	prov, _ := database.GetDefaultProvider()
	if prov == nil || prov.Model == "" {
		jsonErr(w, "未配置 AI 模型", 500)
		return
	}

	shouldGenerateTitle := isDocNode && isNewUntitledDocTitle(currentTitle)

	var prompt string
	if shouldGenerateTitle {
		prompt = "请仔细阅读以下文档正文，用优美、规范的书面语完成两项任务：\n" +
			"1. 标题：为文档拟定一个意境契合、富有文学美感且好听的标题（4～10个汉字，不加书名号或引号）。\n" +
			"2. 提要：以流畅典雅的书面语撰写一段内容提要（约25～55字，句式完整通顺、表意凝练，切忌使用零碎词组罗列，严禁输出任何 HTML/XML 注释标签如 <!--ai-summary-->）。\n\n" +
			"请严格按以下两行格式直接输出，不要输出任何额外解释：\n" +
			"标题：<拟定的标题>\n" +
			"提要：<书面语内容提要>\n\n" +
			"文档正文：\n" + cleanBody
	} else {
		prompt = "请仔细阅读以下内容，以流畅、规范、典雅的书面语撰写一段内容提要（约25～55字，句式完整连贯、表意清晰准确，切忌使用电报式零碎短语，严禁输出任何 HTML/XML 注释标签如 <!--ai-summary-->，不要带“摘要：”等前缀，直接输出书面语正文）：\n\n" + cleanBody
	}

	llmOut, err := ai.CallLLM(prov, []ai.LLMMessage{{Role: "user", Content: prompt}})
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}

	newTitle, summary := parseSummaryAndTitle(llmOut, shouldGenerateTitle)
	if !shouldGenerateTitle {
		newTitle = ""
	}

	if isDocNode && newTitle != "" {
		_, _ = database.ExecWrite(projectDB, "UPDATE docs SET title=?, updated_at=CURRENT_TIMESTAMP WHERE node_id=?", newTitle, nodeID)
	}
	syncNodeSummaryData(projectDB, nodeID, summary, newTitle)

	resp := map[string]string{"summary": summary}
	if newTitle != "" {
		resp["title"] = newTitle
	}
	jsonOK(w, resp)
}

func (h *RouterHandler) handleAIExtractRoles(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	nodeID := r.PathValue("id")

	var req models.EntityExtractRequest
	_ = json.NewDecoder(r.Body).Decode(&req)

	content := ""
	doc, _ := database.GetDocByNodeID(projectDB, nodeID)
	if doc != nil && doc.Content != "" {
		content = doc.Content
	}
	if content == "" {
		conv, _ := database.GetConvByNodeID(projectDB, nodeID)
		if conv != nil && conv.Messages != "" && conv.Messages != "[]" {
			content = conv.Messages
		}
	}
	if content == "" {
		jsonErr(w, "当前节点没有可提炼的文本内容", 400)
		return
	}

	prov, _ := database.GetDefaultProvider()
	if prov == nil || prov.Model == "" {
		jsonErr(w, "未配置 AI 模型", 500)
		return
	}

	res, err := ai.ExtractRolesAndScenes(content, req.CustomRule, prov)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, res)
}

// ── Provider 配置 ──

func (h *RouterHandler) handleGetProviders(w http.ResponseWriter, r *http.Request) {
	rows, err := database.GlobalDB.Query("SELECT id, name, type, base_url, api_key, model, is_default FROM api_providers")
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	defer rows.Close()

	list := make([]models.APIProvider, 0)
	for rows.Next() {
		var p models.APIProvider
		var def int
		if err := rows.Scan(&p.ID, &p.Name, &p.Type, &p.BaseURL, &p.APIKey, &p.Model, &def); err == nil {
			p.IsDefault = def == 1
			list = append(list, p)
		}
	}
	jsonOK(w, list)
}

func (h *RouterHandler) handleCreateProvider(w http.ResponseWriter, r *http.Request) {
	var p models.APIProvider
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	if p.ID == "" {
		p.ID = uuid.New().String()
	}

	// 保证默认模型的唯一性；若系统中尚无任何 Provider，第一条强制自动设为默认
	if p.IsDefault {
		_, _ = database.ExecWrite(database.GlobalDB, "UPDATE api_providers SET is_default=0")
	} else {
		var count int
		_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM api_providers").Scan(&count)
		if count == 0 {
			p.IsDefault = true
		}
	}

	_, err := database.ExecWrite(database.GlobalDB, "INSERT INTO api_providers (id, name, type, base_url, api_key, model, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)",
		p.ID, p.Name, p.Type, p.BaseURL, p.APIKey, p.Model, p.IsDefault)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, p)
}

func (h *RouterHandler) handleUpdateProvider(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	existing, err := database.GetProviderByID(id)
	if err != nil {
		jsonErr(w, "未找到 Provider", 404)
		return
	}

	var raw map[string]any
	if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	// 安全增量合并，绝不因为缺省字段而清空原配置
	if v, ok := raw["name"].(string); ok && strings.TrimSpace(v) != "" {
		existing.Name = v
	}
	if v, ok := raw["type"].(string); ok && strings.TrimSpace(v) != "" {
		existing.Type = v
	}
	if v, ok := raw["base_url"].(string); ok && strings.TrimSpace(v) != "" {
		existing.BaseURL = v
	}
	if v, ok := raw["api_key"].(string); ok {
		existing.APIKey = v
	}
	if v, ok := raw["model"].(string); ok {
		existing.Model = v
	}
	if v, ok := raw["is_default"].(bool); ok {
		existing.IsDefault = v
	}

	// 设为默认时，将其他所有 Provider 的 is_default 清零
	if existing.IsDefault {
		_, _ = database.ExecWrite(database.GlobalDB, "UPDATE api_providers SET is_default=0 WHERE id != ?", id)
	}

	_, err = database.ExecWrite(database.GlobalDB, "UPDATE api_providers SET name=?, type=?, base_url=?, api_key=?, model=?, is_default=? WHERE id=?",
		existing.Name, existing.Type, existing.BaseURL, existing.APIKey, existing.Model, existing.IsDefault, id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleDeleteProvider(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, err := database.ExecWrite(database.GlobalDB, "DELETE FROM api_providers WHERE id=?", id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}

	// 若删除的是默认配置，自动将剩余的第一个设为默认
	var defCount int
	_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM api_providers WHERE is_default=1").Scan(&defCount)
	if defCount == 0 {
		_, _ = database.ExecWrite(database.GlobalDB, "UPDATE api_providers SET is_default=1 WHERE id IN (SELECT id FROM api_providers LIMIT 1)")
	}

	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleTestProvider(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var prov models.APIProvider

	if id != "" {
		p, err := database.GetProviderByID(id)
		if err != nil {
			jsonOK(w, map[string]any{"ok": false, "error": "未找到 Provider 配置: " + err.Error()})
			return
		}
		prov = *p
	} else {
		// 支持未保存时直接传参测试
		if err := json.NewDecoder(r.Body).Decode(&prov); err != nil {
			jsonOK(w, map[string]any{"ok": false, "error": "请求参数无效: " + err.Error()})
			return
		}
	}

	if strings.TrimSpace(prov.BaseURL) == "" {
		jsonOK(w, map[string]any{"ok": false, "error": "请先填写 API 地址"})
		return
	}

	// 1. 验证接口连通性（探测 /models）
	client := &http.Client{Timeout: 10 * time.Second}
	req, err := http.NewRequest("GET", strings.TrimRight(prov.BaseURL, "/")+"/models", nil)
	if err != nil {
		jsonOK(w, map[string]any{"ok": false, "error": "无效的 API 地址: " + err.Error()})
		return
	}
	if prov.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+prov.APIKey)
	}

	resp, err := client.Do(req)
	if err != nil {
		jsonOK(w, map[string]any{"ok": false, "error": "网络连接失败: " + err.Error()})
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		jsonOK(w, map[string]any{"ok": false, "error": fmt.Sprintf("鉴权失败 (HTTP %d)，请检查 API Key 是否正确", resp.StatusCode)})
		return
	}

	// 2. 若填写了模型名称，进一步验证对话生成可用性
	if strings.TrimSpace(prov.Model) != "" {
		testMsg := []ai.LLMMessage{{Role: "user", Content: "hi"}}
		_, err = ai.CallLLMFastFail(&prov, testMsg)
		if err != nil {
			jsonOK(w, map[string]any{"ok": false, "error": "模型对话测试失败: " + err.Error()})
			return
		}
	}

	// 明确返回 ok: true, status: "ok"，杜绝前端判断失误
	jsonOK(w, map[string]any{
		"ok":      true,
		"status":  "ok",
		"message": "连接测试成功",
	})
}

func (h *RouterHandler) handleGetModels(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var baseURL, apiKey string

	if id != "" {
		prov, err := database.GetProviderByID(id)
		if err == nil {
			baseURL = prov.BaseURL
			apiKey = prov.APIKey
		}
	}

	// 支持 POST /api/providers/models 传 JSON
	if baseURL == "" && r.Method == http.MethodPost {
		var reqBody struct {
			BaseURL string `json:"base_url"`
			APIKey  string `json:"api_key"`
		}
		_ = json.NewDecoder(r.Body).Decode(&reqBody)
		baseURL = reqBody.BaseURL
		apiKey = reqBody.APIKey
	}

	// 支持 GET query params
	if baseURL == "" {
		baseURL = r.URL.Query().Get("base_url")
		apiKey = r.URL.Query().Get("api_key")
	}

	if strings.TrimSpace(baseURL) == "" {
		jsonErr(w, "请先填写 API 地址", 400)
		return
	}

	client := &http.Client{Timeout: 12 * time.Second}
	req, err := http.NewRequest("GET", strings.TrimRight(baseURL, "/")+"/models", nil)
	if err != nil {
		jsonErr(w, "无效的 API 地址: "+err.Error(), 400)
		return
	}
	if apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+apiKey)
	}

	resp, err := client.Do(req)
	if err != nil {
		jsonErr(w, "连接模型服务失败: "+err.Error(), 500)
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		jsonErr(w, fmt.Sprintf("鉴权失败 (HTTP %d)，请检查 API Key 是否正确", resp.StatusCode), resp.StatusCode)
		return
	}

	if resp.StatusCode != 200 {
		b, _ := io.ReadAll(resp.Body)
		jsonErr(w, fmt.Sprintf("服务返回异常 (%d): %s", resp.StatusCode, string(b)), resp.StatusCode)
		return
	}

	var result struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		jsonErr(w, "解析模型列表失败: "+err.Error(), 500)
		return
	}

	list := make([]string, 0)
	for _, m := range result.Data {
		if strings.TrimSpace(m.ID) != "" {
			list = append(list, m.ID)
		}
	}
	jsonOK(w, list)
}

// ── 设置与搜索 ──

func (h *RouterHandler) handleGetMaxNodes(w http.ResponseWriter, r *http.Request) {
	jsonOK(w, map[string]int{"max_upstream_nodes": ai.MaxUpstreamNodes})
}

func (h *RouterHandler) handleUpdateMaxNodes(w http.ResponseWriter, r *http.Request) {
	var req struct {
		MaxNodes int `json:"max_upstream_nodes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.MaxNodes < 3 {
		req.MaxNodes = 3
	}
	if req.MaxNodes > 50 {
		req.MaxNodes = 50
	}
	ai.MaxUpstreamNodes = req.MaxNodes
	_, _ = database.ExecWrite(database.GlobalDB, "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('max_upstream_nodes', ?)", fmt.Sprintf("%d", req.MaxNodes))
	jsonOK(w, map[string]int{"max_upstream_nodes": ai.MaxUpstreamNodes})
}

func (h *RouterHandler) handleGetImageModel(w http.ResponseWriter, r *http.Request) {
	var path string
	_ = database.GlobalDB.QueryRow("SELECT value FROM system_settings WHERE key = 'image_model_path'").Scan(&path)
	if path == "" {
		configBytes, err := os.ReadFile("services/image_gen/config.json")
		if err == nil {
			var cfg struct {
				ModelPath string `json:"model_path"`
			}
			if json.Unmarshal(configBytes, &cfg) == nil {
				path = cfg.ModelPath
			}
		}
	}
	jsonOK(w, map[string]string{"model_path": path})
}

func (h *RouterHandler) handleUpdateImageModel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ModelPath string `json:"model_path"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	req.ModelPath = strings.TrimSpace(req.ModelPath)

	_, _ = database.ExecWrite(database.GlobalDB, "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('image_model_path', ?)", req.ModelPath)

	_ = os.MkdirAll("services/image_gen", 0755)
	cfgData, _ := json.MarshalIndent(map[string]string{"model_path": req.ModelPath}, "", "  ")
	_ = os.WriteFile("services/image_gen/config.json", cfgData, 0644)

	jsonOK(w, map[string]any{"ok": true, "model_path": req.ModelPath})
}

func (h *RouterHandler) handleSearch(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		jsonOK(w, []models.SearchResult{})
		return
	}

	results := make([]models.SearchResult, 0)
	likeQ := "%" + q + "%"

	// 搜索节点标题
	rows, err := projectDB.Query("SELECT id, type, title FROM canvas_nodes WHERE title LIKE ?", likeQ)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var r models.SearchResult
			if err := rows.Scan(&r.NodeID, &r.Type, &r.Title); err == nil {
				r.Preview = "节点标题匹配"
				results = append(results, r)
			}
		}
	}

	// 搜索文档正文
	dRows, err := projectDB.Query("SELECT node_id, title, content FROM docs WHERE content LIKE ? LIMIT 10", likeQ)
	if err == nil {
		defer dRows.Close()
		for dRows.Next() {
			var nodeID, title, content string
			if err := dRows.Scan(&nodeID, &title, &content); err == nil {
				results = append(results, models.SearchResult{
					Type:    "document",
					NodeID:  nodeID,
					Title:   title,
					Preview: extractMatchPreview(content, q),
				})
			}
		}
	}

	jsonOK(w, results)
}

func extractMatchPreview(text string, query string) string {
	idx := strings.Index(strings.ToLower(text), strings.ToLower(query))
	if idx == -1 {
		return text
	}
	start := idx - 20
	if start < 0 {
		start = 0
	}
	end := idx + len(query) + 30
	if end > len(text) {
		end = len(text)
	}
	return "..." + text[start:end] + "..."
}

// ── 导入导出 ──

func (h *RouterHandler) handleExportCanvas(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	nodes, _ := database.GetAllNodes(projectDB)
	edges, _ := database.GetAllEdges(projectDB)

	var fullDocs []models.Doc
	var fullConvs []models.Conversation
	for _, n := range nodes {
		if doc, _ := database.GetDocByNodeID(projectDB, n.ID); doc != nil {
			fullDocs = append(fullDocs, *doc)
		}
		if conv, _ := database.GetConvByNodeID(projectDB, n.ID); conv != nil {
			fullConvs = append(fullConvs, *conv)
		}
	}

	payload := map[string]any{
		"version":       2,
		"exported_at":   time.Now().Format(time.RFC3339),
		"nodes":         nodes,
		"edges":         edges,
		"docs":          fullDocs,
		"conversations": fullConvs,
	}
	jsonOK(w, payload)
}

func (h *RouterHandler) handleImportCanvas(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	var payload struct {
		Nodes         []models.CanvasNode    `json:"nodes"`
		Edges         []models.CanvasEdge    `json:"edges"`
		Docs          []models.Doc           `json:"docs"`
		Conversations []models.Conversation  `json:"conversations"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	// ID 重映射字典（防止与其他节点主键冲突）
	idMap := make(map[string]string)
	for i := range payload.Nodes {
		oldID := payload.Nodes[i].ID
		newID := uuid.New().String()
		idMap[oldID] = newID
		payload.Nodes[i].ID = newID
	}

	err = database.WithWriteTx(projectDB, func(tx *sql.Tx) error {
		for _, n := range payload.Nodes {
			newGroupID := idMap[n.GroupID]
			_, err := tx.Exec("INSERT INTO canvas_nodes (id, type, x, y, width, height, title, data, collapsed, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				n.ID, n.Type, n.X, n.Y, n.Width, n.Height, n.Title, n.Data, n.Collapsed, newGroupID)
			if err != nil {
				return err
			}
		}
		for _, e := range payload.Edges {
			newSrc := idMap[e.Source]
			newTgt := idMap[e.Target]
			if newSrc != "" && newTgt != "" {
				_, err := tx.Exec("INSERT INTO canvas_edges (id, source, target, type, note) VALUES (?, ?, ?, ?, ?)",
					uuid.New().String(), newSrc, newTgt, e.Type, e.Note)
				if err != nil {
					return err
				}
			}
		}
		for _, d := range payload.Docs {
			if newID := idMap[d.NodeID]; newID != "" {
				_, err := tx.Exec("INSERT INTO docs (node_id, title, content, html) VALUES (?, ?, ?, ?)", newID, d.Title, d.Content, d.HTML)
				if err != nil {
					return err
				}
			}
		}
		for _, c := range payload.Conversations {
			if newID := idMap[c.NodeID]; newID != "" {
				_, err := tx.Exec("INSERT INTO conversations (id, node_id, title, provider_id, system_prompt, messages) VALUES (?, ?, ?, ?, ?, ?)",
					uuid.New().String(), newID, c.Title, c.ProviderID, c.SystemPrompt, c.Messages)
				if err != nil {
					return err
				}
			}
		}
		return nil
	})

	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}
