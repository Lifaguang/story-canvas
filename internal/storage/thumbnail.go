package storage

import (
	"context"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	// DefaultThumbnailMaxDim 默认缩略图长边最大像素
	DefaultThumbnailMaxDim = 512
)

// hasTransparency 检查图片是否含有透明通道
func hasTransparency(img image.Image) bool {
	bounds := img.Bounds()
	// 如果是单色或者全不透明模式直接跳过
	switch img.(type) {
	case *image.Gray, *image.Gray16, *image.YCbCr:
		return false
	}

	// 快速步进采样（每隔 8 像素抽样一次），大幅减少遍历开销
	stepX := (bounds.Dx() / 32)
	if stepX < 1 {
		stepX = 1
	}
	stepY := (bounds.Dy() / 32)
	if stepY < 1 {
		stepY = 1
	}

	for y := bounds.Min.Y; y < bounds.Max.Y; y += stepY {
		for x := bounds.Min.X; x < bounds.Max.X; x += stepX {
			_, _, _, a := img.At(x, y).RGBA()
			if a < 0xffff {
				return true
			}
		}
	}
	return false
}

func generateVideoThumbnail(srcPath string, thumbPath string, maxDim int) (string, error) {
	ffmpegPath, err := exec.LookPath("ffmpeg")
	if err != nil {
		return "", fmt.Errorf("未检测到 ffmpeg: %w", err)
	}
	if maxDim <= 0 {
		maxDim = DefaultThumbnailMaxDim
	}

	tmpPath := fmt.Sprintf("%s.%d_%d.tmp.jpg", thumbPath, os.Getpid(), time.Now().UnixNano())
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()

	scaleFilter := fmt.Sprintf("scale='if(gte(iw,ih),min(%d,iw),-2)':'if(gt(ih,iw),min(%d,ih),-2)'", maxDim, maxDim)
	cmd := exec.CommandContext(
		ctx,
		ffmpegPath,
		"-y",
		"-loglevel", "error",
		"-i", srcPath,
		"-frames:v", "1",
		"-vf", scaleFilter,
		"-q:v", "3",
		tmpPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("ffmpeg 提取视频首帧失败: %w (%s)", err, strings.TrimSpace(string(out)))
	}

	if fi, err := os.Stat(tmpPath); err != nil || fi.Size() == 0 {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("视频缩略图输出为空")
	}

	if err := os.Rename(tmpPath, thumbPath); err != nil {
		_ = os.Remove(tmpPath)
		if fi, errStat := os.Stat(thumbPath); errStat == nil && fi.Size() > 0 {
			return thumbPath, nil
		}
		return "", fmt.Errorf("重命名视频缩略图失败: %w", err)
	}

	return thumbPath, nil
}

// GenerateThumbnail 为指定图片或视频生成轻量级缩略图
// 如果原图长宽均不超过 maxDim，则直接复用原图
// 若包含透明通道则编码为 PNG，无透明通道或视频首帧则以高质量 JPEG 编码（极小显存与传输体积）
func GenerateThumbnail(srcPath string, maxDim int) (string, error) {
	ext := filepath.Ext(srcPath)
	base := strings.TrimSuffix(srcPath, ext)

	// 1. 优先探测已有且非空的缩略图，避免重复生成开销
	candidates := []string{
		base + "_thumb.jpg",
		base + "_thumb.png",
		base + "_thumb" + ext,
	}
	for _, cand := range candidates {
		if fi, err := os.Stat(cand); err == nil && fi.Size() > 0 {
			return cand, nil
		}
	}

	if IsVideoExtension(srcPath) {
		return generateVideoThumbnail(srcPath, base+"_thumb.jpg", maxDim)
	}

	decodePath := srcPath
	decodeExt := ext
	if IsEXRExtension(srcPath) {
		previewPath, err := EnsureEXRPreviewPNG(srcPath)
		if err != nil {
			return "", err
		}
		decodePath = previewPath
		decodeExt = ".png"
	}

	file, err := os.Open(decodePath)
	if err != nil {
		return "", fmt.Errorf("无法打开原图: %w", err)
	}
	defer file.Close()

	srcImg, _, err := image.Decode(file)
	if err != nil {
		return "", fmt.Errorf("解码图片失败: %w", err)
	}

	bounds := srcImg.Bounds()
	w, h := bounds.Dx(), bounds.Dy()

	// 原图本身尺寸已经很小，直接拷贝原图为缩略图
	if w <= maxDim && h <= maxDim {
		thumbPath := base + "_thumb" + decodeExt
		if fi, err := os.Stat(thumbPath); err == nil && fi.Size() > 0 {
			return thumbPath, nil
		}
		if err := copyFile(decodePath, thumbPath); err == nil {
			return thumbPath, nil
		}
		return decodePath, nil
	}

	// 计算缩放后尺寸，保持原始比例
	var newW, newH int
	if w >= h {
		newW = maxDim
		newH = h * maxDim / w
	} else {
		newH = maxDim
		newW = w * maxDim / h
	}
	if newW < 1 {
		newW = 1
	}
	if newH < 1 {
		newH = 1
	}

	// 检查是否包含透明通道
	isTransparent := hasTransparency(srcImg)
	var thumbPath string
	var targetImg image.Image

	if isTransparent {
		thumbPath = base + "_thumb.png"
		dstImg := image.NewNRGBA(image.Rect(0, 0, newW, newH))
		// ApproxBiLinear 极速缩放
		draw.ApproxBiLinear.Scale(dstImg, dstImg.Bounds(), srcImg, bounds, draw.Over, nil)
		targetImg = dstImg
	} else {
		thumbPath = base + "_thumb.jpg"
		dstImg := image.NewRGBA(image.Rect(0, 0, newW, newH))
		draw.ApproxBiLinear.Scale(dstImg, dstImg.Bounds(), srcImg, bounds, draw.Over, nil)
		targetImg = dstImg
	}

	// 写入独立唯一的临时文件后原子重命名，防止高并发写竞争踩踏文件
	tmpPath := fmt.Sprintf("%s.%d_%d.tmp", thumbPath, os.Getpid(), time.Now().UnixNano())
	out, err := os.Create(tmpPath)
	if err != nil {
		return "", fmt.Errorf("创建缩略图文件失败: %w", err)
	}

	if isTransparent {
		err = png.Encode(out, targetImg)
	} else {
		err = jpeg.Encode(out, targetImg, &jpeg.Options{Quality: 82})
	}
	out.Close()

	if err != nil {
		_ = os.Remove(tmpPath)
		return "", fmt.Errorf("编码缩略图失败: %w", err)
	}

	if err := os.Rename(tmpPath, thumbPath); err != nil {
		_ = os.Remove(tmpPath)
		// 如果并发场景下另一协程已原子写入完成，直接复用
		if fi, errStat := os.Stat(thumbPath); errStat == nil && fi.Size() > 0 {
			return thumbPath, nil
		}
		return "", fmt.Errorf("重命名缩略图失败: %w", err)
	}

	return thumbPath, nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	tmpDst := fmt.Sprintf("%s.%d_%d.tmp", dst, os.Getpid(), time.Now().UnixNano())
	out, err := os.Create(tmpDst)
	if err != nil {
		return err
	}

	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		_ = os.Remove(tmpDst)
		return err
	}
	out.Close()

	if err := os.Rename(tmpDst, dst); err != nil {
		_ = os.Remove(tmpDst)
		if fi, errStat := os.Stat(dst); errStat == nil && fi.Size() > 0 {
			return nil
		}
		return err
	}
	return nil
}
