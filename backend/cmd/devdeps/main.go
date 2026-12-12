// devdeps 仅供本地演示：启动内嵌 PostgreSQL 16 与 miniredis，替代 Docker Compose 依赖。
// 用法：cd backend && go run ./cmd/devdeps
package main

import (
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/alicebob/miniredis/v2"
	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
)

func main() {
	log.SetFlags(log.LstdFlags | log.Lmsgprefix)
	log.SetPrefix("[devdeps] ")

	base := env("QX_DEV_DATA_DIR", "C:/qingxia-dev")
	if err := os.MkdirAll(base, 0o755); err != nil {
		log.Fatalf("创建数据目录失败: %v", err)
	}
	pgPort := 15432
	pg := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Port(uint32(pgPort)).
		Database("qingxia").
		Username("qingxia").
		Password("qingxia").
		DataPath(filepath.Join(base, "pgdata")).
		RuntimePath(filepath.Join(base, "pgruntime")).
		BinariesPath(filepath.Join(base, "pgbin")).
		StartTimeout(60 * time.Second).
		Locale("C").
		Encoding("UTF8").
		Logger(io.Discard))
	if err := pg.Start(); err != nil {
		log.Fatalf("启动内嵌 PostgreSQL 失败: %v", err)
	}
	log.Printf("PostgreSQL 已就绪：127.0.0.1:%d 数据库 qingxia / 用户 qingxia", pgPort)

	mr := miniredis.NewMiniRedis()
	if err := mr.StartAddr("127.0.0.1:16379"); err != nil {
		_ = pg.Stop()
		log.Fatalf("启动内嵌 Redis 失败: %v", err)
	}
	log.Printf("Redis(miniredis) 已就绪：127.0.0.1:16379")

	fmt.Println("READY")
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	log.Println("正在停止内嵌依赖…")
	mr.Close()
	if err := pg.Stop(); err != nil {
		log.Printf("停止 PostgreSQL 失败: %v", err)
	}
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
