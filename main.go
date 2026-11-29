package main

import (
	"log"
	"net"
	"net/http"
	"os"

	"smart-alliance/internal/ai"
	"smart-alliance/internal/auth"
	"smart-alliance/internal/database"
	"smart-alliance/internal/handlers"
	"smart-alliance/internal/paths"
	"smart-alliance/internal/storage"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

func main() {
	// 禁用 GStreamer 的 nvcodec CUDA 硬解插件，防止 WebKitWebProcess 为画布 <video> 创建独立 CUDA 上下文抢占数 GB 显卡显存（保留全部 VRAM 给 ComfyUI）
	if os.Getenv("GST_PLUGIN_FEATURE_RANK") == "" {
		_ = os.Setenv(
			"GST_PLUGIN_FEATURE_RANK",
			"nvh264dec:NONE,nvh264sldec:NONE,nvautogpuh264dec:NONE,nvh265dec:NONE,nvh265sldec:NONE,nvautogpuh265dec:NONE,nvav1dec:NONE,nvvp9dec:NONE,nvvp8dec:NONE",
		)
	}

	dataDir := paths.DataDir()

	// 1. 初始化 SQLite 存储与系统配置
	if err := database.InitDatabase(dataDir); err != nil {
		log.Fatalf("[DB] 数据库初始化失败: %v", err)
	}
	ai.LoadSystemSettings(database.GlobalDB)

	// 2. 初始化本地独立资产分发器（彻底告别 Base64）
	storageMgr := storage.NewStorageManager(dataDir)

	// 3. 构建 API 路由与鉴权拦截器
	app := NewApp(dataDir)
	router := handlers.NewRouterHandler(storageMgr)
	router.SetNativeSaveImageFunc(app.SaveImageToFile)
	handler := corsMiddleware(auth.AuthMiddleware(router))

	// 4. 同步尝试完成 127.0.0.1:8088 监听，确保窗口打开前网络服务 100% 准备就绪
	ln, err := net.Listen("tcp", "127.0.0.1:8088")
	if err != nil {
		log.Printf("[API] 127.0.0.1:8088 端口已被监听（已有实例运行中）: %v", err)
	} else {
		log.Println("[API] 本地网络服务已成功监听 http://127.0.0.1:8088")
		go func() {
			if err := http.Serve(ln, handler); err != nil && err != http.ErrServerClosed {
				log.Printf("[API] HTTP 服务退出: %v", err)
			}
		}()
	}

	// 5. 启动 Wails 桌面窗口
	err = wails.Run(&options.App{
		Title:            "Smart Alliance — 故事创作白板",
		Width:            1600,
		Height:           960,
		MinWidth:         680,
		MinHeight:        500,
		Fullscreen:       false,
		Frameless:        true,
		BackgroundColour: options.NewRGB(16, 16, 18),
		AssetServer: &assetserver.Options{
			Assets:  embeddedFrontend,
			Handler: handler,
		},
		Windows: &windows.Options{
			WebviewIsTransparent:             false,
			WindowIsTranslucent:              false,
			DisableFramelessWindowDecorations: false,
		},
		OnStartup:  app.startup,
		OnShutdown: app.shutdown,
		Bind: []interface{}{
			app,
		},
	})

	if err != nil {
		log.Fatal(err)
	}
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Project-ID, X-Local-Agent, X-Highlight-Node, Range")
		w.Header().Set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, Content-Length")

		// 适配 WebKit / Chromium 对访问环回地址 127.0.0.1 发送的 Private Network 预检
		if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
			w.Header().Set("Access-Control-Allow-Private-Network", "true")
		}

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}

		next.ServeHTTP(w, r)
	})
}
