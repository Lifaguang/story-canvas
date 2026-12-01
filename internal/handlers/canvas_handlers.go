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

	"smart-alliance/internal/database"
	"smart-alliance/internal/models"
	"smart-alliance/internal/storage"

	"github.com/google/uuid"
)

// ── 资产静态分发、Base64 落盘与上传 ──

func (h *RouterHandler) handleGetAsset(w http.ResponseWriter, r *http.Request) {
	projectID := r.PathValue("projectId")
	file := r.PathValue("file")
	h.storageMgr.ServeAsset(w, r, projectID, file)
}

func (h *RouterHandler) handleUploadBase64Asset(w http.ResponseWriter, r *http.Request) {
	if _, err := getProjectDBFromRequest(r); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := getProjectIDFromRequest(r)

	var req struct {
		Base64   string `json:"base64"`
		Filename string `json:"filename"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "解析请求体失败: "+err.Error(), 400)
		return
	}
	if strings.TrimSpace(req.Base64) == "" {
		jsonErr(w, "base64 内容不能为空", 400)
		return
	}

	asset, err := h.storageMgr.SaveBase64Media(projectID, req.Base64, req.Filename)
	if err != nil {
		jsonErr(w, "保存资产失败: "+err.Error(), 500)
		return
	}
	jsonOK(w, asset)
}

// sanitizeImageNodeData 自动将 image / ai_image 节点 data 中的内联 base64 转存为项目本地资产文件与缩略图，
// 确保 SQLite canvas_nodes 表彻底摆脱 Base64 膨胀。
func (h *RouterHandler) sanitizeImageNodeData(projectID string, nodeType string, rawData string, titleHint string) string {
	if nodeType != "image" && nodeType != "ai_image" {
		return rawData
	}
	if strings.TrimSpace(rawData) == "" || !strings.Contains(rawData, "base64") {
		return rawData
	}
	var dataMap map[string]any
	if err := json.Unmarshal([]byte(rawData), &dataMap); err != nil {
		return rawData
	}
	b64, _ := dataMap["base64"].(string)
	if strings.TrimSpace(b64) == "" {
		return rawData
	}

	hint := titleHint
	if hint == "" {
		if t, ok := dataMap["title"].(string); ok {
			hint = t
		}
	}
	asset, err := h.storageMgr.SaveBase64Media(projectID, b64, hint)
	if err != nil {
		return rawData
	}

	dataMap["url"] = asset.URL
	dataMap["asset_id"] = asset.ID
	if asset.Width > 0 {
		dataMap["width"] = asset.Width
	}
	if asset.Height > 0 {
		dataMap["height"] = asset.Height
	}
	delete(dataMap, "base64")

	encoded, err := json.Marshal(dataMap)
	if err != nil {
		return rawData
	}
	return string(encoded)
}

func extractAssetFileFromNodeData(rawData string) string {
	if strings.TrimSpace(rawData) == "" {
		return ""
	}
	var dataMap struct {
		AssetID string `json:"asset_id"`
		URL     string `json:"url"`
	}
	if err := json.Unmarshal([]byte(rawData), &dataMap); err != nil {
		return ""
	}
	if strings.TrimSpace(dataMap.AssetID) != "" {
		return filepath.Base(dataMap.AssetID)
	}
	if idx := strings.Index(dataMap.URL, "/assets/"); idx != -1 {
		rest := dataMap.URL[idx+len("/assets/"):]
		if qIdx := strings.Index(rest, "?"); qIdx != -1 {
			rest = rest[:qIdx]
		}
		if strings.TrimSpace(rest) != "" {
			return filepath.Base(rest)
		}
	}
	return ""
}

func (h *RouterHandler) handleUploadNode(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := getProjectIDFromRequest(r)

	if err := r.ParseMultipartForm(256 << 20); err != nil {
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
	reqType := strings.TrimSpace(r.FormValue("type"))

	isImage := reqType == "image" ||
		strings.HasPrefix(contentType, "image/") ||
		storage.IsEXRExtension(filename) ||
		strings.HasSuffix(strings.ToLower(filename), ".png") ||
		strings.HasSuffix(strings.ToLower(filename), ".jpg") ||
		strings.HasSuffix(strings.ToLower(filename), ".jpeg") ||
		strings.HasSuffix(strings.ToLower(filename), ".webp") ||
		strings.HasSuffix(strings.ToLower(filename), ".gif") ||
		strings.HasSuffix(strings.ToLower(filename), ".bmp") ||
		strings.HasSuffix(strings.ToLower(filename), ".svg")
	isVideo := reqType == "video" || strings.HasPrefix(contentType, "video/") || storage.IsVideoExtension(filename)
	isAudio := reqType == "audio" || strings.HasPrefix(contentType, "audio/") || storage.IsAudioExtension(filename)

	nodeID := strings.TrimSpace(r.FormValue("id"))
	if nodeID == "" {
		nodeID = strings.TrimSpace(r.FormValue("node_id"))
	}

	titleVal := strings.TrimSpace(r.FormValue("title"))
	if titleVal == "" {
		ext := filepath.Ext(filename)
		titleVal = strings.TrimSuffix(filename, ext)
	}

	if isImage || isVideo || isAudio {
		asset, err := h.storageMgr.SaveUploadedFile(projectID, filename, file)
		if err != nil {
			jsonErr(w, "保存媒体文件失败: "+err.Error(), 500)
			return
		}

		nodeType := "image"
		if isVideo {
			nodeType = "video"
		} else if isAudio {
			nodeType = "audio"
		}

		if widthVal <= 0 || heightVal <= 0 {
			switch nodeType {
			case "video":
				widthVal = 360.0
				heightVal = 235.0
			case "audio":
				widthVal = 300.0
				heightVal = 118.0
			default:
				if asset.Width > 0 && asset.Height > 0 {
					ratio := float64(asset.Width) / float64(asset.Height)
					widthVal = 320.0
					heightVal = math.Round(widthVal / ratio)
				} else {
					widthVal = 320.0
					heightVal = 240.0
				}
			}
		} else if nodeType == "image" && storage.IsEXRExtension(filename) && asset.Width > 0 && asset.Height > 0 {
			// 浏览器无法原生解码 .exr 宽高，使用服务端探测到的真实宽高修正比例
			ratio := float64(asset.Width) / float64(asset.Height)
			heightVal = math.Round(widthVal / ratio)
		}

		dataJSON, _ := json.Marshal(map[string]any{
			"url":      asset.URL,
			"asset_id": asset.ID,
			"filename": asset.FileName,
			"size":     asset.Size,
			"width":    asset.Width,
			"height":   asset.Height,
		})

		var existingCount int
		if nodeID != "" {
			_ = projectDB.QueryRow("SELECT COUNT(*) FROM canvas_nodes WHERE id = ?", nodeID).Scan(&existingCount)
		}

		if existingCount > 0 {
			_, err = database.ExecWrite(projectDB, "UPDATE canvas_nodes SET type=?, width=?, height=?, title=?, data=? WHERE id=?",
				nodeType, widthVal, heightVal, titleVal, string(dataJSON), nodeID)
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
			Type:   nodeType,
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
	if nodeID == "" {
		nodeID = uuid.New().String()
	}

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
	projectID := getProjectIDFromRequest(r)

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
	node.Data = h.sanitizeImageNodeData(projectID, node.Type, node.Data, node.Title)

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
	projectID := getProjectIDFromRequest(r)
	id := r.PathValue("id")

	var req map[string]any
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	var existingType, existingTitle string
	_ = projectDB.QueryRow("SELECT type, title FROM canvas_nodes WHERE id=?", id).Scan(&existingType, &existingTitle)

	var normalizedData string
	if rawDataStr, ok := req["data"].(string); ok {
		titleHint, _ := req["title"].(string)
		if titleHint == "" {
			titleHint = existingTitle
		}
		normalizedData = h.sanitizeImageNodeData(projectID, existingType, rawDataStr, titleHint)
		req["data"] = normalizedData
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

	resp := map[string]any{"status": "ok"}
	if normalizedData != "" {
		resp["data"] = normalizedData
	}
	jsonOK(w, resp)
}

func (h *RouterHandler) handleDeleteNode(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	id := r.PathValue("id")

	// 注意：删节点不立即物理删除资产文件，以保障前端 Ctrl+Z 撤销恢复图片节点时仍可访问；
	// 孤儿资产由 POST /api/assets/gc 或删项目时统一回收。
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

// handleGCAssets 扫描并清理当前项目中不再被任何画布节点引用的孤儿图片资产与缩略图
func (h *RouterHandler) handleGCAssets(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := getProjectIDFromRequest(r)

	nodes, err := database.GetAllNodes(projectDB)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	referenced := map[string]bool{}
	for _, n := range nodes {
		if f := extractAssetFileFromNodeData(n.Data); f != "" {
			referenced[f] = true
		}
	}

	assetDir := filepath.Join(h.storageMgr.BaseDir(), "projects", filepath.Base(projectID), "assets")
	entries, err := os.ReadDir(assetDir)
	if err != nil {
		jsonOK(w, map[string]any{"removed": 0})
		return
	}

	removed := 0
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		// 跳过缩略图与 EXR 预览图，由 DeleteAssetFile 连带清理
		stem := strings.TrimSuffix(name, filepath.Ext(name))
		if strings.HasSuffix(stem, "_thumb") || strings.HasSuffix(stem, "_preview") {
			continue
		}
		if !referenced[name] {
			h.storageMgr.DeleteAssetFile(projectID, name)
			removed++
		}
	}
	jsonOK(w, map[string]any{"removed": removed})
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
