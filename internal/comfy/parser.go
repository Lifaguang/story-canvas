package comfy

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"story-canvas/internal/models"
)

// ParsedWorkflowSummary 导入或解析 ComfyUI API JSON 后的结构化摘要与自动映射建议
type ParsedWorkflowSummary struct {
	Nodes             []models.ComfyNodeInfo      `json:"nodes"`
	SuggestedMapping  models.ComfyWorkflowMapping `json:"suggested_mapping"`
	SuggestedCategory string                      `json:"suggested_category"`
}

// ExecParams 单次画布触发 ComfyUI 生图的注入参数
type ExecParams struct {
	Prompt         string
	NegativePrompt string
	Width          int
	Height         int
	Steps          int
	CFG            float64
	Seed           int64
	UploadedImages []string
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
	_, okIdx := arr[1].(float64)
	return srcID, okStr && okIdx && srcID != ""
}

func classifyFieldValue(v any) (string, string) {
	if srcID, ok := isLinkValue(v); ok {
		return "link", fmt.Sprintf("-> 节点 #%s", srcID)
	}
	switch val := v.(type) {
	case string:
		runes := []rune(strings.ReplaceAll(val, "\n", " "))
		if len(runes) > 36 {
			return "string", string(runes[:36]) + "..."
		}
		return "string", val
	case float64:
		if val == float64(int64(val)) {
			return "number", fmt.Sprintf("%d", int64(val))
		}
		return "number", fmt.Sprintf("%g", val)
	case bool:
		return "boolean", fmt.Sprintf("%v", val)
	default:
		b, _ := json.Marshal(v)
		return "other", string(b)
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
			fType, preview := classifyFieldValue(rn.Inputs[fk])
			fields = append(fields, models.ComfyNodeFieldInfo{
				Name:    fk,
				Type:    fType,
				Preview: preview,
			})
		}

		nodesList = append(nodesList, models.ComfyNodeInfo{
			ID:        id,
			Title:     title,
			ClassType: rn.ClassType,
			Fields:    fields,
		})
	}

	mapping := autoDetectMapping(nodeIDs, rawNodes)
	category := "t2i"
	if len(mapping.Images) == 1 {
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

var textFieldCandidates = []string{"text", "prompt", "positive", "clip_l", "t5xxl", "string", "value"}

func pickStringField(rn rawComfyNode) string {
	for _, cand := range textFieldCandidates {
		if v, ok := rn.Inputs[cand]; ok {
			if _, isStr := v.(string); isStr {
				return cand
			}
		}
	}
	for k, v := range rn.Inputs {
		if _, isStr := v.(string); isStr {
			return k
		}
	}
	return ""
}

// traceTextOrigin 顺着连线向上游穿透查找实际承载字符串输入的节点与字段
func traceTextOrigin(startNodeID string, rawNodes map[string]rawComfyNode, depth int) *models.ComfyFieldRef {
	if depth > 6 || startNodeID == "" {
		return nil
	}
	rn, ok := rawNodes[startNodeID]
	if !ok {
		return nil
	}
	if f := pickStringField(rn); f != "" {
		return &models.ComfyFieldRef{NodeID: startNodeID, Field: f}
	}
	for _, cand := range []string{"text", "prompt", "string", "value", "conditioning", "positive"} {
		if v, exists := rn.Inputs[cand]; exists {
			if upID, isLink := isLinkValue(v); isLink {
				if res := traceTextOrigin(upID, rawNodes, depth+1); res != nil {
					return res
				}
			}
		}
	}
	return nil
}

func autoDetectMapping(sortedIDs []string, rawNodes map[string]rawComfyNode) models.ComfyWorkflowMapping {
	var m models.ComfyWorkflowMapping
	seenImageNodes := map[string]bool{}

	// ── 第一层：显式 _meta.title 标记约定 (SC_PROMPT / SC_NEGATIVE / SC_IMAGE_1 / SC_SIZE / SC_SEED) ──
	for _, id := range sortedIDs {
		rn := rawNodes[id]
		upperTitle := strings.ToUpper(strings.TrimSpace(rn.Meta.Title))

		if strings.Contains(upperTitle, "SC_PROMPT") || strings.Contains(upperTitle, "正向提示") {
			if f := pickStringField(rn); f != "" && m.Prompt == nil {
				m.Prompt = &models.ComfyFieldRef{NodeID: id, Field: f}
			}
		}
		if strings.Contains(upperTitle, "SC_NEGATIVE") || strings.Contains(upperTitle, "反向提示") || strings.Contains(upperTitle, "负向提示") {
			if f := pickStringField(rn); f != "" && m.NegativePrompt == nil {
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
		if strings.Contains(upperTitle, "SC_SEED") {
			for _, sf := range []string{"seed", "noise_seed"} {
				if _, ok := rn.Inputs[sf]; ok && m.Seed == nil {
					m.Seed = &models.ComfyFieldRef{NodeID: id, Field: sf}
				}
			}
		}
		if strings.Contains(upperTitle, "SC_OUTPUT") {
			m.OutputNodeID = id
		}
	}

	// ── 第二层：从采样器/引导器拓扑反向追踪 positive / negative 文本输入 ──
	for _, id := range sortedIDs {
		rn := rawNodes[id]
		ct := rn.ClassType
		if strings.Contains(ct, "Sampler") || strings.Contains(ct, "Guider") {
			if m.Prompt == nil {
				for _, posKey := range []string{"positive", "conditioning"} {
					if upID, ok := isLinkValue(rn.Inputs[posKey]); ok {
						m.Prompt = traceTextOrigin(upID, rawNodes, 0)
						if m.Prompt != nil {
							break
						}
					}
				}
			}
			if m.NegativePrompt == nil {
				if upID, ok := isLinkValue(rn.Inputs["negative"]); ok {
					m.NegativePrompt = traceTextOrigin(upID, rawNodes, 0)
				}
			}
		}
	}

	// ── 第三层：按常见节点类型与字段名兜底识别 ──
	for _, id := range sortedIDs {
		rn := rawNodes[id]
		ct := rn.ClassType
		lowerTitle := strings.ToLower(rn.Meta.Title)

		// 文本编码器兜底
		if strings.Contains(ct, "TextEncode") || strings.Contains(ct, "Prompt") || strings.Contains(ct, "CLIPText") {
			if f := pickStringField(rn); f != "" {
				isNeg := strings.Contains(lowerTitle, "neg") || strings.Contains(lowerTitle, "反向") || strings.Contains(lowerTitle, "负向")
				if isNeg && m.NegativePrompt == nil {
					if m.Prompt == nil || m.Prompt.NodeID != id {
						m.NegativePrompt = &models.ComfyFieldRef{NodeID: id, Field: f}
					}
				} else if !isNeg && m.Prompt == nil {
					m.Prompt = &models.ComfyFieldRef{NodeID: id, Field: f}
				}
			}
		}

		// 参考图节点 (LoadImage)
		if ct == "LoadImage" || ct == "LoadImageMask" || strings.HasPrefix(ct, "LoadImage") {
			if _, ok := rn.Inputs["image"]; ok && !seenImageNodes[id] {
				m.Images = append(m.Images, models.ComfyFieldRef{NodeID: id, Field: "image"})
				seenImageNodes[id] = true
			}
		}

		// 尺寸宽高 (EmptyLatentImage / EmptySD3LatentImage / EmptyQwenImageLatentImage 等)
		if m.Width == nil && m.Height == nil {
			_, hasW := rn.Inputs["width"]
			_, hasH := rn.Inputs["height"]
			if hasW && hasH && (strings.Contains(ct, "Latent") || strings.Contains(ct, "Size") || strings.Contains(ct, "Image")) {
				if _, wNum := rn.Inputs["width"].(float64); wNum {
					m.Width = &models.ComfyFieldRef{NodeID: id, Field: "width"}
				}
				if _, hNum := rn.Inputs["height"].(float64); hNum {
					m.Height = &models.ComfyFieldRef{NodeID: id, Field: "height"}
				}
			}
		}

		// Seed / Steps / CFG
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

		// 输出节点优先选 SaveImage，次选 PreviewImage
		if ct == "SaveImage" || ct == "ImageSave" {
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

	return m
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
// 自动穿透到上游源节点的原始值字段写入，防止覆盖破坏连线结构。
func setFieldWithLinkPenetration(graph map[string]map[string]any, ref *models.ComfyFieldRef, val any, fallbackFields []string) {
	if ref == nil || ref.NodeID == "" || ref.Field == "" {
		return
	}
	node, ok := graph[ref.NodeID]
	if !ok {
		return
	}
	inputs, ok := node["inputs"].(map[string]any)
	if !ok {
		return
	}

	existing := inputs[ref.Field]
	if upID, isLink := isLinkValue(existing); isLink {
		if upNode, exists := graph[upID]; exists {
			if upInputs, okUp := upNode["inputs"].(map[string]any); okUp {
				for _, cand := range append([]string{ref.Field}, fallbackFields...) {
					if curVal, has := upInputs[cand]; has {
						if _, stillLink := isLinkValue(curVal); !stillLink {
							upInputs[cand] = val
							return
						}
					}
				}
			}
		}
		// 若上游依然是复杂连线，安全跳过而不破坏数组结构
		return
	}

	inputs[ref.Field] = val
}

// BuildExecutablePrompt 根据映射配置将画布参数安全注入到 ComfyUI 工作流副本中
func BuildExecutablePrompt(rawJSON string, mapping models.ComfyWorkflowMapping, params ExecParams) (map[string]any, int64, error) {
	var graph map[string]map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &graph); err != nil {
		return nil, 0, fmt.Errorf("解析工作流模板 JSON 失败: %w", err)
	}

	if strings.TrimSpace(params.Prompt) != "" && mapping.Prompt != nil {
		setFieldWithLinkPenetration(graph, mapping.Prompt, strings.TrimSpace(params.Prompt), textFieldCandidates)
	}
	if strings.TrimSpace(params.NegativePrompt) != "" && mapping.NegativePrompt != nil {
		setFieldWithLinkPenetration(graph, mapping.NegativePrompt, strings.TrimSpace(params.NegativePrompt), textFieldCandidates)
	}
	if params.Width > 0 && mapping.Width != nil {
		setFieldWithLinkPenetration(graph, mapping.Width, params.Width, []string{"width", "value", "int"})
	}
	if params.Height > 0 && mapping.Height != nil {
		setFieldWithLinkPenetration(graph, mapping.Height, params.Height, []string{"height", "value", "int"})
	}
	if params.Steps > 0 && mapping.Steps != nil {
		setFieldWithLinkPenetration(graph, mapping.Steps, params.Steps, []string{"steps", "value", "int"})
	}
	if params.CFG > 0 && mapping.CFG != nil {
		setFieldWithLinkPenetration(graph, mapping.CFG, params.CFG, []string{"cfg", "guidance", "value", "float"})
	}

	seedUsed := params.Seed
	if seedUsed < 0 {
		seedUsed = generateRandomSeed()
	}
	if mapping.Seed != nil {
		setFieldWithLinkPenetration(graph, mapping.Seed, seedUsed, []string{"seed", "noise_seed", "value", "int"})
	}

	for i, imgName := range params.UploadedImages {
		if i < len(mapping.Images) && strings.TrimSpace(imgName) != "" {
			ref := mapping.Images[i]
			setFieldWithLinkPenetration(graph, &ref, imgName, []string{"image"})
		}
	}

	out := make(map[string]any, len(graph))
	for k, v := range graph {
		out[k] = v
	}
	return out, seedUsed, nil
}
