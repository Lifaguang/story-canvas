package comfy

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sync"
	"time"

	"story-canvas/internal/models"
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

	// Case 2: ["INT" | "FLOAT" | "STRING" | "BOOLEAN" | "COMBO", {config}]
	if typeStr, isStr := first.(string); isStr {
		switch typeStr {
		case "INT", "FLOAT":
			schema.Type = "number"
		case "STRING":
			schema.Type = "string"
		case "BOOLEAN":
			schema.Type = "boolean"
		case "COMBO":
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
	for k, raw := range entry.Input.Required {
		schema.Fields[k] = parseObjectInfoSpec(raw, false)
	}
	for k, raw := range entry.Input.Optional {
		schema.Fields[k] = parseObjectInfoSpec(raw, true)
	}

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

		enrichedFields := make([]models.ComfyNodeFieldInfo, len(n.Fields))
		for j, f := range n.Fields {
			enrichedFields[j] = f
			if fs, hasField := s.Fields[f.Name]; hasField {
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
