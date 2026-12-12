package security

import (
	"context"
	"time"

	"github.com/redis/go-redis/v9"
)

// Guard 实现失败锁定与指纹/IP 双维度封禁。
type Guard struct {
	rdb     *redis.Client
	maxFail int
	banFor  time.Duration
}

func NewGuard(rdb *redis.Client, maxFail int, banFor time.Duration) *Guard {
	if maxFail <= 0 {
		maxFail = 5
	}
	if banFor <= 0 {
		banFor = 30 * time.Minute
	}
	return &Guard{rdb: rdb, maxFail: maxFail, banFor: banFor}
}

func fpKey(fp string) string  { return "ban:fp:" + fp }
func ipKey(ip string) string  { return "ban:ip:" + ip }
func failKey(k string) string { return "fail:" + k }

// Check 返回剩余封禁时长；0 表示未被封禁。
func (g *Guard) Check(ctx context.Context, fp, ip string) time.Duration {
	var remaining time.Duration
	keys := []string{}
	if fp != "" {
		keys = append(keys, fpKey(fp))
	}
	if ip != "" {
		keys = append(keys, ipKey(ip))
	}
	if len(keys) == 0 {
		return 0
	}
	for _, key := range keys {
		ttl, err := g.rdb.PTTL(ctx, key).Result()
		if err != nil {
			continue
		}
		if ttl > remaining {
			remaining = ttl
		}
	}
	if remaining < 0 {
		return 0
	}
	return remaining
}

// Fail 记录一次失败，达到阈值时触发封禁。
func (g *Guard) Fail(ctx context.Context, fp, ip string) (time.Duration, bool) {
	window := g.banFor * 2
	var subjects []string
	if fp != "" {
		subjects = append(subjects, "fp:"+fp)
	}
	if ip != "" {
		subjects = append(subjects, "ip:"+ip)
	}
	if len(subjects) == 0 {
		return 0, false
	}
	pipe := g.rdb.Pipeline()
	incs := make([]*redis.IntCmd, 0, len(subjects))
	for _, s := range subjects {
		key := failKey(s)
		inc := pipe.Incr(ctx, key)
		pipe.Expire(ctx, key, window)
		incs = append(incs, inc)
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return 0, false
	}
	var max int64
	for _, inc := range incs {
		if v := inc.Val(); v > max {
			max = v
		}
	}
	if max < int64(g.maxFail) {
		return 0, false
	}
	banPipe := g.rdb.Pipeline()
	for _, s := range subjects {
		banPipe.Set(ctx, failKey(s), 0, time.Second)
		banPipe.Del(ctx, failKey(s))
	}
	if fp != "" {
		banPipe.Set(ctx, fpKey(fp), time.Now().Unix(), g.banFor)
	}
	if ip != "" {
		banPipe.Set(ctx, ipKey(ip), time.Now().Unix(), g.banFor)
	}
	_, _ = banPipe.Exec(ctx)
	return g.banFor, true
}

// Reset 登录成功后清除失败计数。
func (g *Guard) Reset(ctx context.Context, fp, ip string) {
	keys := []string{}
	if fp != "" {
		keys = append(keys, failKey("fp:"+fp))
	}
	if ip != "" {
		keys = append(keys, failKey("ip:"+ip))
	}
	if len(keys) > 0 {
		_ = g.rdb.Del(ctx, keys...).Err()
	}
}
