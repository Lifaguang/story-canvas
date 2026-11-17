package storage

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func makeTestPNG(w, h int, alpha uint8) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: 120, G: 180, B: 220, A: alpha})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func TestSaveBase64MediaAndDelete(t *testing.T) {
	dir := t.TempDir()
	mgr := NewStorageManager(dir)

	pngBytes := makeTestPNG(800, 600, 255)
	b64 := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBytes)

	asset, err := mgr.SaveBase64Media("proj-1", b64, "scene.png")
	if err != nil {
		t.Fatalf("SaveBase64Media failed: %v", err)
	}
	if asset.Width != 800 || asset.Height != 600 {
		t.Fatalf("unexpected dimensions: got %dx%d, want 800x600", asset.Width, asset.Height)
	}
	if !strings.HasPrefix(asset.URL, "/api/projects/proj-1/assets/") {
		t.Fatalf("unexpected asset URL: %s", asset.URL)
	}

	absPath := mgr.GetAssetAbsolutePath("proj-1", asset.ID)
	if _, err := os.Stat(absPath); err != nil {
		t.Fatalf("expected original asset on disk: %v", err)
	}

	ext := filepath.Ext(absPath)
	thumbPath := strings.TrimSuffix(absPath, ext) + "_thumb.jpg"
	if _, err := os.Stat(thumbPath); err != nil {
		t.Fatalf("expected 512px JPEG thumbnail for opaque PNG: %v", err)
	}

	mgr.DeleteAssetFile("proj-1", asset.ID)
	if _, err := os.Stat(absPath); !os.IsNotExist(err) {
		t.Fatalf("expected asset file deleted, err=%v", err)
	}
	if _, err := os.Stat(thumbPath); !os.IsNotExist(err) {
		t.Fatalf("expected thumbnail file deleted, err=%v", err)
	}
}

func TestThumbnailPreservesAlphaAsPNG(t *testing.T) {
	dir := t.TempDir()
	mgr := NewStorageManager(dir)

	pngBytes := makeTestPNG(700, 700, 128)
	b64 := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBytes)

	asset, err := mgr.SaveBase64Media("proj-alpha", b64, "sticker.png")
	if err != nil {
		t.Fatalf("SaveBase64Media failed: %v", err)
	}

	absPath := mgr.GetAssetAbsolutePath("proj-alpha", asset.ID)
	thumbPath := strings.TrimSuffix(absPath, filepath.Ext(absPath)) + "_thumb.png"
	if _, err := os.Stat(thumbPath); err != nil {
		t.Fatalf("expected PNG thumbnail for transparent image: %v", err)
	}
}
