package main

import (
	"log"
	"net"
	"net/http"

	"story-canvas/internal/ai"
	"story-canvas/internal/auth"
	"story-canvas/internal/database"
	"story-canvas/internal/handlers"
	"story-canvas/internal/storage"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

func main() {
	// 1. 初始化 SQLite 存储与系统配置
	if err := database.InitDatabase("data"); err != nil {
		log.Fatalf("[DB] 数据库初始化失败: %v", err)
	}
	ai.LoadSystemSettings(database.GlobalDB)

	// 2. 初始化本地独立资产分发器（彻底告别 Base64）
	storageMgr := storage.NewStorageManager("data")

	// 3. 构建 API 路由与鉴权拦截器
	router := handlers.NewRouterHandler(storageMgr)
	handler := auth.AuthMiddleware(router)

	// 4. 后台监听本地 127.0.0.1:8088（作为开发模式与外部调试备用通道）
	go func() {
		ln, err := net.Listen("tcp", "127.0.0.1:8088")
		if err != nil {
			log.Printf("[API] 8088 端口已被占用或无法监听: %v", err)
			return
		}
		log.Println("[API] 本地网络服务备用端口已就绪: http://127.0.0.1:8088")
		if err := http.Serve(ln, handler); err != nil && err != http.ErrServerClosed {
			log.Printf("[API] HTTP 服务退出: %v", err)
		}
	}()

	// 5. 启动 Wails 桌面窗口（核心加速：AssetServer.Handler 进程内零网络直通）
	app := NewApp()
	err := wails.Run(&options.App{
		Title:      "Story Canvas — 故事创作白板",
		Width:      1600,
		Height:     960,
		Fullscreen: false,
		AssetServer: &assetserver.Options{
			Assets:  embeddedFrontend,
			Handler: handler, // 进程内调用，无 Loopback TCP 与 CORS 开销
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
