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
)

func initPaths() {
	resolveOnce.Do(func() {
		rootDir = detectProjectRoot()
		dataDir = filepath.Join(rootDir, "data")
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

	for _, dir := range candidates {
		if dir == "" {
			continue
		}
		if exists(filepath.Join(dir, "data", "story-canvas.db")) ||
			exists(filepath.Join(dir, "go.mod")) {
			return dir
		}
	}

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
