package models

import "time"

// User 用户账号模型
type User struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	PasswordHash string `json:"-"`
	CreatedAt    string `json:"created_at"`
}

// Project 项目索引（存在于全局 DB 的 projects 表中）
type Project struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	X          float64 `json:"x"`
	Y          float64 `json:"y"`
	CreatedAt  string  `json:"created_at"`
	NodeCount  int     `json:"node_count"`
	DocCount   int     `json:"doc_count"`
	ImageCount int     `json:"image_count"`
	ChatCount  int     `json:"chat_count"`
}

// CanvasNode 画布节点定义
type CanvasNode struct {
	ID        string  `json:"id"`
	Type      string  `json:"type"` // document, chat, group, action, image
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	Width     float64 `json:"width"`
	Height    float64 `json:"height"`
	Title     string  `json:"title"`
	Data      string  `json:"data"` // JSON 字符串，不再存放 Base64，图片存 asset_id / url
	Collapsed bool    `json:"collapsed"`
	GroupID   string  `json:"group_id"`
}

// CanvasEdge 节点间关系连线
type CanvasEdge struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Target string `json:"target"`
	Type   string `json:"type"` // inherit, reference, conflict, weak
	Note   string `json:"note"`
}

// Doc 剧本文档
type Doc struct {
	ID        int64     `json:"id"`
	NodeID    string    `json:"node_id"`
	Title     string    `json:"title"`
	Content   string    `json:"content"`
	HTML      string    `json:"html"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// Conversation AI 对话会话
type Conversation struct {
	ID           string    `json:"id"`
	NodeID       string    `json:"node_id"`
	Title        string    `json:"title"`
	ProviderID   string    `json:"provider_id"`
	SystemPrompt string    `json:"system_prompt"`
	Messages     string    `json:"messages"` // JSON 格式的历史记录
	CreatedAt    time.Time `json:"created_at"`
}

// APIProvider 模型提供商配置
type APIProvider struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Type      string `json:"type"` // local, cloud
	BaseURL   string `json:"base_url"`
	APIKey    string `json:"api_key"`
	Model     string `json:"model"`
	IsDefault bool   `json:"is_default"`
}

// ChatRequest 对话请求
type ChatRequest struct {
	NodeID      string `json:"node_id"`
	Message     string `json:"message"`
	ContextMode string `json:"context_mode"` // "static" | "dynamic"
}

// SearchResult 全局搜索项
type SearchResult struct {
	Type    string `json:"type"`
	NodeID  string `json:"node_id"`
	Title   string `json:"title"`
	Preview string `json:"preview"`
}

// EntityExtractRequest 戏剧实体清洗提取入参
type EntityExtractRequest struct {
	CustomRule string `json:"custom_rule"`
}

// EntityItem 单个提炼清洗出的实体结构
type EntityItem struct {
	Name   string `json:"name"`   // 角色名或设定名
	Status string `json:"status"` // 登场状态码："现场" / "对白" / "提及"
	Bio    string `json:"bio"`    // 多维结构化 Markdown 小传
}

// EntityExtractionResponse 角色与场景实体提取输出
type EntityExtractionResponse struct {
	Roles  []EntityItem `json:"roles"`
	Scenes []EntityItem `json:"scenes"`
}

// Asset 本地资产元数据（解耦 Base64）
type Asset struct {
	ID        string    `json:"id"`
	ProjectID string    `json:"project_id"`
	FileName  string    `json:"file_name"`
	MimeType  string    `json:"mime_type"`
	Size      int64     `json:"size"`
	Width     int       `json:"width,omitempty"`
	Height    int       `json:"height,omitempty"`
	URL       string    `json:"url"`
	CreatedAt time.Time `json:"created_at"`
}

// ComfyFieldRef 指向 ComfyUI API Workflow JSON 中具体节点的具体输入字段
type ComfyFieldRef struct {
	NodeID string `json:"node_id"`
	Field  string `json:"field"`
}

// ComfyWorkflowMapping 定义画布参数到 ComfyUI 工作流节点字段的显式绑定关系
type ComfyWorkflowMapping struct {
	Prompt             *ComfyFieldRef  `json:"prompt,omitempty"`
	NegativePrompt     *ComfyFieldRef  `json:"negative_prompt,omitempty"`
	Width              *ComfyFieldRef  `json:"width,omitempty"`
	Height             *ComfyFieldRef  `json:"height,omitempty"`
	AspectRatio        *ComfyFieldRef  `json:"aspect_ratio,omitempty"`
	Megapixels         *ComfyFieldRef  `json:"megapixels,omitempty"`
	Seed               *ComfyFieldRef  `json:"seed,omitempty"`
	Steps              *ComfyFieldRef  `json:"steps,omitempty"`
	CFG                *ComfyFieldRef  `json:"cfg,omitempty"`
	Images             []ComfyFieldRef `json:"images,omitempty"`
	DetachUnusedImages bool            `json:"detach_unused_images,omitempty"` // 为真或 category=="universal" 时自动剥离未传入参考图的 LoadImage 节点连线
	ExposedParams      []ComfyFieldRef `json:"exposed_params,omitempty"`       // 固定到画布卡片上直接可调的任意 ComfyUI 节点字段
	IgnoredNodes       []string        `json:"ignored_nodes,omitempty"`        // 旁路忽略的节点 ID 列表（生图时不参与执行，自动透传上下游连线）
	OutputNodeID       string          `json:"output_node_id,omitempty"`
}

// ComfyWorkflow 存储于全局数据库的 ComfyUI 工作流模板
type ComfyWorkflow struct {
	ID           string               `json:"id"`
	Name         string               `json:"name"`
	Category     string               `json:"category"` // "universal" | "t2i" | "edit" | "multi"
	Description  string               `json:"description"`
	WorkflowJSON string               `json:"workflow_json"`
	Mapping      ComfyWorkflowMapping `json:"mapping"`
	IsDefault    bool                 `json:"is_default"`
	CreatedAt    string               `json:"created_at"`
	UpdatedAt    string               `json:"updated_at"`
}

// ComfyNodeFieldInfo 供前端可视化节点检查器展示的完整输入字段描述
type ComfyNodeFieldInfo struct {
	Name          string              `json:"name"`
	Type          string              `json:"type"` // "string" | "number" | "boolean" | "combo" | "link" | "other"
	Value         any                 `json:"value,omitempty"`
	Preview       string              `json:"preview"`
	LinkTarget    string              `json:"link_target,omitempty"`
	Options       []string            `json:"options,omitempty"`        // 来自 ComfyUI /object_info 的下拉可选项
	BranchOptions map[string][]string `json:"branch_options,omitempty"` // 按父字段值索引的动态分支选项（COMFY_DYNAMICCOMBO_V3）
	Min           *float64            `json:"min,omitempty"`
	Max           *float64            `json:"max,omitempty"`
	Step          *float64            `json:"step,omitempty"`
	Optional      bool                `json:"optional,omitempty"`
}

// ComfyNodeInfo 供前端可视化节点检查器展示的单个完整工作流节点信息
type ComfyNodeInfo struct {
	ID          string               `json:"id"`
	Title       string               `json:"title"`
	ClassType   string               `json:"class_type"`
	DisplayName string               `json:"display_name,omitempty"`
	Category    string               `json:"category,omitempty"`
	Fields      []ComfyNodeFieldInfo `json:"fields"`
}


