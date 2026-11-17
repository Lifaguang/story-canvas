package handlers

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"story-canvas/internal/ai"
	"story-canvas/internal/database"
	"story-canvas/internal/models"
	"story-canvas/internal/paths"

	"github.com/google/uuid"
)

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
		if err := json.NewDecoder(r.Body).Decode(&prov); err != nil {
			jsonOK(w, map[string]any{"ok": false, "error": "请求参数无效: " + err.Error()})
			return
		}
	}

	if strings.TrimSpace(prov.BaseURL) == "" {
		jsonOK(w, map[string]any{"ok": false, "error": "请先填写 API 地址"})
		return
	}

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

	if strings.TrimSpace(prov.Model) != "" {
		testMsg := []ai.LLMMessage{{Role: "user", Content: "hi"}}
		_, err = ai.CallLLMFastFail(&prov, testMsg)
		if err != nil {
			jsonOK(w, map[string]any{"ok": false, "error": "模型对话测试失败: " + err.Error()})
			return
		}
	}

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

	if baseURL == "" && r.Method == http.MethodPost {
		var reqBody struct {
			BaseURL string `json:"base_url"`
			APIKey  string `json:"api_key"`
		}
		_ = json.NewDecoder(r.Body).Decode(&reqBody)
		baseURL = reqBody.BaseURL
		apiKey = reqBody.APIKey
	}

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

// ── 系统设置（溯源上限 & 生图配置） ──

func (h *RouterHandler) handleGetMaxNodes(w http.ResponseWriter, r *http.Request) {
	jsonOK(w, map[string]int{
		"max_upstream_nodes": ai.MaxUpstreamNodes,
		"max_nodes":          ai.MaxUpstreamNodes,
	})
}

func (h *RouterHandler) handleUpdateMaxNodes(w http.ResponseWriter, r *http.Request) {
	var req struct {
		MaxUpstreamNodes *int `json:"max_upstream_nodes"`
		MaxNodes         *int `json:"max_nodes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	val := ai.MaxUpstreamNodes
	if req.MaxUpstreamNodes != nil {
		val = *req.MaxUpstreamNodes
	} else if req.MaxNodes != nil {
		val = *req.MaxNodes
	}
	if val < 3 {
		val = 3
	}
	if val > 50 {
		val = 50
	}
	ai.MaxUpstreamNodes = val
	_, _ = database.ExecWrite(database.GlobalDB, "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('max_upstream_nodes', ?)", fmt.Sprintf("%d", val))
	jsonOK(w, map[string]any{
		"ok":                 true,
		"max_upstream_nodes": ai.MaxUpstreamNodes,
		"max_nodes":          ai.MaxUpstreamNodes,
	})
}

func (h *RouterHandler) handleGetImageModel(w http.ResponseWriter, r *http.Request) {
	var modelPath, precisionMode string
	_ = database.GlobalDB.QueryRow("SELECT value FROM system_settings WHERE key = 'image_model_path'").Scan(&modelPath)
	_ = database.GlobalDB.QueryRow("SELECT value FROM system_settings WHERE key = 'image_precision_mode'").Scan(&precisionMode)

	cfgPath := paths.ImageGenConfigPath()
	if configBytes, err := os.ReadFile(cfgPath); err == nil {
		var cfg map[string]any
		if json.Unmarshal(configBytes, &cfg) == nil {
			if modelPath == "" {
				modelPath, _ = cfg["model_path"].(string)
			}
			if precisionMode == "" {
				precisionMode, _ = cfg["precision_mode"].(string)
			}
		}
	}
	if precisionMode != "cpu_bfloat16" && precisionMode != "gpu_8bit" {
		precisionMode = "gpu_8bit"
	}
	jsonOK(w, map[string]string{
		"model_path":     modelPath,
		"precision_mode": precisionMode,
	})
}

func (h *RouterHandler) handleUpdateImageModel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ModelPath     string `json:"model_path"`
		PrecisionMode string `json:"precision_mode"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	req.ModelPath = strings.TrimSpace(req.ModelPath)
	req.PrecisionMode = strings.TrimSpace(req.PrecisionMode)

	if req.ModelPath != "" {
		_, _ = database.ExecWrite(database.GlobalDB, "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('image_model_path', ?)", req.ModelPath)
	}
	if req.PrecisionMode == "gpu_8bit" || req.PrecisionMode == "cpu_bfloat16" {
		_, _ = database.ExecWrite(database.GlobalDB, "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('image_precision_mode', ?)", req.PrecisionMode)
	}

	cfgPath := paths.ImageGenConfigPath()
	_ = os.MkdirAll(filepath.Dir(cfgPath), 0755)

	// 先读取已有 config.json 再合并写回，绝不覆盖擦除 precision_mode 等已有字段
	merged := map[string]any{}
	if existingBytes, err := os.ReadFile(cfgPath); err == nil {
		_ = json.Unmarshal(existingBytes, &merged)
	}
	if req.ModelPath != "" {
		merged["model_path"] = req.ModelPath
	}
	if req.PrecisionMode == "gpu_8bit" || req.PrecisionMode == "cpu_bfloat16" {
		merged["precision_mode"] = req.PrecisionMode
	}

	cfgData, _ := json.MarshalIndent(merged, "", "  ")
	_ = os.WriteFile(cfgPath, cfgData, 0644)

	jsonOK(w, map[string]any{
		"ok":             true,
		"model_path":     merged["model_path"],
		"precision_mode": merged["precision_mode"],
	})
}
