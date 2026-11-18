package handlers

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"story-canvas/internal/comfy"
	"story-canvas/internal/database"
	"story-canvas/internal/models"

	"github.com/google/uuid"
)

const defaultComfyBaseURL = "http://127.0.0.1:8188"

func getComfyBaseURL() string {
	var urlStr string
	if database.GlobalDB != nil {
		_ = database.GlobalDB.QueryRow("SELECT value FROM system_settings WHERE key = 'comfy_base_url'").Scan(&urlStr)
	}
	urlStr = strings.TrimSpace(urlStr)
	if urlStr == "" {
		return defaultComfyBaseURL
	}
	return strings.TrimRight(urlStr, "/")
}

func ensureDefaultComfyWorkflows() {
	if database.GlobalDB == nil {
		return
	}
	var count int
	if err := database.GlobalDB.QueryRow("SELECT COUNT(*) FROM comfy_workflows").Scan(&count); err != nil {
		return
	}
	if count == 0 {
		seedBuiltinWorkflows()
		return
	}
	presets := comfy.BuiltinWorkflowPresets()
	now := time.Now().Format("2006-01-02 15:04:05")
	for _, wf := range presets {
		if wf.ID != "preset-qwen21-pe-gguf" && wf.ID != "preset-qwen21-pe-edit" {
			continue
		}
		var exists int
		_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM comfy_workflows WHERE id = ?", wf.ID).Scan(&exists)
		if exists == 0 {
			mappingBytes, _ := json.Marshal(wf.Mapping)
			_, _ = database.ExecWrite(database.GlobalDB,
				`INSERT OR IGNORE INTO comfy_workflows (id, name, category, description, workflow_json, mapping_json, is_default, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
				wf.ID, wf.Name, wf.Category, wf.Description, wf.WorkflowJSON, string(mappingBytes), now, now,
			)
		} else if wf.ID == "preset-qwen21-pe-edit" {
			var curDesc string
			_ = database.GlobalDB.QueryRow("SELECT description FROM comfy_workflows WHERE id = ?", wf.ID).Scan(&curDesc)
			if strings.Contains(curDesc, "内置 2 路 LoadImage") {
				mappingBytes, _ := json.Marshal(wf.Mapping)
				_, _ = database.ExecWrite(database.GlobalDB,
					`UPDATE comfy_workflows SET description = ?, workflow_json = ?, mapping_json = ?, updated_at = ? WHERE id = ?`,
					wf.Description, wf.WorkflowJSON, string(mappingBytes), now, wf.ID,
				)
			}
		}
	}
}

func seedBuiltinWorkflows() {
	if database.GlobalDB == nil {
		return
	}
	presets := comfy.BuiltinWorkflowPresets()
	now := time.Now().Format("2006-01-02 15:04:05")
	for _, wf := range presets {
		mappingBytes, _ := json.Marshal(wf.Mapping)
		defInt := 0
		if wf.IsDefault {
			defInt = 1
		}
		_, _ = database.ExecWrite(database.GlobalDB,
			`INSERT OR REPLACE INTO comfy_workflows (id, name, category, description, workflow_json, mapping_json, is_default, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			wf.ID, wf.Name, wf.Category, wf.Description, wf.WorkflowJSON, string(mappingBytes), defInt, now, now,
		)
	}
}

func listComfyWorkflowsFromDB() ([]models.ComfyWorkflow, error) {
	ensureDefaultComfyWorkflows()
	rows, err := database.GlobalDB.Query(
		`SELECT id, name, category, description, workflow_json, mapping_json, is_default, created_at, updated_at
		 FROM comfy_workflows
		 ORDER BY is_default DESC, created_at ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]models.ComfyWorkflow, 0)
	for rows.Next() {
		var wf models.ComfyWorkflow
		var mappingStr string
		var defInt int
		if err := rows.Scan(&wf.ID, &wf.Name, &wf.Category, &wf.Description, &wf.WorkflowJSON, &mappingStr, &defInt, &wf.CreatedAt, &wf.UpdatedAt); err == nil {
			wf.IsDefault = defInt == 1
			_ = json.Unmarshal([]byte(mappingStr), &wf.Mapping)
			list = append(list, wf)
		}
	}
	return list, nil
}

func getComfyWorkflowByID(id string) (*models.ComfyWorkflow, error) {
	ensureDefaultComfyWorkflows()
	var wf models.ComfyWorkflow
	var mappingStr string
	var defInt int
	err := database.GlobalDB.QueryRow(
		`SELECT id, name, category, description, workflow_json, mapping_json, is_default, created_at, updated_at
		 FROM comfy_workflows WHERE id = ?`, id,
	).Scan(&wf.ID, &wf.Name, &wf.Category, &wf.Description, &wf.WorkflowJSON, &mappingStr, &defInt, &wf.CreatedAt, &wf.UpdatedAt)
	if err != nil {
		return nil, err
	}
	wf.IsDefault = defInt == 1
	_ = json.Unmarshal([]byte(mappingStr), &wf.Mapping)
	return &wf, nil
}

func isBuiltinPresetID(id string) bool {
	return strings.HasPrefix(id, "preset-")
}

func selectComfyWorkflowForTask(requestedID string, refImageCount int) (*models.ComfyWorkflow, error) {
	requestedID = strings.TrimSpace(requestedID)
	if requestedID != "" && requestedID != "auto" {
		if wf, err := getComfyWorkflowByID(requestedID); err == nil {
			return wf, nil
		}
	}

	workflows, err := listComfyWorkflowsFromDB()
	if err != nil || len(workflows) == 0 {
		return nil, fmt.Errorf("未配置任何 ComfyUI 工作流模板，请先在设置中导入或恢复预设工作流")
	}

	primaryCat := "t2i"
	preferredCategories := []string{"t2i", "universal"}
	if refImageCount == 1 {
		primaryCat = "edit"
		preferredCategories = []string{"edit", "universal", "multi", "t2i"}
	} else if refImageCount >= 2 {
		primaryCat = "multi"
		preferredCategories = []string{"multi", "universal", "edit", "t2i"}
	}

	// 1. 用户自定义的精确分类默认模板
	for i := range workflows {
		if !isBuiltinPresetID(workflows[i].ID) && workflows[i].Category == primaryCat && workflows[i].IsDefault {
			return &workflows[i], nil
		}
	}
	// 2. 用户自定义的全能/通用默认模板 (当需要参考图时，要求模板自身至少含 1 个 LoadImage 槽位)
	for i := range workflows {
		if !isBuiltinPresetID(workflows[i].ID) && workflows[i].Category == "universal" && workflows[i].IsDefault {
			if refImageCount == 0 || len(workflows[i].Mapping.Images) > 0 {
				return &workflows[i], nil
			}
		}
	}
	// 2.5 当画布连接 >= 3 张参考图且无自定义 multi 默认模板时，优先选用能完整容纳所有参考图槽位的工作流（如 10 槽 Qwen 编辑模板），避免被 2 槽预设截断
	if refImageCount >= 3 {
		for i := range workflows {
			if workflows[i].IsDefault && len(workflows[i].Mapping.Images) >= refImageCount {
				return &workflows[i], nil
			}
		}
		for i := range workflows {
			if len(workflows[i].Mapping.Images) >= refImageCount {
				return &workflows[i], nil
			}
		}
	}
	// 3. 精确分类默认模板 (含内置预设) 或全能默认模板
	for _, cat := range preferredCategories {
		for i := range workflows {
			if workflows[i].Category == cat && workflows[i].IsDefault {
				if cat == "universal" && refImageCount > 0 && len(workflows[i].Mapping.Images) == 0 {
					continue
				}
				return &workflows[i], nil
			}
		}
	}
	// 4. 按优先级兜底任意可用模板
	for _, cat := range preferredCategories {
		for i := range workflows {
			if workflows[i].Category == cat {
				return &workflows[i], nil
			}
		}
	}

	return &workflows[0], nil
}

// ── HTTP Handlers ──

func (h *RouterHandler) handleGetComfyConfig(w http.ResponseWriter, r *http.Request) {
	baseURL := getComfyBaseURL()
	health := comfy.CheckHealth(baseURL)
	workflows, _ := listComfyWorkflowsFromDB()

	online := health.Status == "ready"
	resp := map[string]any{
		"base_url":      health.BaseURL,
		"status":        health.Status,
		"online":        online,
		"gpu":           health.GPU,
		"gpu_name":      health.GPU,
		"vram_total_gb": health.VRAMTotalGB,
		"vram_free_gb":  health.VRAMFreeGB,
		"comfy_version": health.ComfyVersion,
		"workflows":     workflows,
	}
	jsonOK(w, resp)
}

func (h *RouterHandler) handleUpdateComfyConfig(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BaseURL string `json:"base_url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "解析请求失败: "+err.Error(), 400)
		return
	}
	baseURL := strings.TrimSpace(req.BaseURL)
	if baseURL == "" {
		baseURL = defaultComfyBaseURL
	}
	if !strings.HasPrefix(baseURL, "http://") && !strings.HasPrefix(baseURL, "https://") {
		baseURL = "http://" + baseURL
	}
	baseURL = strings.TrimRight(baseURL, "/")

	_, _ = database.ExecWrite(database.GlobalDB,
		"INSERT OR REPLACE INTO system_settings (key, value) VALUES ('comfy_base_url', ?)", baseURL)

	health := comfy.CheckHealth(baseURL)
	online := health.Status == "ready"
	resp := map[string]any{
		"ok":            true,
		"base_url":      health.BaseURL,
		"status":        health.Status,
		"online":        online,
		"gpu":           health.GPU,
		"gpu_name":      health.GPU,
		"vram_total_gb": health.VRAMTotalGB,
		"vram_free_gb":  health.VRAMFreeGB,
		"comfy_version": health.ComfyVersion,
	}
	jsonOK(w, resp)
}

func (h *RouterHandler) handleParseComfyWorkflow(w http.ResponseWriter, r *http.Request) {
	var req struct {
		WorkflowJSON string `json:"workflow_json"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "解析请求体失败: "+err.Error(), 400)
		return
	}

	summary, err := comfy.ParseAndAnalyzeWorkflow(req.WorkflowJSON)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	enrichedNodes := comfy.EnrichNodesWithObjectInfo(getComfyBaseURL(), summary.Nodes)

	jsonOK(w, map[string]any{
		"ok":                 true,
		"nodes":              enrichedNodes,
		"suggested_mapping":  summary.SuggestedMapping,
		"suggested_category": summary.SuggestedCategory,
	})
}

func (h *RouterHandler) handleInspectComfyWorkflow(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	wf, err := getComfyWorkflowByID(id)
	if err != nil {
		jsonErr(w, "未找到该工作流模板", 404)
		return
	}

	summary, err := comfy.ParseAndAnalyzeWorkflow(wf.WorkflowJSON)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	enrichedNodes := comfy.EnrichNodesWithObjectInfo(getComfyBaseURL(), summary.Nodes)
	jsonOK(w, map[string]any{
		"ok":       true,
		"workflow": wf,
		"nodes":    enrichedNodes,
	})
}

func (h *RouterHandler) handleListComfyWorkflows(w http.ResponseWriter, r *http.Request) {
	list, err := listComfyWorkflowsFromDB()
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, list)
}

func isMappingEmpty(m models.ComfyWorkflowMapping) bool {
	return m.Prompt == nil &&
		m.NegativePrompt == nil &&
		m.Width == nil &&
		m.Height == nil &&
		m.AspectRatio == nil &&
		m.Megapixels == nil &&
		m.Seed == nil &&
		m.Steps == nil &&
		m.CFG == nil &&
		len(m.Images) == 0 &&
		len(m.ExposedParams) == 0 &&
		!m.DetachUnusedImages &&
		m.OutputNodeID == ""
}

func (h *RouterHandler) handleCreateComfyWorkflow(w http.ResponseWriter, r *http.Request) {
	var wf models.ComfyWorkflow
	if err := json.NewDecoder(r.Body).Decode(&wf); err != nil {
		jsonErr(w, "解析工作流参数失败: "+err.Error(), 400)
		return
	}

	summary, err := comfy.ParseAndAnalyzeWorkflow(wf.WorkflowJSON)
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	if strings.TrimSpace(wf.ID) == "" {
		wf.ID = uuid.New().String()
	}
	if strings.TrimSpace(wf.Name) == "" {
		wf.Name = "自定义 ComfyUI 工作流"
	}
	if strings.TrimSpace(wf.Category) == "" {
		wf.Category = summary.SuggestedCategory
	}
	if isMappingEmpty(wf.Mapping) {
		wf.Mapping = summary.SuggestedMapping
	}

	if wf.IsDefault {
		_, _ = database.ExecWrite(database.GlobalDB, "UPDATE comfy_workflows SET is_default = 0 WHERE category = ?", wf.Category)
	} else {
		var catCount int
		_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM comfy_workflows WHERE category = ?", wf.Category).Scan(&catCount)
		if catCount == 0 {
			wf.IsDefault = true
		}
	}

	now := time.Now().Format("2006-01-02 15:04:05")
	wf.CreatedAt = now
	wf.UpdatedAt = now
	mappingBytes, _ := json.Marshal(wf.Mapping)
	defInt := 0
	if wf.IsDefault {
		defInt = 1
	}

	_, err = database.ExecWrite(database.GlobalDB,
		`INSERT INTO comfy_workflows (id, name, category, description, workflow_json, mapping_json, is_default, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		wf.ID, wf.Name, wf.Category, wf.Description, wf.WorkflowJSON, string(mappingBytes), defInt, wf.CreatedAt, wf.UpdatedAt,
	)
	if err != nil {
		jsonErr(w, "保存工作流失败: "+err.Error(), 500)
		return
	}

	enrichedNodes := comfy.EnrichNodesWithObjectInfo(getComfyBaseURL(), summary.Nodes)

	jsonOK(w, map[string]any{
		"workflow": wf,
		"nodes":    enrichedNodes,
	})
}

func (h *RouterHandler) handleUpdateComfyWorkflow(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	existing, err := getComfyWorkflowByID(id)
	if err != nil {
		jsonErr(w, "未找到该工作流模板", 404)
		return
	}

	var patch struct {
		Name         *string                      `json:"name"`
		Category     *string                      `json:"category"`
		Description  *string                      `json:"description"`
		WorkflowJSON *string                      `json:"workflow_json"`
		Mapping      *models.ComfyWorkflowMapping `json:"mapping"`
		IsDefault    *bool                        `json:"is_default"`
	}
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		jsonErr(w, "请求参数格式错误: "+err.Error(), 400)
		return
	}

	if patch.Name != nil && strings.TrimSpace(*patch.Name) != "" {
		existing.Name = strings.TrimSpace(*patch.Name)
	}
	if patch.Category != nil && strings.TrimSpace(*patch.Category) != "" {
		existing.Category = strings.TrimSpace(*patch.Category)
	}
	if patch.Description != nil {
		existing.Description = *patch.Description
	}
	if patch.WorkflowJSON != nil && strings.TrimSpace(*patch.WorkflowJSON) != "" {
		if _, err := comfy.ParseAndAnalyzeWorkflow(*patch.WorkflowJSON); err != nil {
			jsonErr(w, err.Error(), 400)
			return
		}
		existing.WorkflowJSON = *patch.WorkflowJSON
	}
	if patch.Mapping != nil {
		existing.Mapping = *patch.Mapping
	}
	if patch.IsDefault != nil {
		existing.IsDefault = *patch.IsDefault
	}

	if existing.IsDefault {
		_, _ = database.ExecWrite(database.GlobalDB,
			"UPDATE comfy_workflows SET is_default = 0 WHERE category = ? AND id != ?",
			existing.Category, existing.ID,
		)
	}

	existing.UpdatedAt = time.Now().Format("2006-01-02 15:04:05")
	mappingBytes, _ := json.Marshal(existing.Mapping)
	defInt := 0
	if existing.IsDefault {
		defInt = 1
	}

	_, err = database.ExecWrite(database.GlobalDB,
		`UPDATE comfy_workflows
		 SET name = ?, category = ?, description = ?, workflow_json = ?, mapping_json = ?, is_default = ?, updated_at = ?
		 WHERE id = ?`,
		existing.Name, existing.Category, existing.Description, existing.WorkflowJSON, string(mappingBytes), defInt, existing.UpdatedAt, existing.ID,
	)
	if err != nil {
		jsonErr(w, "更新工作流失败: "+err.Error(), 500)
		return
	}

	jsonOK(w, existing)
}

func (h *RouterHandler) handleDeleteComfyWorkflow(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	existing, _ := getComfyWorkflowByID(id)
	_, err := database.ExecWrite(database.GlobalDB, "DELETE FROM comfy_workflows WHERE id = ?", id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	if existing != nil && existing.IsDefault {
		_, _ = database.ExecWrite(database.GlobalDB,
			"UPDATE comfy_workflows SET is_default = 1 WHERE id IN (SELECT id FROM comfy_workflows WHERE category = ? LIMIT 1)",
			existing.Category,
		)
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleResetComfyPresets(w http.ResponseWriter, r *http.Request) {
	seedBuiltinWorkflows()
	list, _ := listComfyWorkflowsFromDB()
	jsonOK(w, map[string]any{
		"ok":        true,
		"workflows": list,
	})
}

func (h *RouterHandler) handleGetComfyProgress(w http.ResponseWriter, r *http.Request) {
	taskID := r.PathValue("taskId")
	jsonOK(w, comfy.GetTaskProgress(taskID))
}

func (h *RouterHandler) resolveReferenceImageBytes(defaultProjectID string, ref string) ([]byte, string, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return nil, "", fmt.Errorf("empty image reference")
	}

	// 1. 项目资产路径: /api/projects/{projectId}/assets/{file}
	if idx := strings.Index(ref, "/api/projects/"); idx != -1 {
		rest := ref[idx+len("/api/projects/"):]
		parts := strings.SplitN(rest, "/assets/", 2)
		if len(parts) == 2 {
			projID := parts[0]
			filePart := parts[1]
			if qIdx := strings.Index(filePart, "?"); qIdx != -1 {
				filePart = filePart[:qIdx]
			}
			filePart = filepath.Base(filePart)
			absPath := h.storageMgr.GetAssetAbsolutePath(projID, filePart)
			data, err := os.ReadFile(absPath)
			if err == nil {
				return data, filePart, nil
			}
		}
	}

	// 2. 简写 /assets/{file}
	if idx := strings.Index(ref, "/assets/"); idx != -1 && defaultProjectID != "" {
		filePart := ref[idx+len("/assets/"):]
		if qIdx := strings.Index(filePart, "?"); qIdx != -1 {
			filePart = filePart[:qIdx]
		}
		filePart = filepath.Base(filePart)
		absPath := h.storageMgr.GetAssetAbsolutePath(defaultProjectID, filePart)
		if data, err := os.ReadFile(absPath); err == nil {
			return data, filePart, nil
		}
	}

	// 3. Base64 Data URI 或裸 Base64
	if strings.HasPrefix(ref, "data:") || (!strings.HasPrefix(ref, "http://") && !strings.HasPrefix(ref, "https://") && !strings.HasPrefix(ref, "/")) {
		raw := ref
		ext := ".png"
		if commaIdx := strings.Index(ref, ","); commaIdx != -1 {
			header := ref[:commaIdx]
			raw = ref[commaIdx+1:]
			if strings.Contains(header, "jpeg") || strings.Contains(header, "jpg") {
				ext = ".jpg"
			} else if strings.Contains(header, "webp") {
				ext = ".webp"
			}
		}
		data, err := base64.StdEncoding.DecodeString(raw)
		if err != nil {
			return nil, "", fmt.Errorf("解析参考图 Base64 失败: %w", err)
		}
		return data, "ref_" + uuid.New().String()[:8] + ext, nil
	}

	// 4. 外部 HTTP/HTTPS URL
	if strings.HasPrefix(ref, "http://") || strings.HasPrefix(ref, "https://") {
		client := &http.Client{Timeout: 15 * time.Second}
		resp, err := client.Get(ref)
		if err != nil {
			return nil, "", fmt.Errorf("下载参考图失败: %w", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, "", fmt.Errorf("下载参考图返回 HTTP %d", resp.StatusCode)
		}
		data, err := io.ReadAll(resp.Body)
		if err != nil {
			return nil, "", err
		}
		return data, "ref_" + uuid.New().String()[:8] + ".png", nil
	}

	return nil, "", fmt.Errorf("无法解析参考图来源: %s", ref)
}

func roundToMultipleOf16(v int) int {
	if v < 256 {
		v = 256
	}
	if v > 2560 {
		v = 2560
	}
	return ((v + 8) / 16) * 16
}

func resolveTargetDimensions(aspectRatio string, sizeTier string, explicitW, explicitH int, firstRefImg []byte) (int, int) {
	if explicitW > 0 && explicitH > 0 {
		return roundToMultipleOf16(explicitW), roundToMultipleOf16(explicitH)
	}

	sizeTier = strings.ToLower(strings.TrimSpace(sizeTier))
	if sizeTier == "original" && len(firstRefImg) > 0 {
		if cfg, _, err := image.DecodeConfig(bytes.NewReader(firstRefImg)); err == nil && cfg.Width > 0 && cfg.Height > 0 {
			return roundToMultipleOf16(cfg.Width), roundToMultipleOf16(cfg.Height)
		}
	}

	// 1K 基准尺寸（全部为 16 的整数倍）
	var w, h int
	switch strings.TrimSpace(aspectRatio) {
	case "16:9":
		w, h = 1344, 768
	case "9:16":
		w, h = 768, 1344
	case "4:3":
		w, h = 1152, 864
	case "3:4":
		w, h = 864, 1152
	case "3:2":
		w, h = 1216, 832
	case "2:3":
		w, h = 832, 1216
	case "21:9":
		w, h = 1536, 640
	default: // "1:1"
		w, h = 1024, 1024
	}

	if sizeTier == "2k" {
		w = roundToMultipleOf16(int(float64(w) * 1.5))
		h = roundToMultipleOf16(int(float64(h) * 1.5))
	}
	return w, h
}

func (h *RouterHandler) handleComfyGenerate(w http.ResponseWriter, r *http.Request) {
	if _, err := getProjectDBFromRequest(r); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	projectID := getProjectIDFromRequest(r)

	var req struct {
		TaskID         string                    `json:"task_id"`
		WorkflowID     string                    `json:"workflow_id"`
		Prompt         string                    `json:"prompt"`
		NegativePrompt string                    `json:"negative_prompt"`
		AspectRatio    string                    `json:"aspect_ratio"`
		Size           string                    `json:"size"`
		Width          int                       `json:"width"`
		Height         int                       `json:"height"`
		Steps          int                       `json:"steps"`
		CFG            float64                   `json:"cfg"`
		Seed           int64                     `json:"seed"`
		ImageURLs      []string                  `json:"image_urls"`
		ImageBase64    string                    `json:"image_base64"`
		ParamOverrides map[string]map[string]any `json:"param_overrides"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "解析生图请求失败: "+err.Error(), 400)
		return
	}

	if strings.TrimSpace(req.Prompt) == "" {
		jsonErr(w, "生图提示词 (prompt) 不能为空", 400)
		return
	}

	// 收集所有参考图来源
	rawRefs := make([]string, 0, len(req.ImageURLs)+1)
	for _, u := range req.ImageURLs {
		if strings.TrimSpace(u) != "" {
			rawRefs = append(rawRefs, strings.TrimSpace(u))
		}
	}
	if len(rawRefs) == 0 && strings.TrimSpace(req.ImageBase64) != "" {
		rawRefs = append(rawRefs, strings.TrimSpace(req.ImageBase64))
	}

	wf, err := selectComfyWorkflowForTask(req.WorkflowID, len(rawRefs))
	if err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}

	baseURL := getComfyBaseURL()
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()

	// 解析并上传参考图到 ComfyUI /upload/image
	uploadedNames := make([]string, 0, len(rawRefs))
	var firstRefBytes []byte
	for idx, refStr := range rawRefs {
		imgBytes, filenameHint, err := h.resolveReferenceImageBytes(projectID, refStr)
		if err != nil {
			jsonErr(w, fmt.Sprintf("读取第 %d 张参考图失败: %v", idx+1, err), 400)
			return
		}
		if idx == 0 {
			firstRefBytes = imgBytes
		}
		uploadedName, err := comfy.UploadImage(baseURL, filenameHint, imgBytes)
		if err != nil {
			jsonErr(w, fmt.Sprintf("上传参考图到 ComfyUI (%s) 失败: %v", baseURL, err), 502)
			return
		}
		uploadedNames = append(uploadedNames, uploadedName)
	}

	width, height := resolveTargetDimensions(req.AspectRatio, req.Size, req.Width, req.Height, firstRefBytes)
	seedParam := req.Seed
	if seedParam == 0 {
		seedParam = -1
	}

	promptMap, seedUsed, err := comfy.BuildExecutablePrompt(wf.WorkflowJSON, wf.Mapping, comfy.ExecParams{
		Category:       wf.Category,
		Prompt:         req.Prompt,
		NegativePrompt: req.NegativePrompt,
		Width:          width,
		Height:         height,
		AspectRatio:    req.AspectRatio,
		SizeTier:       req.Size,
		Seed:           seedParam,
		Steps:          req.Steps,
		CFG:            req.CFG,
		UploadedImages: uploadedNames,
		ParamOverrides: req.ParamOverrides,
	})
	if err != nil {
		jsonErr(w, "构建 ComfyUI 执行参数失败: "+err.Error(), 400)
		return
	}

	taskID := strings.TrimSpace(req.TaskID)
	if taskID == "" {
		taskID = uuid.New().String()
	}

	imgBytes, outFilename, err := comfy.ExecuteWorkflow(ctx, baseURL, promptMap, wf.Mapping.OutputNodeID, taskID)
	if err != nil {
		jsonErr(w, err.Error(), 502)
		return
	}

	if strings.TrimSpace(outFilename) == "" {
		outFilename = "comfy_" + uuid.New().String()[:8] + ".png"
	}
	asset, err := h.storageMgr.SaveUploadedFile(projectID, outFilename, bytes.NewReader(imgBytes))
	if err != nil {
		jsonErr(w, "保存 ComfyUI 生成图片到项目资产库失败: "+err.Error(), 500)
		return
	}

	outW := asset.Width
	outH := asset.Height
	if outW == 0 {
		outW = width
	}
	if outH == 0 {
		outH = height
	}

	jsonOK(w, map[string]any{
		"success":       true,
		"url":           asset.URL,
		"asset_id":      asset.ID,
		"width":         outW,
		"height":        outH,
		"seed_used":     seedUsed,
		"workflow_id":   wf.ID,
		"workflow_name": wf.Name,
	})
}
