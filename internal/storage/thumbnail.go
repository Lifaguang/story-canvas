package storage

import (
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"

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

// GenerateThumbnail 为指定图片生成轻量级缩略图
// 如果原图长宽均不超过 maxDim，则直接复用原图
// 若包含透明通道则编码为 PNG，无透明通道则以高质量 JPEG 编码（极小显存与传输体积）
func GenerateThumbnail(srcPath string, maxDim int) (string, error) {
	file, err := os.Open(srcPath)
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

	ext := filepath.Ext(srcPath)
	base := strings.TrimSuffix(srcPath, ext)

	// 原图本身尺寸已经很小，直接拷贝原图为缩略图
	if w <= maxDim && h <= maxDim {
		thumbPath := base + "_thumb" + ext
		if _, err := os.Stat(thumbPath); err == nil {
			return thumbPath, nil
		}
		if err := copyFile(srcPath, thumbPath); err == nil {
			return thumbPath, nil
		}
		return srcPath, nil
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

	// 写入临时文件后重命名，防止并发写竞争产生半截文件
	tmpPath := thumbPath + ".tmp"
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
		os.Remove(tmpPath)
		return "", fmt.Errorf("编码缩略图失败: %w", err)
	}

	if err := os.Rename(tmpPath, thumbPath); err != nil {
		// 如果重命名失败尝试直接返回
		return tmpPath, nil
	}

	return thumbPath, nil
}

func copyFile(src, dst string) error {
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
