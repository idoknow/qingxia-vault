package security

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func chromeUA() string {
	return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
}

func reqWith(headers map[string]string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/api/identity-types", nil)
	r.Host = "192.168.31.145:5180"
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	return r
}

// 局域网 HTTP 访问（非安全上下文）：浏览器不带 Sec-CH-UA / Sec-Fetch-*，只带同源 Referer，
// 必须放行，否则整个应用在局域网下全部接口被拒。
func TestLooksAutomatedAllowsInsecureContextBrowser(t *testing.T) {
	r := reqWith(map[string]string{
		"User-Agent":      chromeUA(),
		"Accept-Language": "zh-CN,zh;q=0.9",
		"Referer":         "http://192.168.31.145:5180/app/files",
	})
	if LooksAutomated(r) {
		t.Fatal("局域网 HTTP 浏览器（同源 Referer、无 UA-CH）应放行")
	}
}

// 安全上下文：带 Sec-CH-UA 的 Chromium 应放行。
func TestLooksAutomatedAllowsSecureContextBrowser(t *testing.T) {
	r := reqWith(map[string]string{
		"User-Agent":      chromeUA(),
		"Accept-Language": "zh-CN,zh;q=0.9",
		"Sec-CH-UA":       `"Chromium";v="131", "Not_A Brand";v="24"`,
	})
	if LooksAutomated(r) {
		t.Fatal("带 Sec-CH-UA 的浏览器请求应放行")
	}
}

// 伪造 Chrome UA 的脚本：既无 UA-CH 也无 Referer，应拦截。
func TestLooksAutomatedBlocksFakeChrome(t *testing.T) {
	r := reqWith(map[string]string{
		"User-Agent":      chromeUA(),
		"Accept-Language": "zh-CN,zh;q=0.9",
	})
	if !LooksAutomated(r) {
		t.Fatal("无任何浏览器证据的伪造 Chrome UA 应拦截")
	}
}

// 跨源 Referer 不算浏览器证据，应拦截。
func TestLooksAutomatedBlocksCrossOriginReferer(t *testing.T) {
	r := reqWith(map[string]string{
		"User-Agent":      chromeUA(),
		"Accept-Language": "zh-CN,zh;q=0.9",
		"Referer":         "http://evil.example.com/attack",
	})
	if !LooksAutomated(r) {
		t.Fatal("跨源 Referer 不应作为浏览器证据")
	}
}

// 无头浏览器 UA 与带 Headless 的 UA-CH 仍需拦截。
func TestLooksAutomatedBlocksHeadless(t *testing.T) {
	r := reqWith(map[string]string{
		"User-Agent":      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0 Safari/537.36",
		"Accept-Language": "zh-CN,zh;q=0.9",
		"Referer":         "http://192.168.31.145:5180/login",
	})
	if !LooksAutomated(r) {
		t.Fatal("HeadlessChrome 应拦截")
	}

	r2 := reqWith(map[string]string{
		"User-Agent":      chromeUA(),
		"Accept-Language": "zh-CN,zh;q=0.9",
		"Sec-CH-UA":       `"HeadlessChrome";v="131"`,
	})
	if !LooksAutomated(r2) {
		t.Fatal("Sec-CH-UA 含 Headless 应拦截")
	}
}

// 常见自动化客户端仍需拦截（即使带了 Referer）。
func TestLooksAutomatedBlocksKnownBots(t *testing.T) {
	for _, ua := range []string{
		"python-requests/2.31.0",
		"curl/8.4.0",
		"Go-http-client/2.0",
		"Mozilla/5.0 (Windows NT 10.0) selenium/4.0",
	} {
		r := reqWith(map[string]string{
			"User-Agent":      ua,
			"Accept-Language": "zh-CN",
			"Referer":         "http://192.168.31.145:5180/login",
			"Sec-Fetch-Mode":  "cors",
		})
		if !LooksAutomated(r) {
			t.Fatalf("已知自动化客户端应拦截：%s", ua)
		}
	}
}

// /api 路径缺少 Accept-Language 仍需拦截。
func TestLooksAutomatedBlocksMissingAcceptLanguage(t *testing.T) {
	r := reqWith(map[string]string{
		"User-Agent": chromeUA(),
		"Sec-CH-UA":  `"Chromium";v="131"`,
	})
	if !LooksAutomated(r) {
		t.Fatal("/api 请求缺少 Accept-Language 应拦截")
	}
}
