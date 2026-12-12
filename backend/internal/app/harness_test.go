//go:build integration

package app

import (
	"fmt"
	"io"
	"net"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/clamav"
	"github.com/idoknow/qingxia-vault/backend/internal/config"
	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/db"
	"github.com/idoknow/qingxia-vault/backend/internal/geo"
	"github.com/idoknow/qingxia-vault/backend/internal/metrics"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/storage"
)

// harness 是集成测试的共享上下文：HTTP 服务、数据库与 Redis 句柄。
type harness struct {
	t      *testing.T
	server *httptest.Server
	gdb    *gorm.DB
	rdb    *redis.Client
}

// freePort 申请一个空闲端口，避免与本地开发实例冲突。
func freePort(t *testing.T) uint32 {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("申请空闲端口失败: %v", err)
	}
	defer l.Close()
	return uint32(l.Addr().(*net.TCPAddr).Port)
}

// newHarness 启动内嵌 PostgreSQL + miniredis，完成迁移与超管引导，
// 供各集成用例复用；资源通过 t.Cleanup 回收。
func newHarness(t *testing.T) *harness {
	t.Helper()
	if testing.Short() {
		t.Skip("integration test skipped in -short")
	}
	dataDir := t.TempDir()
	pgPort := freePort(t)
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Port(pgPort).
		Database("qingxia_test").
		Username("qingxia").
		Password("qingxia").
		DataPath(filepath.Join(dataDir, "pgdata")).
		RuntimePath(filepath.Join(dataDir, "runtime")).
		BinariesPath(filepath.Join(dataDir, "bin")).
		Logger(io.Discard))
	if err := pg.Start(); err != nil {
		t.Fatalf("启动内嵌 PostgreSQL 失败: %v", err)
	}
	t.Cleanup(func() { _ = pg.Stop() })

	dsn := fmt.Sprintf("postgres://qingxia:qingxia@127.0.0.1:%d/qingxia_test?sslmode=disable", pgPort)
	if err := db.Migrate(dsn); err != nil {
		t.Fatalf("迁移失败: %v", err)
	}
	gdb, err := db.OpenPostgres(&config.Config{DBDSN: dsn})
	if err != nil {
		t.Fatalf("连接数据库失败: %v", err)
	}
	if err := db.EnsureSettings(gdb); err != nil {
		t.Fatalf("初始化站点配置失败: %v", err)
	}

	mr, err := miniredis.Run()
	if err != nil {
		t.Fatalf("启动 miniredis 失败: %v", err)
	}
	t.Cleanup(mr.Close)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})

	storageRoot := t.TempDir()
	km, err := crypto.NewKeyManager("", "", true)
	if err != nil {
		t.Fatalf("KEK 初始化失败: %v", err)
	}
	store, err := storage.New(storageRoot, km)
	if err != nil {
		t.Fatalf("存储初始化失败: %v", err)
	}
	geoFilter, _ := geo.Open("", false)

	cfg := &config.Config{
		Env:                "test",
		DBDSN:              dsn,
		StorageRoot:        storageRoot,
		SessionTTL:         24 * time.Hour,
		LoginMaxFail:       5,
		BanDuration:        30 * time.Minute,
		CaptchaTolerancePx: 3,
		AntiBot:            true,
		TrashRetentionDays: 14,
		AuditRetentionDays: 7,
		MaxUploadBytes:     64 << 20,
		DefaultChunkSize:   1 << 20,
		BootstrapAdminNo:   "admin",
		BootstrapAdminPass: "InitPass!2026",
		BootstrapAdminName: "系统管理员",
	}
	application := New(cfg, gdb, rdb, km, store, geoFilter, metrics.New(storageRoot),
		&clamav.Scanner{Enabled: false})
	server := httptest.NewServer(application.Engine)
	t.Cleanup(server.Close)

	if _, err := db.BootstrapAdmin(gdb, cfg); err != nil {
		t.Fatalf("引导超管失败: %v", err)
	}
	gdb.Model(&model.User{}).Where("student_no = ?", "admin").Update("must_change_password", false)

	return &harness{t: t, server: server, gdb: gdb, rdb: rdb}
}
