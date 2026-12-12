// 青匣 QingXia — 学校团委文件收集系统后端入口。
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/idoknow/qingxia-vault/backend/internal/app"
	"github.com/idoknow/qingxia-vault/backend/internal/clamav"
	"github.com/idoknow/qingxia-vault/backend/internal/config"
	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/db"
	"github.com/idoknow/qingxia-vault/backend/internal/geo"
	"github.com/idoknow/qingxia-vault/backend/internal/metrics"
	"github.com/idoknow/qingxia-vault/backend/internal/storage"
)

func main() {
	log.SetFlags(log.LstdFlags | log.Lmsgprefix)
	log.SetPrefix("[qingxia] ")

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("配置加载失败: %v", err)
	}

	if err := db.Migrate(cfg.DBDSN); err != nil {
		log.Fatalf("数据库迁移失败: %v", err)
	}
	gdb, err := db.OpenPostgres(cfg)
	if err != nil {
		log.Fatalf("数据库连接失败: %v", err)
	}
	if err := db.EnsureSettings(gdb); err != nil {
		log.Printf("站点配置初始化失败: %v", err)
	}
	if initial, err := db.BootstrapAdmin(gdb, cfg); err != nil {
		log.Printf("超级管理员初始化失败: %v", err)
	} else if initial != "" {
		log.Printf("请使用账号 %s / %s 登录并立即修改密码", cfg.BootstrapAdminNo, initial)
	}

	rdb, err := db.OpenRedis(cfg)
	if err != nil {
		log.Fatalf("Redis 连接失败: %v", err)
	}
	km, err := crypto.NewKeyManager(cfg.KEKFile, cfg.KEKHex, cfg.AllowDevKEKFallback)
	if err != nil {
		log.Fatalf("密钥托管初始化失败: %v", err)
	}
	store, err := storage.New(cfg.StorageRoot, km)
	if err != nil {
		log.Fatalf("存储初始化失败: %v", err)
	}
	geoFilter, err := geo.Open(cfg.GeoIPDBPath, cfg.GeoIPEnabled)
	if err != nil {
		log.Printf("地域限制不可用，已降级放行: %v", err)
		geoFilter, _ = geo.Open("", false)
	}
	collector := metrics.New(store.Root)
	clam := &clamav.Scanner{Addr: cfg.ClamAVAddr, Enabled: cfg.ClamAVEnabled, FailClosed: cfg.ClamAVFailClosed}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go collector.Run(ctx)

	application := app.New(cfg, gdb, rdb, km, store, geoFilter, collector, clam)
	application.StartJobs(ctx)

	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           application.Engine,
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	go func() {
		log.Printf("青匣后端已启动，监听 %s（环境：%s）", cfg.HTTPAddr, cfg.Env)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("HTTP 服务异常退出: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	log.Println("收到退出信号，正在优雅关闭…")
	cancel()
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer shutdownCancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("优雅关闭失败: %v", err)
	}
	_ = geoFilter.Close()
	_ = rdb.Close()
	if sqlDB, err := gdb.DB(); err == nil {
		_ = sqlDB.Close()
	}
	log.Println("已退出")
}
