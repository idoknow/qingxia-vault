// Package geo 提供基于离线 GeoLite2 数据库的地域访问控制。
package geo

import (
	"errors"
	"fmt"
	"net"
	"os"

	"github.com/oschwald/maxminddb-golang"
)

type Filter struct {
	db      *maxminddb.Reader
	enabled bool
}

type countryRecord struct {
	Country struct {
		ISOCode string `maxminddb:"iso_code"`
	} `maxminddb:"country"`
}

// Open 加载 GeoLite2-Country.mmdb；enabled 为 false 时直接放行。
func Open(path string, enabled bool) (*Filter, error) {
	if !enabled {
		return &Filter{enabled: false}, nil
	}
	if path == "" {
		return nil, errors.New("已启用地域限制但未配置 QX_GEOIP_DB_PATH")
	}
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("GeoIP 数据库不存在: %w", err)
	}
	rdb, err := maxminddb.Open(path)
	if err != nil {
		return nil, fmt.Errorf("加载 GeoIP 数据库失败: %w", err)
	}
	return &Filter{db: rdb, enabled: true}, nil
}

// Allowed 仅放行中国大陆 IP 与内网保留地址。
func (f *Filter) Allowed(ipStr string) bool {
	if f == nil || !f.enabled {
		return true
	}
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return false
	}
	if isPrivate(ip) {
		return true
	}
	var rec countryRecord
	if err := f.db.Lookup(ip, &rec); err != nil {
		return false
	}
	return rec.Country.ISOCode == "CN"
}

func (f *Filter) Close() error {
	if f == nil || f.db == nil {
		return nil
	}
	return f.db.Close()
}

var privateBlocks = func() []*net.IPNet {
	cidrs := []string{
		"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8",
		"169.254.0.0/16", "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10",
	}
	out := make([]*net.IPNet, 0, len(cidrs))
	for _, c := range cidrs {
		_, n, err := net.ParseCIDR(c)
		if err == nil {
			out = append(out, n)
		}
	}
	return out
}()

func isPrivate(ip net.IP) bool {
	for _, n := range privateBlocks {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}
