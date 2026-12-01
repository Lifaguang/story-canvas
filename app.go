package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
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
