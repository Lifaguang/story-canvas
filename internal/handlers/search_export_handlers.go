package handlers

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"time"

	"smart-alliance/internal/ai"
	"smart-alliance/internal/database"
	"smart-alliance/internal/models"

	"github.com/google/uuid"
)

// ── 全局搜索 ──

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

	// 1. 搜索节点标题
	rows, err := projectDB.Query("SELECT id, type, title FROM canvas_nodes WHERE title LIKE ?", likeQ)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var res models.SearchResult
			if err := rows.Scan(&res.NodeID, &res.Type, &res.Title); err == nil {
				res.Preview = "节点标题匹配"
				results = append(results, res)
			}
		}
	}

	// 2. 搜索文档正文
	dRows, err := projectDB.Query("SELECT node_id, title, content FROM docs WHERE content LIKE ? LIMIT 20", likeQ)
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

	// 3. 搜索 AI 对话历史记录
	cRows, err := projectDB.Query("SELECT node_id, title, messages FROM conversations WHERE messages LIKE ? LIMIT 20", likeQ)
	if err == nil {
		defer cRows.Close()
		for cRows.Next() {
			var nodeID, title, messagesJSON string
			if err := cRows.Scan(&nodeID, &title, &messagesJSON); err == nil {
				preview := extractConvMatchPreview(messagesJSON, q)
				if preview != "" {
					results = append(results, models.SearchResult{
						Type:    "chat",
						NodeID:  nodeID,
						Title:   title,
						Preview: preview,
					})
				}
			}
		}
	}

	jsonOK(w, results)
}

func extractConvMatchPreview(messagesJSON string, query string) string {
	var msgs []struct {
		Role    string `json:"role"`
		Content string `json:"content"`
	}
	lowerQ := strings.ToLower(query)
	if err := json.Unmarshal([]byte(messagesJSON), &msgs); err == nil {
		for _, m := range msgs {
			clean := ai.StripThinkTags(m.Content)
			if strings.Contains(strings.ToLower(clean), lowerQ) {
				return extractMatchPreview(clean, query)
			}
		}
	}
	return extractMatchPreview(messagesJSON, query)
}

func extractMatchPreview(text string, query string) string {
	lowerText := strings.ToLower(text)
	lowerQ := strings.ToLower(query)
	byteIdx := strings.Index(lowerText, lowerQ)
	if byteIdx == -1 {
		runes := []rune(text)
		if len(runes) > 60 {
			return string(runes[:60]) + "..."
		}
		return text
	}

	// 按 UTF-8 rune 索引截取，避免中文字符从中间截断
	prefixRunes := []rune(text[:byteIdx])
	allRunes := []rune(text)
	qRuneLen := len([]rune(query))
	rIdx := len(prefixRunes)

	start := rIdx - 20
	if start < 0 {
		start = 0
	}
	end := rIdx + qRuneLen + 30
	if end > len(allRunes) {
		end = len(allRunes)
	}
	return "..." + string(allRunes[start:end]) + "..."
}

// ── 导入导出（支持物理资产随包迁移 & 兼容扁平/嵌套格式） ──

func (h *RouterHandler) handleExportCanvas(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := getProjectIDFromRequest(r)

	nodes, _ := database.GetAllNodes(projectDB)
	edges, _ := database.GetAllEdges(projectDB)
	if nodes == nil {
		nodes = []models.CanvasNode{}
	}
	if edges == nil {
		edges = []models.CanvasEdge{}
	}

	var fullDocs []models.Doc
	var fullConvs []models.Conversation
	assetsMap := make(map[string]string)

	includeAssets := r.URL.Query().Get("assets") != "0"

	for _, n := range nodes {
		if doc, _ := database.GetDocByNodeID(projectDB, n.ID); doc != nil {
			fullDocs = append(fullDocs, *doc)
		}
		if conv, _ := database.GetConvByNodeID(projectDB, n.ID); conv != nil {
			fullConvs = append(fullConvs, *conv)
		}
		if includeAssets && (n.Type == "image" || n.Type == "ai_image") {
			fileName := extractAssetFileFromNodeData(n.Data)
			if fileName != "" {
				if _, exists := assetsMap[fileName]; !exists {
					absPath := h.storageMgr.GetAssetAbsolutePath(projectID, fileName)
					if rawBytes, err := os.ReadFile(absPath); err == nil && len(rawBytes) > 0 {
						mimeType := http.DetectContentType(rawBytes)
						assetsMap[fileName] = "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(rawBytes)
					}
				}
			}
		}
	}

	payload := map[string]any{
		"version":       2,
		"exported_at":   time.Now().Format(time.RFC3339),
		"project_id":    projectID,
		"nodes":         nodes,
		"edges":         edges,
		"docs":          fullDocs,
		"conversations": fullConvs,
		"assets":        assetsMap,
	}
	jsonOK(w, payload)
}

type importPayload struct {
	Nodes         []models.CanvasNode   `json:"nodes"`
	Edges         []models.CanvasEdge   `json:"edges"`
	Docs          []models.Doc          `json:"docs"`
	Conversations []models.Conversation `json:"conversations"`
	Assets        map[string]string     `json:"assets"`

	// 兼容旧版 / ImportDialog 嵌套格式
	Canvas *struct {
		Nodes []models.CanvasNode `json:"nodes"`
		Edges []models.CanvasEdge `json:"edges"`
	} `json:"canvas"`
	Content *struct {
		Docs          json.RawMessage `json:"docs"`
		Conversations json.RawMessage `json:"conversations"`
	} `json:"content"`
}

func (p *importPayload) normalize() {
	if len(p.Nodes) == 0 && p.Canvas != nil {
		p.Nodes = p.Canvas.Nodes
		p.Edges = p.Canvas.Edges
	}
	if len(p.Docs) == 0 && p.Content != nil && len(p.Content.Docs) > 0 {
		var arr []models.Doc
		if json.Unmarshal(p.Content.Docs, &arr) == nil {
			p.Docs = arr
		} else {
			var mp map[string]models.Doc
			if json.Unmarshal(p.Content.Docs, &mp) == nil {
				for nodeID, d := range mp {
					if d.NodeID == "" {
						d.NodeID = nodeID
					}
					p.Docs = append(p.Docs, d)
				}
			}
		}
	}
	if len(p.Conversations) == 0 && p.Content != nil && len(p.Content.Conversations) > 0 {
		var arr []models.Conversation
		if json.Unmarshal(p.Content.Conversations, &arr) == nil {
			p.Conversations = arr
		} else {
			var mp map[string]models.Conversation
			if json.Unmarshal(p.Content.Conversations, &mp) == nil {
				for nodeID, c := range mp {
					if c.NodeID == "" {
						c.NodeID = nodeID
					}
					p.Conversations = append(p.Conversations, c)
				}
			}
		}
	}
}

func (h *RouterHandler) handleImportCanvas(w http.ResponseWriter, r *http.Request) {
	projectDB, err := getProjectDBFromRequest(r)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := getProjectIDFromRequest(r)
	mode := r.URL.Query().Get("mode")
	if mode == "" {
		mode = "merge"
	}

	var payload importPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	payload.normalize()

	// 1. 恢复随包导出的物理图片资产到目标项目目录，建立旧文件名 -> 新资产映射
	restoredAssets := make(map[string]*models.Asset)
	for oldFileName, dataURI := range payload.Assets {
		if strings.TrimSpace(dataURI) == "" {
			continue
		}
		if asset, err := h.storageMgr.SaveBase64Media(projectID, dataURI, oldFileName); err == nil {
			restoredAssets[oldFileName] = asset
		}
	}

	// 2. 重映射节点 ID（prevent PK collision across imports/merges）
	idMap := make(map[string]string)
	for i := range payload.Nodes {
		oldID := payload.Nodes[i].ID
		newID := uuid.New().String()
		idMap[oldID] = newID
		payload.Nodes[i].ID = newID

		// 重写图片节点内的资产 URL/asset_id 到当前项目，若仍内联 base64 则转存落盘
		if payload.Nodes[i].Type == "image" || payload.Nodes[i].Type == "ai_image" {
			oldFile := extractAssetFileFromNodeData(payload.Nodes[i].Data)
			if newAsset, ok := restoredAssets[oldFile]; ok {
				var dataMap map[string]any
				if json.Unmarshal([]byte(payload.Nodes[i].Data), &dataMap) == nil {
					dataMap["url"] = newAsset.URL
					dataMap["asset_id"] = newAsset.ID
					delete(dataMap, "base64")
					if b, err := json.Marshal(dataMap); err == nil {
						payload.Nodes[i].Data = string(b)
					}
				}
			} else {
				payload.Nodes[i].Data = h.sanitizeImageNodeData(projectID, payload.Nodes[i].Type, payload.Nodes[i].Data, payload.Nodes[i].Title)
			}
		}
	}

	err = database.WithWriteTx(projectDB, func(tx *sql.Tx) error {
		if mode == "replace" {
			for _, tbl := range []string{"canvas_edges", "docs", "conversations", "canvas_nodes"} {
				if _, err := tx.Exec("DELETE FROM " + tbl); err != nil {
					return err
				}
			}
		}

		// 若为 merge 模式，读取现有节点标题避免同名混淆
		existingTitles := map[string]bool{}
		if mode == "merge" {
			if rows, err := tx.Query("SELECT title FROM canvas_nodes"); err == nil {
				for rows.Next() {
					var t string
					if rows.Scan(&t) == nil && t != "" {
						existingTitles[t] = true
					}
				}
				rows.Close()
			}
		}

		for _, n := range payload.Nodes {
			newGroupID := idMap[n.GroupID]
			title := n.Title
			if mode == "merge" && title != "" && existingTitles[title] {
				title += " (导入)"
			}
			_, err := tx.Exec("INSERT INTO canvas_nodes (id, type, x, y, width, height, title, data, collapsed, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				n.ID, n.Type, n.X, n.Y, n.Width, n.Height, title, n.Data, n.Collapsed, newGroupID)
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
	jsonOK(w, map[string]any{"status": "ok", "imported_nodes": len(payload.Nodes), "restored_assets": len(restoredAssets)})
}
