package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"smart-alliance/internal/ai"
	"smart-alliance/internal/database"
	"smart-alliance/internal/models"

	"github.com/google/uuid"
)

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

// ── AI 聊天、上下文预览、摘要、实体提取与生图提示词润色 ──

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
	s := ai.StripThinkTags(raw)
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

func (h *RouterHandler) handleRewriteImagePrompt(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Prompt   string `json:"prompt"`
		Mode     string `json:"mode"`
		RefCount int    `json:"ref_count"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "参数格式错误", 400)
		return
	}
	if strings.TrimSpace(req.Prompt) == "" {
		jsonErr(w, "提示词不能为空", 400)
		return
	}

	prov, _ := database.GetDefaultProvider()
	if prov == nil || prov.Model == "" {
		jsonErr(w, "请先在设置中配置默认 LLM Provider", 400)
		return
	}

	rewritten, err := ai.RewriteImagePrompt(req.Prompt, req.Mode, req.RefCount, prov)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"prompt": rewritten})
}
