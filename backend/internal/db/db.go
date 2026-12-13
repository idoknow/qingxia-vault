// Package db 负责 PostgreSQL / Redis 连接、迁移与首次引导。
package db

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/idoknow/qingxia-vault/backend/internal/config"
	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/migrations"
)

// OpenPostgres 建立 GORM 连接池。
func OpenPostgres(cfg *config.Config) (*gorm.DB, error) {
	gcfg := &gorm.Config{PrepareStmt: false}
	if !cfg.IsProduction() {
		gcfg.Logger = logger.Default.LogMode(logger.Warn)
	} else {
		gcfg.Logger = logger.Default.LogMode(logger.Error)
	}
	var lastErr error
	for i := 0; i < 20; i++ {
		gdb, err := gorm.Open(postgres.Open(cfg.DBDSN), gcfg)
		if err == nil {
			sqlDB, dbErr := gdb.DB()
			if dbErr == nil {
				sqlDB.SetMaxOpenConns(40)
				sqlDB.SetMaxIdleConns(10)
				sqlDB.SetConnMaxLifetime(time.Hour)
				if pingErr := sqlDB.Ping(); pingErr == nil {
					return gdb, nil
				} else {
					lastErr = pingErr
				}
			} else {
				lastErr = dbErr
			}
		} else {
			lastErr = err
		}
		time.Sleep(2 * time.Second)
	}
	return nil, fmt.Errorf("连接 PostgreSQL 失败: %w", lastErr)
}

// Migrate 使用 golang-migrate 应用版本化 Schema。
func Migrate(dsn string) error {
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		return fmt.Errorf("加载迁移文件失败: %w", err)
	}
	url := dsn
	switch {
	case strings.HasPrefix(url, "postgres://"):
		url = "pgx5://" + strings.TrimPrefix(url, "postgres://")
	case strings.HasPrefix(url, "postgresql://"):
		url = "pgx5://" + strings.TrimPrefix(url, "postgresql://")
	}
	m, err := migrate.NewWithSourceInstance("iofs", src, url)
	if err != nil {
		return fmt.Errorf("初始化迁移器失败: %w", err)
	}
	defer func() { _, _ = m.Close() }()
	// 上次迁移失败会把库标记为 dirty。PostgreSQL 的多语句迁移在单个隐式事务中执行，
	// 失败时已整体回滚，因此可安全回退到上一个版本后重试一次。
	if version, dirty, verr := m.Version(); verr == nil && dirty {
		prev := int(version) - 1
		if prev < 1 {
			prev = -1
		}
		log.Printf("[migrate] 检测到版本 %d 处于 dirty 状态，回退到 %d 后重试", version, prev)
		if err := m.Force(prev); err != nil {
			return fmt.Errorf("重置 dirty 迁移版本失败: %w", err)
		}
	}
	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("执行迁移失败: %w", err)
	}
	return nil
}

// OpenRedis 建立 Redis 连接。
func OpenRedis(cfg *config.Config) (*redis.Client, error) {
	rdb := redis.NewClient(&redis.Options{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
		DB:       cfg.RedisDB,
	})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := rdb.Ping(ctx).Err(); err != nil {
		return nil, fmt.Errorf("连接 Redis 失败: %w", err)
	}
	return rdb, nil
}

// BootstrapAdmin 在 users 表为空时创建超级管理员，并返回一次性初始密码。
func BootstrapAdmin(gdb *gorm.DB, cfg *config.Config) (string, error) {
	var count int64
	if err := gdb.Model(&model.User{}).Count(&count).Error; err != nil {
		return "", err
	}
	if count > 0 {
		return "", nil
	}
	password := cfg.BootstrapAdminPass
	if password == "" {
		p, err := crypto.RandomPassword()
		if err != nil {
			return "", err
		}
		password = p
	}
	hash, err := crypto.HashPassword(password)
	if err != nil {
		return "", err
	}
	admin := model.User{
		ID:                 uuid.NewString(),
		StudentNo:          cfg.BootstrapAdminNo,
		Name:               cfg.BootstrapAdminName,
		Grade:              "2026级",
		ClassName:          "团委",
		Role:               model.RoleSuperAdmin,
		PasswordHash:       hash,
		MustChangePassword: true,
		Status:             model.StatusActive,
	}
	if err := gdb.Create(&admin).Error; err != nil {
		return "", err
	}
	log.Printf("[bootstrap] 已创建超级管理员 %s，初始密码：%s（首次登录需强制改密）", admin.StudentNo, password)
	return password, nil
}

// EnsureSettings 保证站点配置行存在。
func EnsureSettings(gdb *gorm.DB) error {
	var s model.SiteSetting
	err := gdb.First(&s, 1).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return gdb.Create(&model.SiteSetting{ID: 1, SchoolName: "学校团委"}).Error
	}
	return err
}
