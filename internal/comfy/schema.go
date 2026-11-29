package comfy

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"smart-alliance/internal/models"
)

type objectInfoFieldSchema struct {
	Type     string
	Options  []string
	Min      *float64
	Max      *float64
	Step     *float64
	Optional bool
}

type objectInfoNodeSchema struct {
	DisplayName string
	Category    string
	Fields      map[string]objectInfoFieldSchema
	FetchedAt   time.Time
}

var (
	objectInfoCache   = make(map[string]objectInfoNodeSchema) // key: baseURL + "::" + classType
	objectInfoCacheMu sync.RWMutex
	objectInfoTTL     = 2 * time.Minute
)

func parseObjectInfoSpec(raw any, optional bool) objectInfoFieldSchema {
	schema := objectInfoFieldSchema{Optional: optional}
	arr, ok := raw.([]any)
	if !ok || len(arr) == 0 {
		return schema
	}

	first := arr[0]
	// Case 1: [["euler", "dpmpp_2m", ...], {config}]
	if optSlice, isSlice := first.([]any); isSlice {
		schema.Type = "combo"
		for _, item := range optSlice {
			schema.Options = append(schema.Options, fmt.Sprint(item))
		}
		return schema
	}

	// Case 2: ["INT" | "FLOAT" | "STRING" | "BOOLEAN" | "COMBO" | "COMFY_DYNAMICCOMBO_V3", {config}]
	if typeStr, isStr := first.(string); isStr {
		switch typeStr {
		case "INT", "FLOAT":
			schema.Type = "number"
		case "STRING":
			schema.Type = "string"
		case "BOOLEAN":
			schema.Type = "boolean"
		case "COMBO", "COMFY_DYNAMICCOMBO_V3":
			schema.Type = "combo"
		}
	}

	if len(arr) >= 2 {
		if cfg, isMap := arr[1].(map[string]any); isMap {
			if opts, ok := cfg["options"].([]any); ok {
				schema.Type = "combo"
				for _, item := range opts {
					if m, isObj := item.(map[string]any); isObj {
						if k, hasKey := m["key"]; hasKey {
							schema.Options = append(schema.Options, fmt.Sprint(k))
							continue
						}
					}
					schema.Options = append(schema.Options, fmt.Sprint(item))
				}
			}
			if v, ok := cfg["min"].(float64); ok {
				val := v
				schema.Min = &val
			}
			if v, ok := cfg["max"].(float64); ok {
				val := v
				schema.Max = &val
			}
			if v, ok := cfg["step"].(float64); ok {
				val := v
				schema.Step = &val
			}
		}
	}

	return schema
}

func appendUniqueOptions(dst []string, src []string) []string {
	seen := make(map[string]bool, len(dst)+len(src))
	for _, s := range dst {
		seen[s] = true
	}
	for _, s := range src {
		if !seen[s] {
			dst = append(dst, s)
			seen[s] = true
		}
	}
	return dst
}

// collectObjectInfoFields 递归展开 ComfyUI V3 COMFY_DYNAMICCOMBO_V3 嵌套子字段（如 format.bit_depth、format.input_color_space、algorithm.target_luminance）
func collectObjectInfoFields(prefix string, branchScope string, specs map[string]any, optional bool, out map[string]objectInfoFieldSchema) {
	for k, raw := range specs {
		fullKey := k
		if prefix != "" {
			fullKey = prefix + "." + k
		}
		fs := parseObjectInfoSpec(raw, optional)

		// 1. 存入分支精确键（如 "format=exr::format.bit_depth"）
		if branchScope != "" {
			out[branchScope+"::"+fullKey] = fs
		}

		// 2. 合并存入通用键（多分支共用子字段名时合并可选枚举）
		if existing, exists := out[fullKey]; exists {
			existing.Options = appendUniqueOptions(existing.Options, fs.Options)
			if existing.Type == "" {
				existing.Type = fs.Type
			}
			if existing.Min == nil {
				existing.Min = fs.Min
			}
			if existing.Max == nil {
				existing.Max = fs.Max
			}
			if existing.Step == nil {
				existing.Step = fs.Step
			}
			out[fullKey] = existing
		} else {
			out[fullKey] = fs
		}

		// 3. 若此字段是 COMFY_DYNAMICCOMBO_V3，继续递归展开其各 option.inputs.{required,optional}
		arr, ok := raw.([]any)
		if !ok || len(arr) < 2 {
			continue
		}
		cfg, ok := arr[1].(map[string]any)
		if !ok {
			continue
		}
		opts, ok := cfg["options"].([]any)
		if !ok {
			continue
		}
		for _, item := range opts {
			optMap, isObj := item.(map[string]any)
			if !isObj {
				continue
			}
			keyStr := ""
			if kv, hasKey := optMap["key"]; hasKey {
				keyStr = fmt.Sprint(kv)
			}
			inputsMap, hasInputs := optMap["inputs"].(map[string]any)
			if !hasInputs {
				continue
			}
			nextScope := ""
			if keyStr != "" {
				nextScope = fullKey + "=" + keyStr
			}
			if reqSub, ok := inputsMap["required"].(map[string]any); ok {
				collectObjectInfoFields(fullKey, nextScope, reqSub, false, out)
			}
			if optSub, ok := inputsMap["optional"].(map[string]any); ok {
				collectObjectInfoFields(fullKey, nextScope, optSub, true, out)
			}
		}
	}
}

func fetchSingleClassObjectInfo(baseURL string, classType string) (objectInfoNodeSchema, bool) {
	cacheKey := baseURL + "::" + classType
	objectInfoCacheMu.RLock()
	cached, ok := objectInfoCache[cacheKey]
	objectInfoCacheMu.RUnlock()
	if ok && time.Since(cached.FetchedAt) < objectInfoTTL {
		return cached, true
	}

	client := &http.Client{Timeout: 1800 * time.Millisecond}
	endpoint := normalizeBaseURL(baseURL) + "/object_info/" + url.PathEscape(classType)
	resp, err := client.Get(endpoint)
	if err != nil {
		return objectInfoNodeSchema{}, false
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return objectInfoNodeSchema{}, false
	}

	var payload map[string]struct {
		DisplayName string `json:"display_name"`
		Category    string `json:"category"`
		Input       struct {
			Required map[string]any `json:"required"`
			Optional map[string]any `json:"optional"`
		} `json:"input"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return objectInfoNodeSchema{}, false
	}

	entry, exists := payload[classType]
	if !exists {
		for _, v := range payload {
			entry = v
			exists = true
			break
		}
	}
	if !exists {
		return objectInfoNodeSchema{}, false
	}

	schema := objectInfoNodeSchema{
		DisplayName: entry.DisplayName,
		Category:    entry.Category,
		Fields:      make(map[string]objectInfoFieldSchema),
		FetchedAt:   time.Now(),
	}
	collectObjectInfoFields("", "", entry.Input.Required, false, schema.Fields)
	collectObjectInfoFields("", "", entry.Input.Optional, true, schema.Fields)

	objectInfoCacheMu.Lock()
	objectInfoCache[cacheKey] = schema
	objectInfoCacheMu.Unlock()

	return schema, true
}

// EnrichNodesWithObjectInfo 若本地/远程 ComfyUI 在线，为工作流节点列表补充完整 /object_info 元数据
// （含 COMBO 下拉可选项列表、数字上下界/步长、节点展示名等）；离线时静默降级无副作用。
func EnrichNodesWithObjectInfo(rawBaseURL string, nodes []models.ComfyNodeInfo) []models.ComfyNodeInfo {
	if len(nodes) == 0 {
		return nodes
	}
	base := normalizeBaseURL(rawBaseURL)

	// 收集唯一 class_type
	classSet := make(map[string]struct{})
	for _, n := range nodes {
		if n.ClassType != "" {
			classSet[n.ClassType] = struct{}{}
		}
	}

	var (
		schemas   = make(map[string]objectInfoNodeSchema, len(classSet))
		schemasMu sync.Mutex
		wg        sync.WaitGroup
	)
	for ct := range classSet {
		classType := ct
		wg.Add(1)
		go func() {
			defer wg.Done()
			if s, ok := fetchSingleClassObjectInfo(base, classType); ok {
				schemasMu.Lock()
				schemas[classType] = s
				schemasMu.Unlock()
			}
		}()
	}
	wg.Wait()

	if len(schemas) == 0 {
		return nodes
	}

	out := make([]models.ComfyNodeInfo, len(nodes))
	for i, n := range nodes {
		out[i] = n
		s, ok := schemas[n.ClassType]
		if !ok {
			continue
		}
		if s.DisplayName != "" {
			out[i].DisplayName = s.DisplayName
		}
		if s.Category != "" {
			out[i].Category = s.Category
		}

		fieldValues := make(map[string]string, len(n.Fields))
		for _, f := range n.Fields {
			if f.Value != nil {
				fieldValues[f.Name] = fmt.Sprint(f.Value)
			}
		}

		enrichedFields := make([]models.ComfyNodeFieldInfo, len(n.Fields))
		for j, f := range n.Fields {
			enrichedFields[j] = f
			var fs objectInfoFieldSchema
			var hasField bool
			if dotIdx := strings.LastIndex(f.Name, "."); dotIdx > 0 {
				parentKey := f.Name[:dotIdx]
				if parentVal, okParent := fieldValues[parentKey]; okParent && parentVal != "" {
					fs, hasField = s.Fields[parentKey+"="+parentVal+"::"+f.Name]
				}
				if f.Type != "link" {
					prefix := parentKey + "="
					suffix := "::" + f.Name
					var branchOpts map[string][]string
					for k, bSchema := range s.Fields {
						if strings.HasPrefix(k, prefix) && strings.HasSuffix(k, suffix) && len(bSchema.Options) > 0 {
							branchVal := strings.TrimSuffix(strings.TrimPrefix(k, prefix), suffix)
							if branchVal != "" {
								if branchOpts == nil {
									branchOpts = make(map[string][]string)
								}
								branchOpts[branchVal] = bSchema.Options
							}
						}
					}
					if len(branchOpts) > 0 {
						enrichedFields[j].BranchOptions = branchOpts
					}
				}
			}
			if !hasField {
				fs, hasField = s.Fields[f.Name]
			}
			if hasField {
				enrichedFields[j].Optional = fs.Optional
				if f.Type != "link" {
					if len(fs.Options) > 0 {
						enrichedFields[j].Type = "combo"
						enrichedFields[j].Options = fs.Options
					}
					enrichedFields[j].Min = fs.Min
					enrichedFields[j].Max = fs.Max
					enrichedFields[j].Step = fs.Step
				}
			}
		}
		out[i].Fields = enrichedFields
	}
	return out
}
