package storage

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var videoPreviewLocks sync.Map

func getVideoPreviewLock(key string) *sync.Mutex {
	mu, _ := videoPreviewLocks.LoadOrStore(key, &sync.Mutex{})
	return mu.(*sync.Mutex)
}

// WebPlayableVideoPath 返回与原视频同目录配套的网页流兼容重封装路径（保留原视频文件不变）
func WebPlayableVideoPath(videoPath string) string {
	ext := filepath.Ext(videoPath)
	return strings.TrimSuffix(videoPath, ext) + "_preview.mp4"
}

func supportsFastMP4Remux(videoPath string) bool {
	switch strings.ToLower(filepath.Ext(videoPath)) {
	case ".mp4", ".mov", ".m4v":
		return true
	default:
		return false
	}
}

// EnsureWebPlayableVideo 通过本机 ffmpeg 无损复制视频流（-c:v copy）、将可能含负 PTS / 非标准采样率的音轨校准为 48kHz AAC，
// 并启用 +faststart 移前置 moov 原子，彻底消除 Linux WebKitGTK / GStreamer 首播卡死与二次重播截断。
func EnsureWebPlayableVideo(videoPath string) (string, error) {
	if !supportsFastMP4Remux(videoPath) {
		return videoPath, nil
	}

	previewPath := WebPlayableVideoPath(videoPath)
	if fi, err := os.Stat(previewPath); err == nil && fi.Size() > 0 {
		return previewPath, nil
	}

	mu := getVideoPreviewLock(previewPath)
	mu.Lock()
	defer mu.Unlock()

	if fi, err := os.Stat(previewPath); err == nil && fi.Size() > 0 {
		return previewPath, nil
	}

	ffmpegBin, err := exec.LookPath("ffmpeg")
	if err != nil {
		return "", fmt.Errorf("未检测到 ffmpeg: %w", err)
	}

	tmpPath := fmt.Sprintf("%s.%d_%d.tmp.mp4", previewPath, os.Getpid(), time.Now().UnixNano())
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	cmd := exec.CommandContext(
		ctx,
		ffmpegBin,
		"-y",
		"-hide_banner",
		"-loglevel", "error",
		"-i", videoPath,
		"-c:v", "copy",
		"-af", "aresample=async=1:first_pts=0",
		"-c:a", "aac",
		"-ar", "48000",
		"-movflags", "+faststart",
		tmpPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("ffmpeg 重封装视频失败: %v (%s)", err, strings.TrimSpace(string(out)))
	}

	if fi, err := os.Stat(tmpPath); err != nil || fi.Size() == 0 {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("ffmpeg 重封装输出为空")
	}

	if err := os.Rename(tmpPath, previewPath); err != nil {
		_ = os.Remove(tmpPath)
		if fi, errStat := os.Stat(previewPath); errStat == nil && fi.Size() > 0 {
			return previewPath, nil
		}
		return "", fmt.Errorf("保存视频预览副本失败: %w", err)
	}

	return previewPath, nil
}
