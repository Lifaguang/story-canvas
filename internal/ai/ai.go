package ai

import (
	"bufio"
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/webp"

	"smart-alliance/internal/database"
	"smart-alliance/internal/models"
	"smart-alliance/internal/paths"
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
	var keywords []string
	if mode == "dynamic" {
		keywords = ExtractKeywordsWithAI(userMessage)
	}
	return CollectContextWithKeywords(d, nodeID, mode, keywords)
}

// CollectContextWithKeywords 使用指定关键词集合收集上游上下文（便于无外部 LLM 依赖的确定性测试）
func CollectContextWithKeywords(d *sql.DB, nodeID string, mode string, dynamicKeywords []string) (string, []LLMMessage) {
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
		return collected[i].Node.Y < collected[j].Node.Y
	})

	var xmlBuilder strings.Builder
	xmlBuilder.WriteString("<knowledge_base>\n")

	var imageMsgs []LLMMessage
	validTextNodes := 0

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
			lowerSearch := strings.ToLower(searchText)
			matched := false
			for _, kw := range dynamicKeywords {
				kw = strings.ToLower(strings.TrimSpace(kw))
				if kw == "" {
					continue
				}
				if strings.Contains(lowerSearch, kw) {
					matched = true
					break
				}
			}
			// 图片节点在动态模式下：仅保留直接上游 (Depth == 1) 或标题/提示词命中关键词的节点，避免无关参考图挤爆视觉上下文
			if nd.Type == "image" || nd.Type == "ai_image" {
				if cn.Depth > 1 && !matched {
					continue
				}
			} else if !matched {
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
				cleanContent, _ := StripSummaryMarkers(doc.Content)
				if strings.TrimSpace(cleanContent) != "" {
					xmlBuilder.WriteString(fmt.Sprintf("  <node distance=\"%d\" relation=\"%s\" type=\"document\" title=\"%s\">\n    %s\n  </node>\n", cn.Depth, relation, doc.Title, cleanContent))
					validTextNodes++
				}
			}
		case "chat":
			if c, _ := database.GetConvByNodeID(d, nd.ID); c != nil && c.Messages != "[]" {
				xmlBuilder.WriteString(fmt.Sprintf("  <node distance=\"%d\" relation=\"%s\" type=\"chat_history\" title=\"%s\">\n    %s\n  </node>\n", cn.Depth, relation, c.Title, c.Messages))
				validTextNodes++
			}
		case "image", "ai_image":
			var imgData struct {
				URL    string `json:"url"`
				Base64 string `json:"base64"`
			}
			_ = json.Unmarshal([]byte(nd.Data), &imgData)
			targetURL := resolveNodeImageDataURI(imgData.URL, imgData.Base64)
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

// StripSummaryMarkers 剥离正文中历史遗留的 <!--ai-summary-->...<!--/ai-summary--> 标签（支持多重嵌套/重复剥离），返回纯净正文与提取出的摘要
func StripSummaryMarkers(raw string) (string, string) {
	const markerStart = "<!--ai-summary-->"
	const markerEnd = "<!--/ai-summary-->"
	body := raw
	extracted := ""
	for {
		sIdx := strings.Index(body, markerStart)
		eIdx := strings.Index(body, markerEnd)
		if sIdx >= 0 && eIdx > sIdx {
			s := strings.TrimSpace(body[sIdx+len(markerStart) : eIdx])
			if s != "" {
				extracted = s
			}
			body = body[:sIdx] + body[eIdx+len(markerEnd):]
			body = strings.TrimLeft(body, "\r\n")
		} else {
			break
		}
	}
	return body, extracted
}

// resolveNodeImageDataURI 将节点的本地资产路径 (/api/projects/.../assets/...) 或 Base64 统一转换为
// llama-server (libmtmd / stb_image) 100% 兼容的标准原图 data:image/<png|jpeg>;base64,... 格式。
// 若原图为 WebP 等 stb_image 不支持的格式，自动在内存中无损转码为 PNG。
func resolveNodeImageDataURI(rawURL string, rawBase64 string) string {
	rawURL = strings.TrimSpace(rawURL)
	rawBase64 = strings.TrimSpace(rawBase64)

	var imgBytes []byte

	// 1. 若 URL 本身就是 data:image/...;base64,...
	if strings.HasPrefix(rawURL, "data:") {
		rawBase64 = rawURL
		rawURL = ""
	}

	// 2. 优先从本地资产目录读取原图文件（剥离 ?type=thumb 等查询参数，确保始终读取高清原图）
	if rawURL != "" {
		cleanURL := rawURL
		if qIdx := strings.Index(cleanURL, "?"); qIdx != -1 {
			cleanURL = cleanURL[:qIdx]
		}
		if idx := strings.Index(cleanURL, "/api/projects/"); idx != -1 {
			sub := strings.TrimPrefix(cleanURL[idx:], "/api/projects/")
			parts := strings.Split(sub, "/")
			// 格式: {projectId}/assets/{fileName}
			if len(parts) >= 3 && parts[1] == "assets" {
				projectID := parts[0]
				fileName := filepath.Base(parts[2])
				// 防止误读 _thumb 缩略图文件，还原为原图文件名
				assetPath := filepath.Join(paths.DataDir(), "projects", projectID, "assets", fileName)
				if data, err := os.ReadFile(assetPath); err == nil && len(data) > 0 {
					imgBytes = data
				}
			}
		}
	}

	// 3. 回退解析 Base64 字段
	if len(imgBytes) == 0 && rawBase64 != "" {
		b64Payload := rawBase64
		if commaIdx := strings.Index(b64Payload, ","); commaIdx != -1 {
			b64Payload = b64Payload[commaIdx+1:]
		}
		if decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(b64Payload)); err == nil && len(decoded) > 0 {
			imgBytes = decoded
		}
	}

	if len(imgBytes) == 0 {
		return ""
	}

	// 4. 检测真实图片 MIME 类型；若为 JPEG 或 PNG 直接封装，若为 WebP/BMP 等则转码为 PNG 以兼容 llama.cpp stb_image
	mimeType := http.DetectContentType(imgBytes)
	if mimeType == "image/jpeg" || mimeType == "image/png" || mimeType == "image/gif" {
		return "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(imgBytes)
	}

	// 尝试用 Go image 解码（支持 WebP / BMP 等）并转码为标准 PNG
	if decodedImg, _, err := image.Decode(bytes.NewReader(imgBytes)); err == nil {
		var buf bytes.Buffer
		if err := png.Encode(&buf, decodedImg); err == nil {
			return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
		}
	}

	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(imgBytes)
}

// ── 智能关键词提取 ──

var (
	localProvCooldownMu sync.Mutex
	localProvCooldown   = map[string]time.Time{}
)

func isLocalEndpointReachable(baseURL string) bool {
	u, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || u.Host == "" {
		return false
	}
	host := u.Host
	if !strings.Contains(host, ":") {
		if u.Scheme == "https" {
			host += ":443"
		} else {
			host += ":80"
		}
	}

	localProvCooldownMu.Lock()
	until, cooling := localProvCooldown[host]
	localProvCooldownMu.Unlock()
	if cooling && time.Now().Before(until) {
		return false
	}

	conn, err := net.DialTimeout("tcp", host, 250*time.Millisecond)
	if err != nil {
		localProvCooldownMu.Lock()
		localProvCooldown[host] = time.Now().Add(30 * time.Second)
		localProvCooldownMu.Unlock()
		return false
	}
	_ = conn.Close()
	return true
}

func markLocalEndpointFailed(baseURL string) {
	if u, err := url.Parse(strings.TrimSpace(baseURL)); err == nil && u.Host != "" {
		host := u.Host
		if !strings.Contains(host, ":") {
			host += ":80"
		}
		localProvCooldownMu.Lock()
		localProvCooldown[host] = time.Now().Add(30 * time.Second)
		localProvCooldownMu.Unlock()
	}
}

func ExtractKeywordsWithAI(message string) []string {
	if len([]rune(message)) <= 2 || database.GlobalDB == nil {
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
		rawURL := strings.ToLower(providers[i].BaseURL)
		if strings.Contains(rawURL, "localhost") || strings.Contains(rawURL, "127.0.0.1") || strings.Contains(rawURL, "0.0.0.0") {
			localProv = &providers[i]
		} else if cloudProv == nil {
			cloudProv = &providers[i]
		}
	}

	defProv, _ := database.GetDefaultProvider()
	if defProv != nil {
		rawURL := strings.ToLower(defProv.BaseURL)
		if !strings.Contains(rawURL, "localhost") && !strings.Contains(rawURL, "127.0.0.1") && !strings.Contains(rawURL, "0.0.0.0") {
			cloudProv = defProv
		}
	}

	prompt := "请提取以下句子中的核心名词和机制动词（如人名、设定、动作等），用于知识库搜索。只需返回一个纯净的 JSON 字符串数组，绝对不要任何多余的解释，不要包含语气词。例如：[\"主角\", \"闪避\"]。\n句子：" + message
	msgs := []LLMMessage{{Role: "user", Content: prompt}}

	if localProv != nil && localProv.Model != "" && isLocalEndpointReachable(localProv.BaseURL) {
		res, err := CallLLMFastFail(localProv, msgs)
		if err == nil {
			keywords := parseJSONArray(res)
			if len(keywords) > 0 {
				return keywords
			}
		} else {
			markLocalEndpointFailed(localProv.BaseURL)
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

// StripThinkTags 剥离模型输出中的 <think>...</think> 推理块
func StripThinkTags(raw string) string {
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
	return strings.TrimSpace(s)
}

// RewriteImagePrompt 参考 Qwen-Image-2.1 官方 PE 规范，将简短创作描述或小说片段扩写为高细节生图/编辑指令
func RewriteImagePrompt(prompt string, mode string, refCount int, prov *models.APIProvider) (string, error) {
	if strings.TrimSpace(prompt) == "" {
		return "", fmt.Errorf("提示词不能为空")
	}
	if prov == nil || prov.Model == "" {
		return "", fmt.Errorf("未配置可用的 AI 模型")
	}

	var sysPrompt string
	if refCount > 0 || mode == "edit" {
		refRule := "当前为单图编辑模式（1张参考图），请用自然的语言指代原图（如“画面中”、“图中角色”），明确指出需要改变的属性与风格，并声明保持未修改主体的身份与核心结构一致。"
		if refCount > 1 {
			refRule = fmt.Sprintf("当前为多图融合模式（共 %d 张参考图），必须严格使用 <image1>、<image2> ... 等标签指代各参考图（例如：将 <image1> 中的人物置于 <image2> 的场景中），禁止使用“图1”“第一张图”等口语替代。", refCount)
		}
		sysPrompt = "你是一个专业的 AI 图像编辑指令优化专家（面向 Qwen-Image-2.1 模型）。\n" +
			"任务：将用户的简短或口语化图像编辑要求，改写为精准、可直接执行的图像编辑指令。\n" +
			"核心要求：\n" +
			"1. " + refRule + "\n" +
			"2. 使用与用户输入相同的语言（中文输入则输出中文，英文输入则输出英文），需要绘制进画面的文字用双引号标注。\n" +
			"3. 明确指出改变什么（光影、环境、服饰、画风、构图变化等），同时守住不该变化的主体特征，不要杜撰未要求的新主体。\n" +
			"4. 仅输出改写后的单段最终提示词正文，不要包含任何解释、前缀、Markdown 代码块或尺寸比例参数。"
	} else {
		sysPrompt = "你是一个专业的 AI 绘画视觉描述专家（面向 Qwen-Image-2.1 模型）。\n" +
			"任务：将用户的简短创意、小说片段或关键词，扩写为一段仿佛正在观察成品画面的高密度视觉描述。\n" +
			"核心要求：\n" +
			"1. 开篇点明媒介与整体风格（如电影感写实摄影、水墨国风插画、赛博朋克概念原画、日系厚涂等）、主体与环境基调。\n" +
			"2. 具体描绘主体外貌/动作神态、材质纹理、光影方向与色温、景深与镜头角度（如特写/仰拍/广角）、前景/中景/远景空间层次。\n" +
			"3. 保留原文中的全部专有名词、人物特征与明确要求的画面文字（用双引号保留原文字符）。\n" +
			"4. 不要写入宽高比、像素尺寸或“4K/高清/无噪点”等指令性废话；使用与用户输入一致的语言。\n" +
			"5. 仅输出改写后的单段最终描述正文，不要任何额外解释、前缀或 Markdown 标记。"
	}

	messages := []LLMMessage{
		{Role: "system", Content: sysPrompt},
		{Role: "user", Content: strings.TrimSpace(prompt)},
	}

	raw, err := CallLLM(prov, messages)
	if err != nil {
		return "", err
	}
	cleaned := StripThinkTags(raw)
	cleaned = strings.Trim(cleaned, " \t\r\n`")
	if cleaned == "" {
		return "", fmt.Errorf("模型返回空内容")
	}
	return cleaned, nil
}

