package storage

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"image"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"smart-alliance/internal/models"
)

// StorageManager 管理项目本地资产文件的读写与流式分发
type StorageManager struct {
	baseDir string
}

func NewStorageManager(baseDir string) *StorageManager {
	return &StorageManager{baseDir: baseDir}
}

func (s *StorageManager) getProjectAssetDir(projectID string) (string, error) {
	dir := filepath.Join(s.baseDir, "projects", projectID, "assets")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", fmt.Errorf("创建资产目录失败: %w", err)
	}
	return dir, nil
}

// SaveUploadedFile 保存前端上传的文件流，计算 SHA256 哈希作为文件名去重
func (s *StorageManager) SaveUploadedFile(projectID string, filename string, r io.Reader) (*models.Asset, error) {
	assetDir, err := s.getProjectAssetDir(projectID)
	if err != nil {
		return nil, err
	}

	data, err := io.ReadAll(r)
	if err != nil {
		return nil, fmt.Errorf("读取文件流失败: %w", err)
	}

	hash := sha256.Sum256(data)
	hashStr := hex.EncodeToString(hash[:16])

	ext := filepath.Ext(filename)
	if ext == "" {
		mimeType := http.DetectContentType(data)
		exts, _ := mime.ExtensionsByType(mimeType)
		if len(exts) > 0 {
			ext = exts[0]
		} else {
			ext = ".bin"
		}
	}

	savedName := hashStr + ext
	targetPath := filepath.Join(assetDir, savedName)

	if err := os.WriteFile(targetPath, data, 0644); err != nil {
		return nil, fmt.Errorf("写入资产文件失败: %w", err)
	}

	// 探测图片真实宽高（视频/音频跳过 image.DecodeConfig）
	var imgWidth, imgHeight int
	if IsVideoExtension(targetPath) || IsAudioExtension(targetPath) {
		// 视频/音频文件保持原始流式落盘，不进行图像解码
	} else if IsEXRExtension(targetPath) {
		imgWidth, imgHeight = GetEXRDimensions(targetPath)
	} else if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil {
		imgWidth = cfg.Width
		imgHeight = cfg.Height
	}

	// 同步生成 512px 轻量级缩略图（仅图像）
	if !IsVideoExtension(targetPath) && !IsAudioExtension(targetPath) {
		_, _ = GenerateThumbnail(targetPath, DefaultThumbnailMaxDim)
	}

	mimeType := mime.TypeByExtension(ext)
	if mimeType == "" {
		if IsVideoExtension(targetPath) {
			mimeType = "video/mp4"
		} else if IsAudioExtension(targetPath) {
			mimeType = "audio/mpeg"
		} else {
			mimeType = http.DetectContentType(data)
		}
	}

	return &models.Asset{
		ID:        savedName,
		ProjectID: projectID,
		FileName:  filename,
		MimeType:  mimeType,
		Size:      int64(len(data)),
		Width:     imgWidth,
		Height:    imgHeight,
		URL:       fmt.Sprintf("/api/projects/%s/assets/%s", projectID, savedName),
	}, nil
}

// IsVideoExtension 判断文件是否为常见视频格式
func IsVideoExtension(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v":
		return true
	default:
		return false
	}
}

// IsAudioExtension 判断文件是否为常见音频格式
func IsAudioExtension(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".opus":
		return true
	default:
		return false
	}
}

// SaveBase64Media 将旧格式或剪贴板直传的 Base64 转存为文件并返回资产
func (s *StorageManager) SaveBase64Media(projectID string, base64Data string, filenameHint string) (*models.Asset, error) {
	parts := strings.SplitN(base64Data, ",", 2)
	raw := base64Data
	mimeType := "image/png"
	if len(parts) == 2 {
		raw = parts[1]
		if strings.HasPrefix(parts[0], "data:") && strings.Contains(parts[0], ";") {
			mimeType = strings.TrimPrefix(strings.Split(parts[0], ";")[0], "data:")
		}
	}

	data, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("解析 Base64 失败: %w", err)
	}

	ext := ".png"
	exts, _ := mime.ExtensionsByType(mimeType)
	if len(exts) > 0 {
		ext = exts[0]
	}

	if filenameHint == "" {
		filenameHint = "clipboard" + ext
	}

	assetDir, err := s.getProjectAssetDir(projectID)
	if err != nil {
		return nil, err
	}

	hash := sha256.Sum256(data)
	hashStr := hex.EncodeToString(hash[:16])
	savedName := hashStr + ext
	targetPath := filepath.Join(assetDir, savedName)

	if err := os.WriteFile(targetPath, data, 0644); err != nil {
		return nil, fmt.Errorf("保存 Base64 资产失败: %w", err)
	}

	var imgWidth, imgHeight int
	if cfg, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil {
		imgWidth = cfg.Width
		imgHeight = cfg.Height
	}

	// 同步生成 512px 轻量级缩略图
	_, _ = GenerateThumbnail(targetPath, DefaultThumbnailMaxDim)

	return &models.Asset{
		ID:        savedName,
		ProjectID: projectID,
		FileName:  filenameHint,
		MimeType:  mimeType,
		Size:      int64(len(data)),
		Width:     imgWidth,
		Height:    imgHeight,
		URL:       fmt.Sprintf("/api/projects/%s/assets/%s", projectID, savedName),
	}, nil
}

// GetAssetAbsolutePath 获取资产文件的绝对路径
func (s *StorageManager) GetAssetAbsolutePath(projectID string, fileName string) string {
	cleanName := filepath.Base(fileName)
	return filepath.Join(s.baseDir, "projects", projectID, "assets", cleanName)
}

// ServeAsset 流式分发项目本地资产文件，支持 HTTP 强缓存与缩略图请求
func (s *StorageManager) ServeAsset(w http.ResponseWriter, r *http.Request, projectID string, fileName string) {
	// 防止路径穿越
	cleanName := filepath.Base(fileName)
	assetPath := filepath.Join(s.baseDir, "projects", projectID, "assets", cleanName)

	stat, err := os.Stat(assetPath)
	if err != nil {
		http.Error(w, "Asset not found", http.StatusNotFound)
		return
	}

	// 静态图片与缩略图按哈希命名，可安全开启持久缓存；
	// 音视频流必须显式禁用缓存：WebKitGTK SoupCache 会缓存 Range 分片，二次播放命中被截断/过期的分片时就会卡死或只播一次。
	if (IsVideoExtension(assetPath) || IsAudioExtension(assetPath)) && r.URL.Query().Get("type") == "thumb" {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if IsVideoExtension(assetPath) || IsAudioExtension(assetPath) {
		w.Header().Set("Cache-Control", "no-store, no-transform")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	w.Header().Set("Access-Control-Allow-Origin", "*")

	// 检查是否请求轻量级缩略图 (?type=thumb)
	if r.URL.Query().Get("type") == "thumb" {
		ext := filepath.Ext(assetPath)
		base := strings.TrimSuffix(assetPath, ext)

		// 优先探测已就绪且非空的缩略图
		candidates := []string{
			base + "_thumb.jpg",
			base + "_thumb.png",
			base + "_thumb" + ext,
		}
		for _, cand := range candidates {
			if fi, err := os.Stat(cand); err == nil && fi.Size() > 0 {
				http.ServeFile(w, r, cand)
				return
			}
		}

		// 若缩略图不存在（例如历史存量图片），即时（JIT）按需生成
		if thumbPath, err := GenerateThumbnail(assetPath, DefaultThumbnailMaxDim); err == nil && thumbPath != "" {
			if fi, err := os.Stat(thumbPath); err == nil && fi.Size() > 0 {
				http.ServeFile(w, r, thumbPath)
				return
			}
		}
	}

	// 若为 .exr HDR 资产且未显式请求原始下载 (?raw=1 / ?download=1)，自动分发配套 sRGB PNG 预览供网页直接渲染
	if IsEXRExtension(assetPath) && r.URL.Query().Get("raw") != "1" && r.URL.Query().Get("download") != "1" {
		if previewPath, err := EnsureEXRPreviewPNG(assetPath); err == nil && previewPath != "" {
			http.ServeFile(w, r, previewPath)
			_ = stat
			return
		}
	}

	// 若为视频且未显式请求原始下载，自动按需无损重封装为 48kHz AAC + faststart 兼容流，修复 WebKitGTK/GStreamer 首播卡死
	if IsVideoExtension(assetPath) && r.URL.Query().Get("raw") != "1" && r.URL.Query().Get("download") != "1" {
		if previewVideo, err := EnsureWebPlayableVideo(assetPath); err == nil && previewVideo != "" {
			http.ServeFile(w, r, previewVideo)
			_ = stat
			return
		}
	}

	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", cleanName))
	}

	// 默认分发原图（当缩略图未就绪或请求原图时无缝输出）
	http.ServeFile(w, r, assetPath)
	_ = stat
}

// BaseDir 返回资产根目录
func (s *StorageManager) BaseDir() string {
	return s.baseDir
}

// DeleteAssetFile 删除指定项目的某个资产文件及其关联缩略图/预览图
func (s *StorageManager) DeleteAssetFile(projectID string, fileName string) {
	if projectID == "" || fileName == "" {
		return
	}
	cleanProj := filepath.Base(projectID)
	cleanName := filepath.Base(fileName)
	assetDir := filepath.Join(s.baseDir, "projects", cleanProj, "assets")
	assetPath := filepath.Join(assetDir, cleanName)
	_ = os.Remove(assetPath)

	ext := filepath.Ext(cleanName)
	base := strings.TrimSuffix(cleanName, ext)
	for _, extraName := range []string{base + "_thumb.jpg", base + "_thumb.png", base + "_thumb" + ext, base + "_preview.png", base + "_preview.mp4"} {
		_ = os.Remove(filepath.Join(assetDir, extraName))
	}
}
