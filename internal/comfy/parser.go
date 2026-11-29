package comfy

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"smart-alliance/internal/models"
)

// ParsedWorkflowSummary 导入或解析 ComfyUI API JSON 后的结构化摘要与自动映射建议
type ParsedWorkflowSummary struct {
	Nodes             []models.ComfyNodeInfo      `json:"nodes"`
	SuggestedMapping  models.ComfyWorkflowMapping `json:"suggested_mapping"`
	SuggestedCategory string                      `json:"suggested_category"`
}

// VideoInputSpec 单个参考视频片段的音视频轨独立控制规格
type VideoInputSpec struct {
	Filename     string
	IncludeVideo bool
	IncludeAudio bool
}

// ExecParams 单次画布触发 ComfyUI 生图的注入参数
type ExecParams struct {
	Category           string
	Prompt             string
	NegativePrompt     string
	Width              int
	Height             int
	AspectRatio        string // "1:1", "16:9", "auto", "workflow"
	SizeTier           string // "1k" | "2k" | "original"
	Steps              int
	CFG                float64
	Seed               int64
	UploadedImages     []string
	UploadedVideos     []string
	UploadedVideoSpecs []VideoInputSpec
	UploadedAudio      []string
	GuideFrameSeconds  []float64                 // 多帧引导(AddGuide)每张关键帧图对应的时间点(秒)，从第2张图(index 0)开始
	ParamOverrides     map[string]map[string]any // nodeID -> fieldName -> value
	IgnoredNodes       []string                  // 需要忽略(旁路)的节点 ID
}

type rawComfyNode struct {
	ClassType string         `json:"class_type"`
	Inputs    map[string]any `json:"inputs"`
	Meta      struct {
		Title string `json:"title"`
	} `json:"_meta"`
}

func isLinkValue(v any) (string, bool) {
	arr, ok := v.([]any)
	if !ok || len(arr) != 2 {
		return "", false
	}
	srcID, okStr := arr[0].(string)
	if !okStr {
		if num, okNum := arr[0].(float64); okNum {
			srcID = strconv.Itoa(int(num))
			okStr = true
		}
	}
	okIdx := false
	switch arr[1].(type) {
	case float64, int:
		okIdx = true
	}
	return srcID, okStr && okIdx && srcID != ""
}

func classifyFieldValue(v any) (string, string, string) {
	if srcID, ok := isLinkValue(v); ok {
		slotIdx := 0
		if arr, okArr := v.([]any); okArr && len(arr) == 2 {
			if n, okNum := arr[1].(float64); okNum {
				slotIdx = int(n)
			}
		}
		target := fmt.Sprintf("#%s[%d]", srcID, slotIdx)
		return "link", fmt.Sprintf("-> 节点 #%s", srcID), target
	}
	switch val := v.(type) {
	case string:
		runes := []rune(strings.ReplaceAll(val, "\n", " "))
		if len(runes) > 36 {
			return "string", string(runes[:36]) + "...", ""
		}
		return "string", val, ""
	case float64:
		if val == float64(int64(val)) {
			return "number", fmt.Sprintf("%d", int64(val)), ""
		}
		return "number", fmt.Sprintf("%g", val), ""
	case bool:
		return "boolean", fmt.Sprintf("%v", val), ""
	default:
		b, _ := json.Marshal(v)
		return "other", string(b), ""
	}
}

func compareNodeIDs(a, b string) bool {
	na, errA := strconv.Atoi(a)
	nb, errB := strconv.Atoi(b)
	if errA == nil && errB == nil {
		return na < nb
	}
	return a < b
}

// ParseAndAnalyzeWorkflow 校验并解析 ComfyUI API 格式 JSON，输出节点清单与三层启发式字段绑定建议
func ParseAndAnalyzeWorkflow(rawJSON string) (*ParsedWorkflowSummary, error) {
	trimmed := strings.TrimSpace(rawJSON)
	if trimmed == "" {
		return nil, fmt.Errorf("工作流 JSON 不能为空")
	}

	var topMap map[string]json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &topMap); err != nil {
		return nil, fmt.Errorf("JSON 语法解析失败: %w", err)
	}

	// 拦截常见的错导 UI 排版格式（含顶层 nodes 数组与 links 数组）
	if nodesRaw, hasNodes := topMap["nodes"]; hasNodes {
		if _, hasLinks := topMap["links"]; hasLinks && len(nodesRaw) > 0 && nodesRaw[0] == '[' {
			return nil, fmt.Errorf("检测到这是 ComfyUI 普通 UI 排版文件（包含 nodes/links 数组）。请在 ComfyUI 设置中开启 Dev Mode，点击「Export (API)」导出 API 格式 JSON")
		}
	}

	rawNodes := make(map[string]rawComfyNode)
	for k, v := range topMap {
		var rn rawComfyNode
		if err := json.Unmarshal(v, &rn); err == nil && rn.ClassType != "" && rn.Inputs != nil {
			rawNodes[k] = rn
		}
	}

	if len(rawNodes) == 0 {
		return nil, fmt.Errorf("未识别到有效的 ComfyUI API 节点（需包含 class_type 与 inputs 字段）")
	}

	nodeIDs := make([]string, 0, len(rawNodes))
	for id := range rawNodes {
		nodeIDs = append(nodeIDs, id)
	}
	sort.Slice(nodeIDs, func(i, j int) bool {
		return compareNodeIDs(nodeIDs[i], nodeIDs[j])
	})

	nodesList := make([]models.ComfyNodeInfo, 0, len(nodeIDs))
	for _, id := range nodeIDs {
		rn := rawNodes[id]
		title := strings.TrimSpace(rn.Meta.Title)
		if title == "" {
			title = rn.ClassType
		}

		fieldNames := make([]string, 0, len(rn.Inputs))
		for fk := range rn.Inputs {
			fieldNames = append(fieldNames, fk)
		}
		sort.Strings(fieldNames)

		fields := make([]models.ComfyNodeFieldInfo, 0, len(fieldNames))
		for _, fk := range fieldNames {
			rawVal := rn.Inputs[fk]
			fType, preview, linkTarget := classifyFieldValue(rawVal)
			fieldInfo := models.ComfyNodeFieldInfo{
				Name:       fk,
				Type:       fType,
				Preview:    preview,
				LinkTarget: linkTarget,
			}
			if fType != "link" {
				fieldInfo.Value = rawVal
			}
			fields = append(fields, fieldInfo)
		}

		nodesList = append(nodesList, models.ComfyNodeInfo{
			ID:        id,
			Title:     title,
			ClassType: rn.ClassType,
			Fields:    fields,
		})
	}

	mapping := autoDetectMapping(nodeIDs, rawNodes)
	hasVideoOutput := false
	for _, rn := range rawNodes {
		ct := rn.ClassType
		if ct == "SaveVideo" || ct == "VHS_VideoCombine" ||
			(strings.Contains(ct, "Video") && (strings.Contains(ct, "Save") || strings.Contains(ct, "Combine"))) {
			hasVideoOutput = true
			break
		}
	}

	category := "t2i"
	if hasVideoOutput {
		category = "video"
	} else if len(mapping.Images) == 1 {
		category = "edit"
	} else if len(mapping.Images) >= 2 {
		category = "multi"
	}

	return &ParsedWorkflowSummary{
		Nodes:             nodesList,
		SuggestedMapping:  mapping,
		SuggestedCategory: category,
	}, nil
}

var textFieldCandidates = []string{"text", "prompt", "Prompt", "positive", "clip_l", "t5xxl", "string", "value", "on_false", "on_true"}
var positiveLinkCandidates = []string{"Prompt", "prompt", "prompts", "text", "positive", "conditioning", "string", "value", "source"}
var negativeFieldCandidates = []string{"negative_prompt", "negative", "neg_prompt"}

func pickPositiveStringField(rn rawComfyNode) string {
	for _, cand := range textFieldCandidates {
		if v, ok := rn.Inputs[cand]; ok {
			if _, isStr := v.(string); isStr {
				return cand
			}
		}
	}
	// 兜底查找非负向且非 ShowText 缓存槽位 (text_0) 的字符串字段
	keys := make([]string, 0, len(rn.Inputs))
	for k := range rn.Inputs {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		lowerK := strings.ToLower(k)
		if strings.Contains(lowerK, "neg") || lowerK == "text_0" {
			continue
		}
		if _, isStr := rn.Inputs[k].(string); isStr {
			return k
		}
	}
	return ""
}

func pickNegativeStringField(rn rawComfyNode) string {
	for _, cand := range negativeFieldCandidates {
		if v, ok := rn.Inputs[cand]; ok {
			if _, isStr := v.(string); isStr {
				return cand
			}
		}
	}
	return pickPositiveStringField(rn)
}

// tracePositiveTextOrigin 顺着正向连线向上游多跳穿透（优先沿着连线回溯到最源头的用户输入节点，如 #107 user prompt / ComfySwitchNode）
func tracePositiveTextOrigin(startNodeID string, rawNodes map[string]rawComfyNode, depth int) *models.ComfyFieldRef {
	if depth > 8 || startNodeID == "" {
		return nil
	}
	rn, ok := rawNodes[startNodeID]
	if !ok {
		return nil
	}

	// 0. 优先处理开关分支节点 (ComfySwitchNode)：根据 switch 布尔值只沿当前激活分支回溯或提取
	if rn.ClassType == "ComfySwitchNode" || (rn.Inputs["on_false"] != nil && rn.Inputs["on_true"] != nil) {
		sw, _ := rn.Inputs["switch"].(bool)
		activeKey := "on_false"
		if sw {
			activeKey = "on_true"
		}
		if val, has := rn.Inputs[activeKey]; has {
			if upID, isLink := isLinkValue(val); isLink {
				if res := tracePositiveTextOrigin(upID, rawNodes, depth+1); res != nil {
					return res
				}
			} else if _, isStr := val.(string); isStr {
				return &models.ComfyFieldRef{NodeID: startNodeID, Field: activeKey}
			}
		}
	}

	// 1. 优先沿着上游文本/条件连线继续回溯（穿透 ReleaseTextEncoder -> TextEncodeList -> PreviewAny -> ComfySwitchNode -> ShowText -> PromptEnhancer -> Text）
	for _, cand := range positiveLinkCandidates {
		if v, exists := rn.Inputs[cand]; exists {
			if upID, isLink := isLinkValue(v); isLink {
				if res := tracePositiveTextOrigin(upID, rawNodes, depth+1); res != nil {
					return res
				}
			}
		}
	}
	// 大小写不敏感连线名兜底（如自定义节点使用自定义 Prompt 连线键名，必须跳过 negative）
	keys := make([]string, 0, len(rn.Inputs))
	for k := range rn.Inputs {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		lowerK := strings.ToLower(k)
		if strings.Contains(lowerK, "neg") {
			continue
		}
		if strings.Contains(lowerK, "prompt") || lowerK == "text" || lowerK == "conditioning" || lowerK == "positive" || lowerK == "source" {
			if upID, isLink := isLinkValue(rn.Inputs[k]); isLink {
				if res := tracePositiveTextOrigin(upID, rawNodes, depth+1); res != nil {
					return res
				}
			}
		}
	}

	// 2. 已到达连线源头节点，提取其正向字符串输入字段
	if f := pickPositiveStringField(rn); f != "" {
		return &models.ComfyFieldRef{NodeID: startNodeID, Field: f}
	}
	return nil
}

// traceNegativeTextOrigin 顺着反向连线向上游查找反向提示词字段（兼容独立 CLIPTextEncode 与合一节点如 QwenImage21TextEncodeList.negative_prompt）
func traceNegativeTextOrigin(startNodeID string, rawNodes map[string]rawComfyNode, depth int) *models.ComfyFieldRef {
	if depth > 8 || startNodeID == "" {
		return nil
	}
	rn, ok := rawNodes[startNodeID]
	if !ok {
		return nil
	}

	// 1. 若当前节点直接持有显式的 negative_prompt 字符串字段（如 QwenImage21TextEncodeList），直接命中
	for _, cand := range negativeFieldCandidates {
		if v, exists := rn.Inputs[cand]; exists {
			if _, isStr := v.(string); isStr {
				return &models.ComfyFieldRef{NodeID: startNodeID, Field: cand}
			}
			if upID, isLink := isLinkValue(v); isLink {
				if res := tracePositiveTextOrigin(upID, rawNodes, depth+1); res != nil {
					return res
				}
			}
		}
	}

	// 2. 若当前节点是独立负向节点且上游还有 text/value 连线，继续穿透
	for _, cand := range []string{"text", "prompt", "string", "value", "conditioning", "negative"} {
		if v, exists := rn.Inputs[cand]; exists {
			if upID, isLink := isLinkValue(v); isLink {
				if res := traceNegativeTextOrigin(upID, rawNodes, depth+1); res != nil {
					return res
				}
			}
		}
	}

	if f := pickNegativeStringField(rn); f != "" {
		return &models.ComfyFieldRef{NodeID: startNodeID, Field: f}
	}
	return nil
}

func autoDetectMapping(sortedIDs []string, rawNodes map[string]rawComfyNode) models.ComfyWorkflowMapping {
	var m models.ComfyWorkflowMapping
	seenImageNodes := map[string]bool{}

	// ── 第一层：显式 _meta.title 标记约定 (SC_PROMPT / user prompt / SC_NEGATIVE / SC_IMAGE_1 / SC_SIZE / SC_SEED) ──
	for _, id := range sortedIDs {
		rn := rawNodes[id]
		upperTitle := strings.ToUpper(strings.TrimSpace(rn.Meta.Title))

		if strings.Contains(upperTitle, "SC_PROMPT") ||
			strings.Contains(upperTitle, "正向提示") ||
			strings.Contains(upperTitle, "USER_PROMPT") ||
			strings.Contains(upperTitle, "USER PROMPT") ||
			upperTitle == "INPUT TEXT (PROMPT)" ||
			upperTitle == "POSITIVE PROMPT" {
			if f := pickPositiveStringField(rn); f != "" && m.Prompt == nil {
				m.Prompt = &models.ComfyFieldRef{NodeID: id, Field: f}
			}
		}
		if strings.Contains(upperTitle, "SC_NEGATIVE") ||
			strings.Contains(upperTitle, "SC_NEG_PROMPT") ||
			strings.Contains(upperTitle, "反向提示") ||
			strings.Contains(upperTitle, "负向提示") ||
			upperTitle == "NEGATIVE PROMPT" {
			if f := pickNegativeStringField(rn); f != "" && m.NegativePrompt == nil {
				m.NegativePrompt = &models.ComfyFieldRef{NodeID: id, Field: f}
			}
		}
		if strings.Contains(upperTitle, "SC_IMAGE") {
			if _, ok := rn.Inputs["image"]; ok && !seenImageNodes[id] {
				m.Images = append(m.Images, models.ComfyFieldRef{NodeID: id, Field: "image"})
				seenImageNodes[id] = true
			}
		}
		if strings.Contains(upperTitle, "SC_SIZE") {
			if _, hasW := rn.Inputs["width"]; hasW {
				m.Width = &models.ComfyFieldRef{NodeID: id, Field: "width"}
			}
			if _, hasH := rn.Inputs["height"]; hasH {
				m.Height = &models.ComfyFieldRef{NodeID: id, Field: "height"}
			}
		}
		if strings.Contains(upperTitle, "SC_SEED") || strings.Contains(upperTitle, "SC_SAMPLER") {
			for _, sf := range []string{"seed", "noise_seed", "Seed"} {
				if _, ok := rn.Inputs[sf]; ok && m.Seed == nil {
					m.Seed = &models.ComfyFieldRef{NodeID: id, Field: sf}
					break
				}
			}
		}
		if strings.Contains(upperTitle, "SC_OUTPUT") {
			m.OutputNodeID = id
		}
	}

	// ── 第二层：从采样器/引导器拓扑反向多跳追踪 positive / negative 文本输入，并优先提取采样器的 seed/steps/cfg ──
	for _, id := range sortedIDs {
		rn := rawNodes[id]
		ct := rn.ClassType
		if strings.Contains(ct, "Sampler") || strings.Contains(ct, "Guider") {
			if m.Prompt == nil {
				for _, posKey := range []string{"positive", "conditioning"} {
					if upID, ok := isLinkValue(rn.Inputs[posKey]); ok {
						m.Prompt = tracePositiveTextOrigin(upID, rawNodes, 0)
						if m.Prompt != nil {
							break
						}
					}
				}
			}
			if m.NegativePrompt == nil {
				if upID, ok := isLinkValue(rn.Inputs["negative"]); ok {
					res := traceNegativeTextOrigin(upID, rawNodes, 0)
					if res != nil && (m.Prompt == nil || res.NodeID != m.Prompt.NodeID || res.Field != m.Prompt.Field) {
						m.NegativePrompt = res
					}
				}
			}
			// 优先从主采样器绑定 seed / steps / cfg（避免被前置 PromptEnhancer 的 Seed=-1 抢占）
			if m.Seed == nil {
				for _, sf := range []string{"seed", "noise_seed"} {
					if v, ok := rn.Inputs[sf]; ok {
						if _, isNum := v.(float64); isNum {
							m.Seed = &models.ComfyFieldRef{NodeID: id, Field: sf}
							break
						}
					}
				}
			}
			if m.Steps == nil {
				if v, ok := rn.Inputs["steps"]; ok {
					if _, isNum := v.(float64); isNum {
						m.Steps = &models.ComfyFieldRef{NodeID: id, Field: "steps"}
					}
				}
			}
			if m.CFG == nil {
				for _, cf := range []string{"cfg", "guidance"} {
					if v, ok := rn.Inputs[cf]; ok {
						if _, isNum := v.(float64); isNum {
							m.CFG = &models.ComfyFieldRef{NodeID: id, Field: cf}
							break
						}
					}
				}
			}
		}
	}

	// ── 第三层：按常见节点类型与字段名兜底识别（含无固定宽高工作流的 Aspect Ratio / Target Megapixels 识别） ──
	for _, id := range sortedIDs {
		rn := rawNodes[id]
		ct := rn.ClassType
		lowerTitle := strings.ToLower(rn.Meta.Title)

		// 文本编码器兜底
		if strings.Contains(ct, "TextEncode") || strings.Contains(ct, "Prompt") || strings.Contains(ct, "CLIPText") || ct == "Text" {
			isNeg := strings.Contains(lowerTitle, "neg") || strings.Contains(lowerTitle, "反向") || strings.Contains(lowerTitle, "负向")
			if isNeg && m.NegativePrompt == nil {
				if f := pickNegativeStringField(rn); f != "" {
					if m.Prompt == nil || m.Prompt.NodeID != id || m.Prompt.Field != f {
						m.NegativePrompt = &models.ComfyFieldRef{NodeID: id, Field: f}
					}
				}
			} else if !isNeg && m.Prompt == nil {
				if f := pickPositiveStringField(rn); f != "" {
					m.Prompt = &models.ComfyFieldRef{NodeID: id, Field: f}
				}
			}
			// 若合一编码节点（如 QwenImage21TextEncodeList）同时带有 negative_prompt 字段
			if m.NegativePrompt == nil {
				if v, ok := rn.Inputs["negative_prompt"]; ok {
					if _, isStr := v.(string); isStr {
						m.NegativePrompt = &models.ComfyFieldRef{NodeID: id, Field: "negative_prompt"}
					}
				}
			}
		}

		// 参考图节点 (LoadImage / PromptEnhancerLoadImage 等)
		if ct == "LoadImage" || ct == "LoadImageMask" || strings.Contains(ct, "LoadImage") {
			if _, ok := rn.Inputs["image"]; ok && !seenImageNodes[id] {
				m.Images = append(m.Images, models.ComfyFieldRef{NodeID: id, Field: "image"})
				seenImageNodes[id] = true
			}
		}

		// 固定像素宽高 (EmptyLatentImage / EmptySD3LatentImage / EmptyQwenImageLatentImage 等)
		if m.Width == nil && m.Height == nil {
			wVal, hasW := rn.Inputs["width"]
			hVal, hasH := rn.Inputs["height"]
			if hasW && hasH {
				_, wNum := wVal.(float64)
				_, hNum := hVal.(float64)
				if wNum && hNum {
					m.Width = &models.ComfyFieldRef{NodeID: id, Field: "width"}
					m.Height = &models.ComfyFieldRef{NodeID: id, Field: "height"}
				}
			}
		}

		// 动态比例与百万像素节点识别（适配 QwenImage21PromptEnhancer / Flux 等无固定 width/height 的特殊工作流）
		if m.AspectRatio == nil {
			for _, arKey := range []string{"Aspect Ratio", "aspect_ratio"} {
				if v, ok := rn.Inputs[arKey]; ok {
					if _, isStr := v.(string); isStr {
						m.AspectRatio = &models.ComfyFieldRef{NodeID: id, Field: arKey}
						break
					}
				}
			}
		}
		if m.Megapixels == nil {
			for _, mpKey := range []string{"Target Megapixels", "target_megapixels", "megapixels"} {
				if v, ok := rn.Inputs[mpKey]; ok {
					if _, isNum := v.(float64); isNum {
						m.Megapixels = &models.ComfyFieldRef{NodeID: id, Field: mpKey}
						break
					}
				}
			}
		}

		// Seed / Steps / CFG 跨节点兜底（如 BasicScheduler / RandomNoise / FluxGuidance 等分离式采样架构）
		// 注意跳过 PromptEnhancer 自身的 Seed（避免抢占 RandomNoise 节点）
		if m.Seed == nil && !strings.Contains(strings.ToLower(ct), "enhancer") {
			for _, sf := range []string{"seed", "noise_seed", "Seed"} {
				if v, ok := rn.Inputs[sf]; ok {
					if _, isNum := v.(float64); isNum {
						m.Seed = &models.ComfyFieldRef{NodeID: id, Field: sf}
						break
					}
				}
			}
		}
		if m.Steps == nil {
			if v, ok := rn.Inputs["steps"]; ok {
				if _, isNum := v.(float64); isNum {
					m.Steps = &models.ComfyFieldRef{NodeID: id, Field: "steps"}
				}
			}
		}
		if m.CFG == nil {
			for _, cf := range []string{"cfg", "guidance"} {
				if v, ok := rn.Inputs[cf]; ok {
					if _, isNum := v.(float64); isNum {
						m.CFG = &models.ComfyFieldRef{NodeID: id, Field: cf}
						break
					}
				}
			}
		}

		// 输出节点优先选 SaveImage / SaveVideo / VHS_VideoCombine / H3SaveImage，次选 PreviewImage
		if ct == "SaveImage" || ct == "ImageSave" || ct == "H3SaveImage" || ct == "SaveVideo" || ct == "VHS_VideoCombine" {
			if m.OutputNodeID == "" {
				m.OutputNodeID = id
			}
		}
	}

	if m.OutputNodeID == "" {
		for _, id := range sortedIDs {
			if strings.Contains(rawNodes[id].ClassType, "PreviewImage") || strings.Contains(rawNodes[id].ClassType, "Save") {
				m.OutputNodeID = id
				break
			}
		}
	}

	if len(m.Images) > 1 {
		// 优先按 ReferenceToVideo -> 链式 AddGuide 拓扑顺序排列（如 MiniMax H3 多关键帧工作流）
		chainOrder := computeGuideChainImageOrder(rawNodes, m.Images)
		if len(chainOrder) > 0 {
			sort.SliceStable(m.Images, func(i, j int) bool {
				oi, okI := chainOrder[m.Images[i].NodeID]
				oj, okJ := chainOrder[m.Images[j].NodeID]
				if !okI {
					oi = 999999
				}
				if !okJ {
					oj = 999999
				}
				return oi < oj
			})
		} else {
			slotOrder := make(map[string]int, len(m.Images))
			for _, ref := range m.Images {
				slotOrder[ref.NodeID] = 999999
			}
			for _, rn := range rawNodes {
				for fk, fv := range rn.Inputs {
					srcID, isLink := isLinkValue(fv)
					if !isLink {
						continue
					}
					if _, isImg := slotOrder[srcID]; !isImg {
						continue
					}
					if _, num, ok := parseDynamicSlotKey(fk); ok && num < slotOrder[srcID] {
						slotOrder[srcID] = num
					}
				}
			}
			allHaveSlot := true
			for _, ref := range m.Images {
				if slotOrder[ref.NodeID] >= 999999 {
					allHaveSlot = false
					break
				}
			}
			if allHaveSlot {
				sort.SliceStable(m.Images, func(i, j int) bool {
					return slotOrder[m.Images[i].NodeID] < slotOrder[m.Images[j].NodeID]
				})
			}
		}
	}

	return m
}

// computeGuideChainImageOrder 计算 ReferenceToVideo -> 链式 AddGuide（通过 positive 串联）的参考图拓扑顺序
func computeGuideChainImageOrder(rawNodes map[string]rawComfyNode, imgs []models.ComfyFieldRef) map[string]int {
	imgSet := make(map[string]bool, len(imgs))
	for _, ref := range imgs {
		imgSet[ref.NodeID] = true
	}

	// 找到所有 AddGuide 节点及其前置 positive 节点
	guideNodes := make(map[string]bool)
	nextGuide := make(map[string]string) // prevNodeID -> addGuideNodeID
	for id, rn := range rawNodes {
		if strings.Contains(rn.ClassType, "AddGuide") {
			guideNodes[id] = true
			for _, key := range []string{"positive", "previous_guide"} {
				if posLink, ok := rn.Inputs[key]; ok {
					if prevID, isLink := isLinkValue(posLink); isLink {
						nextGuide[prevID] = id
						break
					}
				}
			}
		}
	}
	if len(guideNodes) == 0 {
		return nil
	}

	// 找链头（如 MiniMaxH3ReferenceToVideo）
	var headID string
	for prevID := range nextGuide {
		if !guideNodes[prevID] {
			headID = prevID
			break
		}
	}
	if headID == "" {
		return nil
	}

	order := make(map[string]int, len(imgs))
	cursor := 0
	// 先收集链头自身直接引用的 LoadImage（如 ref_images.ref_image_0）
	if headNode, ok := rawNodes[headID]; ok {
		keys := make([]string, 0, len(headNode.Inputs))
		for k := range headNode.Inputs {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if srcID, isLink := isLinkValue(headNode.Inputs[k]); isLink && imgSet[srcID] {
				if _, seen := order[srcID]; !seen {
					order[srcID] = cursor
					cursor++
				}
			}
		}
	}

	// 沿着 AddGuide positive 链依次收集后续关键帧 LoadImage
	cur := headID
	visited := map[string]bool{}
	for {
		nxt, ok := nextGuide[cur]
		if !ok || visited[nxt] {
			break
		}
		visited[nxt] = true
		if gNode, ok := rawNodes[nxt]; ok {
			if imgLink, hasImg := gNode.Inputs["image"]; hasImg {
				if srcID, isLink := isLinkValue(imgLink); isLink && imgSet[srcID] {
					if _, seen := order[srcID]; !seen {
						order[srcID] = cursor
						cursor++
					}
				}
			}
		}
		cur = nxt
	}

	if len(order) == 0 {
		return nil
	}
	return order
}

// parseDynamicSlotKey 解析类似 "images.image_1" / "images.image1" / "images.image0" 的动态编号端口名
func parseDynamicSlotKey(key string) (prefix string, num int, ok bool) {
	idx := len(key)
	for idx > 0 && key[idx-1] >= '0' && key[idx-1] <= '9' {
		idx--
	}
	if idx == len(key) || idx == 0 {
		return "", 0, false
	}
	n, err := strconv.Atoi(key[idx:])
	if err != nil {
		return "", 0, false
	}
	return key[:idx], n, true
}

func generateRandomSeed() int64 {
	var b [8]byte
	_, _ = rand.Read(b[:])
	// 限制在 JS Number.MAX_SAFE_INTEGER (2^53 - 1) 正整数范围内，确保前后端与 ComfyUI 均不溢出
	val := int64(binary.LittleEndian.Uint64(b[:]) & 0x001FFFFFFFFFFFFF)
	if val <= 0 {
		val = 42
	}
	return val
}

// setFieldWithLinkPenetration 向工作流节点写入参数；若目标字段实际上是一条上游连线 ["nodeId", slot]，
// 自动递归向上游穿透查找源头字段写入；若显式绑定了 width/height 等数值槽位且上游无可穿透数值字段，则直接覆写为具体数值。
func setFieldWithLinkPenetration(graph map[string]map[string]any, ref *models.ComfyFieldRef, val any, fallbackFields []string, allowDirectOverrideOnLink bool) {
	if ref == nil || ref.NodeID == "" || ref.Field == "" {
		return
	}
	setFieldPenetrativeDepth(graph, ref.NodeID, ref.Field, val, fallbackFields, allowDirectOverrideOnLink, 0)
}

func setFieldPenetrativeDepth(graph map[string]map[string]any, nodeID string, field string, val any, fallbackFields []string, allowDirectOverrideOnLink bool, depth int) bool {
	if depth > 8 {
		return false
	}
	node, ok := graph[nodeID]
	if !ok {
		return false
	}
	inputs, ok := node["inputs"].(map[string]any)
	if !ok {
		return false
	}

	existing, exists := inputs[field]
	if !exists {
		return false
	}

	if upID, isLink := isLinkValue(existing); isLink {
		if upNode, hasUp := graph[upID]; hasUp {
			if upInputs, okUp := upNode["inputs"].(map[string]any); okUp {
				candidates := append([]string{field}, fallbackFields...)
				// 先尝试在上游继续顺着连线或直接字段穿透
				for _, cand := range candidates {
					if _, hasCand := upInputs[cand]; hasCand {
						if setFieldPenetrativeDepth(graph, upID, cand, val, fallbackFields, false, depth+1) {
							return true
						}
					}
				}
			}
		}
		if allowDirectOverrideOnLink && depth == 0 {
			inputs[field] = val
			return true
		}
		return false
	}

	inputs[field] = val
	return true
}

func getScalarString(graph map[string]map[string]any, ref *models.ComfyFieldRef) string {
	if ref == nil {
		return ""
	}
	node, ok := graph[ref.NodeID]
	if !ok {
		return ""
	}
	inputs, ok := node["inputs"].(map[string]any)
	if !ok {
		return ""
	}
	s, _ := inputs[ref.Field].(string)
	return s
}

func isSingleImagePrepNode(classType string) bool {
	ct := strings.ToLower(classType)
	return strings.HasPrefix(ct, "imagescale") ||
		strings.HasPrefix(ct, "imageresize") ||
		strings.HasPrefix(ct, "imagecrop") ||
		strings.Contains(ct, "imagescaletototalpixels") ||
		ct == "imageinvert" ||
		ct == "prepimageforclipvision" ||
		strings.HasPrefix(ct, "getimagesize")
}

// detachUnusedImageChain 在通用/多模态合一工作流未提供第 i 张参考图时，安全移除空闲 LoadImage
// （及其仅作单一前置缩放/裁剪的辅助节点），并将下游多模态节点上的对应可选连线键移除，从而自动切回无图/少图模式。
func detachUnusedImageChain(graph map[string]map[string]any, rootNodeID string) {
	if rootNodeID == "" {
		return
	}
	toRemove := map[string]bool{rootNodeID: true}
	changed := true
	for changed {
		changed = false
		for id, node := range graph {
			if toRemove[id] {
				continue
			}
			ct, _ := node["class_type"].(string)
			if !isSingleImagePrepNode(ct) {
				continue
			}
			inputs, _ := node["inputs"].(map[string]any)
			for _, v := range inputs {
				if upID, isLink := isLinkValue(v); isLink && toRemove[upID] {
					toRemove[id] = true
					changed = true
					break
				}
			}
		}
	}

	for id := range toRemove {
		delete(graph, id)
	}
	// 若有 AddGuide 节点（如 MiniMaxH3AddGuide）依赖被剥离的 LoadImage，先记录下来，待清理掉失效 image 连线后再旁路透传 positive/previous_guide
	var guideIDs []string
	for id, node := range graph {
		ct, _ := node["class_type"].(string)
		if !strings.Contains(ct, "AddGuide") {
			continue
		}
		inputs, _ := node["inputs"].(map[string]any)
		if imgLink, ok := inputs["image"]; ok {
			if upID, isLink := isLinkValue(imgLink); isLink && toRemove[upID] {
				guideIDs = append(guideIDs, id)
			}
		}
	}

	for _, node := range graph {
		inputs, ok := node["inputs"].(map[string]any)
		if !ok {
			continue
		}
		for fk, fv := range inputs {
			if upID, isLink := isLinkValue(fv); isLink && toRemove[upID] {
				delete(inputs, fk)
			}
		}
	}

	sort.Strings(guideIDs)
	for _, gid := range guideIDs {
		gNode, exists := graph[gid]
		if !exists {
			continue
		}
		gInputs, _ := gNode["inputs"].(map[string]any)
		var posLink any
		for _, pk := range []string{"positive", "previous_guide", "conditioning"} {
			if val, ok := gInputs[pk]; ok {
				if _, isLink := isLinkValue(val); isLink {
					posLink = val
					break
				}
			}
		}
		for otherID, otherNode := range graph {
			if otherID == gid {
				continue
			}
			otherInputs, ok := otherNode["inputs"].(map[string]any)
			if !ok {
				continue
			}
			for fk, fv := range otherInputs {
				if srcID, isLink := isLinkValue(fv); isLink && srcID == gid {
					if posLink != nil {
						otherInputs[fk] = posLink
					} else {
						delete(otherInputs, fk)
					}
				}
			}
		}
		delete(graph, gid)
	}
}

var resolutionSelectorRatioMap = map[string]string{
	"1:1":  "1:1 (Square)",
	"2:3":  "2:3 (Portrait Photo)",
	"3:2":  "3:2 (Photo)",
	"3:4":  "3:4 (Portrait Standard)",
	"4:3":  "4:3 (Standard)",
	"9:16": "9:16 (Portrait Widescreen)",
	"16:9": "16:9 (Widescreen)",
	"21:9": "21:9 (Ultrawide)",
}

func resolveAspectRatioComboValue(graph map[string]map[string]any, ref *models.ComfyFieldRef, ratioStr string, isAuto bool) string {
	if ref == nil {
		return ""
	}
	node, ok := graph[ref.NodeID]
	if !ok {
		return ""
	}
	ct, _ := node["class_type"].(string)
	curAR := getScalarString(graph, ref)
	lowerCur := strings.ToLower(curAR)
	isResolutionSelector := ct == "ResolutionSelector" || (strings.Contains(curAR, "(") && !strings.Contains(lowerCur, "auto"))

	if isAuto {
		if strings.Contains(ct, "PromptEnhancer") && !strings.Contains(lowerCur, "auto") {
			return "Auto (model decides)"
		}
		return ""
	}

	if isResolutionSelector {
		if mapped, ok := resolutionSelectorRatioMap[ratioStr]; ok {
			return mapped
		}
		return ""
	}
	return ratioStr
}

	// BuildExecutablePrompt 根据映射配置与自由节点参数覆盖，构建可执行 ComfyUI 工作流图
func BuildExecutablePrompt(rawJSON string, mapping models.ComfyWorkflowMapping, params ExecParams) (map[string]any, int64, error) {
	var graph map[string]map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &graph); err != nil {
		return nil, 0, fmt.Errorf("解析工作流模板 JSON 失败: %w", err)
	}

	if strings.TrimSpace(params.Prompt) != "" && mapping.Prompt != nil {
		setFieldWithLinkPenetration(graph, mapping.Prompt, strings.TrimSpace(params.Prompt), append(positiveLinkCandidates, textFieldCandidates...), false)
	}
	if strings.TrimSpace(params.NegativePrompt) != "" && mapping.NegativePrompt != nil {
		setFieldWithLinkPenetration(graph, mapping.NegativePrompt, strings.TrimSpace(params.NegativePrompt), append(negativeFieldCandidates, textFieldCandidates...), false)
	}

	// 若用户未显式选择“由工作流自动决定比例 (auto/workflow)”，则按映射注入固定宽高或动态 Aspect Ratio
	ratioStr := strings.TrimSpace(params.AspectRatio)
	isWorkflowFixed := strings.EqualFold(ratioStr, "workflow")
	isWorkflowAutoRatio := isWorkflowFixed || strings.EqualFold(ratioStr, "auto") || strings.HasPrefix(strings.ToLower(ratioStr), "auto ")

	if !isWorkflowAutoRatio {
		if params.Width > 0 && mapping.Width != nil {
			setFieldWithLinkPenetration(graph, mapping.Width, params.Width, []string{"width", "value", "int"}, true)
		}
		if params.Height > 0 && mapping.Height != nil {
			setFieldWithLinkPenetration(graph, mapping.Height, params.Height, []string{"height", "value", "int"}, true)
		}
		if mapping.AspectRatio != nil && ratioStr != "" && ratioStr != "original" {
			if targetAR := resolveAspectRatioComboValue(graph, mapping.AspectRatio, ratioStr, false); targetAR != "" {
				setFieldWithLinkPenetration(graph, mapping.AspectRatio, targetAR, []string{"Aspect Ratio", "aspect_ratio"}, false)
			}
		}
	} else if !isWorkflowFixed && mapping.AspectRatio != nil {
		if targetAR := resolveAspectRatioComboValue(graph, mapping.AspectRatio, ratioStr, true); targetAR != "" {
			setFieldWithLinkPenetration(graph, mapping.AspectRatio, targetAR, []string{"Aspect Ratio", "aspect_ratio"}, false)
		}
	}

	// 若工作流支持 Target Megapixels（如 QwenImage21PromptEnhancer），根据 1K / 2K 档位注入对应百万像素值
	if mapping.Megapixels != nil {
		tier := strings.ToLower(strings.TrimSpace(params.SizeTier))
		if tier == "1k" {
			setFieldWithLinkPenetration(graph, mapping.Megapixels, 1.0, []string{"Target Megapixels", "target_megapixels", "megapixels"}, false)
		} else if tier == "2k" {
			setFieldWithLinkPenetration(graph, mapping.Megapixels, 2.3, []string{"Target Megapixels", "target_megapixels", "megapixels"}, false)
		}
	}

	if params.Steps > 0 && mapping.Steps != nil {
		setFieldWithLinkPenetration(graph, mapping.Steps, params.Steps, []string{"steps", "value", "int"}, true)
	}
	if params.CFG > 0 && mapping.CFG != nil {
		setFieldWithLinkPenetration(graph, mapping.CFG, params.CFG, []string{"cfg", "guidance", "value", "float"}, true)
	}

	// 自由覆盖：支持从画布 ComfyUI 节点检查器直改任意节点的任意参数（如 sampler_name / scheduler / Task / Target Megapixels 等）
	for nodeID, fieldMap := range params.ParamOverrides {
		node, ok := graph[nodeID]
		if !ok {
			continue
		}
		inputs, ok := node["inputs"].(map[string]any)
		if !ok {
			continue
		}
		for fk, fv := range fieldMap {
			if existing, exists := inputs[fk]; exists {
				if _, isLink := isLinkValue(existing); isLink {
					continue
				}
				if _, isNum := existing.(float64); isNum {
					if strVal, isStr := fv.(string); isStr && strings.TrimSpace(strVal) != "" {
						if parsed, err := strconv.ParseFloat(strings.TrimSpace(strVal), 64); err == nil {
							fv = parsed
						}
					}
				}
			}
			inputs[fk] = fv
		}
	}

	seedUsed := params.Seed
	if seedUsed < 0 {
		seedUsed = generateRandomSeed()
	}
	if mapping.Seed != nil {
		setFieldWithLinkPenetration(graph, mapping.Seed, seedUsed, []string{"seed", "noise_seed", "Seed", "value", "int"}, false)
	}

	if len(params.UploadedImages) > 0 && len(mapping.Images) == 0 {
		return nil, 0, fmt.Errorf("当前选中的工作流没有配置 LoadImage 参考图槽位（属于纯文生图模板），无法传入画布已连接的 %d 张参考图；请将工作流切换为「⚡ 自动匹配」或选用包含 LoadImage 节点的「单图编辑 / 多图融合」工作流", len(params.UploadedImages))
	}

	for i, imgName := range params.UploadedImages {
		if i < len(mapping.Images) && strings.TrimSpace(imgName) != "" {
			ref := mapping.Images[i]
			setFieldWithLinkPenetration(graph, &ref, imgName, []string{"image"}, false)
		}
	}

	// 动态扩容：
	// 1. 若工作流包含 AddGuide 关键帧引导链（如 MiniMax_H3_guide.json），且传入图片数超出模板预设槽位数，自动复制 AddGuide 引导模块串联到 BasicGuider 前；
	// 2. 否则若模板为单图槽位，自动克隆 LoadImage 并按后缀编号递增连入下游动态端口（如 images.image_1 / ref_images.ref_image_1）。
	if len(params.GuideFrameSeconds) > 0 && hasAddGuideNode(graph) {
		applyGuideFrameSeconds(graph, mapping.Images, params.GuideFrameSeconds)
	}
	if len(mapping.Images) >= 1 && len(params.UploadedImages) > len(mapping.Images) {
		if hasAddGuideNode(graph) {
			var extraSecs []float64
			extraStart := len(mapping.Images) - 1
			if extraStart >= 0 && extraStart < len(params.GuideFrameSeconds) {
				extraSecs = params.GuideFrameSeconds[extraStart:]
			}
			expandAddGuideChain(graph, params.UploadedImages[len(mapping.Images):], extraSecs)
		} else if len(mapping.Images) == 1 {
			baseNodeID := mapping.Images[0].NodeID
			for i := 1; i < len(params.UploadedImages); i++ {
				if strings.TrimSpace(params.UploadedImages[i]) != "" {
					expandImageSlot(graph, baseNodeID, i, params.UploadedImages[i])
				}
			}
		}
	}

	// 多图槽位自动裁剪：接入 N (>0) 张图时，自动剥离多余的空闲 LoadImage 槽位与对应 AddGuide 节点；
	// 在 universal 或 ReferenceToVideo 工作流中，0 张图也允许剥离。
	if len(params.UploadedImages) > 0 {
		for i := len(params.UploadedImages); i < len(mapping.Images); i++ {
			detachUnusedImageChain(graph, mapping.Images[i].NodeID)
		}
	} else if mapping.DetachUnusedImages || params.Category == "universal" || hasReferenceToVideoNode(graph) {
		for i := 0; i < len(mapping.Images); i++ {
			detachUnusedImageChain(graph, mapping.Images[i].NodeID)
		}
	}

	// 注入/自动挂载/按需剥离参考视频（支持画面与原声独立开关）与参考音频
	videoSpecs := params.UploadedVideoSpecs
	if len(videoSpecs) == 0 && len(params.UploadedVideos) > 0 {
		videoSpecs = make([]VideoInputSpec, 0, len(params.UploadedVideos))
		for _, v := range params.UploadedVideos {
			if strings.TrimSpace(v) != "" {
				videoSpecs = append(videoSpecs, VideoInputSpec{
					Filename:     v,
					IncludeVideo: true,
					IncludeAudio: true,
				})
			}
		}
	}
	injectExtraMediaInputs(graph, videoSpecs, params.UploadedAudio)

	// 忽略(旁路)指定节点：自动将上游主连线透传给所有下游节点后移除该节点
	ignoredSeen := make(map[string]bool)
	var ignoredList []string
	for _, id := range mapping.IgnoredNodes {
		id = strings.TrimSpace(id)
		if id != "" && !ignoredSeen[id] {
			ignoredSeen[id] = true
			ignoredList = append(ignoredList, id)
		}
	}
	for _, id := range params.IgnoredNodes {
		id = strings.TrimSpace(id)
		if id != "" && !ignoredSeen[id] {
			ignoredSeen[id] = true
			ignoredList = append(ignoredList, id)
		}
	}
	for _, id := range ignoredList {
		bypassIgnoredNode(graph, id)
	}

	out := make(map[string]any, len(graph))
	for k, v := range graph {
		out[k] = v
	}
	return out, seedUsed, nil
}

// bypassIgnoredNode 忽略(旁路)指定节点：
// 1. 若节点存在上游输入连线（优先匹配常见主流字段，否则取第一个连线输入），将该连线透传给所有引用此节点的下游输入槽位；
// 2. 若节点没有上游输入连线，则从下游节点的 inputs 中删除引用该节点的字段；
// 3. 从执行图中删除该节点。
func bypassIgnoredNode(graph map[string]map[string]any, nodeID string) {
	node, exists := graph[nodeID]
	if !exists {
		return
	}

	var upstreamLink any
	if inputs, ok := node["inputs"].(map[string]any); ok {
		preferredKeys := []string{
			"image", "images", "video", "model", "samples", "latent",
			"conditioning", "positive", "previous_guide", "negative", "text", "prompt", "source",
		}
		for _, pk := range preferredKeys {
			if val, exists := inputs[pk]; exists {
				if _, isLink := isLinkValue(val); isLink {
					upstreamLink = val
					break
				}
			}
		}
		if upstreamLink == nil {
			keys := make([]string, 0, len(inputs))
			for k := range inputs {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				if _, isLink := isLinkValue(inputs[k]); isLink {
					upstreamLink = inputs[k]
					break
				}
			}
		}
	}

	for otherID, otherNode := range graph {
		if otherID == nodeID {
			continue
		}
		otherInputs, ok := otherNode["inputs"].(map[string]any)
		if !ok {
			continue
		}
		for fk, fv := range otherInputs {
			srcID, isLink := isLinkValue(fv)
			if isLink && srcID == nodeID {
				if upstreamLink != nil {
					otherInputs[fk] = upstreamLink
				} else {
					delete(otherInputs, fk)
				}
			}
		}
	}

	delete(graph, nodeID)
}

// expandImageSlot 在模板仅包含 1 个 LoadImage 时，动态克隆出第 slotOffset+1 个 LoadImage 节点，
// 并自动将其连入所有引用 baseNodeID 且端口名以 0 或 1 结尾的下游动态端口（如 images.image_1 -> images.image_2、images.image1 -> images.image2、images.image0 -> images.image1）。
func expandImageSlot(graph map[string]map[string]any, baseNodeID string, slotOffset int, imgName string) {
	if baseNodeID == "" || slotOffset <= 0 {
		return
	}
	baseNode, ok := graph[baseNodeID]
	if !ok {
		return
	}

	newID := fmt.Sprintf("auto_img_%d", slotOffset+1)
	for {
		if _, exists := graph[newID]; !exists {
			break
		}
		newID += "_x"
	}

	newInputs := map[string]any{"image": imgName}
	if baseInputs, ok := baseNode["inputs"].(map[string]any); ok {
		for k, v := range baseInputs {
			if k == "image" {
				continue
			}
			if _, isLink := isLinkValue(v); !isLink {
				newInputs[k] = v
			}
		}
	}

	ct, _ := baseNode["class_type"].(string)
	if ct == "" {
		ct = "LoadImage"
	}
	graph[newID] = map[string]any{
		"class_type": ct,
		"inputs":     newInputs,
		"_meta": map[string]any{
			"title": fmt.Sprintf("自动扩展参考图 #%d", slotOffset+1),
		},
	}

	for otherID, otherNode := range graph {
		if otherID == baseNodeID || otherID == newID {
			continue
		}
		otherInputs, ok := otherNode["inputs"].(map[string]any)
		if !ok {
			continue
		}
		// 先收集匹配键，避免边遍历边修改 map
		type linkPatch struct {
			newKey  string
			outSlot any
		}
		var patches []linkPatch
		for fk, fv := range otherInputs {
			srcID, isLink := isLinkValue(fv)
			if !isLink || srcID != baseNodeID {
				continue
			}
			prefix, baseNum, ok := parseDynamicSlotKey(fk)
			if !ok || (baseNum != 0 && baseNum != 1) {
				continue
			}
			arr, _ := fv.([]any)
			var outSlot any = 0
			if len(arr) >= 2 {
				outSlot = arr[1]
			}
			patches = append(patches, linkPatch{
				newKey:  fmt.Sprintf("%s%d", prefix, baseNum+slotOffset),
				outSlot: outSlot,
			})
		}
		for _, p := range patches {
			if _, exists := otherInputs[p.newKey]; !exists {
				otherInputs[p.newKey] = []any{newID, p.outSlot}
			}
		}
	}
}

func cloneGraphNode(src map[string]any) map[string]any {
	if src == nil {
		return nil
	}
	b, err := json.Marshal(src)
	if err != nil {
		return nil
	}
	var dst map[string]any
	if err := json.Unmarshal(b, &dst); err != nil {
		return nil
	}
	return dst
}

// injectExtraMediaInputs 将画布上传的视频/音频注入已有 LoadVideo/LoadAudio 节点，
// 支持：
// 1. 0 个素材时自动剥离 ReferenceToVideo 模板中的冗余 LoadVideo/GetVideoComponents/LoadAudio 及连线；
// 2. 多个视频/音频时自动克隆 LoadVideo(+GetVideoComponents)/LoadAudio 并扩容动态端口（如 ref_videos.ref_video_1, ref_video_audios.ref_video_audio_1, ref_audios.ref_audio_1）；
// 3. 单个视频片段支持独立控制画面 (IncludeVideo) 与原声 (IncludeAudio) 的连接与断开。
func injectExtraMediaInputs(graph map[string]map[string]any, videos []VideoInputSpec, audios []string) {
	var loadVideoIDs, loadAudioIDs []string
	var refVideoTargetID string

	allIDs := make([]string, 0, len(graph))
	for id := range graph {
		allIDs = append(allIDs, id)
	}
	sort.Strings(allIDs)

	for _, id := range allIDs {
		node := graph[id]
		ct, _ := node["class_type"].(string)
		if ct == "LoadVideo" || ct == "VHS_LoadVideo" || strings.Contains(ct, "LoadVideo") {
			loadVideoIDs = append(loadVideoIDs, id)
		} else if ct == "LoadAudio" || strings.Contains(ct, "LoadAudio") {
			loadAudioIDs = append(loadAudioIDs, id)
		}
		if refVideoTargetID == "" && (strings.Contains(ct, "ReferenceToVideo") || strings.Contains(ct, "Ref2V")) {
			refVideoTargetID = id
		}
	}

	nextUniqueID := func(prefix string) string {
		idx := 1
		for {
			cand := fmt.Sprintf("%s_%d", prefix, idx)
			if _, exists := graph[cand]; !exists {
				return cand
			}
			idx++
		}
	}

	// 查找引用指定 LoadVideo 节点的 GetVideoComponents 中间节点
	findVideoComponentID := func(loadVidID string) string {
		for _, id := range allIDs {
			n, exists := graph[id]
			if !exists {
				continue
			}
			ct, _ := n["class_type"].(string)
			if !strings.Contains(ct, "VideoComponents") {
				continue
			}
			if inputs, ok := n["inputs"].(map[string]any); ok {
				if srcID, isLink := isLinkValue(inputs["video"]); isLink && srcID == loadVidID {
					return id
				}
			}
		}
		return ""
	}

	// 删除图里所有指向指定节点 ID（或指定节点+输出槽位）的连线
	removeLinksTo := func(targetNodeID string, onlySlot int) {
		if targetNodeID == "" {
			return
		}
		for _, n := range graph {
			inputs, ok := n["inputs"].(map[string]any)
			if !ok {
				continue
			}
			for fk, fv := range inputs {
				arr, isArr := fv.([]any)
				if !isArr || len(arr) < 2 {
					continue
				}
				srcID, okID := arr[0].(string)
				if !okID || srcID != targetNodeID {
					continue
				}
				if onlySlot >= 0 {
					slotNum := -1
					switch s := arr[1].(type) {
					case float64:
						slotNum = int(s)
					case int:
						slotNum = s
					}
					if slotNum != onlySlot {
						continue
					}
				}
				delete(inputs, fk)
			}
		}
	}

	// 仅保留有效视频项（至少开启了画面或原声之一）
	activeVideos := make([]VideoInputSpec, 0, len(videos))
	for _, spec := range videos {
		spec.Filename = strings.TrimSpace(spec.Filename)
		if spec.Filename == "" || (!spec.IncludeVideo && !spec.IncludeAudio) {
			continue
		}
		activeVideos = append(activeVideos, spec)
	}

	// 1. 视频轨处理
	if len(activeVideos) == 0 {
		if refVideoTargetID != "" {
			for _, vidID := range loadVideoIDs {
				compID := findVideoComponentID(vidID)
				if compID != "" {
					removeLinksTo(compID, -1)
					delete(graph, compID)
				}
				removeLinksTo(vidID, -1)
				delete(graph, vidID)
			}
		}
	} else {
		var baseVidID, baseCompID string
		if len(loadVideoIDs) > 0 {
			baseVidID = loadVideoIDs[0]
			baseCompID = findVideoComponentID(baseVidID)
		}

		for i, spec := range activeVideos {
			if i < len(loadVideoIDs) {
				vidID := loadVideoIDs[i]
				if inputs, ok := graph[vidID]["inputs"].(map[string]any); ok {
					if _, hasFile := inputs["file"]; hasFile {
						inputs["file"] = spec.Filename
					} else {
						inputs["video"] = spec.Filename
					}
				}
				compID := findVideoComponentID(vidID)
				if !spec.IncludeVideo {
					if compID != "" {
						removeLinksTo(compID, 0)
					} else {
						removeLinksTo(vidID, 0)
					}
				}
				if !spec.IncludeAudio && compID != "" {
					removeLinksTo(compID, 1)
				}
				continue
			}

			// 超过模板预设槽位数：在 ReferenceToVideo 上动态扩容
			if refVideoTargetID != "" {
				targetInputs, ok := graph[refVideoTargetID]["inputs"].(map[string]any)
				if !ok {
					continue
				}
				newVidID := nextUniqueID("auto_vid")
				if baseVidID != "" {
					if cloned := cloneGraphNode(graph[baseVidID]); cloned != nil {
						if ci, ok := cloned["inputs"].(map[string]any); ok {
							if _, hasFile := ci["file"]; hasFile {
								ci["file"] = spec.Filename
							} else {
								ci["video"] = spec.Filename
							}
						}
						graph[newVidID] = cloned
					}
				}
				if _, exists := graph[newVidID]; !exists {
					graph[newVidID] = map[string]any{
						"class_type": "LoadVideo",
						"inputs": map[string]any{
							"file": spec.Filename,
						},
						"_meta": map[string]any{
							"title": fmt.Sprintf("自动挂载视频 #%d", i+1),
						},
					}
				}

				if baseCompID != "" || spec.IncludeAudio {
					newCompID := nextUniqueID("auto_vcomp")
					graph[newCompID] = map[string]any{
						"class_type": "GetVideoComponents",
						"inputs": map[string]any{
							"video": []any{newVidID, 0},
						},
						"_meta": map[string]any{
							"title": fmt.Sprintf("获取视频元素 #%d", i+1),
						},
					}
					if spec.IncludeVideo {
						targetInputs[fmt.Sprintf("ref_videos.ref_video_%d", i)] = []any{newCompID, 0}
					}
					if spec.IncludeAudio {
						targetInputs[fmt.Sprintf("ref_video_audios.ref_video_audio_%d", i)] = []any{newCompID, 1}
					}
				} else if spec.IncludeVideo {
					targetInputs[fmt.Sprintf("ref_videos.ref_video_%d", i)] = []any{newVidID, 0}
				}
			}
		}

		// 若模板预设了多余的 LoadVideo 槽位，剥离未使用的尾部槽位
		if refVideoTargetID != "" && len(loadVideoIDs) > len(activeVideos) {
			for _, vidID := range loadVideoIDs[len(activeVideos):] {
				compID := findVideoComponentID(vidID)
				if compID != "" {
					removeLinksTo(compID, -1)
					delete(graph, compID)
				}
				removeLinksTo(vidID, -1)
				delete(graph, vidID)
			}
		}
	}

	// 2. 独立音频轨处理
	activeAudios := make([]string, 0, len(audios))
	for _, a := range audios {
		a = strings.TrimSpace(a)
		if a != "" {
			activeAudios = append(activeAudios, a)
		}
	}

	audioSlotPrefix := "ref_audios.ref_audio_"
	if refVideoTargetID != "" {
		if targetInputs, ok := graph[refVideoTargetID]["inputs"].(map[string]any); ok {
			for k := range targetInputs {
				if strings.HasPrefix(k, "ref_audio.ref_audio_") {
					audioSlotPrefix = "ref_audio.ref_audio_"
					break
				}
				if strings.HasPrefix(k, "ref_audios.ref_audio_") {
					audioSlotPrefix = "ref_audios.ref_audio_"
					break
				}
			}
		}
	}

	if len(activeAudios) == 0 {
		if refVideoTargetID != "" {
			for _, audID := range loadAudioIDs {
				removeLinksTo(audID, -1)
				delete(graph, audID)
			}
		}
	} else {
		for i, audName := range activeAudios {
			if i < len(loadAudioIDs) {
				if inputs, ok := graph[loadAudioIDs[i]]["inputs"].(map[string]any); ok {
					inputs["audio"] = audName
				}
				continue
			}
			if refVideoTargetID != "" {
				if targetInputs, ok := graph[refVideoTargetID]["inputs"].(map[string]any); ok {
					newID := nextUniqueID("auto_aud")
					graph[newID] = map[string]any{
						"class_type": "LoadAudio",
						"inputs": map[string]any{
							"audio": audName,
						},
						"_meta": map[string]any{
							"title": fmt.Sprintf("自动挂载音频 #%d", i+1),
						},
					}
					targetInputs[fmt.Sprintf("%s%d", audioSlotPrefix, i)] = []any{newID, 0}
				}
			}
		}

		if refVideoTargetID != "" && len(loadAudioIDs) > len(activeAudios) {
			for _, audID := range loadAudioIDs[len(activeAudios):] {
				removeLinksTo(audID, -1)
				delete(graph, audID)
			}
		}
	}
}

func hasAddGuideNode(graph map[string]map[string]any) bool {
	for _, node := range graph {
		ct, _ := node["class_type"].(string)
		if strings.Contains(ct, "AddGuide") {
			return true
		}
	}
	return false
}

func hasReferenceToVideoNode(graph map[string]map[string]any) bool {
	for _, node := range graph {
		ct, _ := node["class_type"].(string)
		if strings.Contains(ct, "ReferenceToVideo") || strings.Contains(ct, "Ref2V") {
			return true
		}
	}
	return false
}

// applyGuideFrameSeconds 将画布配置的关键帧秒数注入模板中已有的 AddGuide -> MathExpression -> PrimitiveFloat 节点
func applyGuideFrameSeconds(graph map[string]map[string]any, imgs []models.ComfyFieldRef, seconds []float64) {
	if len(imgs) < 2 || len(seconds) == 0 {
		return
	}
	for i := 1; i < len(imgs); i++ {
		secIdx := i - 1
		if secIdx >= len(seconds) || seconds[secIdx] < 0 {
			continue
		}
		imgNodeID := imgs[i].NodeID
		for _, node := range graph {
			ct, _ := node["class_type"].(string)
			if !strings.Contains(ct, "AddGuide") {
				continue
			}
			inputs, _ := node["inputs"].(map[string]any)
			if srcID, isLink := isLinkValue(inputs["image"]); !isLink || srcID != imgNodeID {
				continue
			}
			if exprID, isExprLink := isLinkValue(inputs["frame_idx"]); isExprLink {
				if exprNode, ok := graph[exprID]; ok {
					exprInputs, _ := exprNode["inputs"].(map[string]any)
					if secID, isSecLink := isLinkValue(exprInputs["values.a"]); isSecLink {
						if secNode, ok2 := graph[secID]; ok2 {
							if secInputs, ok3 := secNode["inputs"].(map[string]any); ok3 {
								secInputs["value"] = seconds[secIdx]
								break
							}
						}
					}
				}
			}
			inputs["frame_idx"] = int(seconds[secIdx]*24 + 0.5)
			break
		}
	}
}

// expandAddGuideChain 当工作流使用 MiniMaxH3AddGuide 链式关键帧（如 MiniMax_H3_guide.json）且传入图片数多于模板槽位数时，
// 自动复制「LoadImage + Frame Index (Second) + Math Expression + MiniMaxH3AddGuide」模块，
// 将 positive 串联到最后一个引导节点并接入 BasicGuider，复用同一套 VAE/LATENT，且保持 audio 为空。
func expandAddGuideChain(graph map[string]map[string]any, extraImages []string, extraFrameSeconds []float64) {
	if len(extraImages) == 0 {
		return
	}

	// 1. 找到链尾的 AddGuide 节点（即下游消费它输出的不是另一个 AddGuide）
	guideSet := make(map[string]bool)
	for id, node := range graph {
		ct, _ := node["class_type"].(string)
		if strings.Contains(ct, "AddGuide") {
			guideSet[id] = true
		}
	}
	if len(guideSet) == 0 {
		return
	}

	referencedByGuide := make(map[string]bool)
	for id := range guideSet {
		inputs, _ := graph[id]["inputs"].(map[string]any)
		for _, pk := range []string{"positive", "previous_guide"} {
			if srcID, isLink := isLinkValue(inputs[pk]); isLink && guideSet[srcID] {
				referencedByGuide[srcID] = true
			}
		}
	}

	var tailGuideID string
	sortedGuides := make([]string, 0, len(guideSet))
	for id := range guideSet {
		sortedGuides = append(sortedGuides, id)
	}
	sort.Strings(sortedGuides)
	for _, id := range sortedGuides {
		if !referencedByGuide[id] {
			tailGuideID = id
			break
		}
	}
	if tailGuideID == "" {
		tailGuideID = sortedGuides[len(sortedGuides)-1]
	}

	// 2. 探测总时长（秒），用于保证新增关键帧的秒数不超过视频总时长
	totalDuration := 0.0
	for _, node := range graph {
		ct, _ := node["class_type"].(string)
		if !strings.Contains(ct, "ReferenceToVideo") {
			continue
		}
		inputs, _ := node["inputs"].(map[string]any)
		if lenSrc, ok := isLinkValue(inputs["length"]); ok {
			if exprNode, ok2 := graph[lenSrc]; ok2 {
				exprInputs, _ := exprNode["inputs"].(map[string]any)
				if durSrc, ok3 := isLinkValue(exprInputs["values.a"]); ok3 {
					if durNode, ok4 := graph[durSrc]; ok4 {
						durInputs, _ := durNode["inputs"].(map[string]any)
						if v, ok5 := durInputs["value"].(float64); ok5 && v > 0 {
							totalDuration = v
						}
					}
				}
			}
		}
	}

	nextUniqueID := func(prefix string) string {
		idx := 1
		for {
			cand := fmt.Sprintf("%s_%d", prefix, idx)
			if _, exists := graph[cand]; !exists {
				return cand
			}
			idx++
		}
	}

	// 3. 解析链尾 AddGuide 的模板结构（image, frame_idx -> expr -> secFloat）
	tailNode := graph[tailGuideID]
	tailInputs, _ := tailNode["inputs"].(map[string]any)
	baseImgID, _ := isLinkValue(tailInputs["image"])
	baseExprID, _ := isLinkValue(tailInputs["frame_idx"])
	var baseSecID string
	lastSec := 1.5
	if baseExprID != "" {
		if exprNode, ok := graph[baseExprID]; ok {
			exprInputs, _ := exprNode["inputs"].(map[string]any)
			if sID, ok2 := isLinkValue(exprInputs["values.a"]); ok2 {
				baseSecID = sID
				if secNode, ok3 := graph[baseSecID]; ok3 {
					secInputs, _ := secNode["inputs"].(map[string]any)
					if v, ok4 := secInputs["value"].(float64); ok4 {
						lastSec = v
					}
				}
			}
		}
	}

	posPortKey := "positive"
	if _, hasPrev := tailInputs["previous_guide"]; hasPrev {
		posPortKey = "previous_guide"
	}

	curTailID := tailGuideID
	for idx, imgName := range extraImages {
		imgName = strings.TrimSpace(imgName)
		if imgName == "" {
			continue
		}

		// A. 克隆 LoadImage
		newImgID := nextUniqueID("auto_guide_img")
		if baseImgID != "" && graph[baseImgID] != nil {
			if cloned := cloneGraphNode(graph[baseImgID]); cloned != nil {
				if ci, ok := cloned["inputs"].(map[string]any); ok {
					ci["image"] = imgName
				}
				graph[newImgID] = cloned
			}
		}
		if _, exists := graph[newImgID]; !exists {
			graph[newImgID] = map[string]any{
				"class_type": "LoadImage",
				"inputs":     map[string]any{"image": imgName},
				"_meta":      map[string]any{"title": fmt.Sprintf("加载图像 #%d", idx+1)},
			}
		}

		// B. 克隆 Frame Index (Second) + Math Expression（若模板存在）
		nextSec := lastSec + 1.5
		if totalDuration > 0 && nextSec > totalDuration {
			nextSec = totalDuration
		}
		if idx < len(extraFrameSeconds) && extraFrameSeconds[idx] >= 0 {
			nextSec = extraFrameSeconds[idx]
		}
		lastSec = nextSec

		var newFrameIdxVal any
		if baseExprID != "" && graph[baseExprID] != nil {
			newExprID := nextUniqueID("auto_guide_expr")
			clonedExpr := cloneGraphNode(graph[baseExprID])
			if clonedExpr != nil {
				if baseSecID != "" && graph[baseSecID] != nil {
					newSecID := nextUniqueID("auto_guide_sec")
					if clonedSec := cloneGraphNode(graph[baseSecID]); clonedSec != nil {
						if si, ok := clonedSec["inputs"].(map[string]any); ok {
							si["value"] = nextSec
						}
						graph[newSecID] = clonedSec
						if ei, ok := clonedExpr["inputs"].(map[string]any); ok {
							ei["values.a"] = []any{newSecID, 0}
						}
					}
				}
				graph[newExprID] = clonedExpr
				// 保持与原 frame_idx 相同的输出槽位号
				outSlot := 1
				if arr, isArr := tailInputs["frame_idx"].([]any); isArr && len(arr) >= 2 {
					if s, ok := arr[1].(float64); ok {
						outSlot = int(s)
					} else if s, ok := arr[1].(int); ok {
						outSlot = s
					}
				}
				newFrameIdxVal = []any{newExprID, outSlot}
			}
		}
		if newFrameIdxVal == nil {
			newFrameIdxVal = int(nextSec * 24)
		}

		// C. 克隆 AddGuide 并串联 positive，复用 VAE/LATENT，不接 audio
		newGuideID := nextUniqueID("auto_guide")
		clonedGuide := cloneGraphNode(tailNode)
		if clonedGuide == nil {
			continue
		}
		if gi, ok := clonedGuide["inputs"].(map[string]any); ok {
			gi[posPortKey] = []any{curTailID, 0}
			gi["image"] = []any{newImgID, 0}
			gi["frame_idx"] = newFrameIdxVal
			delete(gi, "audio")
		}
		graph[newGuideID] = clonedGuide

		// D. 将原本连到 curTailID 的下游节点（如 BasicGuider.conditioning）改连到 newGuideID
		for otherID, otherNode := range graph {
			if otherID == newGuideID || otherID == curTailID {
				continue
			}
			otherInputs, ok := otherNode["inputs"].(map[string]any)
			if !ok {
				continue
			}
			for fk, fv := range otherInputs {
				if srcID, isLink := isLinkValue(fv); isLink && srcID == curTailID {
					otherInputs[fk] = []any{newGuideID, 0}
				}
			}
		}

		curTailID = newGuideID
	}
}





