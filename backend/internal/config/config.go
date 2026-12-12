package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config 汇总全部运行期配置，统一由环境变量注入（Docker Compose 友好）。
type Config struct {
	Env           string
	HTTPAddr      string
	PublicBaseURL string

	DBDSN string

	RedisAddr     string
	RedisPassword string
	RedisDB       int

	StorageRoot string
	KEKFile     string
	KEKHex      string

	SessionTTL          time.Duration
	LoginMaxFail        int
	BanDuration         time.Duration
	CaptchaTolerancePx  int
	CaptchaMode         string
	EnforceTLS          bool
	AntiBot             bool
	GeoIPEnabled        bool
	GeoIPDBPath         string
	ClamAVEnabled       bool
	ClamAVAddr          string
	ClamAVFailClosed    bool
	AuditRetentionDays  int
	TrashRetentionDays  int
	SofficeBin          string
	BootstrapAdminNo    string
	BootstrapAdminName  string
	BootstrapAdminPass  string
	MaxUploadBytes      int64
	DefaultChunkSize    int64
	AllowDevKEKFallback bool
}

func Load() (*Config, error) {
	c := &Config{
		Env:                 env("QX_ENV", "development"),
		HTTPAddr:            env("QX_HTTP_ADDR", ":8080"),
		PublicBaseURL:       strings.TrimRight(env("QX_PUBLIC_BASE_URL", "http://localhost:8080"), "/"),
		DBDSN:               env("QX_DB_DSN", "postgres://qingxia:qingxia@127.0.0.1:5432/qingxia?sslmode=disable"),
		RedisAddr:           env("QX_REDIS_ADDR", "127.0.0.1:6379"),
		RedisPassword:       env("QX_REDIS_PASSWORD", ""),
		RedisDB:             envInt("QX_REDIS_DB", 0),
		StorageRoot:         env("QX_STORAGE_ROOT", "./data/storage"),
		KEKFile:             env("QX_KEK_FILE", ""),
		KEKHex:              env("QX_KEK_HEX", ""),
		SessionTTL:          time.Duration(envInt("QX_SESSION_TTL_HOURS", 24)) * time.Hour,
		LoginMaxFail:        envInt("QX_LOGIN_MAX_FAIL", 5),
		BanDuration:         time.Duration(envInt("QX_BAN_MINUTES", 30)) * time.Minute,
		CaptchaTolerancePx:  envInt("QX_CAPTCHA_TOLERANCE_PX", 3),
		CaptchaMode:         env("QX_CAPTCHA_MODE", "slide"),
		EnforceTLS:          envBool("QX_ENFORCE_TLS", false),
		AntiBot:             envBool("QX_ANTI_BOT", true),
		GeoIPEnabled:        envBool("QX_GEOIP_ENABLED", false),
		GeoIPDBPath:         env("QX_GEOIP_DB_PATH", ""),
		ClamAVEnabled:       envBool("QX_CLAMAV_ENABLED", false),
		ClamAVAddr:          env("QX_CLAMAV_ADDR", "127.0.0.1:3310"),
		ClamAVFailClosed:    envBool("QX_CLAMAV_FAIL_CLOSED", false),
		AuditRetentionDays:  envInt("QX_AUDIT_RETENTION_DAYS", 7),
		TrashRetentionDays:  envInt("QX_TRASH_RETENTION_DAYS", 14),
		SofficeBin:          env("QX_SOFFICE_BIN", "soffice"),
		BootstrapAdminNo:    env("QX_BOOTSTRAP_ADMIN_NO", "admin"),
		BootstrapAdminName:  env("QX_BOOTSTRAP_ADMIN_NAME", "系统管理员"),
		BootstrapAdminPass:  env("QX_BOOTSTRAP_ADMIN_PASSWORD", ""),
		MaxUploadBytes:      int64(envInt("QX_MAX_UPLOAD_MB", 4096)) << 20,
		DefaultChunkSize:    int64(envInt("QX_CHUNK_SIZE_MB", 4)) << 20,
		AllowDevKEKFallback: envBool("QX_ALLOW_DEV_KEK", true),
	}
	if c.SessionTTL > 24*time.Hour {
		c.SessionTTL = 24 * time.Hour
	}
	if c.SessionTTL <= 0 {
		c.SessionTTL = 24 * time.Hour
	}
	if c.DefaultChunkSize <= 0 {
		c.DefaultChunkSize = 4 << 20
	}
	if c.Env == "production" && c.KEKFile == "" && c.KEKHex == "" {
		return nil, fmt.Errorf("生产环境必须通过 QX_KEK_FILE 或 QX_KEK_HEX 提供 KEK")
	}
	return c, nil
}

func (c *Config) IsProduction() bool { return c.Env == "production" }

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func envBool(key string, def bool) bool {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		switch strings.ToLower(v) {
		case "1", "true", "yes", "on":
			return true
		case "0", "false", "no", "off":
			return false
		}
	}
	return def
}
