package handlers

import (
	"encoding/json"
	"net/http"
	"strings"

	"smart-alliance/internal/auth"
	"smart-alliance/internal/database"
	"smart-alliance/internal/models"

	"github.com/google/uuid"
)

// ── 认证逻辑（保留桌面端重启即锁的单用户心理锁设计） ──

func (h *RouterHandler) handleRegister(w http.ResponseWriter, r *http.Request) {
	var count int
	_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM users").Scan(&count)
	if count > 0 {
		jsonErr(w, "系统已注册主账号，单用户模式禁止新注册", http.StatusForbidden)
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "参数格式错误", 400)
		return
	}
	if strings.TrimSpace(req.Username) == "" || len(req.Password) < 6 {
		jsonErr(w, "密码不能少于6位", 400)
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		jsonErr(w, "密码加密失败", 500)
		return
	}

	id := uuid.New().String()
	_, err = database.ExecWrite(database.GlobalDB, "INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)", id, req.Username, hash)
	if err != nil {
		jsonErr(w, "创建用户失败", 500)
		return
	}

	token, _ := auth.GenerateToken(id)
	jsonOK(w, map[string]any{"token": token, "user": map[string]string{"id": id, "username": req.Username}})
}

func (h *RouterHandler) handleLogin(w http.ResponseWriter, r *http.Request) {
	var count int
	_ = database.GlobalDB.QueryRow("SELECT COUNT(*) FROM users").Scan(&count)
	if count == 0 {
		jsonErr(w, "系统尚未注册，请先注册主账号", http.StatusNotFound)
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, "参数错误", 400)
		return
	}

	var u models.User
	err := database.GlobalDB.QueryRow("SELECT id, username, password_hash FROM users WHERE username = ?", req.Username).
		Scan(&u.ID, &u.Username, &u.PasswordHash)
	if err != nil || !auth.CheckPassword(u.PasswordHash, req.Password) {
		jsonErr(w, "用户名或密码错误", http.StatusUnauthorized)
		return
	}

	token, _ := auth.GenerateToken(u.ID)
	jsonOK(w, map[string]any{"token": token, "user": map[string]string{"id": u.ID, "username": u.Username}})
}
