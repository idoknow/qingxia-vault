// Package model 定义数据库实体与 JSONB 辅助类型。
package model

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"time"
)

const (
	RoleSuperAdmin = "super_admin"
	RoleCommittee  = "committee"
	RoleSecretary  = "secretary"
	RoleMember     = "member"   // 团员
	RoleActivist   = "activist" // 入团积极分子

	StatusActive   = "active"
	StatusDisabled = "disabled"
	StatusBanned   = "banned"

	TaskActive   = "active"
	TaskClosed   = "closed"
	TaskArchived = "archived"
)

// StudentRoles 是可被任务圈定、可上传材料的学生类角色（身份）。
// 超级管理员与团委为管理身份，不参与材料收集。
func StudentRoles() []string {
	return []string{RoleSecretary, RoleMember, RoleActivist}
}

// IsStudentRole 判断身份是否属于可参与任务的学生身份。
func IsStudentRole(role string) bool {
	switch role {
	case RoleSecretary, RoleMember, RoleActivist:
		return true
	}
	return false
}

type User struct {
	ID                 string    `gorm:"type:uuid;primaryKey" json:"id"`
	StudentNo          string    `gorm:"column:student_no;uniqueIndex;size:64;not null" json:"student_no"`
	Name               string    `gorm:"size:64;not null" json:"name"`
	Grade              string    `gorm:"size:16;not null" json:"grade"`
	ClassName          string    `gorm:"column:class_name;size:64;not null" json:"class_name"`
	Role               string    `gorm:"size:24;not null" json:"role"`
	PasswordHash       string    `gorm:"column:password_hash;not null" json:"-"`
	MustChangePassword bool      `gorm:"column:must_change_password;not null;default:true" json:"must_change_password"`
	Status             string    `gorm:"size:16;not null;default:active" json:"status"`
	BanReason          string    `gorm:"column:ban_reason;size:500" json:"ban_reason"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

func (User) TableName() string { return "users" }

// DisplayName 供审计日志摘要使用。
func (u *User) DisplayName() string {
	if u.Role == RoleSecretary {
		return u.Grade + u.ClassName + " (" + u.Name + ")"
	}
	if u.Name != "" {
		return u.Name
	}
	return u.StudentNo
}

type Task struct {
	ID                string      `gorm:"type:uuid;primaryKey" json:"id"`
	Title             string      `gorm:"size:200;not null" json:"title"`
	StartTime         time.Time   `gorm:"column:start_time;not null" json:"start_time"`
	EndTime           time.Time   `gorm:"column:end_time;not null" json:"end_time"`
	AllowedExtensions StringSlice `gorm:"column:allowed_extensions;type:jsonb;not null;default:'[]'" json:"allowed_extensions"`
	TargetScope       JSONMap     `gorm:"column:target_scope;type:jsonb;not null;default:'{}'" json:"target_scope"`
	RootDir           string      `gorm:"column:root_dir;size:128;not null" json:"root_dir"`
	Status            string      `gorm:"size:16;not null;default:active" json:"status"`
	CreatedBy         string      `gorm:"column:created_by;type:uuid" json:"created_by"`
	CreatedAt         time.Time   `json:"created_at"`
	UpdatedAt         time.Time   `json:"updated_at"`
}

func (Task) TableName() string { return "tasks" }

type TaskSubmission struct {
	ID           string     `gorm:"type:uuid;primaryKey" json:"id"`
	TaskID       string     `gorm:"column:task_id;type:uuid;not null" json:"task_id"`
	UserID       string     `gorm:"column:user_id;type:uuid;not null" json:"user_id"`
	Grade        string     `gorm:"size:16;not null" json:"grade"`
	ClassName    string     `gorm:"column:class_name;size:64;not null" json:"class_name"`
	IsCompleted  bool       `gorm:"column:is_completed;not null;default:false" json:"is_completed"`
	CompletedAt  *time.Time `gorm:"column:completed_at" json:"completed_at"`
	FileCount    int        `gorm:"column:file_count;not null;default:0" json:"file_count"`
	LastUploadAt *time.Time `gorm:"column:last_upload_at" json:"last_upload_at"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

func (TaskSubmission) TableName() string { return "task_submissions" }

type FileNode struct {
	ID           string     `gorm:"type:uuid;primaryKey" json:"id"`
	TaskID       *string    `gorm:"column:task_id;type:uuid;index" json:"task_id"`
	ParentID     *string    `gorm:"column:parent_id;type:uuid;index" json:"parent_id"`
	OwnerUserID  *string    `gorm:"column:owner_user_id;type:uuid;index" json:"owner_user_id"`
	Grade        string     `gorm:"size:16" json:"grade"`
	ClassName    string     `gorm:"column:class_name;size:64" json:"class_name"`
	Name         string     `gorm:"size:255;not null" json:"name"`
	IsDir        bool       `gorm:"column:is_dir;not null;default:false" json:"is_dir"`
	Kind         string     `gorm:"size:24;not null;default:file" json:"kind"` // file|class_folder|committee_folder|task_root|root_folder
	MimeType     string     `gorm:"column:mime_type;size:128" json:"mime_type"`
	Ext          string     `gorm:"size:24" json:"ext"`
	SizeBytes    int64      `gorm:"column:size_bytes;not null;default:0" json:"size_bytes"`
	SHA256       string     `gorm:"column:sha256;size:64" json:"sha256"`
	StoragePath  string     `gorm:"column:storage_path;size:512" json:"storage_path"`
	LogicalPath  string     `gorm:"column:logical_path;size:1024" json:"logical_path"`
	EncryptedDEK []byte     `gorm:"column:encrypted_dek" json:"-"`
	IsDeleted    bool       `gorm:"column:is_deleted;not null;default:false;index" json:"is_deleted"`
	DeletedAt    *time.Time `gorm:"column:deleted_at" json:"deleted_at"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

func (FileNode) TableName() string { return "file_nodes" }

type MatchRule struct {
	ID         string    `gorm:"type:uuid;primaryKey" json:"id"`
	TaskID     string    `gorm:"column:task_id;type:uuid;not null;index" json:"task_id"`
	Name       string    `gorm:"size:120;not null" json:"name"`
	RuleType   string    `gorm:"column:rule_type;size:32;not null" json:"rule_type"`
	Pattern    string    `gorm:"size:512" json:"pattern"`
	RosterData JSONList  `gorm:"column:roster_data;type:jsonb;not null;default:'[]'" json:"roster_data"`
	CreatedBy  string    `gorm:"column:created_by;type:uuid" json:"created_by"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

func (MatchRule) TableName() string { return "match_rules" }

type AuditLog struct {
	ID          string    `gorm:"type:uuid;primaryKey" json:"id"`
	Category    string    `gorm:"size:32;not null;index" json:"category"`
	Summary     string    `gorm:"size:512;not null" json:"summary"`
	ActorID     string    `gorm:"column:actor_id;type:uuid" json:"actor_id"`
	ActorLabel  string    `gorm:"column:actor_label;size:128" json:"actor_label"`
	Detail      JSONMap   `gorm:"type:jsonb;not null;default:'{}'" json:"detail"`
	IP          string    `gorm:"column:ip;size:64" json:"ip"`
	Device      string    `gorm:"size:128" json:"device"`
	Browser     string    `gorm:"size:128" json:"browser"`
	Fingerprint string    `gorm:"size:128" json:"fingerprint"`
	CreatedAt   time.Time `gorm:"index" json:"created_at"`
}

func (AuditLog) TableName() string { return "audit_logs" }

type SiteSetting struct {
	ID          int       `gorm:"primaryKey" json:"id"`
	SchoolName  string    `gorm:"column:school_name;size:200;not null" json:"school_name"`
	LogoPath    string    `gorm:"column:logo_path;size:512" json:"logo_path"`
	FaviconPath string    `gorm:"column:favicon_path;size:512" json:"favicon_path"`
	// 以下三项为空时沿用环境变量默认值。
	EnforceHTTPS       *bool     `gorm:"column:enforce_https" json:"enforce_https"`
	TrashRetentionDays *int      `gorm:"column:trash_retention_days" json:"trash_retention_days"`
	AuditRetentionDays *int      `gorm:"column:audit_retention_days" json:"audit_retention_days"`
	UpdatedBy   string    `gorm:"column:updated_by;type:uuid" json:"updated_by"`
	UpdatedAt   time.Time `json:"updated_at"`
}

func (SiteSetting) TableName() string { return "site_settings" }

type UploadSession struct {
	ID           string    `gorm:"type:uuid;primaryKey" json:"id"`
	TaskID       *string   `gorm:"column:task_id;type:uuid" json:"task_id"`
	UserID       string    `gorm:"column:user_id;type:uuid;not null" json:"user_id"`
	FolderID     *string   `gorm:"column:folder_id;type:uuid" json:"folder_id"`
	FileName     string    `gorm:"column:file_name;size:255;not null" json:"file_name"`
	SizeBytes    int64     `gorm:"column:size_bytes;not null" json:"size_bytes"`
	SHA256       string    `gorm:"column:sha256;size:64" json:"sha256"`
	ChunkSize    int64     `gorm:"column:chunk_size;not null" json:"chunk_size"`
	TotalChunks  int       `gorm:"column:total_chunks;not null" json:"total_chunks"`
	EncryptedDEK []byte    `gorm:"column:encrypted_dek" json:"-"`
	Status       string    `gorm:"size:24;not null;default:pending" json:"status"`
	FileNodeID   *string   `gorm:"column:file_node_id;type:uuid" json:"file_node_id"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

func (UploadSession) TableName() string { return "upload_sessions" }

type TrafficDaily struct {
	Day           string    `gorm:"column:day;type:date;primaryKey" json:"day"`
	UploadBytes   int64     `gorm:"column:upload_bytes;not null;default:0" json:"upload_bytes"`
	DownloadBytes int64     `gorm:"column:download_bytes;not null;default:0" json:"download_bytes"`
	UpdatedAt     time.Time `json:"updated_at"`
}

func (TrafficDaily) TableName() string { return "traffic_daily" }

// ---------- JSONB 辅助类型 ----------

type StringSlice []string

func (s StringSlice) Value() (driver.Value, error) {
	if s == nil {
		return "[]", nil
	}
	b, err := json.Marshal([]string(s))
	return string(b), err
}

func (s *StringSlice) Scan(v any) error {
	if v == nil {
		*s = StringSlice{}
		return nil
	}
	var raw []byte
	switch t := v.(type) {
	case []byte:
		raw = t
	case string:
		raw = []byte(t)
	default:
		return errors.New("无法解析 JSONB 字符串数组")
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil {
		return err
	}
	*s = out
	return nil
}

type JSONMap map[string]any

func (m JSONMap) Value() (driver.Value, error) {
	if m == nil {
		return "{}", nil
	}
	b, err := json.Marshal(map[string]any(m))
	return string(b), err
}

func (m *JSONMap) Scan(v any) error {
	if v == nil {
		*m = JSONMap{}
		return nil
	}
	var raw []byte
	switch t := v.(type) {
	case []byte:
		raw = t
	case string:
		raw = []byte(t)
	default:
		return errors.New("无法解析 JSONB 对象")
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return err
	}
	*m = out
	return nil
}

type JSONList []map[string]any

func (l JSONList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, err := json.Marshal([]map[string]any(l))
	return string(b), err
}

func (l *JSONList) Scan(v any) error {
	if v == nil {
		*l = JSONList{}
		return nil
	}
	var raw []byte
	switch t := v.(type) {
	case []byte:
		raw = t
	case string:
		raw = []byte(t)
	default:
		return errors.New("无法解析 JSONB 数组")
	}
	var out []map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return err
	}
	*l = out
	return nil
}

// ProfileRequest 个人资料修改申请（姓名 / 年级 / 班级），审核通过后才写入 users。
type ProfileRequest struct {
	ID           string     `gorm:"type:uuid;primaryKey" json:"id"`
	UserID       string     `gorm:"column:user_id;type:uuid;not null" json:"user_id"`
	OldName      string     `gorm:"column:old_name" json:"old_name"`
	OldGrade     string     `gorm:"column:old_grade" json:"old_grade"`
	OldClassName string     `gorm:"column:old_class_name" json:"old_class_name"`
	NewName      string     `gorm:"column:new_name" json:"new_name"`
	NewGrade     string     `gorm:"column:new_grade" json:"new_grade"`
	NewClassName string     `gorm:"column:new_class_name" json:"new_class_name"`
	Reason       string     `gorm:"column:reason" json:"reason"`
	Status       string     `gorm:"column:status" json:"status"`
	ReviewerID   *string    `gorm:"column:reviewer_id;type:uuid" json:"reviewer_id"`
	ReviewNote   string     `gorm:"column:review_note" json:"review_note"`
	CreatedAt    time.Time  `json:"created_at"`
	ReviewedAt   *time.Time `gorm:"column:reviewed_at" json:"reviewed_at"`
}

func (ProfileRequest) TableName() string { return "profile_requests" }
