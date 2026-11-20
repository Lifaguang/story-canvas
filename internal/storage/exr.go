package storage

import (
	"context"
	"fmt"
	"image"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// IsEXRExtension 判断路径是否为 OpenEXR (.exr) 格式
func IsEXRExtension(path string) bool {
	return strings.EqualFold(filepath.Ext(path), ".exr")
}

// EXRPreviewPath 返回与 .exr 资产同目录配套的网页可显示 sRGB PNG 预览文件路径
func EXRPreviewPath(exrPath string) string {
	ext := filepath.Ext(exrPath)
	return strings.TrimSuffix(exrPath, ext) + "_preview.png"
}

// EnsureEXRPreviewPNG 通过本机 ffmpeg 将线性/HDR OpenEXR 转换为 sRGB PNG 预览图（保留原始 .exr 不变，已存在时直接复用缓存）
func EnsureEXRPreviewPNG(exrPath string) (string, error) {
	previewPath := EXRPreviewPath(exrPath)
	if fi, err := os.Stat(previewPath); err == nil && fi.Size() > 0 {
		return previewPath, nil
	}

	ffmpegBin, err := exec.LookPath("ffmpeg")
	if err != nil {
		return "", fmt.Errorf("未检测到 ffmpeg，无法将 OpenEXR (.exr) 转换为网页预览 PNG: %w", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	tmpPath := previewPath + ".tmp.png"
	_ = os.Remove(tmpPath)

	cmd := exec.CommandContext(
		ctx,
		ffmpegBin,
		"-y",
		"-hide_banner",
		"-loglevel", "error",
		"-apply_trc", "iec61966_2_1",
		"-i", exrPath,
		"-pix_fmt", "rgb24",
		"-f", "image2",
		tmpPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("ffmpeg 转换 EXR 失败: %v (%s)", err, strings.TrimSpace(string(out)))
	}

	if fi, err := os.Stat(tmpPath); err != nil || fi.Size() == 0 {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("ffmpeg 生成 EXR 预览图为空")
	}

	if err := os.Rename(tmpPath, previewPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("保存 EXR 预览图失败: %w", err)
	}

	return previewPath, nil
}

// GetEXRDimensions 生成（或复用）EXR 配套 PNG 后读取其真实像素宽高
func GetEXRDimensions(exrPath string) (int, int) {
	previewPath, err := EnsureEXRPreviewPNG(exrPath)
	if err != nil {
		return 0, 0
	}
	f, err := os.Open(previewPath)
	if err != nil {
		return 0, 0
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return 0, 0
	}
	return cfg.Width, cfg.Height
}
