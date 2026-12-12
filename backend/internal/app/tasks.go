package app

import (
	"bytes"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
)

type taskStats struct {
	Participants int64 `json:"participants"`
	Completed    int64 `json:"completed"`
	InProgress   int64 `json:"in_progress"`
	NotStarted   int64 `json:"not_started"`
	FileCount    int64 `json:"file_count"`
	TotalSize    int64 `json:"total_size"`
}

type taskView struct {
	ID                string        `json:"id"`
	Title             string        `json:"title"`
	StartTime         time.Time     `json:"start_time"`
	EndTime           time.Time     `json:"end_time"`
	AllowedExtensions []string      `json:"allowed_extensions"`
	TargetScope       model.JSONMap `json:"target_scope"`
	RootDir           string        `json:"root_dir"`
	Status            string        `json:"status"`
	CreatedAt         time.Time     `json:"created_at"`
	CreatedByName     string        `json:"created_by_name"`
	Stats             taskStats     `json:"stats"`
	ClosedForUpload   bool          `json:"closed_for_upload"`
}

type taskReq struct {
	Title             string   `json:"title"`
	StartTime         string   `json:"start_time"`
	EndTime           string   `json:"end_time"`
	AllowedExtensions []string `json:"allowed_extensions"`
	Grades            []string `json:"grades"`
	Classes           []string `json:"classes"`
	UserIDs           []string `json:"user_ids"`
	IdentityGroupIDs  []string `json:"identity_group_ids"`
}

func parseTimeFlexible(s string) (time.Time, error) {
	s = strings.TrimSpace(s)
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02"} {
		if t, err := time.ParseInLocation(layout, s, time.Local); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("时间格式不正确：%s", s)
}

func normalizeExtensions(in []string) ([]string, error) {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, raw := range in {
		ext := security.NormalizeExt(raw)
		if ext == "" || seen[ext] {
			continue
		}
		if security.DangerousExtensions[ext] {
			return nil, fmt.Errorf("不允许配置危险扩展名：.%s", ext)
		}
		if !security.SafeExtensions[ext] {
			return nil, fmt.Errorf("系统安全白名单不包含：.%s", ext)
		}
		seen[ext] = true
		out = append(out, ext)
	}
	sort.Strings(out)
	return out, nil
}

// loadIdentityGroups 读取并去重任务发布时选择的身份组。
func (a *App) loadIdentityGroups(ids []string) ([]model.IdentityGroup, error) {
	out := make([]model.IdentityGroup, 0, len(ids))
	seen := map[string]bool{}
	for _, raw := range ids {
		id, ok := parseUUID(strings.TrimSpace(raw))
		if !ok {
			return nil, fmt.Errorf("身份组参数不合法")
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		var g model.IdentityGroup
		if err := a.DB.First(&g, "id = ?", id).Error; err != nil {
			return nil, fmt.Errorf("所选身份组不存在或已删除")
		}
		out = append(out, g)
	}
	return out, nil
}

// resolveParticipants 解析任务参与范围对应的上传账号。
// 支持按年级、按班级、指定账号与身份组四类条件，四者取并集。
func (a *App) resolveParticipants(req taskReq) ([]model.User, error) {
	if len(req.Grades) == 0 && len(req.Classes) == 0 && len(req.UserIDs) == 0 && len(req.IdentityGroupIDs) == 0 {
		return nil, fmt.Errorf("请选择参与年级、班级、身份组或指定账号")
	}
	groups, err := a.loadIdentityGroups(req.IdentityGroupIDs)
	if err != nil {
		return nil, err
	}
	q := a.DB.Model(&model.User{}).Where("role = ? AND status = ?", model.RoleSecretary, model.StatusActive)
	scope := a.DB.Where("1 = 0")
	if len(req.Grades) > 0 {
		scope = scope.Or("grade IN ?", req.Grades)
	}
	if len(req.Classes) > 0 {
		scope = scope.Or("(grade || class_name) IN ?", req.Classes)
	}
	if len(req.UserIDs) > 0 {
		scope = scope.Or("id IN ?", req.UserIDs)
	}
	for _, g := range groups {
		switch g.ScopeType {
		case model.IdentityScopeGrade:
			scope = scope.Or("(identity_type_id = ? AND grade = ?)", g.IdentityTypeID, g.Grade)
		case model.IdentityScopeClass:
			scope = scope.Or("(identity_type_id = ? AND grade = ? AND class_name = ?)",
				g.IdentityTypeID, g.Grade, g.ClassName)
		default:
			scope = scope.Or("identity_type_id = ?", g.IdentityTypeID)
		}
	}
	q = q.Where(scope)
	var users []model.User
	if err := q.Find(&users).Error; err != nil {
		return nil, err
	}
	if len(users) == 0 {
		return nil, fmt.Errorf("所选范围内没有可用的上传账号（身份组可能没有匹配人员）")
	}
	return users, nil
}

func (a *App) createTask(c *gin.Context) {
	var req taskReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	actor := a.currentUser(c)
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" || len([]rune(req.Title)) > 120 {
		response.BadRequest(c, "任务名称不能为空且不得超过 120 字")
		return
	}
	start, err1 := parseTimeFlexible(req.StartTime)
	end, err2 := parseTimeFlexible(req.EndTime)
	if err1 != nil || err2 != nil {
		response.BadRequest(c, "开始或截止时间格式不正确")
		return
	}
	if !end.After(start) {
		response.BadRequest(c, "截止时间必须晚于开始时间")
		return
	}
	exts, err := normalizeExtensions(req.AllowedExtensions)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	users, err := a.resolveParticipants(req)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	groups, err := a.loadIdentityGroups(req.IdentityGroupIDs)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	rootDir := fmt.Sprintf("task_%s_%s", time.Now().Format("20060102"), strings.Split(uuid.NewString(), "-")[0])
	if err := a.Store.MkdirAll(rootDir + "/_committee_custom"); err != nil {
		response.ServerError(c, "任务目录创建失败")
		return
	}
	scope := model.JSONMap{}
	if len(req.Grades) > 0 {
		scope["grades"] = req.Grades
	}
	if len(req.Classes) > 0 {
		scope["classes"] = req.Classes
	}
	if len(req.UserIDs) > 0 {
		scope["user_ids"] = req.UserIDs
	}
	if len(req.IdentityGroupIDs) > 0 {
		groupIDs := make([]string, 0, len(req.IdentityGroupIDs))
		labels := make([]string, 0, len(req.IdentityGroupIDs))
		seen := map[string]bool{}
		for _, g := range groups {
			if seen[g.ID] {
				continue
			}
			seen[g.ID] = true
			groupIDs = append(groupIDs, g.ID)
			labels = append(labels, g.Name)
		}
		scope["identity_group_ids"] = groupIDs
		scope["identity_group_labels"] = labels
	}
	task := model.Task{
		ID: uuid.NewString(), Title: req.Title, StartTime: start, EndTime: end,
		AllowedExtensions: model.StringSlice(exts), TargetScope: scope, RootDir: rootDir,
		Status: model.TaskActive, CreatedBy: actor.ID,
	}
	err = a.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&task).Error; err != nil {
			return err
		}
		root := model.FileNode{
			ID: uuid.NewString(), TaskID: &task.ID, Name: task.Title, IsDir: true, Kind: "task_root",
			LogicalPath: task.Title,
		}
		if err := tx.Create(&root).Error; err != nil {
			return err
		}
		for i := range users {
			u := users[i]
			name := classDirName(u.Grade, u.ClassName, u.StudentNo)
			folder := model.FileNode{
				ID: uuid.NewString(), TaskID: &task.ID, ParentID: &root.ID, OwnerUserID: &u.ID,
				Grade: u.Grade, ClassName: u.ClassName, Name: name, IsDir: true, Kind: "class_folder",
				LogicalPath: task.Title + "/" + name,
			}
			if err := tx.Create(&folder).Error; err != nil {
				return err
			}
			sub := model.TaskSubmission{
				ID: uuid.NewString(), TaskID: task.ID, UserID: u.ID, Grade: u.Grade, ClassName: u.ClassName,
			}
			if err := tx.Create(&sub).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		response.ServerError(c, "创建任务失败："+err.Error())
		return
	}
	a.audit(c, "TASK", actor.DisplayName()+" · 发布任务 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "publish",
		"start_time": start, "end_time": end, "members": len(users),
		"scope": scope, "allowed_extensions": exts,
	}, actor)
	st, _ := a.computeTaskStats(task.ID)
	response.Created(c, gin.H{"task": a.toTaskView(&task, st, actor)})
}

func (a *App) computeTaskStats(taskID string) (taskStats, error) {
	var s taskStats
	if err := a.DB.Model(&model.TaskSubmission{}).Where("task_id = ?", taskID).Count(&s.Participants).Error; err != nil {
		return s, err
	}
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND is_completed = true", taskID).Count(&s.Completed)
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND is_completed = false AND file_count > 0", taskID).Count(&s.InProgress)
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND is_completed = false AND file_count = 0", taskID).Count(&s.NotStarted)
	a.DB.Model(&model.FileNode{}).Where("task_id = ? AND is_dir = false AND is_deleted = false", taskID).Count(&s.FileCount)
	var sum struct{ Total int64 }
	a.DB.Model(&model.FileNode{}).Select("COALESCE(SUM(size_bytes),0) as total").
		Where("task_id = ? AND is_dir = false AND is_deleted = false", taskID).Scan(&sum)
	s.TotalSize = sum.Total
	return s, nil
}

func (a *App) toTaskView(t *model.Task, s taskStats, actor *model.User) taskView {
	createdByName := ""
	var creator model.User
	if err := a.DB.First(&creator, "id = ?", t.CreatedBy).Error; err == nil {
		createdByName = creator.DisplayName()
	}
	now := time.Now()
	return taskView{
		ID: t.ID, Title: t.Title, StartTime: t.StartTime, EndTime: t.EndTime,
		AllowedExtensions: []string(t.AllowedExtensions), TargetScope: t.TargetScope,
		RootDir: t.RootDir, Status: t.Status, CreatedAt: t.CreatedAt,
		CreatedByName: createdByName, Stats: s,
		ClosedForUpload: t.Status != model.TaskActive || now.After(t.EndTime),
	}
}

func (a *App) listTasks(c *gin.Context) {
	page, size := response.Pagination(c)
	q := a.DB.Model(&model.Task{}).Where("status <> ?", model.TaskArchived)
	if st := c.Query("status"); st != "" {
		q = q.Where("status = ?", st)
	}
	if kw := strings.TrimSpace(c.Query("keyword")); kw != "" {
		q = q.Where("title ILIKE ?", "%"+kw+"%")
	}
	var total int64
	q.Count(&total)
	var tasks []model.Task
	if err := q.Order("created_at DESC").Offset((page - 1) * size).Limit(size).Find(&tasks).Error; err != nil {
		response.ServerError(c, "查询任务失败")
		return
	}
	views := make([]taskView, 0, len(tasks))
	actor := a.currentUser(c)
	for i := range tasks {
		st, _ := a.computeTaskStats(tasks[i].ID)
		views = append(views, a.toTaskView(&tasks[i], st, actor))
	}
	response.OK(c, gin.H{"items": views, "page": gin.H{"page": page, "page_size": size, "total": total}})
}

func (a *App) getTask(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	st, _ := a.computeTaskStats(task.ID)
	response.OK(c, gin.H{"task": a.toTaskView(task, st, a.currentUser(c))})
}

func (a *App) mustTask(c *gin.Context) (*model.Task, bool) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return nil, false
	}
	var task model.Task
	if err := a.DB.First(&task, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "任务不存在")
		return nil, false
	}
	return &task, true
}

func (a *App) updateTask(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	var req taskReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	actor := a.currentUser(c)
	before := map[string]any{
		"title": task.Title, "start_time": task.StartTime, "end_time": task.EndTime,
		"allowed_extensions": []string(task.AllowedExtensions),
	}
	updates := map[string]any{"updated_at": time.Now()}
	if title := strings.TrimSpace(req.Title); title != "" {
		updates["title"] = title
	}
	if req.StartTime != "" {
		t, err := parseTimeFlexible(req.StartTime)
		if err != nil {
			response.BadRequest(c, "开始时间格式不正确")
			return
		}
		updates["start_time"] = t
	}
	if req.EndTime != "" {
		t, err := parseTimeFlexible(req.EndTime)
		if err != nil {
			response.BadRequest(c, "截止时间格式不正确")
			return
		}
		updates["end_time"] = t
	}
	if req.AllowedExtensions != nil {
		exts, err := normalizeExtensions(req.AllowedExtensions)
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		updates["allowed_extensions"] = model.StringSlice(exts)
	}
	if len(req.Grades) > 0 || len(req.Classes) > 0 || len(req.UserIDs) > 0 || len(req.IdentityGroupIDs) > 0 {
		users, err := a.resolveParticipants(req)
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		groups, err := a.loadIdentityGroups(req.IdentityGroupIDs)
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		scope := model.JSONMap{}
		if len(req.Grades) > 0 {
			scope["grades"] = req.Grades
		}
		if len(req.Classes) > 0 {
			scope["classes"] = req.Classes
		}
		if len(req.UserIDs) > 0 {
			scope["user_ids"] = req.UserIDs
		}
		if len(req.IdentityGroupIDs) > 0 {
			groupIDs := make([]string, 0, len(groups))
			labels := make([]string, 0, len(groups))
			seen := map[string]bool{}
			for _, g := range groups {
				if seen[g.ID] {
					continue
				}
				seen[g.ID] = true
				groupIDs = append(groupIDs, g.ID)
				labels = append(labels, g.Name)
			}
			scope["identity_group_ids"] = groupIDs
			scope["identity_group_labels"] = labels
		}
		updates["target_scope"] = scope
		// 追加新参与班级，已存在的保持不动。
		for i := range users {
			u := users[i]
			var count int64
			a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND user_id = ?", task.ID, u.ID).Count(&count)
			if count > 0 {
				continue
			}
			if _, err := a.addParticipant(task, &u); err != nil {
				response.ServerError(c, "追加参与班级失败")
				return
			}
		}
	}
	if err := a.DB.Model(&model.Task{}).Where("id = ?", task.ID).Updates(updates).Error; err != nil {
		response.ServerError(c, "更新任务失败")
		return
	}
	a.audit(c, "TASK", actor.DisplayName()+" · 修改任务 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "update",
		"before": before, "after": updates,
	}, actor)
	a.DB.First(task, "id = ?", task.ID)
	st, _ := a.computeTaskStats(task.ID)
	response.OK(c, gin.H{"task": a.toTaskView(task, st, actor)})
}

func (a *App) addParticipant(task *model.Task, u *model.User) (*model.TaskSubmission, error) {
	err := a.DB.Transaction(func(tx *gorm.DB) error {
		root, err := a.ensureTaskRoot(task)
		if err != nil {
			return err
		}
		name := classDirName(u.Grade, u.ClassName, u.StudentNo)
		if err := a.Store.MkdirAll(task.RootDir + "/" + name); err != nil {
			return err
		}
		folder := model.FileNode{
			ID: uuid.NewString(), TaskID: &task.ID, ParentID: &root.ID, OwnerUserID: &u.ID,
			Grade: u.Grade, ClassName: u.ClassName, Name: name, IsDir: true, Kind: "class_folder",
			LogicalPath: task.Title + "/" + name,
		}
		if err := tx.Create(&folder).Error; err != nil {
			return err
		}
		sub := model.TaskSubmission{ID: uuid.NewString(), TaskID: task.ID, UserID: u.ID, Grade: u.Grade, ClassName: u.ClassName}
		return tx.Create(&sub).Error
	})
	if err != nil {
		return nil, err
	}
	return nil, nil
}

func (a *App) closeTask(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	actor := a.currentUser(c)
	if err := a.DB.Model(&model.Task{}).Where("id = ?", task.ID).
		Updates(map[string]any{"status": model.TaskClosed, "updated_at": time.Now()}).Error; err != nil {
		response.ServerError(c, "结束任务失败")
		return
	}
	a.audit(c, "TASK", actor.DisplayName()+" · 结束任务 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "close",
	}, actor)
	response.OK(c, gin.H{"ok": true})
}

func (a *App) deleteTask(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	actor := a.currentUser(c)
	now := time.Now()
	err := a.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&model.FileNode{}).Where("task_id = ? AND is_dir = false", task.ID).
			Updates(map[string]any{"is_deleted": true, "deleted_at": now, "updated_at": now}).Error; err != nil {
			return err
		}
		return tx.Model(&model.Task{}).Where("id = ?", task.ID).
			Updates(map[string]any{"status": model.TaskArchived, "updated_at": now}).Error
	})
	if err != nil {
		response.ServerError(c, "删除任务失败")
		return
	}
	a.audit(c, "TASK", actor.DisplayName()+" · 删除任务 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "delete",
		"note": "任务已归档，文件已转入回收站",
	}, actor)
	response.OK(c, gin.H{"ok": true})
}

type submissionRow struct {
	UserID       string     `json:"user_id"`
	StudentNo    string     `json:"student_no"`
	Name         string     `json:"name"`
	Grade        string     `json:"grade"`
	ClassName    string     `json:"class_name"`
	IsCompleted  bool       `json:"is_completed"`
	CompletedAt  *time.Time `json:"completed_at"`
	FileCount    int        `json:"file_count"`
	LastUploadAt *time.Time `json:"last_upload_at"`
	FolderID     string     `json:"folder_id"`
}

func (a *App) submissionRows(taskID string) ([]submissionRow, error) {
	rows := []submissionRow{}
	err := a.DB.Table("task_submissions ts").
		Select(`ts.user_id, u.student_no, u.name, ts.grade, ts.class_name, ts.is_completed,
		        ts.completed_at, ts.file_count, ts.last_upload_at,
		        COALESCE((SELECT f.id::text FROM file_nodes f WHERE f.task_id = ts.task_id AND f.owner_user_id = ts.user_id
		                  AND f.kind = 'class_folder' AND f.is_deleted = false LIMIT 1), '') AS folder_id`).
		Joins("JOIN users u ON u.id = ts.user_id").
		Where("ts.task_id = ?", taskID).
		Order("ts.grade DESC, ts.class_name ASC, u.student_no ASC").
		Scan(&rows).Error
	return rows, err
}

func (a *App) taskSubmissions(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	rows, err := a.submissionRows(task.ID)
	if err != nil {
		response.ServerError(c, "查询提交进度失败")
		return
	}
	if grade := c.Query("grade"); grade != "" {
		filtered := rows[:0]
		for _, r := range rows {
			if r.Grade == grade {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	if kw := strings.TrimSpace(c.Query("keyword")); kw != "" {
		filtered := rows[:0]
		for _, r := range rows {
			if strings.Contains(r.StudentNo, kw) || strings.Contains(r.Name, kw) || strings.Contains(r.ClassName, kw) {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	response.OK(c, gin.H{"items": rows, "total": len(rows)})
}

func (a *App) reopenSubmission(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	var req struct {
		UserIDs []string `json:"user_ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || len(req.UserIDs) == 0 {
		response.BadRequest(c, "请选择需要退回的班级")
		return
	}
	actor := a.currentUser(c)
	if err := a.DB.Model(&model.TaskSubmission{}).
		Where("task_id = ? AND user_id IN ?", task.ID, req.UserIDs).
		Updates(map[string]any{"is_completed": false, "completed_at": nil, "updated_at": time.Now()}).Error; err != nil {
		response.ServerError(c, "退回失败")
		return
	}
	a.audit(c, "TASK", actor.DisplayName()+" · 退回班级提交 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "reopen", "user_ids": req.UserIDs,
	}, actor)
	response.OK(c, gin.H{"ok": true})
}

// ---------- 团支书端 ----------

func (a *App) myTasks(c *gin.Context) {
	u := a.currentUser(c)
	subs := []model.TaskSubmission{}
	if err := a.DB.Where("user_id = ?", u.ID).Order("created_at DESC").Find(&subs).Error; err != nil {
		response.ServerError(c, "查询任务失败")
		return
	}
	out := make([]gin.H, 0, len(subs))
	for _, s := range subs {
		var task model.Task
		if err := a.DB.First(&task, "id = ? AND status <> ?", s.TaskID, model.TaskArchived).Error; err != nil {
			continue
		}
		st, _ := a.computeTaskStats(task.ID)
		out = append(out, gin.H{
			"task": a.toTaskView(&task, st, u),
			"submission": gin.H{
				"is_completed": s.IsCompleted, "completed_at": s.CompletedAt,
				"file_count": s.FileCount, "last_upload_at": s.LastUploadAt,
			},
		})
	}
	response.OK(c, gin.H{"items": out})
}

func (a *App) myTaskDetail(c *gin.Context) {
	u := a.currentUser(c)
	task, err := a.taskAccessible(c.Param("id"), u)
	if err != nil {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	var sub model.TaskSubmission
	if err := a.DB.First(&sub, "task_id = ? AND user_id = ?", task.ID, u.ID).Error; err != nil {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "您不在该任务的参与名单中")
		return
	}
	folder, err := a.ensureClassFolder(task, u)
	if err != nil {
		response.ServerError(c, "班级目录初始化失败")
		return
	}
	st, _ := a.computeTaskStats(task.ID)
	response.OK(c, gin.H{
		"task":       a.toTaskView(task, st, u),
		"submission": sub,
		"folder":     gin.H{"id": folder.ID, "name": folder.Name},
		"quota": gin.H{
			"max_upload_bytes": a.Cfg.MaxUploadBytes,
			"chunk_size":       a.Cfg.DefaultChunkSize,
		},
	})
}

func (a *App) myFiles(c *gin.Context) {
	u := a.currentUser(c)
	task, err := a.taskAccessible(c.Param("id"), u)
	if err != nil {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	var files []model.FileNode
	if err := a.DB.Where("task_id = ? AND owner_user_id = ? AND is_dir = false AND is_deleted = false", task.ID, u.ID).
		Order("created_at DESC").Find(&files).Error; err != nil {
		response.ServerError(c, "查询文件失败")
		return
	}
	response.OK(c, gin.H{"items": files})
}

func (a *App) completeTask(c *gin.Context) {
	u := a.currentUser(c)
	task, err := a.taskAccessible(c.Param("id"), u)
	if err != nil {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if task.Status != model.TaskActive {
		response.BadRequest(c, "任务已结束，无法提交完成状态")
		return
	}
	now := time.Now()
	res := a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND user_id = ?", task.ID, u.ID).
		Updates(map[string]any{"is_completed": true, "completed_at": now, "updated_at": now})
	if res.Error != nil || res.RowsAffected == 0 {
		response.ServerError(c, "提交完成状态失败")
		return
	}
	a.audit(c, "TASK", u.DisplayName()+" · 确认完成任务 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "complete",
	}, u)
	response.OK(c, gin.H{"completed_at": now})
}

func (a *App) requestReopen(c *gin.Context) {
	u := a.currentUser(c)
	task, err := a.taskAccessible(c.Param("id"), u)
	if err != nil {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	now := time.Now()
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND user_id = ?", task.ID, u.ID).
		Updates(map[string]any{"is_completed": false, "completed_at": nil, "updated_at": now})
	a.audit(c, "TASK", u.DisplayName()+" · 申请重新开启任务 · "+task.Title, map[string]any{
		"task_id": task.ID, "task_name": task.Title, "action": "reopen_request",
	}, u)
	response.OK(c, gin.H{"ok": true})
}

// ---------- 导出 ----------

func (a *App) taskExportRows(taskID string) ([]submissionRow, taskStats, *model.Task, error) {
	var task model.Task
	if err := a.DB.First(&task, "id = ?", taskID).Error; err != nil {
		return nil, taskStats{}, nil, err
	}
	rows, err := a.submissionRows(taskID)
	st, _ := a.computeTaskStats(taskID)
	return rows, st, &task, err
}

func (a *App) exportTaskXLSX(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	rows, st, _, err := a.taskExportRows(task.ID)
	if err != nil {
		response.ServerError(c, "导出失败")
		return
	}
	f := newWorkbook()
	sheet := "提交汇总"
	setSheetHeader(f, sheet, []string{"年级", "班级", "团支书", "学号", "完成状态", "上传份数", "完成时间", "最后上传时间"})
	for i, r := range rows {
		status := "未完成"
		if r.IsCompleted {
			status = "已完成"
		}
		completed := ""
		if r.CompletedAt != nil {
			completed = r.CompletedAt.Format("2006-01-02 15:04:05")
		}
		last := ""
		if r.LastUploadAt != nil {
			last = r.LastUploadAt.Format("2006-01-02 15:04:05")
		}
		setSheetRow(f, sheet, i+2, []any{r.Grade, r.ClassName, r.Name, r.StudentNo, status, r.FileCount, completed, last})
	}
	writeTitle(f, sheet, task.Title+" · 提交汇总")
	appendSummarySheet(f, st)
	buf, err := f.WriteToBuffer()
	if err != nil {
		response.ServerError(c, "导出失败")
		return
	}
	a.audit(c, "FILE", a.currentUser(c).DisplayName()+" · 导出任务汇总表 · "+task.Title, map[string]any{
		"task_id": task.ID, "action": "export_task_xlsx",
	}, a.currentUser(c))
	downloadBytes(c, buf.Bytes(), fmt.Sprintf("%s_提交汇总.xlsx", sanitizeDownloadName(task.Title)),
		"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
}

func (a *App) exportTaskCSV(c *gin.Context) {
	task, ok := a.mustTask(c)
	if !ok {
		return
	}
	rows, _, _, err := a.taskExportRows(task.ID)
	if err != nil {
		response.ServerError(c, "导出失败")
		return
	}
	var buf bytes.Buffer
	buf.WriteString("\xEF\xBB\xBF")
	buf.WriteString("年级,班级,团支书,学号,完成状态,上传份数,完成时间\n")
	for _, r := range rows {
		status := "未完成"
		if r.IsCompleted {
			status = "已完成"
		}
		completed := ""
		if r.CompletedAt != nil {
			completed = r.CompletedAt.Format("2006-01-02 15:04:05")
		}
		buf.WriteString(strings.Join([]string{r.Grade, r.ClassName, csvEscape(r.Name), csvEscape(r.StudentNo), status,
			strconv.Itoa(r.FileCount), completed}, ","))
		buf.WriteString("\n")
	}
	a.audit(c, "FILE", a.currentUser(c).DisplayName()+" · 导出任务汇总 CSV · "+task.Title, map[string]any{
		"task_id": task.ID, "action": "export_task_csv",
	}, a.currentUser(c))
	downloadBytes(c, buf.Bytes(), fmt.Sprintf("%s_提交汇总.csv", sanitizeDownloadName(task.Title)), "text/csv; charset=utf-8")
}
