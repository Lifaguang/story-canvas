package storage

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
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

func TestEXRPreviewThumbnailServeAndDelete(t *testing.T) {
	ffmpegBin, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg not installed, skipping EXR conversion test")
	}

	tmpSrc := t.TempDir()
	srcExr := filepath.Join(tmpSrc, "sample.exr")
	if out, err := exec.Command(ffmpegBin, "-y", "-f", "lavfi", "-i", "testsrc=size=640x480:rate=1", "-frames:v", "1", srcExr).CombinedOutput(); err != nil {
		t.Fatalf("failed to generate test EXR: %v (%s)", err, string(out))
	}
	exrBytes, err := os.ReadFile(srcExr)
	if err != nil {
		t.Fatalf("read sample.exr failed: %v", err)
	}

	mgr := NewStorageManager(t.TempDir())
	asset, err := mgr.SaveUploadedFile("proj-exr", "hdr_out.exr", bytes.NewReader(exrBytes))
	if err != nil {
		t.Fatalf("SaveUploadedFile EXR failed: %v", err)
	}
	if asset.Width != 640 || asset.Height != 480 {
		t.Fatalf("expected EXR dimensions 640x480, got %dx%d", asset.Width, asset.Height)
	}

	absPath := mgr.GetAssetAbsolutePath("proj-exr", asset.ID)
	previewPath := EXRPreviewPath(absPath)
	thumbPath := strings.TrimSuffix(absPath, ".exr") + "_thumb.jpg"
	for _, p := range []string{absPath, previewPath, thumbPath} {
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("expected file %s to exist: %v", p, err)
		}
	}

	// 1. 默认分发返回 PNG 预览
	recPreview := httptest.NewRecorder()
	reqPreview := httptest.NewRequest(http.MethodGet, asset.URL, nil)
	mgr.ServeAsset(recPreview, reqPreview, "proj-exr", asset.ID)
	if recPreview.Code != 200 || !bytes.HasPrefix(recPreview.Body.Bytes(), []byte{0x89, 'P', 'N', 'G'}) {
		t.Fatalf("expected PNG preview bytes for default EXR asset request, code=%d", recPreview.Code)
	}

	// 2. ?type=thumb 返回缩略图
	recThumb := httptest.NewRecorder()
	reqThumb := httptest.NewRequest(http.MethodGet, asset.URL+"?type=thumb", nil)
	mgr.ServeAsset(recThumb, reqThumb, "proj-exr", asset.ID)
	if recThumb.Code != 200 || recThumb.Body.Len() == 0 {
		t.Fatalf("expected thumbnail response for EXR, code=%d", recThumb.Code)
	}

	// 3. ?raw=1 返回原始 .exr HDR 字节流
	recRaw := httptest.NewRecorder()
	reqRaw := httptest.NewRequest(http.MethodGet, asset.URL+"?raw=1", nil)
	mgr.ServeAsset(recRaw, reqRaw, "proj-exr", asset.ID)
	if recRaw.Code != 200 || !bytes.Equal(recRaw.Body.Bytes(), exrBytes) {
		t.Fatalf("expected raw EXR bytes when raw=1, code=%d len=%d", recRaw.Code, recRaw.Body.Len())
	}

	// 4. DeleteAssetFile 连带清理 .exr、_preview.png 与 _thumb.jpg
	mgr.DeleteAssetFile("proj-exr", asset.ID)
	for _, p := range []string{absPath, previewPath, thumbPath} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("expected %s deleted, err=%v", p, err)
		}
	}
}
