package comfy

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

// ComfyHealthStatus 描述本地或远程 ComfyUI 实例的在线状态与硬件显存信息
type ComfyHealthStatus struct {
	Status       string  `json:"status"` // "ready" | "offline"
	BaseURL      string  `json:"base_url"`
	ComfyVersion string  `json:"comfy_version,omitempty"`
	GPU          string  `json:"gpu,omitempty"`
	VRAMTotalGB  float64 `json:"vram_total_gb,omitempty"`
	VRAMFreeGB   float64 `json:"vram_free_gb,omitempty"`
}

// TaskProgress 记录正在执行的 ComfyUI 采样步进与完成结果状态
type TaskProgress struct {
	TaskID       string         `json:"task_id"`
	ProjectID    string         `json:"project_id,omitempty"`
	CanvasNodeID string         `json:"canvas_node_id,omitempty"`
	Status       string         `json:"status"` // "queued" | "running" | "completed" | "error"
	Step         int            `json:"step"`
	MaxSteps     int            `json:"max_steps"`
	NodeID       string         `json:"node_id,omitempty"`
	Message      string         `json:"message,omitempty"`
	Error        string         `json:"error,omitempty"`
	Result       map[string]any `json:"result,omitempty"`
	UpdatedAt    int64          `json:"updated_at,omitempty"`
}

var (
	taskProgressMap    sync.Map
	progressObserverMu sync.RWMutex
	progressObserver   func(TaskProgress)
)

// SetProgressObserver 注册全局任务进度监听回调（用于 SSE 实时广播到画布前端）
func SetProgressObserver(fn func(TaskProgress)) {
	progressObserverMu.Lock()
	progressObserver = fn
	progressObserverMu.Unlock()
}

func SetTaskProgress(taskID string, p TaskProgress) {
	if taskID == "" {
		return
	}
	if prev, ok := taskProgressMap.Load(taskID); ok {
		old := prev.(TaskProgress)
		if p.ProjectID == "" {
			p.ProjectID = old.ProjectID
		}
		if p.CanvasNodeID == "" {
			p.CanvasNodeID = old.CanvasNodeID
		}
	}
	p.TaskID = taskID
	p.UpdatedAt = time.Now().UnixMilli()
	taskProgressMap.Store(taskID, p)

	progressObserverMu.RLock()
	obs := progressObserver
	progressObserverMu.RUnlock()
	if obs != nil {
		obs(p)
	}
}

func GetTaskProgress(taskID string) TaskProgress {
	if v, ok := taskProgressMap.Load(taskID); ok {
		return v.(TaskProgress)
	}
	return TaskProgress{TaskID: taskID, Status: "idle"}
}

// ListActiveTasks 返回当前排队或执行中的后台 ComfyUI 任务（可按 projectID 过滤）
func ListActiveTasks(projectID string) []TaskProgress {
	out := make([]TaskProgress, 0)
	taskProgressMap.Range(func(_, v any) bool {
		p := v.(TaskProgress)
		if p.Status != "queued" && p.Status != "running" {
			return true
		}
		if projectID != "" && p.ProjectID != "" && p.ProjectID != projectID {
			return true
		}
		out = append(out, p)
		return true
	})
	return out
}

func ClearTaskProgressLater(taskID string, delay time.Duration) {
	if taskID == "" {
		return
	}
	time.AfterFunc(delay, func() {
		taskProgressMap.Delete(taskID)
	})
}

func normalizeBaseURL(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		s = "http://127.0.0.1:8188"
	}
	if !strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
		s = "http://" + s
	}
	return strings.TrimRight(s, "/")
}

// CheckHealth 调用 ComfyUI /system_stats 检测服务在线状态与显卡/显存余量
func CheckHealth(rawBaseURL string) ComfyHealthStatus {
	base := normalizeBaseURL(rawBaseURL)
	client := &http.Client{Timeout: 2500 * time.Millisecond}
	resp, err := client.Get(base + "/system_stats")
	if err != nil {
		return ComfyHealthStatus{Status: "offline", BaseURL: base}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ComfyHealthStatus{Status: "offline", BaseURL: base}
	}

	var stats struct {
		System struct {
			ComfyUIVersion string `json:"comfyui_version"`
		} `json:"system"`
		Devices []struct {
			Name      string  `json:"name"`
			VRAMTotal float64 `json:"vram_total"`
			VRAMFree  float64 `json:"vram_free"`
		} `json:"devices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&stats); err != nil {
		return ComfyHealthStatus{Status: "ready", BaseURL: base}
	}

	out := ComfyHealthStatus{
		Status:       "ready",
		BaseURL:      base,
		ComfyVersion: stats.System.ComfyUIVersion,
	}
	if len(stats.Devices) > 0 {
		dev := stats.Devices[0]
		out.GPU = dev.Name
		if dev.VRAMTotal > 0 {
			out.VRAMTotalGB = float64(int(dev.VRAMTotal/(1024*1024*102.4)+0.5)) / 10.0
			out.VRAMFreeGB = float64(int(dev.VRAMFree/(1024*1024*102.4)+0.5)) / 10.0
		}
	}
	return out
}

// UploadImage 将参考图上传至 ComfyUI input 目录（POST /upload/image），返回 ComfyUI 内部引用文件名
func UploadImage(rawBaseURL string, filename string, imgBytes []byte) (string, error) {
	base := normalizeBaseURL(rawBaseURL)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)

	part, err := writer.CreateFormFile("image", filename)
	if err != nil {
		return "", err
	}
	if _, err := part.Write(imgBytes); err != nil {
		return "", err
	}
	_ = writer.WriteField("overwrite", "true")
	_ = writer.WriteField("type", "input")
	_ = writer.Close()

	req, err := http.NewRequest("POST", base+"/upload/image", &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())

	client := &http.Client{Timeout: 120 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("上传参考图到 ComfyUI 失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return "", fmt.Errorf("ComfyUI /upload/image 返回异常 (%d): %s", resp.StatusCode, string(b))
	}

	var res struct {
		Name      string `json:"name"`
		Subfolder string `json:"subfolder"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return "", fmt.Errorf("解析 ComfyUI 上传响应失败: %w", err)
	}
	if res.Subfolder != "" {
		return res.Subfolder + "/" + res.Name, nil
	}
	return res.Name, nil
}

func buildWSURL(baseHTTP string, clientID string) string {
	u, err := url.Parse(baseHTTP)
	if err != nil {
		return ""
	}
	scheme := "ws"
	if u.Scheme == "https" {
		scheme = "wss"
	}
	return fmt.Sprintf("%s://%s/ws?clientId=%s", scheme, u.Host, url.QueryEscape(clientID))
}

// ExecuteWorkflow 提交工作流到 ComfyUI 并监听进度与完成结果，拉取最终生成的图像/视频二进制流
func ExecuteWorkflow(ctx context.Context, rawBaseURL string, promptGraph map[string]any, outputNodeID string, taskID string) ([]byte, string, error) {
	base := normalizeBaseURL(rawBaseURL)
	clientID := uuid.New().String()

	SetTaskProgress(taskID, TaskProgress{
		Status:  "queued",
		Message: "正在提交工作流到 ComfyUI...",
	})
	defer ClearTaskProgressLater(taskID, 10*time.Minute)

	// 1. 尝试连接 WebSocket 实时监听步数进度（若连接失败则平滑降级为纯 HTTP 轮询 /history）
	wsDone := make(chan struct{})
	var wsErrMsg string
	var wsErrMu sync.Mutex

	wsURL := buildWSURL(base, clientID)
	var wsConn *websocket.Conn
	if wsURL != "" {
		dialer := websocket.Dialer{HandshakeTimeout: 2 * time.Second}
		conn, _, err := dialer.DialContext(ctx, wsURL, nil)
		if err == nil {
			wsConn = conn
			defer wsConn.Close()
		}
	}

	// 2. 提交 POST /prompt
	payload, _ := json.Marshal(map[string]any{
		"prompt":    promptGraph,
		"client_id": clientID,
	})
	req, err := http.NewRequestWithContext(ctx, "POST", base+"/prompt", bytes.NewReader(payload))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Content-Type", "application/json")

	httpClient := &http.Client{Timeout: 30 * time.Second}
	downloadClient := &http.Client{Timeout: 120 * time.Second}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("无法连接 ComfyUI (%s)，请确认 ComfyUI 已启动: %w", base, err)
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("ComfyUI 拒绝执行工作流 (HTTP %d): %s", resp.StatusCode, string(respBytes))
	}

	var promptResp struct {
		PromptID   string         `json:"prompt_id"`
		NodeErrors map[string]any `json:"node_errors"`
		Error      any            `json:"error"`
	}
	if err := json.Unmarshal(respBytes, &promptResp); err != nil {
		return nil, "", fmt.Errorf("解析 ComfyUI /prompt 响应失败: %w", err)
	}
	if promptResp.Error != nil {
		errJSON, _ := json.Marshal(promptResp.Error)
		return nil, "", fmt.Errorf("ComfyUI 拒绝执行工作流: %s", string(errJSON))
	}
	if len(promptResp.NodeErrors) > 0 {
		neJSON, _ := json.Marshal(promptResp.NodeErrors)
		return nil, "", fmt.Errorf("ComfyUI 节点校验失败（请检查参数或下拉枚举值）: %s", string(neJSON))
	}
	if promptResp.PromptID == "" {
		return nil, "", fmt.Errorf("ComfyUI 未返回有效的 prompt_id: %s", string(respBytes))
	}
	promptID := promptResp.PromptID

	// 启动 WS 进度监听协程
	if wsConn != nil {
		go func() {
			defer close(wsDone)
			for {
				msgType, data, err := wsConn.ReadMessage()
				if err != nil {
					return
				}
				if msgType != websocket.TextMessage {
					continue
				}
				var evt struct {
					Type string          `json:"type"`
					Data json.RawMessage `json:"data"`
				}
				if json.Unmarshal(data, &evt) != nil {
					continue
				}
				switch evt.Type {
				case "progress":
					var p struct {
						PromptID string `json:"prompt_id"`
						Node     string `json:"node"`
						Value    int    `json:"value"`
						Max      int    `json:"max"`
					}
					if json.Unmarshal(evt.Data, &p) == nil && (p.PromptID == "" || p.PromptID == promptID) {
						SetTaskProgress(taskID, TaskProgress{
							Status:   "running",
							Step:     p.Value,
							MaxSteps: p.Max,
							NodeID:   p.Node,
							Message:  fmt.Sprintf("正在采样 %d / %d 步", p.Value, p.Max),
						})
					}
				case "executing":
					var ex struct {
						PromptID string  `json:"prompt_id"`
						Node     *string `json:"node"`
					}
					if json.Unmarshal(evt.Data, &ex) == nil && (ex.PromptID == "" || ex.PromptID == promptID) {
						if ex.Node == nil {
							return
						}
						cur := GetTaskProgress(taskID)
						prevNodeID := cur.NodeID
						cur.Status = "running"
						cur.NodeID = *ex.Node
						if cur.MaxSteps > 0 && cur.Step >= cur.MaxSteps && *ex.Node != prevNodeID {
							cur.Message = fmt.Sprintf("采样完成，正在解码/编码输出 (#%s)...", *ex.Node)
						} else if cur.Message == "" || strings.HasPrefix(cur.Message, "正在提交") || strings.HasPrefix(cur.Message, "正在执行节点") {
							cur.Message = fmt.Sprintf("正在执行节点 #%s...", *ex.Node)
						}
						SetTaskProgress(taskID, cur)
					}
				case "execution_error":
					var ee struct {
						PromptID         string `json:"prompt_id"`
						NodeID           string `json:"node_id"`
						NodeType         string `json:"node_type"`
						ExceptionMessage string `json:"exception_message"`
					}
					if json.Unmarshal(evt.Data, &ee) == nil && (ee.PromptID == "" || ee.PromptID == promptID) {
						wsErrMu.Lock()
						wsErrMsg = fmt.Sprintf("ComfyUI 节点 #%s (%s) 报错: %s", ee.NodeID, ee.NodeType, strings.TrimSpace(ee.ExceptionMessage))
						wsErrMu.Unlock()
						return
					}
				}
			}
		}()
	} else {
		close(wsDone)
	}

	// 3. 轮询 /history/{prompt_id} 直到产物就绪（同时响应 WS 提前唤醒）
	ticker := time.NewTicker(450 * time.Millisecond)
	defer ticker.Stop()

	failWith := func(msg string, err error) ([]byte, string, error) {
		SetTaskProgress(taskID, TaskProgress{Status: "error", Error: msg, Message: msg})
		if err != nil {
			return nil, "", err
		}
		return nil, "", fmt.Errorf("%s", msg)
	}

	finishWith := func(ref comfyImageOutput) ([]byte, string, error) {
		cur := GetTaskProgress(taskID)
		cur.Status = "running"
		cur.Message = "生成完成，正在取回产物..."
		SetTaskProgress(taskID, cur)
		return downloadComfyImage(ctx, downloadClient, base, ref)
	}

	for {
		wsErrMu.Lock()
		errMsg := wsErrMsg
		wsErrMu.Unlock()
		if errMsg != "" {
			return failWith(errMsg, nil)
		}

		imgRef, done, err := checkHistoryOutput(ctx, httpClient, base, promptID, outputNodeID)
		if err != nil {
			return failWith(err.Error(), err)
		}
		if done && imgRef != nil {
			return finishWith(*imgRef)
		}

		select {
		case <-ctx.Done():
			return failWith("生成任务超时或已取消", nil)
		case <-wsDone:
			// WS 提示完成，再立即查一次 history（最多重试 6 次等待 history 落盘）
			for retry := 0; retry < 6; retry++ {
				wsErrMu.Lock()
				eMsg := wsErrMsg
				wsErrMu.Unlock()
				if eMsg != "" {
					return failWith(eMsg, nil)
				}
				imgRef, done, err := checkHistoryOutput(ctx, httpClient, base, promptID, outputNodeID)
				if err != nil {
					return failWith(err.Error(), err)
				}
				if done && imgRef != nil {
					return finishWith(*imgRef)
				}
				time.Sleep(250 * time.Millisecond)
			}
			// 若还未拿到则降级继续由 ticker 轮询
			wsDone = make(chan struct{})
		case <-ticker.C:
		}
	}
}

type comfyImageOutput struct {
	Filename  string `json:"filename"`
	Subfolder string `json:"subfolder"`
	Type      string `json:"type"`
}

func checkHistoryOutput(ctx context.Context, client *http.Client, base string, promptID string, preferredNodeID string) (*comfyImageOutput, bool, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", base+"/history/"+url.PathEscape(promptID), nil)
	if err != nil {
		return nil, false, nil
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, false, nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, false, nil
	}

	var histMap map[string]struct {
		Status struct {
			StatusStr string          `json:"status_str"`
			Completed bool            `json:"completed"`
			Messages  [][]interface{} `json:"messages"`
		} `json:"status"`
		Outputs map[string]struct {
			Images []comfyImageOutput `json:"images"`
			Videos []comfyImageOutput `json:"videos"`
			Gifs   []comfyImageOutput `json:"gifs"`
		} `json:"outputs"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&histMap); err != nil {
		return nil, false, nil
	}

	item, exists := histMap[promptID]
	if !exists {
		return nil, false, nil
	}

	if item.Status.StatusStr == "error" {
		for _, m := range item.Status.Messages {
			if len(m) >= 2 && m[0] == "execution_error" {
				b, _ := json.Marshal(m[1])
				var detail struct {
					NodeID           string `json:"node_id"`
					NodeType         string `json:"node_type"`
					ExceptionMessage string `json:"exception_message"`
				}
				if json.Unmarshal(b, &detail) == nil && detail.ExceptionMessage != "" {
					return nil, true, fmt.Errorf("ComfyUI 节点 #%s (%s) 执行失败: %s", detail.NodeID, detail.NodeType, strings.TrimSpace(detail.ExceptionMessage))
				}
			}
		}
		return nil, true, fmt.Errorf("ComfyUI 工作流执行失败")
	}

	isWebImage := func(name string) bool {
		lower := strings.ToLower(name)
		return strings.HasSuffix(lower, ".png") ||
			strings.HasSuffix(lower, ".jpg") ||
			strings.HasSuffix(lower, ".jpeg") ||
			strings.HasSuffix(lower, ".webp")
	}
	isVideoOutput := func(name string) bool {
		lower := strings.ToLower(name)
		return strings.HasSuffix(lower, ".mp4") ||
			strings.HasSuffix(lower, ".webm") ||
			strings.HasSuffix(lower, ".mov") ||
			strings.HasSuffix(lower, ".mkv") ||
			strings.HasSuffix(lower, ".gif")
	}

	// 1. 若绑定了指定输出节点 ID，优先取该节点（Videos -> Gifs -> Images）
	if preferredNodeID != "" {
		if out, ok := item.Outputs[preferredNodeID]; ok {
			if len(out.Videos) > 0 {
				v := out.Videos[len(out.Videos)-1]
				return &v, true, nil
			}
			if len(out.Gifs) > 0 {
				g := out.Gifs[len(out.Gifs)-1]
				return &g, true, nil
			}
			if len(out.Images) > 0 {
				img := out.Images[len(out.Images)-1]
				if isWebImage(img.Filename) || isVideoOutput(img.Filename) {
					return &img, true, nil
				}
				// 若指定节点输出的是 .exr 等非网页直显格式，先看看同次运行里是否有其他 PNG/JPG 输出节点
				for _, otherOut := range item.Outputs {
					for i := range otherOut.Images {
						if isWebImage(otherOut.Images[i].Filename) {
							cand := otherOut.Images[i]
							return &cand, true, nil
						}
					}
				}
				return &img, true, nil
			}
		}
	}

	// 2. 优先选取视频输出，其次选取 type == "output" (SaveImage) 的网页可渲染图像，再其次取 temp (PreviewImage)
	var fallback *comfyImageOutput
	for _, out := range item.Outputs {
		for i := range out.Videos {
			v := out.Videos[i]
			if v.Type == "output" || v.Type == "" {
				return &v, true, nil
			}
			if fallback == nil {
				copyV := v
				fallback = &copyV
			}
		}
		for i := range out.Gifs {
			g := out.Gifs[i]
			if (g.Type == "output" || g.Type == "") && isVideoOutput(g.Filename) {
				return &g, true, nil
			}
			if fallback == nil {
				copyG := g
				fallback = &copyG
			}
		}
		for i := range out.Images {
			img := out.Images[i]
			if (img.Type == "output" || img.Type == "") && (isWebImage(img.Filename) || isVideoOutput(img.Filename)) {
				return &img, true, nil
			}
			if fallback == nil || isWebImage(img.Filename) {
				copyImg := img
				fallback = &copyImg
			}
		}
	}
	if fallback != nil {
		return fallback, true, nil
	}

	// 3. 若 ComfyUI 已明确执行完成（completed=true 或 success），但无任何媒体输出，立刻结束等待
	if item.Status.Completed || item.Status.StatusStr == "success" {
		return nil, true, fmt.Errorf("ComfyUI 已完成执行，但未产生任何媒体输出（请检查工作流采样与输出节点是否有效连接）")
	}
	return nil, false, nil
}

func downloadComfyImage(ctx context.Context, client *http.Client, base string, ref comfyImageOutput) ([]byte, string, error) {
	imgType := ref.Type
	if imgType == "" {
		imgType = "output"
	}
	q := url.Values{}
	q.Set("filename", ref.Filename)
	q.Set("subfolder", ref.Subfolder)
	q.Set("type", imgType)

	req, err := http.NewRequestWithContext(ctx, "GET", base+"/view?"+q.Encode(), nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("拉取 ComfyUI 生成图像失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("ComfyUI /view 返回 HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil || len(data) == 0 {
		return nil, "", fmt.Errorf("读取 ComfyUI 输出图像内容为空")
	}
	return data, ref.Filename, nil
}
