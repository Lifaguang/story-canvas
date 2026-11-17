package paths

import (
	"os"
	"path/filepath"
	"sync"
)

var (
	resolveOnce sync.Once
	rootDir     string
	dataDir     string
	imgCfgPath  string
)

func initPaths() {
	resolveOnce.Do(func() {
		rootDir = detectProjectRoot()

		if envData := firstNonEmpty(os.Getenv("SC_DATA_DIR"), os.Getenv("STORY_CANVAS_DATA_DIR")); envData != "" {
			dataDir = envData
		} else {
			dataDir = filepath.Join(rootDir, "data")
		}

		if envCfg := firstNonEmpty(os.Getenv("SC_IMAGE_CONFIG"), os.Getenv("STORY_CANVAS_IMAGE_CONFIG")); envCfg != "" {
			imgCfgPath = envCfg
		} else {
			imgCfgPath = filepath.Join(rootDir, "services", "image_gen", "config.json")
		}
	})
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

func detectProjectRoot() string {
	var candidates []string
	if cwd, err := os.Getwd(); err == nil {
		candidates = append(candidates, cwd, filepath.Dir(cwd), filepath.Dir(filepath.Dir(cwd)))
	}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		candidates = append(candidates, exeDir, filepath.Dir(exeDir), filepath.Dir(filepath.Dir(exeDir)))
	}

	// 1. 优先寻找已包含真实数据或工程根标志的目录
	for _, dir := range candidates {
		if dir == "" {
			continue
		}
		if exists(filepath.Join(dir, "data", "story-canvas.db")) ||
			exists(filepath.Join(dir, "services", "image_gen", "server.py")) ||
			exists(filepath.Join(dir, "go.mod")) {
			return dir
		}
	}

	// 2. 回退到可执行文件所在目录（独立分发二进制）
	if exe, err := os.Executable(); err == nil {
		return filepath.Dir(exe)
	}
	if cwd, err := os.Getwd(); err == nil {
		return cwd
	}
	return "."
}

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// RootDir 返回探测到的应用基准根目录
func RootDir() string {
	initPaths()
	return rootDir
}

// DataDir 返回 SQLite 与项目资产根目录
func DataDir() string {
	if envData := firstNonEmpty(os.Getenv("SC_DATA_DIR"), os.Getenv("STORY_CANVAS_DATA_DIR")); envData != "" {
		return envData
	}
	initPaths()
	return dataDir
}

// ImageGenConfigPath 返回本地生图微服务的 config.json 路径
func ImageGenConfigPath() string {
	if envCfg := firstNonEmpty(os.Getenv("SC_IMAGE_CONFIG"), os.Getenv("STORY_CANVAS_IMAGE_CONFIG")); envCfg != "" {
		return envCfg
	}
	initPaths()
	return imgCfgPath
}
