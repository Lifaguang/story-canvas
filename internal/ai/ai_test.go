package ai

import (
	"database/sql"
	"strings"
	"testing"

	"smart-alliance/internal/database"
)

func setupTestProjectDB(t *testing.T) *sql.DB {
	t.Helper()
	tmp := t.TempDir()
	t.Setenv("SC_DATA_DIR", tmp)
	if err := database.InitDatabase(tmp); err != nil {
		t.Fatalf("InitDatabase failed: %v", err)
	}
	t.Cleanup(func() {
		if database.GlobalDB != nil {
			_ = database.GlobalDB.Close()
		}
	})

	db, err := database.ProjectManager.GetProjectDB("p-test")
	if err != nil {
		t.Fatalf("GetProjectDB failed: %v", err)
	}
	t.Cleanup(func() {
		database.ProjectManager.CloseProjectDB("p-test")
	})
	return db
}

func TestCollectContextTopologicalSortAndDynamicFilter(t *testing.T) {
	db := setupTestProjectDB(t)

	// 构建图结构：
	// root1 (Depth 2, Y=300) -> mid1 (Depth 1, Y=100) -> target
	// root2 (Depth 2, Y=50)  -> mid1
	// imgDirect (Depth 1, Y=200) -> target
	// imgIndirect (Depth 2, Y=400) -> mid1
	nodes := []struct {
		id, typ, title, data, docContent string
		x, y                             float64
	}{
		{"target", "chat", "当前对话", "{}", "", 600, 100},
		{"mid1", "document", "中段剧情", "{}", "主角拔出长剑迎战魔龙。", 300, 100},
		{"root1", "document", "早期设定B", "{}", "这是无关的日常描写。", 100, 300},
		{"root2", "document", "早期设定A", "{}", "关于 Dragon 魔龙弱点的记录。", 100, 50},
		{"imgDirect", "image", "直连分镜", `{"base64":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}`, "", 300, 200},
		{"imgIndirect", "ai_image", "间接无关图", `{"base64":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}`, "", 100, 400},
	}

	for _, n := range nodes {
		if _, err := db.Exec("INSERT INTO canvas_nodes (id, type, x, y, title, data) VALUES (?, ?, ?, ?, ?, ?)",
			n.id, n.typ, n.x, n.y, n.title, n.data); err != nil {
			t.Fatalf("insert node %s: %v", n.id, err)
		}
		if n.typ == "document" {
			if _, err := db.Exec("INSERT INTO docs (node_id, title, content) VALUES (?, ?, ?)",
				n.id, n.title, n.docContent); err != nil {
				t.Fatalf("insert doc %s: %v", n.id, err)
			}
		}
	}

	edges := [][3]string{
		{"e1", "root1", "mid1"},
		{"e2", "root2", "mid1"},
		{"e3", "imgIndirect", "mid1"},
		{"e4", "mid1", "target"},
		{"e5", "imgDirect", "target"},
	}
	for _, e := range edges {
		if _, err := db.Exec("INSERT INTO canvas_edges (id, source, target, type) VALUES (?, ?, ?, 'inherit')", e[0], e[1], e[2]); err != nil {
			t.Fatalf("insert edge %s: %v", e[0], err)
		}
	}

	// 1. Static 模式验证：Depth=2 先于 Depth=1，同 Depth 按 Y 轴升序（root2(Y=50) 先于 root1(Y=300)）
	staticXML, staticImgs := CollectContextWithKeywords(db, "target", "static", nil)
	idxA := strings.Index(staticXML, "早期设定A")
	idxB := strings.Index(staticXML, "早期设定B")
	idxMid := strings.Index(staticXML, "中段剧情")
	if idxA == -1 || idxB == -1 || idxMid == -1 {
		t.Fatalf("missing nodes in static XML: %s", staticXML)
	}
	if !(idxA < idxB && idxB < idxMid) {
		t.Fatalf("unexpected topological order in static XML (A=%d, B=%d, Mid=%d):\n%s", idxA, idxB, idxMid, staticXML)
	}
	if len(staticImgs) != 2 {
		t.Fatalf("expected 2 images in static mode, got %d", len(staticImgs))
	}

	// 2. Dynamic 模式验证：大小写不敏感匹配 "dragon"（命中 root2），过滤掉无关 root1，且仅保留直接上游 imgDirect（过滤间接未命中 imgIndirect）
	dynXML, dynImgs := CollectContextWithKeywords(db, "target", "dynamic", []string{"dragon"})
	if !strings.Contains(dynXML, "早期设定A") {
		t.Fatalf("expected case-insensitive match for 早期设定A, got:\n%s", dynXML)
	}
	if strings.Contains(dynXML, "早期设定B") {
		t.Fatalf("expected 早期设定B filtered out in dynamic mode, got:\n%s", dynXML)
	}
	if len(dynImgs) != 1 {
		t.Fatalf("expected only direct upstream image in dynamic mode, got %d", len(dynImgs))
	}
}

func TestStripSummaryMarkersAndThinkTags(t *testing.T) {
	raw := "<!--ai-summary-->一段摘要<!--/ai-summary-->\n\n正文内容"
	body, summary := StripSummaryMarkers(raw)
	if body != "正文内容" || summary != "一段摘要" {
		t.Fatalf("unexpected strip result: body=%q summary=%q", body, summary)
	}

	thinkRaw := "<think>内部推理\n过程</think>\n最终回答"
	if got := StripThinkTags(thinkRaw); got != "最终回答" {
		t.Fatalf("unexpected StripThinkTags: %q", got)
	}
}
