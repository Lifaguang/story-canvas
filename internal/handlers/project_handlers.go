package handlers

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"smart-alliance/internal/database"
	"smart-alliance/internal/models"

	"github.com/google/uuid"
)

// ── 项目管理 ──

func populateProjectNodeStats(p *models.Project) {
	if p == nil || p.ID == "" {
		return
	}
	projectDB, err := database.ProjectManager.GetProjectDB(p.ID)
	if err != nil || projectDB == nil {
		return
	}
	rows, err := projectDB.Query("SELECT type, COUNT(*) FROM canvas_nodes GROUP BY type")
	if err != nil {
		return
	}
	defer rows.Close()

	for rows.Next() {
		var nodeType string
		var cnt int
		if err := rows.Scan(&nodeType, &cnt); err == nil {
			switch nodeType {
			case "document":
				p.DocCount += cnt
			case "image", "ai_image":
				p.ImageCount += cnt
			case "chat":
				p.ChatCount += cnt
			}
		}
	}
	p.NodeCount = p.DocCount + p.ImageCount + p.ChatCount
}

func (h *RouterHandler) handleListProjects(w http.ResponseWriter, r *http.Request) {
	rows, err := database.GlobalDB.Query("SELECT id, name, x, y, created_at FROM projects ORDER BY created_at DESC")
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	defer rows.Close()

	list := make([]models.Project, 0)
	for rows.Next() {
		var p models.Project
		if err := rows.Scan(&p.ID, &p.Name, &p.X, &p.Y, &p.CreatedAt); err == nil {
			list = append(list, p)
		}
	}

	// 如果是新安装无任何项目，自动初始化一个默认故事项目
	if len(list) == 0 {
		defaultID := uuid.New().String()
		defaultName := "我的创作项目"
		_, err := database.GlobalDB.Exec("INSERT INTO projects (id, name, x, y) VALUES (?, ?, ?, ?)", defaultID, defaultName, 100, 100)
		if err == nil {
			database.EnsureProjectExists(defaultID)
			list = append(list, models.Project{
				ID:        defaultID,
				Name:      defaultName,
				X:         100,
				Y:         100,
				CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
			})
		}
	}

	for i := range list {
		populateProjectNodeStats(&list[i])
	}

	jsonOK(w, list)
}

func (h *RouterHandler) handleCreateProject(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string  `json:"name"`
		X    float64 `json:"x"`
		Y    float64 `json:"y"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if strings.TrimSpace(req.Name) == "" {
		req.Name = "新项目"
	}
	p := models.Project{
		ID:        uuid.New().String(),
		Name:      req.Name,
		X:         req.X,
		Y:         req.Y,
		CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
	}

	_, err := database.ExecWrite(database.GlobalDB, "INSERT INTO projects (id, name, x, y) VALUES (?, ?, ?, ?)", p.ID, p.Name, p.X, p.Y)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}

	// 提前初始化该项目的独立数据库
	_, _ = database.ProjectManager.GetProjectDB(p.ID)
	jsonOK(w, p)
}

func (h *RouterHandler) handleUpdateProject(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		Name string  `json:"name"`
		X    float64 `json:"x"`
		Y    float64 `json:"y"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, err.Error(), 400)
		return
	}
	_, err := database.ExecWrite(database.GlobalDB, "UPDATE projects SET name=?, x=?, y=? WHERE id=?", req.Name, req.X, req.Y, id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	jsonOK(w, map[string]string{"status": "ok"})
}

func (h *RouterHandler) handleDeleteProject(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	_, err := database.ExecWrite(database.GlobalDB, "DELETE FROM projects WHERE id=?", id)
	if err != nil {
		jsonErr(w, err.Error(), 500)
		return
	}
	// 关闭项目库句柄并清理磁盘上的项目 .db 与 assets/ 资产目录，防止产生孤儿文件
	_ = database.ProjectManager.DeleteProjectFiles(id)
	jsonOK(w, map[string]string{"status": "ok"})
}
