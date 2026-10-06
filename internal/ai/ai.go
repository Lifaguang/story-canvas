package ai

import (
	"bufio"
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"story-canvas/internal/database"
	"story-canvas/internal/models"
)

var MaxUpstreamNodes = 30

type LLMMessage struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

type collectedNode struct {
	Node  models.CanvasNode
	Depth int
}

func LoadSystemSettings(d *sql.DB) {
	var valStr string
	err := d.QueryRow("SELECT value FROM system_settings WHERE key = 'max_upstream_nodes'").Scan(&valStr)
	if err == nil {
		if val, err := strconv.Atoi(valStr); err == nil {
			if val > 50 {
				val = 50
			}
			if val < 3 {
				val = 3
			}
			MaxUpstreamNodes = val
		}
	}
}

// CollectContextAndImages 收集上游上下文（二维拓扑排序 + 双轨制过滤 + 视觉分桶）
func CollectContextAndImages(d *sql.DB, nodeID string, mode string, userMessage string) (string, []LLMMessage) {
	edges, _ := database.GetAllEdges(d)
	nodes, _ := database.GetAllNodes(d)
	nmap := map[string]models.CanvasNode{}
	for _, n := range nodes {
		nmap[n.ID] = n
	}

	visited := map[string]bool{nodeID: true}
	queue := []string{nodeID}
	depthMap := map[string]int{nodeID: 0}

	var collected []collectedNode

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		curDepth := depthMap[cur]

		if len(collected) >= MaxUpstreamNodes {
			break
		}

		for _, e := range edges {
			if e.Target == cur && !visited[e.Source] {
				visited[e.Source] = true
				queue = append(queue, e.Source)
				depthMap[e.Source] = curDepth + 1

				if nd, ok := nmap[e.Source]; ok {
					collected = append(collected, collectedNode{Node: nd, Depth: curDepth + 1})
				}
			}
		}
	}

	// 🎬 核心 1：二维导演剪辑排序
	// 规则：先按 Depth 降序 (树根优先/发生越早越前)，Depth 相同按 Y 轴升序 (画布上从上往下阅读)
	sort.Slice(collected, func(i, j int) bool {
		if collected[i].Depth != collected[j].Depth {
			return collected[i].Depth > collected[j].Depth
		}
		return collected[i].Node.Y < collected[i].Node.Y
	})

	var xmlBuilder strings.Builder
	xmlBuilder.WriteString("<knowledge_base>\n")

	var imageMsgs []LLMMessage
	validTextNodes := 0

	var dynamicKeywords []string
	if mode == "dynamic" {
		dynamicKeywords = ExtractKeywordsWithAI(userMessage)
	}

	for _, cn := range collected {
		nd := cn.Node

		searchText := nd.Title + " " + nd.Data
		if nd.Type == "document" {
			if doc, _ := database.GetDocByNodeID(d, nd.ID); doc != nil {
				searchText += " " + doc.Content
			}
		} else if nd.Type == "chat" {
			if c, _ := database.GetConvByNodeID(d, nd.ID); c != nil {
				searchText += " " + c.Messages
			}
		}

		// 🔍 核心 2：动态知识库检索 (Dynamic 模式)
		if mode == "dynamic" {
			matched := false
			for _, kw := range dynamicKeywords {
				kw = strings.TrimSpace(kw)
				if kw == "" {
					continue
				}
				if strings.Contains(searchText, kw) {
					matched = true
					break
				}
			}
			if !matched && nd.Type != "image" {
				continue
			}
		}

		relation := "间接上游/更早的背景"
		if cn.Depth == 1 {
			relation = "直接上游/上一个节点"
		}

		switch nd.Type {
		case "document":
			if doc, _ := database.GetDocByNodeID(d, nd.ID); doc != nil && doc.Content != "" {
				xmlBuilder.WriteString(fmt.Sprintf("  <node distance=\"%d\" relation=\"%s\" type=\"document\" title=\"%s\">\n    %s\n  </node>\n", cn.Depth, relation, doc.Title, doc.Content))
				validTextNodes++
			}
		case "chat":
			if c, _ := database.GetConvByNodeID(d, nd.ID); c != nil && c.Messages != "[]" {
				xmlBuilder.WriteString(fmt.Sprintf("  <node distance=\"%d\" relation=\"%s\" type=\"chat_history\" title=\"%s\">\n    %s\n  </node>\n", cn.Depth, relation, c.Title, c.Messages))
				validTextNodes++
			}
		case "image":
			var imgData struct {
				URL    string `json:"url"`
				Base64 string `json:"base64"`
			}
			_ = json.Unmarshal([]byte(nd.Data), &imgData)
			targetURL := imgData.URL
			if targetURL == "" && imgData.Base64 != "" {
				if !strings.HasPrefix(imgData.Base64, "data:") {
					targetURL = "data:image/png;base64," + imgData.Base64
				} else {
					targetURL = imgData.Base64
				}
			}
			if targetURL != "" {
				imageMsgs = append(imageMsgs, LLMMessage{
					Role: "user",
					Content: []any{
						map[string]any{"type": "text", "text": fmt.Sprintf("【参考图：%s】", nd.Title)},
						map[string]any{"type": "image_url", "image_url": map[string]any{"url": targetURL}},
					},
				})
			}
		}
	}

	xmlBuilder.WriteString("</knowledge_base>")

	if validTextNodes == 0 {
		return "", imageMsgs
	}
	return xmlBuilder.String(), imageMsgs
}

// ── 智能关键词提取 ──

func ExtractKeywordsWithAI(message string) []string {
	if len([]rune(message)) <= 2 {
		return strings.Fields(message)
	}

	rows, err := database.GlobalDB.Query("SELECT id,name,type,base_url,api_key,model,is_default FROM api_providers")
	if err != nil {
		return strings.Fields(message)
	}
	defer rows.Close()

	var providers []models.APIProvider
	for rows.Next() {
		var p models.APIProvider
		var def int
		if err := rows.Scan(&p.ID, &p.Name, &p.Type, &p.BaseURL, &p.APIKey, &p.Model, &def); err == nil {
			p.IsDefault = def == 1
			providers = append(providers, p)
		}
	}

	if len(providers) == 0 {
		return strings.Fields(message)
	}

	var localProv *models.APIProvider
	var cloudProv *models.APIProvider

	for i := range providers {
		url := strings.ToLower(providers[i].BaseURL)
		if strings.Contains(url, "localhost") || strings.Contains(url, "127.0.0.1") || strings.Contains(url, "0.0.0.0") {
			localProv = &providers[i]
		} else if cloudProv == nil {
			cloudProv = &providers[i]
		}
	}

	defProv, _ := database.GetDefaultProvider()
	if defProv != nil {
		url := strings.ToLower(defProv.BaseURL)
		if !strings.Contains(url, "localhost") && !strings.Contains(url, "127.0.0.1") && !strings.Contains(url, "0.0.0.0") {
			cloudProv = defProv
		}
	}

	prompt := "请提取以下句子中的核心名词和机制动词（如人名、设定、动作等），用于知识库搜索。只需返回一个纯净的 JSON 字符串数组，绝对不要任何多余的解释，不要包含语气词。例如：[\"主角\", \"闪避\"]。\n句子：" + message
	msgs := []LLMMessage{{Role: "user", Content: prompt}}

	if localProv != nil && localProv.Model != "" {
		res, err := CallLLMFastFail(localProv, msgs)
		if err == nil {
			keywords := parseJSONArray(res)
			if len(keywords) > 0 {
				return keywords
			}
		}
	}

	if cloudProv != nil && cloudProv.Model != "" {
		res, err := CallLLM(cloudProv, msgs)
		if err == nil {
			keywords := parseJSONArray(res)
			if len(keywords) > 0 {
				return keywords
			}
		}
	}

	return strings.Fields(message)
}

func parseJSONArray(s string) []string {
	start := strings.Index(s, "[")
	end := strings.LastIndex(s, "]")
	if start == -1 || end == -1 || end <= start {
		return nil
	}
	var arr []string
	if err := json.Unmarshal([]byte(s[start:end+1]), &arr); err != nil {
		return nil
	}
	return arr
}

func CallLLMFastFail(prov *models.APIProvider, messages []LLMMessage) (string, error) {
	body, _ := json.Marshal(map[string]any{
		"model":       prov.Model,
		"messages":    messages,
		"stream":      false,
		"temperature": 0.1,
	})
	httpReq, _ := http.NewRequest("POST", trimSlash(prov.BaseURL)+"/chat/completions", bytes.NewReader(body))
	httpReq.Header.Set("Content-Type", "application/json")
	if prov.APIKey != "" {
		httpReq.Header.Set("Authorization", "Bearer "+prov.APIKey)
	}

	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		return "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	var result struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return "", err
	}
	if len(result.Choices) == 0 {
		return "", fmt.Errorf("empty choices")
	}
	return result.Choices[0].Message.Content, nil
}

func CallLLM(prov *models.APIProvider, messages []LLMMessage) (string, error) {
	body, _ := json.Marshal(map[string]any{
		"model":       prov.Model,
		"messages":    messages,
		"stream":      false,
		"temperature": 0.2,
		"max_tokens":  4096,
	})
	httpReq, _ := http.NewRequest("POST", trimSlash(prov.BaseURL)+"/chat/completions", bytes.NewReader(body))
	httpReq.Header.Set("Content-Type", "application/json")
	if prov.APIKey != "" {
		httpReq.Header.Set("Authorization", "Bearer "+prov.APIKey)
	}

	client := &http.Client{
		Timeout: 120 * time.Second,
		Transport: &http.Transport{
			Proxy: nil, // 强制直连
		},
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		b, _ := io.ReadAll(resp.Body)
		return "", fmt.Errorf("LLM 错误(%d): %s", resp.StatusCode, string(b))
	}

	var result struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return "", err
	}
	if len(result.Choices) == 0 {
		return "", fmt.Errorf("LLM 返回空内容")
	}
	return result.Choices[0].Message.Content, nil
}

func trimSlash(s string) string {
	return strings.TrimRight(s, "/")
}

// ── SSE 流式生成 ──

type StreamResponseChunk struct {
	Choices []struct {
		Delta struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content"`
		} `json:"delta"`
		FinishReason *string `json:"finish_reason"`
	} `json:"choices"`
}

func StreamChatCompletion(w http.ResponseWriter, r *http.Request, prov *models.APIProvider, payloadMessages []LLMMessage) (string, error) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		return "", fmt.Errorf("streaming not supported")
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("Access-Control-Allow-Origin", "*")

	reqBody := map[string]any{
		"model":       prov.Model,
		"messages":    payloadMessages,
		"stream":      true,
		"temperature": 0.7,
	}
	bodyBytes, _ := json.Marshal(reqBody)

	httpReq, err := http.NewRequestWithContext(r.Context(), "POST", trimSlash(prov.BaseURL)+"/chat/completions", bytes.NewReader(bodyBytes))
	if err != nil {
		return "", err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	if prov.APIKey != "" {
		httpReq.Header.Set("Authorization", "Bearer "+prov.APIKey)
	}

	client := &http.Client{
		Timeout: 0,
		Transport: &http.Transport{
			Proxy: nil,
		},
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return "", fmt.Errorf("API 错误 (%d): %s", resp.StatusCode, string(b))
	}

	scanner := bufio.NewScanner(resp.Body)
	var full strings.Builder
	isReasoning := false

	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		data := strings.TrimPrefix(line, "data: ")
		if strings.TrimSpace(data) == "[DONE]" {
			break
		}

		var chunk StreamResponseChunk
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			continue
		}

		if len(chunk.Choices) > 0 {
			delta := chunk.Choices[0].Delta

			// 🧠 轨道 1：DeepSeek 原生推理流
			if delta.ReasoningContent != "" {
				if !isReasoning {
					isReasoning = true
					b, _ := json.Marshal("<think>\n")
					fmt.Fprintf(w, "data: %s\n\n", b)
					full.WriteString("<think>\n")
					flusher.Flush()
				}
				b, _ := json.Marshal(delta.ReasoningContent)
				fmt.Fprintf(w, "data: %s\n\n", b)
				full.WriteString(delta.ReasoningContent)
				flusher.Flush()
			}

			// 📝 轨道 2：正式回复流
			if delta.Content != "" {
				if isReasoning {
					isReasoning = false
					b, _ := json.Marshal("\n</think>\n\n")
					fmt.Fprintf(w, "data: %s\n\n", b)
					full.WriteString("\n</think>\n\n")
					flusher.Flush()
				}
				b, _ := json.Marshal(delta.Content)
				fmt.Fprintf(w, "data: %s\n\n", b)
				full.WriteString(delta.Content)
				flusher.Flush()
			}
		}
	}

	if isReasoning {
		full.WriteString("\n</think>\n\n")
	}

	return full.String(), nil
}

// ── 故事角色与世界观设定提炼 ──

const EntityExtractionMasterPrompt = `你是一个故事与文字创作分析专家与高阶文本提炼专家。请从给定文本（小说、散文、故事章节、世界观设定、对话探讨或创作段落）中，深度提炼并清洗出高密度、扁平化排版的"人物/角色生态圈(roles)"与"空间场景/核心概念设定(scenes)"。

【实体提炼全员细分规范（Production Master Rules）】
1. 针对【角色/人物（roles）】卡片：
   - 提取要求：文本中出现的核心与次要人物均可提炼，保留关键人设。
   - "name": 人物/角色的核心称谓、绰号或名字。
   - "status": 必须且只能从以下三个纯文本状态码中选择一项进行精准标记，严禁附带任何图标、括号或多余修饰：
      - 现场 （依据：人物在现场，有具体的行动、神态或互动描写）
      - 对白 （依据：人物在现场，正处于实时语言交互或对白探讨中）
      - 提及 （依据：人物未出场，仅在背景介绍、对话讨论或回忆中提及）
   - "bio": 多维高密度小传（Markdown排版），可涵盖：身份定义、性格特征、核心动机与关系脉络。

2. 针对【场景/世界观/核心设定（scenes）】卡片：
   - "name": 空间地点、世界观核心概念、技术或规则名称。
   - "status": 统一填"设定"。
   - "bio": 场景氛围、核心规则说明、空间结构或背景机理。

请严格仅输出如下 JSON 格式：
{
  "roles": [
    { "name": "...", "status": "现场", "bio": "..." }
  ],
  "scenes": [
    { "name": "...", "status": "设定", "bio": "..." }
  ]
}`

func ExtractRolesAndScenes(content string, customRule string, prov *models.APIProvider) (*models.EntityExtractionResponse, error) {
	customRulePrompt := "未指定特定题材，请基于全员留存与登场状态细分原则进行全局提炼。"
	if strings.TrimSpace(customRule) != "" {
		customRulePrompt = "【当前题材滤镜与核心侧重：优先重点关注并完全契合以下风格/偏好： " + customRule + "】"
	}

	sysPrompt := EntityExtractionMasterPrompt + "\n\n" + customRulePrompt
	userPrompt := "请清洗以下文本中的所有角色与场景实体：\n\n" + content

	messages := []LLMMessage{
		{Role: "system", Content: sysPrompt},
		{Role: "user", Content: userPrompt},
	}

	raw, err := CallLLM(prov, messages)
	if err != nil {
		return nil, err
	}

	start := strings.Index(raw, "{")
	end := strings.LastIndex(raw, "}")
	if start == -1 || end == -1 || end <= start {
		return nil, fmt.Errorf("未能解析出合法 JSON 结构")
	}

	var resp models.EntityExtractionResponse
	if err := json.Unmarshal([]byte(raw[start:end+1]), &resp); err != nil {
		return nil, fmt.Errorf("JSON 反序列化失败: %w", err)
	}

	return &resp, nil
}
