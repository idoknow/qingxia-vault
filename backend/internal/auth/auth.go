// Package auth 实现 JWT + Redis 会话双重校验，会话有效期严格不超过 24 小时。
package auth

import (
	"context"
	crand "crypto/rand"
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/redis/go-redis/v9"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

var ErrSessionExpired = errors.New("会话已过期")

type Claims struct {
	UserID string `json:"uid"`
	Role   string `json:"role"`
	SID    string `json:"sid"`
	jwt.RegisteredClaims
}

type Manager struct {
	secret []byte
	ttl    time.Duration
	rdb    *redis.Client
}

func NewManager(secret []byte, ttl time.Duration, rdb *redis.Client) *Manager {
	return &Manager{secret: secret, ttl: ttl, rdb: rdb}
}

func (m *Manager) TTL() time.Duration { return m.ttl }

func sessionKey(sid string) string { return "sess:" + sid }

// Issue 创建 Redis 会话并签发 JWT。
func (m *Manager) Issue(ctx context.Context, user *model.User) (string, string, time.Time, error) {
	sid, err := randomSID()
	if err != nil {
		return "", "", time.Time{}, err
	}
	now := time.Now()
	exp := now.Add(m.ttl)
	if err := m.rdb.Set(ctx, sessionKey(sid), user.ID, m.ttl).Err(); err != nil {
		return "", "", time.Time{}, err
	}
	claims := Claims{
		UserID: user.ID,
		Role:   user.Role,
		SID:    sid,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(exp),
			Issuer:    "qingxia-vault",
			Subject:   user.ID,
		},
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(m.secret)
	if err != nil {
		return "", "", time.Time{}, err
	}
	return token, sid, exp, nil
}

// Validate 校验 JWT 签名与 Redis 会话是否同时有效。
func (m *Manager) Validate(ctx context.Context, token string) (*Claims, error) {
	claims := &Claims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		if t.Method.Alg() != jwt.SigningMethodHS256.Alg() {
			return nil, fmt.Errorf("不支持的签名算法: %s", t.Method.Alg())
		}
		return m.secret, nil
	}, jwt.WithIssuer("qingxia-vault"), jwt.WithExpirationRequired())
	if err != nil || !parsed.Valid {
		return nil, ErrSessionExpired
	}
	if claims.SID == "" || claims.UserID == "" {
		return nil, ErrSessionExpired
	}
	uid, err := m.rdb.Get(ctx, sessionKey(claims.SID)).Result()
	if err != nil || uid != claims.UserID {
		return nil, ErrSessionExpired
	}
	return claims, nil
}

// RefreshTTL 在用户活跃时同步续期 Redis 会话（不延长 JWT 过期时间）。
func (m *Manager) RefreshTTL(ctx context.Context, sid string, remaining time.Duration) {
	if sid == "" || remaining <= 0 {
		return
	}
	_ = m.rdb.Expire(ctx, sessionKey(sid), remaining).Err()
}

// Revoke 主动吊销会话。
func (m *Manager) Revoke(ctx context.Context, sid string) {
	if sid == "" {
		return
	}
	_ = m.rdb.Del(ctx, sessionKey(sid)).Err()
}

func randomSID() (string, error) {
	b := make([]byte, 24)
	if _, err := crand.Read(b); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", b), nil
}
