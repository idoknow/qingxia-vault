package app

import (
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

func jsonUnmarshal(raw []byte, v any) error { return json.Unmarshal(raw, v) }

var dirUnsafe = regexp.MustCompile(`[^\p{L}\p{N}_\-]+`)

// classDirName 生成物理班级目录名，如 2026级_3班_20260301。
func classDirName(grade, className, studentNo string) string {
	raw := fmt.Sprintf("%s_%s_%s", grade, className, studentNo)
	raw = strings.ReplaceAll(raw, "级", "级")
	raw = dirUnsafe.ReplaceAllString(raw, "_")
	raw = strings.Trim(raw, "_")
	if raw == "" {
		raw = "class"
	}
	return raw
}

// ensureTaskRoot 返回任务根目录节点，必要时创建。
func (a *App) ensureTaskRoot(task *model.Task) (*model.FileNode, error) {
	var root model.FileNode
	err := a.DB.Where("task_id = ? AND kind = ? AND is_deleted = false", task.ID, "task_root").First(&root).Error
	if err == nil {
		return &root, nil
	}
	if err != gorm.ErrRecordNotFound {
		return nil, err
	}
	if err := a.Store.MkdirAll(path.Join(task.RootDir, "_committee_custom")); err != nil {
		return nil, err
	}
	root = model.FileNode{
		ID: uuid.NewString(), TaskID: &task.ID, Name: task.Title, IsDir: true, Kind: "task_root",
		LogicalPath: task.Title,
	}
	if err := a.DB.Create(&root).Error; err != nil {
		return nil, err
	}
	return &root, nil
}

// ensureClassFolder 为团支书创建/获取班级目录节点。
func (a *App) ensureClassFolder(task *model.Task, u *model.User) (*model.FileNode, error) {
	var folder model.FileNode
	err := a.DB.Where("task_id = ? AND kind = ? AND owner_user_id = ? AND is_deleted = false",
		task.ID, "class_folder", u.ID).First(&folder).Error
	if err == nil {
		return &folder, nil
	}
	if err != gorm.ErrRecordNotFound {
		return nil, err
	}
	root, err := a.ensureTaskRoot(task)
	if err != nil {
		return nil, err
	}
	name := classDirName(u.Grade, u.ClassName, u.StudentNo)
	if err := a.Store.MkdirAll(path.Join(task.RootDir, name)); err != nil {
		return nil, err
	}
	folder = model.FileNode{
		ID: uuid.NewString(), TaskID: &task.ID, ParentID: &root.ID, OwnerUserID: &u.ID,
		Grade: u.Grade, ClassName: u.ClassName, Name: name, IsDir: true, Kind: "class_folder",
		LogicalPath: task.Title + "/" + name,
	}
	if err := a.DB.Create(&folder).Error; err != nil {
		return nil, err
	}
	return &folder, nil
}

// rebuildLogicalPath 递归拼装节点逻辑路径（用于移动/复制后的展示）。
func (a *App) rebuildLogicalPath(node *model.FileNode, newName string) string {
	segments := []string{}
	cur := node
	guard := 0
	for cur != nil && guard < 32 {
		name := cur.Name
		if cur.ID == node.ID && newName != "" {
			name = newName
		}
		segments = append([]string{name}, segments...)
		if cur.ParentID == nil {
			break
		}
		var parent model.FileNode
		if err := a.DB.First(&parent, "id = ?", *cur.ParentID).Error; err != nil {
			break
		}
		cur = &parent
		guard++
	}
	return strings.Join(segments, "/")
}

func strPtr(v string) *string { return &v }
