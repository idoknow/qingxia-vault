package security

import (
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

var botUAList = []string{
	"headlesschrome", "phantomjs", "selenium", "webdriver", "puppeteer",
	"playwright", "python-requests", "python-urllib", "aiohttp", "httpx",
	"curl/", "wget", "go-http-client", "okhttp", "apache-httpclient",
	"scrapy", "httpclient", "phantom", "slimerjs", "htmlunit",
}

// ClientIP 从反向代理头中解析真实客户端 IP。
func ClientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		ip := strings.TrimSpace(parts[0])
		if net.ParseIP(ip) != nil {
			return ip
		}
	}
	if rip := r.Header.Get("X-Real-IP"); rip != "" {
		if net.ParseIP(strings.TrimSpace(rip)) != nil {
			return strings.TrimSpace(rip)
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// chromeBrowserEvidence 判断 Chromium 请求是否来自真实浏览器。
//
// 局域网 HTTP 部署（如 http://192.168.x.x:5180）时浏览器处于非安全上下文，
// 既不发送 Sec-CH-UA 也不发送 Sec-Fetch-*，但一定会带上页面来源 Referer。
// 因此这里按「Sec-CH-UA / Sec-Fetch-Mode / 同源 Referer」任一存在即认定为浏览器，
// 避免误杀正常的局域网访问；curl、python-requests、go-http-client 三者通常都没有同源 Referer。
func chromeBrowserEvidence(r *http.Request) bool {
	if r.Header.Get("Sec-CH-UA") != "" {
		return true
	}
	if r.Header.Get("Sec-Fetch-Mode") != "" {
		return true
	}
	ref := r.Header.Get("Referer")
	if ref == "" {
		return false
	}
	u, err := url.Parse(ref)
	if err != nil || u.Host == "" {
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}

// LooksAutomated 基于请求头特征识别无头浏览器与自动化客户端。
func LooksAutomated(r *http.Request) bool {
	ua := strings.ToLower(r.UserAgent())
	if ua == "" {
		return true
	}
	for _, b := range botUAList {
		if strings.Contains(ua, b) {
			return true
		}
	}
	if strings.Contains(ua, "electron") || strings.Contains(ua, "node-fetch") {
		return true
	}
	ch := r.Header.Get("Sec-CH-UA")
	if strings.Contains(ch, "Headless") {
		return true
	}
	if strings.HasPrefix(r.URL.Path, "/api/") && r.Header.Get("Accept-Language") == "" {
		return true
	}
	// Chromium 系浏览器需要有真实浏览器证据
	if strings.Contains(ua, "chrome/") && !chromeBrowserEvidence(r) {
		return true
	}
	return false
}

var browserPatterns = []struct {
	name string
	re   *regexp.Regexp
}{
	{"Edge", regexp.MustCompile(`Edg/([\d.]+)`)},
	{"Chrome", regexp.MustCompile(`Chrome/([\d.]+)`)},
	{"Firefox", regexp.MustCompile(`Firefox/([\d.]+)`)},
	{"Safari", regexp.MustCompile(`Version/([\d.]+).*Safari`)},
}

// DescribeClient 生成审计日志中使用的浏览器与设备描述。
func DescribeClient(ua string) (browser, device string) {
	browser = "未知浏览器"
	for _, p := range browserPatterns {
		if m := p.re.FindStringSubmatch(ua); len(m) > 1 {
			browser = p.name + " " + m[1]
			break
		}
	}
	lower := strings.ToLower(ua)
	var osName string
	switch {
	case strings.Contains(lower, "windows nt 10"):
		osName = "Windows 10/11"
	case strings.Contains(lower, "windows nt 6.3"):
		osName = "Windows 8.1"
	case strings.Contains(lower, "windows"):
		osName = "Windows"
	case strings.Contains(lower, "android"):
		osName = "Android"
	case strings.Contains(lower, "iphone"):
		osName = "iOS (iPhone)"
	case strings.Contains(lower, "ipad"):
		osName = "iPadOS"
	case strings.Contains(lower, "mac os x"):
		osName = "macOS"
	case strings.Contains(lower, "linux"):
		osName = "Linux"
	default:
		osName = "未知系统"
	}
	kind := "Desktop"
	if strings.Contains(lower, "mobile") || strings.Contains(lower, "android") || strings.Contains(lower, "iphone") {
		kind = "Mobile"
	}
	return browser, osName + " / " + kind
}

// SafeRedirect 仅允许站内相对路径，防止开放重定向。
func SafeRedirect(target string) string {
	if target == "" || !strings.HasPrefix(target, "/") || strings.HasPrefix(target, "//") {
		return "/"
	}
	return target
}
