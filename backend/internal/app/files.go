package app

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
)

type fileItem struct {
	ID          string     `json:"id"`
	TaskID      string     `json:"task_id"`
	TaskTitle   string     `json:"task_title,omitempty"`
	ParentID    *string    `json:"parent_id"`
	Name        string     `json:"name"`
	IsDir       bool       `json:"is_dir"`
	Kind        string     `json:"kind"`
	MimeType    string     `json:"mime_type"`
	Ext         string     `json:"ext"`
	SizeBytes   int64      `json:"size_bytes"`
	SHA256      string     `json:"sha256,omitempty"`
	LogicalPath string     `json:"logical_path"`
	Grade       string     `json:"grade"`
	ClassName   string     `json:"class_name"`
	OwnerName   string     `json:"owner_name,omitempty"`
	OwnerNo     string     `json:"owner_student_no,omitempty"`
	OwnerID     *string    `json:"owner_user_id"`
	ChildCount  int64      `json:"child_count"`
	FileCount   int64      `json:"file_count"`
	SizeTotal   int64      `json:"size_total"`
	CreatedAt   time.Time  `json:"created_at"`
	DeletedAt   *time.Time `json:"deleted_at,omitempty"`
	RemainDays  int        `json:"remain_days,omitempty"`
	// 视图聚合项（年级/任务）
	Aggregate bool `json:"aggregate,omitempty"`
}

func nodeTaskID(n *model.FileNode) string {
	if n == nil || n.TaskID == nil {
		return ""
	}
	return *n.TaskID
}

func optionalString(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// findMoveParent 查找移动目标目录：可以是文件根目录下的普通文件夹（不属于任何任务），
// 或与被移动项同一任务内的文件夹；不允许跨任务移动，避免打乱其他任务的提交统计。
func (a *App) findMoveParent(id string, node *model.FileNode) (model.FileNode, error) {
	var parent model.FileNode
	q := a.DB.Where("id = ? AND is_dir = true AND is_deleted = false", id)
	if nodeTaskID(node) == "" {
		q = q.Where("task_id IS NULL")
	} else {
		q = q.Where("task_id IS NULL OR task_id = ?", nodeTaskID(node))
	}
	err := q.First(&parent).Error
	return parent, err
}

func (a *App) fileItemFromNode(n model.FileNode) fileItem {
	taskID := nodeTaskID(&n)
	item := fileItem{
		ID: n.ID, TaskID: taskID, ParentID: n.ParentID, Name: n.Name, IsDir: n.IsDir, Kind: n.Kind,
		MimeType: n.MimeType, Ext: n.Ext, SizeBytes: n.SizeBytes, SHA256: n.SHA256,
		LogicalPath: n.LogicalPath, Grade: n.Grade, ClassName: n.ClassName, OwnerID: n.OwnerUserID,
		CreatedAt: n.CreatedAt, DeletedAt: n.DeletedAt,
	}
	if n.OwnerUserID != nil {
		var u model.User
		if err := a.DB.First(&u, "id = ?", *n.OwnerUserID).Error; err == nil {
			item.OwnerName = u.Name
			item.OwnerNo = u.StudentNo
		}
	}
	if taskID != "" {
		var task model.Task
		if err := a.DB.Select("title").First(&task, "id = ?", taskID).Error; err == nil {
			item.TaskTitle = task.Title
		}
	}
	if n.DeletedAt != nil {
		remain := a.trashRetentionDays() - int(time.Since(*n.DeletedAt).Hours()/24)
		if remain < 0 {
			remain = 0
		}
		item.RemainDays = remain
	}
	return item
}

func (a *App) listFiles(c *gin.Context) {
	view := c.DefaultQuery("view", "flat")
	taskID := c.Query("task_id")
	grade := c.Query("grade")
	className := c.Query("class_name")
	folderID := c.Query("folder_id")
	q := strings.TrimSpace(c.Query("q"))
	ext := security.NormalizeExt(c.Query("ext"))
	owner := strings.TrimSpace(c.Query("owner"))
	from := c.Query("from")
	to := c.Query("to")

	switch view {
	case "grade":
		if grade == "" {
			a.listGrades(c, taskID)
			return
		}
		a.listGradeContents(c, taskID, grade, c.Query("mode"), folderID)
		return
	case "class":
		a.listClassAggregates(c, taskID)
		return
	case "tree":
		a.listTree(c, taskID)
		return
	}

	query := a.DB.Model(&model.FileNode{}).Where("is_dir = false AND is_deleted = false")
	if taskID != "" {
		query = query.Where("task_id = ?", taskID)
	}
	if folderID != "" {
		query = query.Where("parent_id = ?", folderID)
	}
	if grade != "" {
		query = query.Where("grade = ?", grade)
	}
	if className != "" {
		query = query.Where("class_name = ?", className)
	}
	if ext != "" {
		query = query.Where("ext = ?", ext)
	}
	if q != "" {
		like := "%" + q + "%"
		query = query.Where(`name ILIKE ? OR sha256 ILIKE ? OR owner_user_id IN (
			SELECT id FROM users WHERE name ILIKE ? OR student_no ILIKE ?)`, like, like, like, like)
	}
	if ownerID := c.Query("owner_id"); ownerID != "" {
		query = query.Where("owner_user_id = ?", ownerID)
	}
	if owner != "" {
		like := "%" + owner + "%"
		query = query.Where("owner_user_id IN (SELECT id FROM users WHERE name ILIKE ? OR student_no ILIKE ?)", like, like)
	}
	if from != "" {
		if t, err := time.ParseInLocation("2006-01-02", from, time.Local); err == nil {
			query = query.Where("created_at >= ?", t)
		}
	}
	if to != "" {
		if t, err := time.ParseInLocation("2006-01-02", to, time.Local); err == nil {
			query = query.Where("created_at < ?", t.Add(24*time.Hour))
		}
	}
	page, size := response.Pagination(c)
	var total int64
	query.Count(&total)
	var nodes []model.FileNode
	if err := query.Order("created_at DESC").Offset((page - 1) * size).Limit(size).Find(&nodes).Error; err != nil {
		response.ServerError(c, "查询文件失败")
		return
	}
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		items = append(items, a.fileItemFromNode(n))
	}
	var sum struct{ Total int64 }
	agg := a.DB.Model(&model.FileNode{}).Select("COALESCE(SUM(size_bytes),0) as total").
		Where("is_dir = false AND is_deleted = false")
	if taskID != "" {
		agg = agg.Where("task_id = ?", taskID)
	}
	agg.Scan(&sum)
	response.OK(c, gin.H{
		"items": items, "view": "flat",
		"page":  gin.H{"page": page, "page_size": size, "total": total},
		"stats": gin.H{"total": total, "size_total": sum.Total},
	})
}

// Classes are upload metadata groups, not physical directories.
func (a *App) listClassAggregates(c *gin.Context, taskID string) {
	type row struct {
		Grade     string
		ClassName string
		FileCount int64
		SizeTotal int64
	}
	rows := []row{}
	query := a.DB.Model(&model.FileNode{}).
		Select("grade, class_name, count(*) as file_count, COALESCE(SUM(size_bytes),0) as size_total").
		Where("is_dir = false AND is_deleted = false AND class_name <> ''")
	if taskID != "" {
		query = query.Where("task_id = ?", taskID)
	}
	if grade := c.Query("grade"); grade != "" {
		query = query.Where("grade = ?", grade)
	}
	if err := query.Group("grade, class_name").Order("grade DESC, class_name ASC").Scan(&rows).Error; err != nil {
		response.ServerError(c, "查询班级失败")
		return
	}
	items := make([]fileItem, 0, len(rows))
	for _, r := range rows {
		items = append(items, fileItem{
			ID: "class:" + r.Grade + ":" + r.ClassName, Name: r.Grade + r.ClassName,
			IsDir: true, Kind: "class_aggregate", Aggregate: true,
			Grade: r.Grade, ClassName: r.ClassName, FileCount: r.FileCount, SizeTotal: r.SizeTotal,
		})
	}
	response.OK(c, gin.H{"items": items, "view": "class"})
}

// listTree 任务分层视图：任务 → 年级 → 班级 → 个人。
// groups 为下一层的分组卡片，items 为当前层级（含所有下级）的全部文件，分页返回。
func (a *App) listTree(c *gin.Context, taskID string) {
	if _, ok := parseUUID(taskID); !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return
	}
	grade := c.Query("grade")
	className := c.Query("class_name")
	ownerID := c.Query("owner_id")
	q := strings.TrimSpace(c.Query("q"))
	ext := security.NormalizeExt(c.Query("ext"))

	type groupRow struct {
		Key       string
		FileCount int64
		SizeTotal int64
	}
	groups := []fileItem{}
	if ownerID == "" {
		base := a.DB.Model(&model.FileNode{}).Where("task_id = ? AND is_dir = false AND is_deleted = false", taskID)
		rows := []groupRow{}
		switch {
		case grade == "":
			base.Select("grade AS key, count(*) AS file_count, COALESCE(SUM(size_bytes),0) AS size_total").
				Where("grade <> ''").Group("grade").Order("grade DESC").Scan(&rows)
			for _, r := range rows {
				var classes int64
				a.DB.Model(&model.FileNode{}).Where("task_id = ? AND is_dir = false AND is_deleted = false AND grade = ? AND class_name <> ''", taskID, r.Key).
					Distinct("class_name").Count(&classes)
				groups = append(groups, fileItem{ID: "grade:" + r.Key, Name: r.Key, IsDir: true, Kind: "grade_aggregate", Aggregate: true,
					Grade: r.Key, FileCount: r.FileCount, SizeTotal: r.SizeTotal, ChildCount: classes})
			}
		case className == "":
			base.Select("class_name AS key, count(*) AS file_count, COALESCE(SUM(size_bytes),0) AS size_total").
				Where("grade = ? AND class_name <> ''", grade).Group("class_name").Order("class_name ASC").Scan(&rows)
			for _, r := range rows {
				var people int64
				a.DB.Model(&model.FileNode{}).Where("task_id = ? AND is_dir = false AND is_deleted = false AND grade = ? AND class_name = ? AND owner_user_id IS NOT NULL", taskID, grade, r.Key).
					Distinct("owner_user_id").Count(&people)
				groups = append(groups, fileItem{ID: "class:" + grade + ":" + r.Key, Name: grade + r.Key, IsDir: true, Kind: "class_aggregate", Aggregate: true,
					Grade: grade, ClassName: r.Key, FileCount: r.FileCount, SizeTotal: r.SizeTotal, ChildCount: people})
			}
		default:
			base.Select("owner_user_id::text AS key, count(*) AS file_count, COALESCE(SUM(size_bytes),0) AS size_total").
				Where("grade = ? AND class_name = ? AND owner_user_id IS NOT NULL", grade, className).Group("owner_user_id").Scan(&rows)
			for _, r := range rows {
				var u model.User
				name, no := "未知成员", ""
				if err := a.DB.Select("name, student_no").First(&u, "id = ?", r.Key).Error; err == nil {
					name, no = u.Name, u.StudentNo
				}
				uid := r.Key
				groups = append(groups, fileItem{ID: "person:" + uid, Name: name, IsDir: true, Kind: "person_aggregate", Aggregate: true,
					Grade: grade, ClassName: className, OwnerID: &uid, OwnerName: name, OwnerNo: no,
					FileCount: r.FileCount, SizeTotal: r.SizeTotal})
			}
			sort.Slice(groups, func(i, j int) bool { return groups[i].OwnerNo < groups[j].OwnerNo })
		}
	}

	query := a.DB.Model(&model.FileNode{}).Where("task_id = ? AND is_dir = false AND is_deleted = false", taskID)
	if grade != "" {
		query = query.Where("grade = ?", grade)
	}
	if className != "" {
		query = query.Where("class_name = ?", className)
	}
	if ownerID != "" {
		query = query.Where("owner_user_id = ?", ownerID)
	}
	if ext != "" {
		query = query.Where("ext = ?", ext)
	}
	if q != "" {
		like := "%" + q + "%"
		query = query.Where(`name ILIKE ? OR owner_user_id IN (
			SELECT id FROM users WHERE name ILIKE ? OR student_no ILIKE ?)`, like, like, like)
	}
	page, size := response.Pagination(c)
	var total int64
	query.Count(&total)
	var nodes []model.FileNode
	if err := query.Order("created_at DESC").Offset((page - 1) * size).Limit(size).Find(&nodes).Error; err != nil {
		response.ServerError(c, "查询文件失败")
		return
	}
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		items = append(items, a.fileItemFromNode(n))
	}
	response.OK(c, gin.H{"groups": groups, "items": items, "view": "tree",
		"page": gin.H{"page": page, "page_size": size, "total": total}})
}

func (a *App) listGrades(c *gin.Context, taskID string) {
	type row struct {
		Grade      string `json:"grade"`
		FileCount  int64  `json:"file_count"`
		SizeTotal  int64  `json:"size_total"`
		ClassCount int64  `json:"class_count"`
	}
	rows := []row{}
	q := a.DB.Model(&model.FileNode{}).
		Select("grade, count(*) as file_count, COALESCE(SUM(size_bytes),0) as size_total").
		Where("is_dir = false AND is_deleted = false AND grade <> ''")
	if taskID != "" {
		q = q.Where("task_id = ?", taskID)
	}
	q.Group("grade").Order("grade DESC").Scan(&rows)
	for i := range rows {
		var cc int64
		cq := a.DB.Model(&model.FileNode{}).Where("kind = ? AND is_deleted = false AND grade = ?", "class_folder", rows[i].Grade)
		if taskID != "" {
			cq = cq.Where("task_id = ?", taskID)
		}
		cq.Count(&cc)
		rows[i].ClassCount = cc
	}
	items := make([]fileItem, 0, len(rows))
	for _, r := range rows {
		items = append(items, fileItem{
			ID: "grade:" + r.Grade, Name: r.Grade, IsDir: true, Kind: "grade_aggregate", Aggregate: true,
			Grade: r.Grade, FileCount: r.FileCount, SizeTotal: r.SizeTotal, ChildCount: r.ClassCount,
			CreatedAt: time.Now(), LogicalPath: r.Grade,
		})
	}
	response.OK(c, gin.H{"items": items, "view": "grade", "stats": gin.H{"grades": len(rows)}})
}

func (a *App) listGradeContents(c *gin.Context, taskID, grade, mode, folderID string) {
	if mode == "classes" {
		a.listClassAggregates(c, taskID)
		return
	}
	q := a.DB.Model(&model.FileNode{}).Where("is_dir = false AND is_deleted = false AND grade = ?", grade)
	if taskID != "" {
		q = q.Where("task_id = ?", taskID)
	}
	if folderID != "" {
		q = q.Where("parent_id = ?", folderID)
	}
	if kw := strings.TrimSpace(c.Query("q")); kw != "" {
		q = q.Where("name ILIKE ?", "%"+kw+"%")
	}
	page, size := response.Pagination(c)
	var total int64
	q.Count(&total)
	var nodes []model.FileNode
	q.Order("created_at DESC").Offset((page - 1) * size).Limit(size).Find(&nodes)
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		items = append(items, a.fileItemFromNode(n))
	}
	response.OK(c, gin.H{"items": items, "view": "grade", "mode": "files",
		"page": gin.H{"page": page, "page_size": size, "total": total}})
}

func (a *App) listClassFolders(c *gin.Context, taskID, folderID string, gradeFilter ...string) {
	if folderID != "" {
		var folder model.FileNode
		if err := a.DB.First(&folder, "id = ? AND is_deleted = false", folderID).Error; err != nil {
			response.Fail(c, http.StatusNotFound, "NOT_FOUND", "文件夹不存在")
			return
		}
		a.listFolderChildren(c, &folder)
		return
	}
	grade := ""
	if len(gradeFilter) > 0 {
		grade = gradeFilter[0]
	}
	q := a.DB.Model(&model.FileNode{}).Where("kind = ? AND is_deleted = false", "class_folder")
	if taskID != "" {
		q = q.Where("task_id = ?", taskID)
	}
	if grade != "" {
		q = q.Where("grade = ?", grade)
	}
	var folders []model.FileNode
	if err := q.Order("grade DESC, class_name ASC").Find(&folders).Error; err != nil {
		response.ServerError(c, "查询班级文件夹失败")
		return
	}
	items := make([]fileItem, 0, len(folders))
	for _, f := range folders {
		item := a.fileItemFromNode(f)
		var count int64
		var sum struct{ Total int64 }
		a.DB.Model(&model.FileNode{}).
			Where("task_id = ? AND owner_user_id = ? AND is_dir = false AND is_deleted = false", nodeTaskID(&f), *f.OwnerUserID).
			Count(&count)
		a.DB.Model(&model.FileNode{}).Select("COALESCE(SUM(size_bytes),0) as total").
			Where("task_id = ? AND owner_user_id = ? AND is_dir = false AND is_deleted = false", nodeTaskID(&f), *f.OwnerUserID).
			Scan(&sum)
		item.FileCount = count
		item.SizeTotal = sum.Total
		item.IsDir = true
		items = append(items, item)
	}
	response.OK(c, gin.H{"items": items, "view": "class"})
}

func (a *App) listFolderChildren(c *gin.Context, folder *model.FileNode) {
	var children []model.FileNode
	if err := a.DB.Where("parent_id = ? AND is_deleted = false", folder.ID).
		Order("is_dir DESC, name ASC").Find(&children).Error; err != nil {
		response.ServerError(c, "查询目录失败")
		return
	}
	items := make([]fileItem, 0, len(children))
	for _, n := range children {
		item := a.fileItemFromNode(n)
		if n.IsDir {
			var count int64
			a.DB.Model(&model.FileNode{}).Where("parent_id = ? AND is_dir = false AND is_deleted = false", n.ID).Count(&count)
			item.ChildCount = count
		}
		items = append(items, item)
	}
	item := a.fileItemFromNode(*folder)
	response.OK(c, gin.H{"items": items, "folder": item, "view": "folder"})
}

func (a *App) createFolder(c *gin.Context) {
	var req struct {
		TaskID   string `json:"task_id"`
		ParentID string `json:"parent_id"`
		Name     string `json:"name"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || strings.ContainsAny(name, `/\:*?"<>|`) {
		response.BadRequest(c, "文件夹名称不合法")
		return
	}

	var task *model.Task
	var parentID *string
	logicalPath := name
	kind := "root_folder"
	if req.TaskID != "" {
		id, ok := parseUUID(req.TaskID)
		if !ok {
			response.BadRequest(c, "任务 ID 不合法")
			return
		}
		var t model.Task
		if err := a.DB.First(&t, "id = ?", id).Error; err != nil {
			response.Fail(c, http.StatusNotFound, "NOT_FOUND", "任务不存在")
			return
		}
		task = &t
		root, err := a.ensureTaskRoot(task)
		if err != nil {
			response.ServerError(c, "任务目录初始化失败")
			return
		}
		parentID = &root.ID
		kind = "committee_folder"
		logicalPath = t.Title + "/" + name
	}

	if req.ParentID != "" {
		pid, ok := parseUUID(req.ParentID)
		if !ok {
			response.BadRequest(c, "父目录不合法")
			return
		}
		var parent model.FileNode
		q := a.DB.Where("id = ? AND is_dir = true AND is_deleted = false", pid)
		if task == nil {
			q = q.Where("task_id IS NULL")
		} else {
			q = q.Where("task_id = ?", task.ID)
		}
		if err := q.First(&parent).Error; err != nil {
			response.BadRequest(c, "父目录不存在")
			return
		}
		parentID = &parent.ID
	}

	var dup int64
	dupQ := a.DB.Model(&model.FileNode{}).Where("name = ? AND is_deleted = false", name)
	if parentID == nil {
		dupQ = dupQ.Where("parent_id IS NULL")
	} else {
		dupQ = dupQ.Where("parent_id = ?", *parentID)
	}
	dupQ.Count(&dup)
	if dup == 0 && parentID == nil && task == nil {
		// 根目录同时展示任务文件夹，避免与任务同名造成混淆。
		a.DB.Model(&model.Task{}).Where("title = ?", name).Count(&dup)
	}
	if dup > 0 {
		response.Fail(c, http.StatusConflict, "DUPLICATE_NAME", "同级目录下已存在同名文件或文件夹")
		return
	}
	folder := model.FileNode{
		ID: uuid.NewString(), TaskID: optionalString(req.TaskID), ParentID: parentID, Name: name, IsDir: true,
		Kind: kind, LogicalPath: logicalPath,
	}
	if err := a.DB.Create(&folder).Error; err != nil {
		response.ServerError(c, "新建文件夹失败")
		return
	}
	folder.LogicalPath = a.rebuildLogicalPath(&folder, "")
	a.DB.Model(&folder).Update("logical_path", folder.LogicalPath)
	actor := a.currentUser(c)
	auditTaskID := ""
	if task != nil {
		auditTaskID = task.ID
	}
	a.audit(c, "FILE", actor.DisplayName()+" · 新建文件夹 · "+name, map[string]any{
		"task_id": auditTaskID, "folder_id": folder.ID, "action": "mkdir", "path": folder.LogicalPath,
	}, actor)
	response.Created(c, gin.H{"folder": a.fileItemFromNode(folder)})
}

// listRootFolders 返回与任务同级的根目录文件夹。
func (a *App) listRootFolders(c *gin.Context) {
	var nodes []model.FileNode
	if err := a.DB.Where("task_id IS NULL AND parent_id IS NULL AND is_dir = true AND is_deleted = false").
		Order("name ASC").Find(&nodes).Error; err != nil {
		response.ServerError(c, "查询根目录失败")
		return
	}
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		item := a.fileItemFromNode(n)
		ids := append([]string{n.ID}, a.descendantIDs(n.ID)...)
		var count int64
		a.DB.Model(&model.FileNode{}).Where("parent_id IN ? AND is_dir = false AND is_deleted = false", ids).Count(&count)
		item.FileCount = count
		items = append(items, item)
	}
	response.OK(c, gin.H{"items": items})
}

// listRootFolderChildren 返回根目录文件夹内的文件与子目录。
func (a *App) listRootFolderChildren(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "目录 ID 不合法")
		return
	}
	var folder model.FileNode
	if err := a.DB.First(&folder, "id = ? AND task_id IS NULL AND is_dir = true AND is_deleted = false", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "目录不存在")
		return
	}
	a.listFolderChildren(c, &folder)
}

// listNodeChildren 返回任意文件夹（任务内或根目录）的直接子项：子文件夹与文件，不递归展开。
func (a *App) listNodeChildren(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "目录 ID 不合法")
		return
	}
	var folder model.FileNode
	if err := a.DB.First(&folder, "id = ? AND is_dir = true AND is_deleted = false", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "目录不存在")
		return
	}
	a.listFolderChildren(c, &folder)
}

// listMoveTargets 返回移动目标目录选择器的一层目录。
// parent_id 为空时返回文件根目录下的文件夹（根目录文件夹 + 当前任务文件夹）；否则返回该目录的子文件夹。
func (a *App) listMoveTargets(c *gin.Context) {
	parentID := c.Query("parent_id")
	taskID := c.Query("task_id")
	var nodes []model.FileNode
	q := a.DB.Where("is_dir = true AND is_deleted = false")
	if parentID == "" {
		if taskID != "" {
			if _, ok := parseUUID(taskID); !ok {
				response.BadRequest(c, "任务 ID 不合法")
				return
			}
			q = q.Where("parent_id IS NULL AND (task_id IS NULL OR (task_id = ? AND kind = ?))", taskID, "task_root")
		} else {
			q = q.Where("parent_id IS NULL AND task_id IS NULL")
		}
	} else {
		if _, ok := parseUUID(parentID); !ok {
			response.BadRequest(c, "目录 ID 不合法")
			return
		}
		q = q.Where("parent_id = ?", parentID)
	}
	if err := q.Order("kind DESC, name ASC").Find(&nodes).Error; err != nil {
		response.ServerError(c, "查询目录失败")
		return
	}
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		item := a.fileItemFromNode(n)
		var dirs int64
		a.DB.Model(&model.FileNode{}).Where("parent_id = ? AND is_dir = true AND is_deleted = false", n.ID).Count(&dirs)
		item.ChildCount = dirs
		items = append(items, item)
	}
	response.OK(c, gin.H{"items": items})
}

// listFolders 返回任务内全部文件夹节点，用于移动/复制的目标选择。
func (a *App) listFolders(c *gin.Context) {
	taskID, ok := parseUUID(c.Query("task_id"))
	if !ok {
		response.BadRequest(c, "任务 ID 不合法")
		return
	}
	var nodes []model.FileNode
	if err := a.DB.Where("task_id = ? AND is_dir = true AND is_deleted = false", taskID).
		Order("kind ASC, grade DESC, name ASC").Find(&nodes).Error; err != nil {
		response.ServerError(c, "查询文件夹失败")
		return
	}
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		item := a.fileItemFromNode(n)
		item.LogicalPath = a.rebuildLogicalPath(&n, "")
		if n.ParentID == nil {
			item.LogicalPath = n.Name
		}
		items = append(items, item)
	}
	response.OK(c, gin.H{"items": items})
}

func (a *App) fileDetail(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "文件 ID 不合法")
		return
	}
	var node model.FileNode
	if err := a.DB.First(&node, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "文件不存在")
		return
	}
	item := a.fileItemFromNode(node)
	item.LogicalPath = a.rebuildLogicalPath(&node, "")
	response.OK(c, gin.H{"file": item})
}

func (a *App) updateFile(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "文件 ID 不合法")
		return
	}
	var req struct {
		Name     *string `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	var node model.FileNode
	if err := a.DB.First(&node, "id = ? AND is_deleted = false", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "文件不存在")
		return
	}
	actor := a.currentUser(c)
	updates := map[string]any{"updated_at": time.Now()}
	action := "rename"
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || strings.ContainsAny(name, `/\:*?"<>|`) {
			response.BadRequest(c, "名称不合法")
			return
		}
		updates["name"] = name
		if !node.IsDir {
			ext := security.ExtOf(name)
			if err := security.ValidateExtension(ext, nil); err != nil {
				response.BadRequest(c, err.Error())
				return
			}
			updates["ext"] = ext
			updates["mime_type"] = security.MimeOf(ext)
		}
	}
	if req.ParentID != nil {
		action = "move"
		pid, ok := parseUUID(*req.ParentID)
		if !ok {
			response.BadRequest(c, "目标目录不合法")
			return
		}
		parent, err := a.findMoveParent(pid, &node)
		if err != nil {
			response.BadRequest(c, "目标目录不存在")
			return
		}
		if node.IsDir && a.isDescendant(parent.ID, node.ID) {
			response.BadRequest(c, "不能将文件夹移动到其子目录")
			return
		}
		updates["parent_id"] = parent.ID
		// 从任务目录移到根目录文件夹：脱离任务归属（文件夹连同全部子项一起）。
		if parent.TaskID == nil && node.TaskID != nil {
			updates["task_id"] = nil
			if node.IsDir {
				if ids := a.descendantIDs(node.ID); len(ids) > 0 {
					a.DB.Model(&model.FileNode{}).Where("id IN ?", ids).Update("task_id", nil)
				}
			}
		}
	}
	if err := a.DB.Model(&model.FileNode{}).Where("id = ?", node.ID).Updates(updates).Error; err != nil {
		response.ServerError(c, "更新失败")
		return
	}
	a.DB.First(&node, "id = ?", node.ID)
	node.LogicalPath = a.rebuildLogicalPath(&node, "")
	a.DB.Model(&node).Update("logical_path", node.LogicalPath)
	if node.IsDir {
		a.refreshDescendantPaths(node.ID)
	}
	a.audit(c, "FILE", actor.DisplayName()+" · "+map[string]string{"rename": "重命名", "move": "移动"}[action]+" · "+node.Name, map[string]any{
		"file_id": node.ID, "action": action, "path": node.LogicalPath, "total": 1,
	}, actor)
	response.OK(c, gin.H{"file": a.fileItemFromNode(node)})
}

func (a *App) isDescendant(candidateID, ancestorID string) bool {
	cur := candidateID
	for i := 0; i < 32; i++ {
		if cur == ancestorID {
			return true
		}
		var n model.FileNode
		if err := a.DB.Select("parent_id").First(&n, "id = ?", cur).Error; err != nil || n.ParentID == nil {
			return false
		}
		cur = *n.ParentID
	}
	return false
}

func (a *App) refreshDescendantPaths(folderID string) {
	var children []model.FileNode
	if err := a.DB.Where("parent_id = ?", folderID).Find(&children).Error; err != nil {
		return
	}
	for _, ch := range children {
		lp := a.rebuildLogicalPath(&ch, "")
		a.DB.Model(&model.FileNode{}).Where("id = ?", ch.ID).Update("logical_path", lp)
		if ch.IsDir {
			a.refreshDescendantPaths(ch.ID)
		}
	}
}

func (a *App) copyFile(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "文件 ID 不合法")
		return
	}
	var req struct {
		ParentID string `json:"parent_id"`
	}
	_ = c.ShouldBindJSON(&req)
	var node model.FileNode
	if err := a.DB.First(&node, "id = ? AND is_deleted = false", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "文件不存在")
		return
	}
	parentID := node.ParentID
	if req.ParentID != "" {
		pid, ok := parseUUID(req.ParentID)
		if !ok {
			response.BadRequest(c, "目标目录不合法")
			return
		}
		parent, err := a.findMoveParent(pid, &node)
		if err != nil {
			response.BadRequest(c, "目标目录不存在")
			return
		}
		if node.IsDir && a.isDescendant(parent.ID, node.ID) {
			response.BadRequest(c, "不能复制到自身子目录")
			return
		}
		parentID = &parent.ID
	}
	copyNode, total, err := a.duplicateNode(&node, parentID)
	if err != nil {
		response.ServerError(c, "复制失败")
		return
	}
	actor := a.currentUser(c)
	a.audit(c, "FILE", actor.DisplayName()+" · 复制 · "+node.Name, map[string]any{
		"file_id": node.ID, "action": "copy", "total": total, "new_id": copyNode.ID,
	}, actor)
	response.Created(c, gin.H{"file": a.fileItemFromNode(*copyNode)})
}

func (a *App) duplicateNode(src *model.FileNode, parentID *string) (*model.FileNode, int, error) {
	name := src.Name
	if !src.IsDir {
		ext := path.Ext(name)
		name = strings.TrimSuffix(name, ext) + "_副本" + ext
	} else {
		name = name + "_副本"
	}
	cpy := model.FileNode{
		ID: uuid.NewString(), TaskID: src.TaskID, ParentID: parentID, OwnerUserID: src.OwnerUserID,
		Grade: src.Grade, ClassName: src.ClassName, Name: name, IsDir: src.IsDir, Kind: src.Kind,
		MimeType: src.MimeType, Ext: src.Ext, SizeBytes: src.SizeBytes, SHA256: src.SHA256,
		StoragePath: src.StoragePath, EncryptedDEK: src.EncryptedDEK,
	}
	cpy.LogicalPath = a.rebuildLogicalPath(&cpy, "")
	if err := a.DB.Create(&cpy).Error; err != nil {
		return nil, 0, err
	}
	total := 1
	if src.IsDir {
		var children []model.FileNode
		a.DB.Where("parent_id = ? AND is_deleted = false", src.ID).Find(&children)
		for i := range children {
			_, n, err := a.duplicateNode(&children[i], &cpy.ID)
			if err != nil {
				return nil, total, err
			}
			total += n
		}
	}
	return &cpy, total, nil
}

func (a *App) deleteFiles(c *gin.Context) {
	var req struct {
		IDs []string `json:"ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || len(req.IDs) == 0 {
		response.BadRequest(c, "请选择要删除的文件")
		return
	}
	now := time.Now()
	total := 0
	names := []string{}
	for _, raw := range req.IDs {
		id, ok := parseUUID(raw)
		if !ok {
			continue
		}
		var node model.FileNode
		if err := a.DB.First(&node, "id = ? AND is_deleted = false", id).Error; err != nil {
			continue
		}
		ids := []string{node.ID}
		if node.IsDir {
			ids = append(ids, a.descendantIDs(node.ID)...)
		}
		if err := a.DB.Model(&model.FileNode{}).Where("id IN ?", ids).
			Updates(map[string]any{"is_deleted": true, "deleted_at": now, "updated_at": now}).Error; err != nil {
			continue
		}
		total += len(ids)
		names = append(names, node.Name)
		if node.OwnerUserID != nil && nodeTaskID(&node) != "" {
			a.recountSubmission(nodeTaskID(&node), *node.OwnerUserID)
		}
	}
	actor := a.currentUser(c)
	a.audit(c, "FILE", actor.DisplayName()+" · 删除文件 · 共 "+strconv.Itoa(total)+" 项", map[string]any{
		"action": "delete", "total": total, "files": names, "to_trash": true,
	}, actor)
	response.OK(c, gin.H{"moved_to_trash": total, "retention_days": a.trashRetentionDays()})
}

func (a *App) descendantIDs(rootID string) []string {
	out := []string{}
	queue := []string{rootID}
	for len(queue) > 0 && len(out) < 20000 {
		cur := queue[0]
		queue = queue[1:]
		var children []string
		a.DB.Model(&model.FileNode{}).Where("parent_id = ?", cur).Pluck("id", &children)
		out = append(out, children...)
		queue = append(queue, children...)
	}
	return out
}

func (a *App) recountSubmission(taskID, userID string) {
	var count int64
	a.DB.Model(&model.FileNode{}).
		Where("task_id = ? AND owner_user_id = ? AND is_dir = false AND is_deleted = false", taskID, userID).
		Count(&count)
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND user_id = ?", taskID, userID).
		Update("file_count", count)
}

func (a *App) listTrash(c *gin.Context) {
	q := a.DB.Model(&model.FileNode{}).Where("is_deleted = true")
	if taskID := c.Query("task_id"); taskID != "" {
		q = q.Where("task_id = ?", taskID)
	}
	if kw := strings.TrimSpace(c.Query("q")); kw != "" {
		q = q.Where("name ILIKE ?", "%"+kw+"%")
	}
	page, size := response.Pagination(c)
	var total int64
	q.Count(&total)
	var nodes []model.FileNode
	if err := q.Order("deleted_at DESC").Offset((page - 1) * size).Limit(size).Find(&nodes).Error; err != nil {
		response.ServerError(c, "查询回收站失败")
		return
	}
	items := make([]fileItem, 0, len(nodes))
	for _, n := range nodes {
		item := a.fileItemFromNode(n)
		if n.IsDir {
			var count int64
			a.DB.Model(&model.FileNode{}).Where("parent_id = ? AND is_dir = false", n.ID).Count(&count)
			item.ChildCount = count
		}
		items = append(items, item)
	}
	response.OK(c, gin.H{
		"items": items, "retention_days": a.trashRetentionDays(),
		"page": gin.H{"page": page, "page_size": size, "total": total},
	})
}

func (a *App) restoreFiles(c *gin.Context) {
	var req struct {
		IDs []string `json:"ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || len(req.IDs) == 0 {
		response.BadRequest(c, "请选择要恢复的文件")
		return
	}
	now := time.Now()
	restored := 0
	for _, raw := range req.IDs {
		id, ok := parseUUID(raw)
		if !ok {
			continue
		}
		var node model.FileNode
		if err := a.DB.First(&node, "id = ? AND is_deleted = true", id).Error; err != nil {
			continue
		}
		updates := map[string]any{"is_deleted": false, "deleted_at": nil, "updated_at": now}
		// 父目录已被移除时自动重建任务根/班级目录。
		if node.ParentID != nil {
			var parent model.FileNode
			if err := a.DB.First(&parent, "id = ? AND is_deleted = false", *node.ParentID).Error; err != nil && nodeTaskID(&node) != "" {
				var task model.Task
				if err := a.DB.First(&task, "id = ?", nodeTaskID(&node)).Error; err == nil {
					if node.Kind == "class_folder" && node.OwnerUserID != nil {
						var owner model.User
						if err := a.DB.First(&owner, "id = ?", *node.OwnerUserID).Error; err == nil {
							if folder, err := a.ensureClassFolder(&task, &owner); err == nil {
								updates["parent_id"] = folder.ID
							}
						}
					} else if root, err := a.ensureTaskRoot(&task); err == nil {
						updates["parent_id"] = root.ID
					}
				}
			}
		}
		if err := a.DB.Model(&model.FileNode{}).Where("id = ?", node.ID).Updates(updates).Error; err == nil {
			restored++
			if node.IsDir {
				a.DB.Model(&model.FileNode{}).Where("id IN ?", a.descendantIDs(node.ID)).
					Updates(map[string]any{"is_deleted": false, "deleted_at": nil})
			}
			if node.OwnerUserID != nil && nodeTaskID(&node) != "" {
				a.recountSubmission(nodeTaskID(&node), *node.OwnerUserID)
			}
		}
	}
	actor := a.currentUser(c)
	a.audit(c, "FILE", actor.DisplayName()+" · 从回收站恢复 · 共 "+strconv.Itoa(restored)+" 项", map[string]any{
		"action": "restore", "total": restored,
	}, actor)
	response.OK(c, gin.H{"restored": restored})
}

func (a *App) purgeFiles(c *gin.Context) {
	var req struct {
		IDs         []string `json:"ids"`
		ConfirmText string   `json:"confirm_text"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || len(req.IDs) == 0 {
		response.BadRequest(c, "请选择要彻底删除的文件")
		return
	}
	if strings.TrimSpace(req.ConfirmText) != "确认彻底删除" {
		response.BadRequest(c, "请输入“确认彻底删除”以完成二次确认")
		return
	}
	purged := 0
	names := []string{}
	for _, raw := range req.IDs {
		id, ok := parseUUID(raw)
		if !ok {
			continue
		}
		var node model.FileNode
		if err := a.DB.First(&node, "id = ? AND is_deleted = true", id).Error; err != nil {
			continue
		}
		ids := []string{node.ID}
		if node.IsDir {
			ids = append(ids, a.descendantIDs(node.ID)...)
		}
		var nodes []model.FileNode
		a.DB.Where("id IN ?", ids).Find(&nodes)
		for _, n := range nodes {
			if n.IsDir || n.StoragePath == "" {
				continue
			}
			var refs int64
			a.DB.Model(&model.FileNode{}).Where("storage_path = ? AND id <> ?", n.StoragePath, n.ID).Count(&refs)
			if refs == 0 {
				if abs, err := a.Store.Abs(n.StoragePath); err == nil {
					if info, err := os.Stat(abs); err == nil {
						secureErase(abs, info.Size())
					}
					_ = os.Remove(abs)
				}
			}
		}
		a.DB.Delete(&model.FileNode{}, "id IN ?", ids)
		if node.OwnerUserID != nil && nodeTaskID(&node) != "" {
			a.recountSubmission(nodeTaskID(&node), *node.OwnerUserID)
		}
		purged += len(ids)
		names = append(names, node.Name)
	}
	actor := a.currentUser(c)
	a.audit(c, "FILE", actor.DisplayName()+" · 彻底删除文件 · 共 "+strconv.Itoa(purged)+" 项", map[string]any{
		"action": "purge", "total": purged, "files": names,
	}, actor)
	response.OK(c, gin.H{"purged": purged})
}

// secureErase 用零字节覆盖文件内容后再删除，降低可恢复风险。
func secureErase(absPath string, size int64) {
	f, err := os.OpenFile(absPath, os.O_WRONLY, 0)
	if err != nil {
		return
	}
	defer f.Close()
	zero := make([]byte, 1<<20)
	var written int64
	for written < size {
		n := int64(len(zero))
		if size-written < n {
			n = size - written
		}
		if _, err := f.Write(zero[:n]); err != nil {
			return
		}
		written += n
	}
	_ = f.Sync()
}

// previewFile 流式解密后在线预览；Office 文档优先服务端转 PDF。
func (a *App) previewFile(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "文件 ID 不合法")
		return
	}
	var node model.FileNode
	if err := a.DB.First(&node, "id = ? AND is_deleted = false AND is_dir = false", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "文件不存在")
		return
	}
	u := a.currentUser(c)
	if !a.canAccessFile(u, &node) {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "无权查看该文件")
		return
	}
	dek, err := a.KM.UnwrapDEK(node.EncryptedDEK)
	if err != nil {
		response.ServerError(c, "文件密钥解析失败")
		return
	}
	kind := previewKind(node.Ext)
	if kind == "office" {
		abs, cleanup, err := a.convertOfficeToPDF(&node, dek)
		if err != nil {
			response.Fail(c, http.StatusNotImplemented, "PREVIEW_UNAVAILABLE", "该 Office 文档暂不支持在线预览，请下载后查看")
			return
		}
		defer cleanup()
		c.Header("Content-Type", "application/pdf")
		c.Header("Content-Disposition", "inline; filename=\""+urlEncodeName(node.Name)+".pdf\"")
		c.File(abs)
		return
	}
	if kind == "" {
		response.Fail(c, http.StatusUnsupportedMediaType, "PREVIEW_UNSUPPORTED", "该格式暂不支持在线预览")
		return
	}
	reader, err := a.Store.OpenBlob(node.StoragePath, dek)
	if err != nil {
		response.ServerError(c, "文件读取失败")
		return
	}
	defer reader.Close()
	c.Header("Content-Type", node.MimeType)
	c.Header("Content-Length", strconv.FormatInt(node.SizeBytes, 10))
	c.Header("Content-Disposition", "inline; filename=\""+urlEncodeName(node.Name)+"\"")
	c.Header("Cache-Control", "private, no-store")
	c.Status(http.StatusOK)
	c.Writer.Flush()
	_, _ = io.Copy(c.Writer, reader)
	a.Metrics.AddDownload(node.SizeBytes)
}

func previewKind(ext string) string {
	switch security.NormalizeExt(ext) {
	case "pdf":
		return "pdf"
	case "jpg", "jpeg", "png", "webp", "gif":
		return "image"
	case "txt", "md", "csv":
		return "text"
	case "doc", "docx", "xls", "xlsx", "ppt", "pptx":
		return "office"
	default:
		return ""
	}
}

// canAccessFile 校验文件访问权限：团支书仅能看本班文件。
func (a *App) canAccessFile(u *model.User, node *model.FileNode) bool {
	if isAdmin(u) {
		return true
	}
	return node.OwnerUserID != nil && *node.OwnerUserID == u.ID
}

func urlEncodeName(name string) string {
	return strings.Map(func(r rune) rune {
		if r == '"' || r == '\\' || r < 32 {
			return '_'
		}
		return r
	}, name)
}

var studentNoInName = regexp.MustCompile(`\d{8,12}`)
var nameInName = regexp.MustCompile(`[\p{Han}]{2,4}`)

// exportFileList 导出当前筛选结果为 xlsx，自动提取文件名中的学号/姓名特征列。
func (a *App) exportFileList(c *gin.Context) {
	var req struct {
		TaskID    string `json:"task_id"`
		Grade     string `json:"grade"`
		ClassName string `json:"class_name"`
		Query     string `json:"q"`
		Ext       string `json:"ext"`
		From      string `json:"from"`
		To        string `json:"to"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	q := a.DB.Model(&model.FileNode{}).Where("is_dir = false AND is_deleted = false")
	if req.TaskID != "" {
		q = q.Where("task_id = ?", req.TaskID)
	}
	if req.Grade != "" {
		q = q.Where("grade = ?", req.Grade)
	}
	if req.ClassName != "" {
		q = q.Where("class_name = ?", req.ClassName)
	}
	if req.Ext != "" {
		q = q.Where("ext = ?", security.NormalizeExt(req.Ext))
	}
	if req.Query != "" {
		q = q.Where("name ILIKE ?", "%"+req.Query+"%")
	}
	if req.From != "" {
		if t, err := time.ParseInLocation("2006-01-02", req.From, time.Local); err == nil {
			q = q.Where("created_at >= ?", t)
		}
	}
	if req.To != "" {
		if t, err := time.ParseInLocation("2006-01-02", req.To, time.Local); err == nil {
			q = q.Where("created_at < ?", t.Add(24*time.Hour))
		}
	}
	var nodes []model.FileNode
	if err := q.Order("created_at DESC").Limit(20000).Find(&nodes).Error; err != nil {
		response.ServerError(c, "导出失败")
		return
	}
	f := newWorkbook()
	sheet := "文件清单"
	header := []string{"序号", "文件名", "识别学号", "识别姓名", "年级", "班级", "上传者", "上传者学号", "类型", "大小", "上传时间", "所属任务", "SHA-256"}
	setSheetHeader(f, sheet, header)
	sort.SliceStable(nodes, func(i, j int) bool { return nodes[i].CreatedAt.Before(nodes[j].CreatedAt) })
	for i, n := range nodes {
		ownerName, ownerNo := "", ""
		if n.OwnerUserID != nil {
			var u model.User
			if err := a.DB.First(&u, "id = ?", *n.OwnerUserID).Error; err == nil {
				ownerName, ownerNo = u.Name, u.StudentNo
			}
		}
		base := strings.TrimSuffix(n.Name, path.Ext(n.Name))
		no := ownerNo
		if m := studentNoInName.FindString(base); m != "" {
			no = m
		}
		name := ""
		if m := nameInName.FindString(base); m != "" {
			name = m
		}
		taskTitle := ""
		if nodeTaskID(&n) != "" {
			var t model.Task
			if err := a.DB.Select("title").First(&t, "id = ?", nodeTaskID(&n)).Error; err == nil {
				taskTitle = t.Title
			}
		}
		setSheetRow(f, sheet, i+2, []any{i + 1, n.Name, no, name, n.Grade, n.ClassName, ownerName, ownerNo,
			strings.ToUpper(n.Ext), float64(n.SizeBytes) / 1024 / 1024, n.CreatedAt.Format("2006-01-02 15:04:05"), taskTitle, n.SHA256})
	}
	buf, err := f.WriteToBuffer()
	if err != nil {
		response.ServerError(c, "导出失败")
		return
	}
	actor := a.currentUser(c)
	a.audit(c, "FILE", actor.DisplayName()+" · 导出文件清单 · 共 "+strconv.Itoa(len(nodes))+" 项", map[string]any{
		"action": "export_file_list", "total": len(nodes),
	}, actor)
	downloadBytes(c, buf.Bytes(), "文件清单_"+time.Now().Format("20060102_1504")+".xlsx",
		"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
}

// convertOfficeToPDF 调用 LibreOffice 将 Office 文档转为 PDF（可选能力）。
func (a *App) convertOfficeToPDF(node *model.FileNode, dek []byte) (string, func(), error) {
	bin := a.Cfg.SofficeBin
	if _, err := exec.LookPath(bin); err != nil {
		return "", func() {}, fmt.Errorf("未安装 LibreOffice")
	}
	dir, err := os.MkdirTemp("", "qx-preview-*")
	if err != nil {
		return "", func() {}, err
	}
	cleanup := func() { os.RemoveAll(dir) }
	src := filepath.Join(dir, "source"+path.Ext(node.Name))
	out, err := os.Create(src)
	if err != nil {
		cleanup()
		return "", func() {}, err
	}
	if _, err := a.Store.StreamPlain(node.StoragePath, dek, out); err != nil {
		out.Close()
		cleanup()
		return "", func() {}, err
	}
	out.Close()
	pdfDir := filepath.Join(dir, "pdf")
	if err := os.MkdirAll(pdfDir, 0o750); err != nil {
		cleanup()
		return "", func() {}, err
	}
	cmd := exec.Command(bin, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", pdfDir, src)
	if err := cmd.Run(); err != nil {
		cleanup()
		return "", func() {}, err
	}
	matches, _ := filepath.Glob(filepath.Join(pdfDir, "*.pdf"))
	if len(matches) == 0 {
		cleanup()
		return "", func() {}, fmt.Errorf("转换失败")
	}
	return matches[0], cleanup, nil
}
