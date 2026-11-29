package database

import (
	"database/sql"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"smart-alliance/internal/models"

	_ "modernc.org/sqlite"
)

var (
	GlobalDB  *sql.DB
	dbWriteMu sync.Mutex
)

// ProjectDBManager 管理各项目的物理隔离 SQLite 数据库实例
type ProjectDBManager struct {
	mu      sync.RWMutex
	baseDir string
	dbs     map[string]*sql.DB
}

var ProjectManager *ProjectDBManager

func InitDatabase(baseDir string) error {
	if err := os.MkdirAll(baseDir, 0755); err != nil {
		return err
	}

	globalPath := filepath.Join(baseDir, "story-canvas.db")
	var err error
	GlobalDB, err = sql.Open("sqlite", globalPath)
	if err != nil {
		return fmt.Errorf("打开全局数据库失败: %w", err)
	}

	GlobalDB.SetMaxOpenConns(1)
	GlobalDB.SetMaxIdleConns(1)
	GlobalDB.SetConnMaxLifetime(0)

	mustExec(GlobalDB, `PRAGMA busy_timeout = 10000`)
	mustExec(GlobalDB, `PRAGMA journal_mode = WAL`)
	mustExec(GlobalDB, `PRAGMA synchronous = NORMAL`)
	mustExec(GlobalDB, `PRAGMA foreign_keys = ON`)

	createGlobalTables()
	ensureDefaultProvider()

	ProjectManager = &ProjectDBManager{
		baseDir: baseDir,
		dbs:     make(map[string]*sql.DB),
	}
	return nil
}

func mustExec(d *sql.DB, q string, args ...any) {
	if _, err := d.Exec(q, args...); err != nil {
		log.Fatalf("执行 SQL 失败: %q -> %v", q, err)
	}
}

func createGlobalTables() {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			username TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS projects (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL DEFAULT '',
			x REAL DEFAULT 200,
			y REAL DEFAULT 150,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS api_providers (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			type TEXT DEFAULT 'local',
			base_url TEXT NOT NULL,
			api_key TEXT DEFAULT '',
			model TEXT DEFAULT '',
			is_default INTEGER DEFAULT 0,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS system_settings (
			key TEXT PRIMARY KEY,
			value TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS comfy_workflows (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			category TEXT DEFAULT 't2i',
			description TEXT DEFAULT '',
			workflow_json TEXT NOT NULL,
			mapping_json TEXT NOT NULL DEFAULT '{}',
			is_default INTEGER DEFAULT 0,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
	}
	for _, s := range stmts {
		mustExec(GlobalDB, s)
	}
	_, _ = GlobalDB.Exec(`INSERT OR IGNORE INTO system_settings (key, value) VALUES ('max_upstream_nodes', '30')`)
	_, _ = GlobalDB.Exec(`INSERT OR IGNORE INTO system_settings (key, value) VALUES ('comfy_base_url', 'http://127.0.0.1:8188')`)
}

func ensureDefaultProvider() {
	var count int
	_ = GlobalDB.QueryRow("SELECT COUNT(*) FROM api_providers").Scan(&count)
	if count == 0 {
		_, _ = GlobalDB.Exec(`INSERT INTO api_providers (id,name,type,base_url,model,is_default)
			VALUES ('local-llama','本地 llama.cpp / LM Studio','local','http://localhost:8080/v1','',1)`)
	}
}

var projectTableDDL = []string{
	`CREATE TABLE IF NOT EXISTS canvas_nodes (
		id TEXT PRIMARY KEY,
		type TEXT NOT NULL,
		x REAL DEFAULT 0,
		y REAL DEFAULT 0,
		width REAL DEFAULT 250,
		height REAL DEFAULT 100,
		title TEXT DEFAULT '',
		data TEXT DEFAULT '{}',
		collapsed INTEGER DEFAULT 0,
		group_id TEXT DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
	`CREATE TABLE IF NOT EXISTS canvas_edges (
		id TEXT PRIMARY KEY,
		source TEXT NOT NULL,
		target TEXT NOT NULL,
		type TEXT DEFAULT 'inherit',
		note TEXT DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
	`CREATE TABLE IF NOT EXISTS docs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		node_id TEXT NOT NULL UNIQUE,
		title TEXT DEFAULT '',
		content TEXT DEFAULT '',
		html TEXT DEFAULT '',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
		updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
	`CREATE TABLE IF NOT EXISTS conversations (
		id TEXT PRIMARY KEY,
		node_id TEXT NOT NULL UNIQUE,
		title TEXT DEFAULT '',
		provider_id TEXT DEFAULT '',
		system_prompt TEXT DEFAULT '',
		messages TEXT DEFAULT '[]',
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	)`,
}

func (m *ProjectDBManager) GetProjectDB(projectID string) (*sql.DB, error) {
	m.mu.RLock()
	if d, ok := m.dbs[projectID]; ok {
		m.mu.RUnlock()
		return d, nil
	}
	m.mu.RUnlock()

	m.mu.Lock()
	defer m.mu.Unlock()

	if d, ok := m.dbs[projectID]; ok {
		return d, nil
	}

	dbPath := filepath.Join(m.baseDir, "projects", projectID+".db")
	if err := os.MkdirAll(filepath.Dir(dbPath), 0755); err != nil {
		return nil, fmt.Errorf("创建项目目录失败: %w", err)
	}

	d, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("打开项目数据库失败: %w", err)
	}
	d.SetMaxOpenConns(1)
	d.SetMaxIdleConns(1)
	d.SetConnMaxLifetime(0)

	mustExec(d, `PRAGMA busy_timeout = 10000`)
	mustExec(d, `PRAGMA journal_mode = WAL`)
	mustExec(d, `PRAGMA synchronous = NORMAL`)
	mustExec(d, `PRAGMA foreign_keys = ON`)

	for _, q := range projectTableDDL {
		if _, err := d.Exec(q); err != nil {
			d.Close()
			return nil, fmt.Errorf("项目表建表失败: %w", err)
		}
	}

	m.dbs[projectID] = d
	return d, nil
}

func (m *ProjectDBManager) CloseProjectDB(projectID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if d, ok := m.dbs[projectID]; ok {
		_ = d.Close()
		delete(m.dbs, projectID)
	}
}

// DeleteProjectFiles 关闭项目数据库连接并彻底清理磁盘上的项目库文件与资产目录
func (m *ProjectDBManager) DeleteProjectFiles(projectID string) error {
	if projectID == "" {
		return nil
	}
	m.CloseProjectDB(projectID)

	safeID := filepath.Base(projectID)
	dbBase := filepath.Join(m.baseDir, "projects", safeID+".db")
	for _, suffix := range []string{"", "-wal", "-shm"} {
		_ = os.Remove(dbBase + suffix)
	}
	assetRoot := filepath.Join(m.baseDir, "projects", safeID)
	return os.RemoveAll(assetRoot)
}

func EnsureProjectExists(projectID string) bool {
	var exists int
	err := GlobalDB.QueryRow("SELECT 1 FROM projects WHERE id = ?", projectID).Scan(&exists)
	return err == nil && exists == 1
}

// ── SQLite 并发写锁与递增退避防护 ──

func isSQLiteBusy(err error) bool {
	if err == nil {
		return false
	}
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "busy") || strings.Contains(s, "locked")
}

func ExecWrite(d *sql.DB, q string, args ...any) (sql.Result, error) {
	dbWriteMu.Lock()
	defer dbWriteMu.Unlock()
	var lastErr error
	for i := 0; i < 5; i++ {
		res, err := d.Exec(q, args...)
		if err == nil {
			return res, nil
		}
		lastErr = err
		if !isSQLiteBusy(err) {
			return nil, err
		}
		time.Sleep(time.Duration(80*(i+1)) * time.Millisecond)
	}
	return nil, lastErr
}

func WithWriteTx(d *sql.DB, fn func(*sql.Tx) error) error {
	dbWriteMu.Lock()
	defer dbWriteMu.Unlock()

	tx, err := d.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// ── 常用项目数据查询与操作方法 ──

func GetAllNodes(d *sql.DB) ([]models.CanvasNode, error) {
	rows, err := d.Query("SELECT id,type,x,y,width,height,title,data,collapsed,group_id FROM canvas_nodes")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []models.CanvasNode
	for rows.Next() {
		var n models.CanvasNode
		var collapsed int
		if err := rows.Scan(&n.ID, &n.Type, &n.X, &n.Y, &n.Width, &n.Height, &n.Title, &n.Data, &collapsed, &n.GroupID); err != nil {
			return nil, err
		}
		n.Collapsed = collapsed == 1
		list = append(list, n)
	}
	return list, nil
}

func GetAllEdges(d *sql.DB) ([]models.CanvasEdge, error) {
	rows, err := d.Query("SELECT id,source,target,type,note FROM canvas_edges")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []models.CanvasEdge
	for rows.Next() {
		var e models.CanvasEdge
		if err := rows.Scan(&e.ID, &e.Source, &e.Target, &e.Type, &e.Note); err != nil {
			return nil, err
		}
		list = append(list, e)
	}
	return list, nil
}

func GetDocByNodeID(d *sql.DB, nodeID string) (*models.Doc, error) {
	var doc models.Doc
	err := d.QueryRow("SELECT id,node_id,title,content,html,created_at,updated_at FROM docs WHERE node_id=?", nodeID).
		Scan(&doc.ID, &doc.NodeID, &doc.Title, &doc.Content, &doc.HTML, &doc.CreatedAt, &doc.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &doc, nil
}

func GetConvByNodeID(d *sql.DB, nodeID string) (*models.Conversation, error) {
	var c models.Conversation
	err := d.QueryRow("SELECT id,node_id,title,provider_id,system_prompt,messages,created_at FROM conversations WHERE node_id=?", nodeID).
		Scan(&c.ID, &c.NodeID, &c.Title, &c.ProviderID, &c.SystemPrompt, &c.Messages, &c.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func GetProviderByID(id string) (*models.APIProvider, error) {
	var p models.APIProvider
	var def int
	err := GlobalDB.QueryRow("SELECT id,name,type,base_url,api_key,model,is_default FROM api_providers WHERE id=?", id).
		Scan(&p.ID, &p.Name, &p.Type, &p.BaseURL, &p.APIKey, &p.Model, &def)
	if err != nil {
		return nil, err
	}
	p.IsDefault = def == 1
	return &p, nil
}

func GetDefaultProvider() (*models.APIProvider, error) {
	var p models.APIProvider
	var def int
	err := GlobalDB.QueryRow("SELECT id,name,type,base_url,api_key,model,is_default FROM api_providers WHERE is_default=1 LIMIT 1").
		Scan(&p.ID, &p.Name, &p.Type, &p.BaseURL, &p.APIKey, &p.Model, &def)
	if err == sql.ErrNoRows {
		// 没有默认的取第一个
		err = GlobalDB.QueryRow("SELECT id,name,type,base_url,api_key,model,is_default FROM api_providers LIMIT 1").
			Scan(&p.ID, &p.Name, &p.Type, &p.BaseURL, &p.APIKey, &p.Model, &def)
	}
	if err != nil {
		return nil, err
	}
	p.IsDefault = def == 1
	return &p, nil
}
