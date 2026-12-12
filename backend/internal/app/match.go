package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
)

type rosterEntry struct {
	StudentNo string `json:"student_no"`
	Name      string `json:"name"`
	Grade     string `json:"grade"`
	ClassName string `json:"class_name"`
}

func (a *App) listMatchRules(c *gin.Context) {
	taskID := c.Query("task_id")
	q := a.DB.Model(&model.MatchRule{})
	if taskID != "" {
		q = q.Where("task_id = ?", taskID)
	}
	var rules []model.MatchRule
	if err := q.Order("created_at DESC").Find(&rules).Error; err != nil {
		response.ServerError(c, "查询匹配规则失败")
		return
	}
	out := make([]gin.H, 0, len(rules))
	for _, r := range rules {
		out = append(out, gin.H{
			"id": r.ID, "task_id": r.TaskID, "name": r.Name, "rule_type": r.RuleType,
			"pattern": r.Pattern, "roster_size": len(r.RosterData), "created_at": r.CreatedAt,
		})
	}
	response.OK(c, gin.H{"items": out})
}

func (a *App) saveMatchRule(c *gin.Context) {
	var req struct {
		TaskID     string        `json:"task_id"`
		Name       string        `json:"name"`
		RuleType   string        `json:"rule_type"`
		Pattern    string        `json:"pattern"`
		RosterData []rosterEntry `json:"roster_data"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	if _, ok := parseUUID(req.TaskID); !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return
	}
	switch req.RuleType {
	case "roster", "student_no", "name", "both", "regex":
	default:
		response.BadRequest(c, "规则类型不合法")
		return
	}
	if req.RuleType == "regex" {
		if _, err := regexp.Compile(req.Pattern); err != nil {
			response.BadRequest(c, "自定义正则表达式不合法："+err.Error())
			return
		}
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = map[string]string{"roster": "标准花名册", "student_no": "文件名包含学号",
			"name": "文件名包含姓名", "both": "学号+姓名", "regex": "自定义正则"}[req.RuleType]
	}
	roster := make(model.JSONList, 0, len(req.RosterData))
	for _, r := range req.RosterData {
		roster = append(roster, map[string]any{
			"student_no": strings.TrimSpace(r.StudentNo), "name": strings.TrimSpace(r.Name),
			"grade": strings.TrimSpace(r.Grade), "class_name": strings.TrimSpace(r.ClassName),
		})
	}
	rule := model.MatchRule{
		ID: uuid.NewString(), TaskID: req.TaskID, Name: name, RuleType: req.RuleType,
		Pattern: req.Pattern, RosterData: roster, CreatedBy: a.currentUser(c).ID,
	}
	if err := a.DB.Create(&rule).Error; err != nil {
		response.ServerError(c, "保存规则失败")
		return
	}
	response.Created(c, gin.H{"rule": gin.H{"id": rule.ID, "name": rule.Name, "rule_type": rule.RuleType}})
}

func (a *App) deleteMatchRule(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "规则 ID 不合法")
		return
	}
	if err := a.DB.Delete(&model.MatchRule{}, "id = ?", id).Error; err != nil {
		response.ServerError(c, "删除规则失败")
		return
	}
	response.OK(c, gin.H{"ok": true})
}

// uploadRoster 上传花名册并保存为匹配规则。
func (a *App) uploadRoster(c *gin.Context) {
	taskID := c.PostForm("task_id")
	if _, ok := parseUUID(taskID); !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return
	}
	name := strings.TrimSpace(c.PostForm("name"))
	fileHeader, err := c.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择花名册文件")
		return
	}
	rows, err := parseRosterFile(fileHeader)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	roster := make(model.JSONList, 0, len(rows))
	missing := 0
	for _, r := range rows {
		if len(missingFields(r)) > 0 {
			missing++
		}
		roster = append(roster, map[string]any{
			"student_no": r.StudentNo, "name": r.Name, "grade": r.Grade, "class_name": r.ClassName,
		})
	}
	if name == "" {
		name = "标准花名册 " + time.Now().Format("01-02 15:04")
	}
	rule := model.MatchRule{
		ID: uuid.NewString(), TaskID: taskID, Name: name, RuleType: "roster",
		RosterData: roster, CreatedBy: a.currentUser(c).ID,
	}
	if err := a.DB.Create(&rule).Error; err != nil {
		response.ServerError(c, "保存花名册失败")
		return
	}
	a.audit(c, "CONFIG", a.currentUser(c).DisplayName()+" · 导入名单 · "+name, map[string]any{
		"task_id": taskID, "roster_size": len(rows), "action": "import_roster",
	}, a.currentUser(c))
	response.Created(c, gin.H{
		"rule": gin.H{"id": rule.ID, "name": rule.Name, "rule_type": rule.RuleType, "roster_size": len(rows)},
		"rows": rows, "missing_count": missing,
	})
}

type matchFile struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Path      string `json:"logical_path"`
	Size      int64  `json:"size_bytes"`
	Grade     string `json:"grade"`
	ClassName string `json:"class_name"`
}

func (a *App) runMatch(c *gin.Context) {
	var req struct {
		TaskID   string `json:"task_id"`
		RuleID   string `json:"rule_id"`
		RuleType string `json:"rule_type"`
		Pattern  string `json:"pattern"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	if _, ok := parseUUID(req.TaskID); !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return
	}
	var rule model.MatchRule
	if err := a.DB.First(&rule, "id = ? AND task_id = ?", req.RuleID, req.TaskID).Error; err != nil {
		response.BadRequest(c, "匹配规则不存在")
		return
	}
	var files []model.FileNode
	if err := a.DB.Where("task_id = ? AND is_dir = false AND is_deleted = false", req.TaskID).
		Order("created_at ASC").Find(&files).Error; err != nil {
		response.ServerError(c, "查询文件失败")
		return
	}
	roster := []rosterEntry{}
	for _, raw := range rule.RosterData {
		roster = append(roster, rosterEntry{
			StudentNo: asString(raw["student_no"]), Name: asString(raw["name"]),
			Grade: asString(raw["grade"]), ClassName: asString(raw["class_name"]),
		})
	}
	if len(roster) == 0 {
		response.BadRequest(c, "该规则尚未导入花名册")
		return
	}
	var re *regexp.Regexp
	if rule.RuleType == "regex" && rule.Pattern != "" {
		compiled, err := regexp.Compile(rule.Pattern)
		if err != nil {
			response.BadRequest(c, "正则规则无效")
			return
		}
		re = compiled
	}

	matchedFiles := map[string]bool{}
	type hit struct {
		Student rosterEntry `json:"student"`
		Files   []matchFile `json:"files"`
	}
	hits := make([]hit, 0, len(roster))
	missing := []rosterEntry{}
	duplicates := []hit{}

	for _, student := range roster {
		var picked []model.FileNode
		for i := range files {
			name := files[i].Name
			if a.fileMatchesRule(rule.RuleType, re, &student, name) {
				picked = append(picked, files[i])
				matchedFiles[files[i].ID] = true
			}
		}
		mf := make([]matchFile, 0, len(picked))
		for _, p := range picked {
			mf = append(mf, matchFile{ID: p.ID, Name: p.Name, Path: p.LogicalPath, Size: p.SizeBytes,
				Grade: p.Grade, ClassName: p.ClassName})
		}
		if len(picked) == 0 {
			missing = append(missing, student)
			continue
		}
		h := hit{Student: student, Files: mf}
		hits = append(hits, h)
		if len(picked) > 1 {
			duplicates = append(duplicates, h)
		}
	}
	orphans := []matchFile{}
	for i := range files {
		if matchedFiles[files[i].ID] {
			continue
		}
		ext := security.ExtOf(files[i].Name)
		base := strings.TrimSuffix(files[i].Name, path.Ext(files[i].Name))
		if studentNoInName.FindString(base) == "" && nameInName.FindString(base) == "" && ext != "" {
			orphans = append(orphans, matchFile{ID: files[i].ID, Name: files[i].Name, Path: files[i].LogicalPath,
				Size: files[i].SizeBytes, Grade: files[i].Grade, ClassName: files[i].ClassName})
		}
	}
	totalStudents := len(roster)
	submitted := len(hits)
	response.OK(c, gin.H{
		"rule": gin.H{"id": rule.ID, "name": rule.Name, "rule_type": rule.RuleType},
		"summary": gin.H{
			"roster_total": totalStudents,
			"submitted":    submitted,
			"missing":      len(missing),
			"duplicates":   len(duplicates),
			"orphans":      len(orphans),
			"rate":         percent(submitted, totalStudents),
			"files_total":  len(files),
		},
		"matched":    hits,
		"missing":    missing,
		"duplicates": duplicates,
		"orphans":    orphans,
	})
}

func (a *App) fileMatchesRule(ruleType string, re *regexp.Regexp, student *rosterEntry, filename string) bool {
	base := strings.TrimSuffix(filename, path.Ext(filename))
	normalized := normalizeForMatch(base)
	no := strings.TrimSpace(student.StudentNo)
	name := strings.TrimSpace(student.Name)
	switch ruleType {
	case "roster", "student_no":
		return no != "" && strings.Contains(normalized, normalizeForMatch(no))
	case "name":
		return name != "" && len([]rune(name)) >= 2 && strings.Contains(normalized, name)
	case "both":
		return no != "" && name != "" &&
			strings.Contains(normalized, normalizeForMatch(no)) && strings.Contains(normalized, name)
	case "regex":
		if re == nil {
			return false
		}
		m := re.FindStringSubmatch(base)
		if m == nil {
			return false
		}
		names := re.SubexpNames()
		gotNo, gotName := "", ""
		for i, n := range names {
			if i == 0 || i >= len(m) {
				continue
			}
			switch n {
			case "student_no":
				gotNo = m[i]
			case "name":
				gotName = m[i]
			}
		}
		if gotNo == "" && gotName == "" {
			return false
		}
		if gotNo != "" && no != "" && gotNo != no {
			return false
		}
		if gotName != "" && name != "" && gotName != name {
			return false
		}
		return true
	}
	return false
}

var nonMatchChars = regexp.MustCompile(`[\s_\-—.·()（）\[\]【】]+`)

func normalizeForMatch(s string) string {
	return nonMatchChars.ReplaceAllString(strings.ToLower(s), "")
}

func asString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case json.Number:
		return t.String()
	case float64:
		return fmt.Sprintf("%.0f", t)
	default:
		return ""
	}
}

func percent(a, b int) float64 {
	if b == 0 {
		return 0
	}
	return float64(int(float64(a)/float64(b)*1000)) / 10
}

func (a *App) exportMissing(c *gin.Context) {
	taskID := c.Query("task_id")
	ruleID := c.Query("rule_id")
	if _, ok := parseUUID(taskID); !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return
	}
	var rule model.MatchRule
	if err := a.DB.First(&rule, "id = ? AND task_id = ?", ruleID, taskID).Error; err != nil {
		response.BadRequest(c, "匹配规则不存在")
		return
	}
	var files []model.FileNode
	a.DB.Where("task_id = ? AND is_dir = false AND is_deleted = false", taskID).Find(&files)
	var re *regexp.Regexp
	if rule.RuleType == "regex" && rule.Pattern != "" {
		re, _ = regexp.Compile(rule.Pattern)
	}
	f := newWorkbook()
	sheet := "未交名单"
	setSheetHeader(f, sheet, []string{"序号", "年级", "班级", "姓名", "学号", "状态"})
	idx := 0
	for _, raw := range rule.RosterData {
		student := rosterEntry{
			StudentNo: asString(raw["student_no"]), Name: asString(raw["name"]),
			Grade: asString(raw["grade"]), ClassName: asString(raw["class_name"]),
		}
		submitted := false
		for i := range files {
			if a.fileMatchesRule(rule.RuleType, re, &student, files[i].Name) {
				submitted = true
				break
			}
		}
		if submitted {
			continue
		}
		idx++
		setSheetRow(f, sheet, idx+1, []any{idx, student.Grade, student.ClassName, student.Name, student.StudentNo, "未交"})
	}
	buf, err := f.WriteToBuffer()
	if err != nil {
		response.ServerError(c, "导出失败")
		return
	}
	downloadBytes(c, buf.Bytes(), "未交名单_"+time.Now().Format("20060102_1504")+".xlsx",
		"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
}

var _ = http.StatusOK
