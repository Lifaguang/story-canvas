package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App Wails 桌面交互外壳
type App struct {
	ctx     context.Context
	dataDir string
}

func NewApp(dataDir string) *App {
	return &App{dataDir: dataDir}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) shutdown(ctx context.Context) {
	// 优雅清理
}

// SaveImageToFile 唤起系统原生保存文件对话框，将画布节点的原始图片资产（含 PNG/EXR/JPG/WebP 或 Base64）保存到用户指定位置
func (a *App) SaveImageToFile(assetURL string, base64Data string, suggestedTitle string) (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("desktop context not initialized")
	}

	ext := ".png"
	var srcAssetPath string

	cleanURL := strings.TrimSpace(assetURL)
	if cleanURL != "" {
		if parsed, err := url.Parse(cleanURL); err == nil && parsed.Path != "" {
			cleanURL = parsed.Path
		}
		// 兼容 /api/projects/{projectID}/assets/{fileName} 与 /assets/{projectID}/{fileName}
		parts := strings.Split(strings.Trim(cleanURL, "/"), "/")
		var projID, fileName string
		for i, seg := range parts {
			if seg == "assets" {
				if i >= 1 && i+1 < len(parts) && (i >= 2 && parts[i-2] == "projects") {
					projID = filepath.Base(parts[i-1])
					fileName = filepath.Base(parts[i+1])
					break
				} else if i == 0 && len(parts) >= 3 {
					projID = filepath.Base(parts[1])
					fileName = filepath.Base(parts[2])
					break
				}
			}
		}
		if projID != "" && fileName != "" {
			if e := filepath.Ext(fileName); e != "" {
				ext = e
			}
			candidate := filepath.Join(a.dataDir, "projects", projID, "assets", fileName)
			if fi, err := os.Stat(candidate); err == nil && !fi.IsDir() {
				srcAssetPath = candidate
			}
		}
	} else if strings.HasPrefix(base64Data, "data:image/") {
		if semi := strings.Index(base64Data, ";"); semi > len("data:image/") {
			sub := strings.ToLower(base64Data[len("data:image/"):semi])
			switch sub {
			case "jpeg", "jpg":
				ext = ".jpg"
			case "webp":
				ext = ".webp"
			case "gif":
				ext = ".gif"
			case "x-exr", "exr":
				ext = ".exr"
			default:
				ext = ".png"
			}
		}
	}

	if srcAssetPath == "" && strings.TrimSpace(base64Data) == "" {
		return "", fmt.Errorf("未找到可保存的图片数据")
	}

	safeTitle := sanitizeFilename(suggestedTitle)
	if safeTitle == "" {
		safeTitle = "smart-alliance-image"
	}
	if !strings.HasSuffix(strings.ToLower(safeTitle), strings.ToLower(ext)) {
		safeTitle += ext
	}

	destPath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "保存文件",
		DefaultFilename: safeTitle,
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(destPath) == "" {
		// 用户取消了保存对话框
		return "", nil
	}

	if srcAssetPath != "" {
		in, err := os.Open(srcAssetPath)
		if err != nil {
			return "", err
		}
		defer in.Close()

		out, err := os.Create(destPath)
		if err != nil {
			return "", err
		}
		defer out.Close()

		if _, err := io.Copy(out, in); err != nil {
			return "", err
		}
		return destPath, nil
	}

	rawB64 := base64Data
	if comma := strings.Index(rawB64, ","); comma >= 0 {
		rawB64 = rawB64[comma+1:]
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(rawB64))
	if err != nil {
		return "", fmt.Errorf("解析 Base64 图片失败: %w", err)
	}
	if err := os.WriteFile(destPath, decoded, 0644); err != nil {
		return "", err
	}
	return destPath, nil
}

// SelectUploadFiles 唤起系统原生多文件选择框，按扩展名过滤文档/图片/视频/音频
func (a *App) SelectUploadFiles() ([]string, error) {
	if a.ctx == nil {
		return nil, fmt.Errorf("desktop context not initialized")
	}
	return runtime.OpenMultipleFilesDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择上传文件",
		Filters: []runtime.FileFilter{
			{
				DisplayName: "支持的文件 (文档 / 图片 / 视频 / 音频)",
				Pattern:     "*.txt;*.md;*.text;*.markdown;*.json;*.csv;*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.svg;*.exr;*.mp4;*.webm;*.mov;*.mkv;*.avi;*.m4v;*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus",
			},
			{
				DisplayName: "文档 (*.txt, *.md, *.json, *.csv)",
				Pattern:     "*.txt;*.md;*.text;*.markdown;*.json;*.csv",
			},
			{
				DisplayName: "图片 (*.png, *.jpg, *.webp, *.exr, ...)",
				Pattern:     "*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.svg;*.exr",
			},
			{
				DisplayName: "视频 (*.mp4, *.webm, *.mov, *.mkv, ...)",
				Pattern:     "*.mp4;*.webm;*.mov;*.mkv;*.avi;*.m4v",
			},
			{
				DisplayName: "音频 (*.mp3, *.wav, *.flac, *.ogg, ...)",
				Pattern:     "*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus",
			},
		},
	})
}

// ReadLocalFileBase64 读取用户通过原生对话框选中的本地文件并返回 Base64
func (a *App) ReadLocalFileBase64(filePath string) (string, error) {
	clean := filepath.Clean(strings.TrimSpace(filePath))
	if clean == "" {
		return "", fmt.Errorf("empty file path")
	}
	fi, err := os.Stat(clean)
	if err != nil {
		return "", err
	}
	if fi.IsDir() {
		return "", fmt.Errorf("cannot read directory")
	}
	data, err := os.ReadFile(clean)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

// SaveTextFile 唤起系统原生保存文件对话框，保存文本/JSON 导出内容到用户指定路径
func (a *App) SaveTextFile(content string, suggestedFilename string) (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("desktop context not initialized")
	}
	safeName := sanitizeFilename(suggestedFilename)
	if safeName == "" {
		safeName = "smart-alliance-export.json"
	}
	destPath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "保存导出文件",
		DefaultFilename: safeName,
		Filters: []runtime.FileFilter{
			{DisplayName: "JSON 文件 (*.json)", Pattern: "*.json"},
			{DisplayName: "所有文件 (*.*)", Pattern: "*.*"},
		},
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(destPath) == "" {
		return "", nil
	}
	if err := os.WriteFile(destPath, []byte(content), 0644); err != nil {
		return "", err
	}
	return destPath, nil
}

// ExportProjectToFile 立即弹出保存框，并由 Go 后端直接流式落盘整板导出 JSON（避免大资产经过 JS 序列化与 IPC 拷贝）
func (a *App) ExportProjectToFile(projectID string, suggestedFilename string) (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("desktop context not initialized")
	}
	safeName := sanitizeFilename(suggestedFilename)
	if safeName == "" {
		safeName = "smart-alliance-export.json"
	}
	destPath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "导出整板数据",
		DefaultFilename: safeName,
		Filters: []runtime.FileFilter{
			{DisplayName: "JSON 文件 (*.json)", Pattern: "*.json"},
		},
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(destPath) == "" {
		return "", nil
	}

	req, err := http.NewRequest("GET", "http://127.0.0.1:8088/api/canvas/export", nil)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(projectID) != "" {
		req.Header.Set("X-Project-ID", strings.TrimSpace(projectID))
	}
	req.Header.Set("X-Local-Agent", "antigravity")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", fmt.Errorf("导出接口返回 %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	out, err := os.Create(destPath)
	if err != nil {
		return "", err
	}
	defer out.Close()

	if _, err := io.Copy(out, resp.Body); err != nil {
		return "", err
	}
	return destPath, nil
}

// ExportAssetsBundle 导出分类素材文件夹（01_文档 / 02_图片 / 03_视频 / 04_音频 + 轻量 <项目名>.json，不进行 Base64 编码）
func (a *App) ExportAssetsBundle(projectID string, projectName string, nodeIDs []string) (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("desktop context not initialized")
	}
	chosenDir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择导出素材文件夹位置",
	})
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(chosenDir) == "" {
		return "", nil
	}

	req, err := http.NewRequest("GET", "http://127.0.0.1:8088/api/canvas/export?assets=0", nil)
	if err != nil {
		return "", err
	}
	cleanProjID := strings.TrimSpace(projectID)
	if cleanProjID != "" {
		req.Header.Set("X-Project-ID", cleanProjID)
	}
	req.Header.Set("X-Local-Agent", "antigravity")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return "", fmt.Errorf("导出接口返回 %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var payload struct {
		Version       int              `json:"version"`
		ExportedAt    string           `json:"exported_at"`
		ProjectID     string           `json:"project_id"`
		Nodes         []map[string]any `json:"nodes"`
		Edges         []map[string]any `json:"edges"`
		Docs          []map[string]any `json:"docs"`
		Conversations []map[string]any `json:"conversations"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return "", fmt.Errorf("解析画布导出数据失败: %w", err)
	}

	safeProjName := sanitizeFilename(projectName)
	if safeProjName == "" {
		safeProjName = "smart-alliance"
	}
	bundleDir := filepath.Join(chosenDir, safeProjName)
	if err := os.MkdirAll(bundleDir, 0755); err != nil {
		return "", err
	}

	// 若传入 nodeIDs，则仅导出选中节点及其内部连线/文档/对话
	filterSet := map[string]bool{}
	for _, id := range nodeIDs {
		if strings.TrimSpace(id) != "" {
			filterSet[id] = true
		}
	}
	hasFilter := len(filterSet) > 0

	docMap := map[string]string{}
	var filteredDocs []map[string]any
	for _, d := range payload.Docs {
		nid, _ := d["node_id"].(string)
		if hasFilter && !filterSet[nid] {
			continue
		}
		if content, ok := d["content"].(string); ok {
			docMap[nid] = content
		}
		filteredDocs = append(filteredDocs, d)
	}

	var filteredNodes []map[string]any
	for _, n := range payload.Nodes {
		nid, _ := n["id"].(string)
		if hasFilter && !filterSet[nid] {
			continue
		}
		filteredNodes = append(filteredNodes, n)
	}

	var filteredEdges []map[string]any
	for _, e := range payload.Edges {
		src, _ := e["source"].(string)
		tgt, _ := e["target"].(string)
		if hasFilter && (!filterSet[src] || !filterSet[tgt]) {
			continue
		}
		filteredEdges = append(filteredEdges, e)
	}

	var filteredConvs []map[string]any
	for _, c := range payload.Conversations {
		nid, _ := c["node_id"].(string)
		if hasFilter && !filterSet[nid] {
			continue
		}
		filteredConvs = append(filteredConvs, c)
	}

	effectiveProjID := cleanProjID
	if effectiveProjID == "" {
		effectiveProjID = strings.TrimSpace(payload.ProjectID)
	}
	assetsDir := filepath.Join(a.dataDir, "projects", filepath.Base(effectiveProjID), "assets")

	// 单线程串行导出各类素材到对应子目录
	for _, n := range filteredNodes {
		nid, _ := n["id"].(string)
		ntype, _ := n["type"].(string)
		title, _ := n["title"].(string)
		dataStr, _ := n["data"].(string)

		var dataMap map[string]any
		_ = json.Unmarshal([]byte(dataStr), &dataMap)
		if strings.TrimSpace(title) == "" {
			if t, ok := dataMap["title"].(string); ok {
				title = t
			}
		}
		baseName := sanitizeFilename(title)
		if baseName == "" {
			baseName = sanitizeFilename(nid)
		}

		switch ntype {
		case "document":
			subDir := filepath.Join(bundleDir, "01_文档")
			_ = os.MkdirAll(subDir, 0755)
			dest := uniqueFilePath(subDir, baseName, ".md")
			_ = os.WriteFile(dest, []byte(docMap[nid]), 0644)

		case "image", "ai_image", "video", "ai_video", "audio":
			subFolder := "02_图片"
			if ntype == "video" || ntype == "ai_video" {
				subFolder = "03_视频"
			} else if ntype == "audio" {
				subFolder = "04_音频"
			}

			fileName := extractBundleAssetName(dataMap)
			if fileName != "" && effectiveProjID != "" {
				srcPath := filepath.Join(assetsDir, fileName)
				if fi, err := os.Stat(srcPath); err == nil && !fi.IsDir() {
					subDir := filepath.Join(bundleDir, subFolder)
					_ = os.MkdirAll(subDir, 0755)
					ext := filepath.Ext(fileName)
					if ext == "" {
						ext = ".bin"
					}
					dest := uniqueFilePath(subDir, baseName, ext)
					_ = copyFileSequential(srcPath, dest)
				}
			} else if (ntype == "image" || ntype == "ai_image") && dataMap != nil {
				if b64, ok := dataMap["base64"].(string); ok && strings.TrimSpace(b64) != "" {
					raw := b64
					if idx := strings.Index(raw, ","); idx >= 0 {
						raw = raw[idx+1:]
					}
					if decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(raw)); err == nil {
						subDir := filepath.Join(bundleDir, subFolder)
						_ = os.MkdirAll(subDir, 0755)
						dest := uniqueFilePath(subDir, baseName, ".png")
						_ = os.WriteFile(dest, decoded, 0644)
					}
				}
			}
		}
	}

	// 写入轻量画布备份 JSON（不含 Base64 assets）
	liteJSONName := safeProjName + ".json"
	if hasFilter {
		liteJSONName = safeProjName + "-选中.json"
	}
	litePayload := map[string]any{
		"version":       payload.Version,
		"exported_at":   payload.ExportedAt,
		"project_id":    effectiveProjID,
		"project_name":  projectName,
		"nodes":         filteredNodes,
		"edges":         filteredEdges,
		"docs":          filteredDocs,
		"conversations": filteredConvs,
		"assets":        map[string]string{},
	}
	if jsonBytes, err := json.MarshalIndent(litePayload, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(bundleDir, liteJSONName), jsonBytes, 0644)
	}

	return bundleDir, nil
}

func extractBundleAssetName(dataMap map[string]any) string {
	if dataMap == nil {
		return ""
	}
	if u, ok := dataMap["url"].(string); ok && strings.TrimSpace(u) != "" {
		clean := strings.TrimSpace(u)
		if idx := strings.Index(clean, "?"); idx >= 0 {
			clean = clean[:idx]
		}
		if idx := strings.Index(clean, "/assets/"); idx >= 0 {
			return filepath.Base(clean[idx+len("/assets/"):])
		}
	}
	if aid, ok := dataMap["asset_id"].(string); ok && strings.TrimSpace(aid) != "" {
		return filepath.Base(strings.TrimSpace(aid))
	}
	return ""
}

func uniqueFilePath(dir, baseName, ext string) string {
	candidate := filepath.Join(dir, baseName+ext)
	if _, err := os.Stat(candidate); os.IsNotExist(err) {
		return candidate
	}
	for i := 2; i < 10000; i++ {
		next := filepath.Join(dir, fmt.Sprintf("%s_%d%s", baseName, i, ext))
		if _, err := os.Stat(next); os.IsNotExist(err) {
			return next
		}
	}
	return filepath.Join(dir, baseName+ext)
}

func copyFileSequential(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

func sanitizeFilename(name string) string {
	name = strings.TrimSpace(name)
	replacer := strings.NewReplacer(
		"/", "_",
		"\\", "_",
		":", "：",
		"*", "_",
		"?", "",
		"\"", "",
		"<", "(",
		">", ")",
		"|", "_",
		"\n", " ",
		"\r", "",
	)
	return strings.TrimSpace(replacer.Replace(name))
}
