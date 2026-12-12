package app

import (
	"fmt"
	"image"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/image/draw"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
)

func (a *App) publicSettings(c *gin.Context) {
	s, err := a.settings()
	if err != nil {
		response.OK(c, gin.H{"school_name": "学校团委", "logo_path": "", "favicon_path": ""})
		return
	}
	response.OK(c, gin.H{
		"school_name":  s.SchoolName,
		"logo_path":    s.LogoPath,
		"favicon_path": s.FaviconPath,
		"updated_at":   s.UpdatedAt,
	})
}

func (a *App) getSettings(c *gin.Context) {
	s, err := a.settings()
	if err != nil {
		response.ServerError(c, "读取站点配置失败")
		return
	}
	response.OK(c, gin.H{"settings": s})
}

func (a *App) updateSettings(c *gin.Context) {
	var req struct {
		SchoolName string `json:"school_name"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	name := strings.TrimSpace(req.SchoolName)
	if name == "" || len([]rune(name)) > 60 {
		response.BadRequest(c, "学校名称不能为空且不得超过 60 字")
		return
	}
	s, err := a.settings()
	if err != nil {
		response.ServerError(c, "读取站点配置失败")
		return
	}
	before := s.SchoolName
	if err := a.DB.Model(&model.SiteSetting{}).Where("id = 1").
		Updates(map[string]any{"school_name": name, "updated_by": a.currentUser(c).ID, "updated_at": time.Now()}).Error; err != nil {
		response.ServerError(c, "保存失败")
		return
	}
	a.audit(c, "CONFIG", a.currentUser(c).DisplayName()+" · 修改配置 · 学校名称", map[string]any{
		"item": "school_name", "before": before, "after": name, "action": "update_settings",
	}, a.currentUser(c))
	response.OK(c, gin.H{"school_name": name})
}

// uploadLogo 校验并保存校徽，自动生成多尺寸 Logo 与 Favicon。
func (a *App) uploadLogo(c *gin.Context) {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择校徽图片")
		return
	}
	if fileHeader.Size > 3<<20 {
		response.BadRequest(c, "校徽图片不得超过 3MB")
		return
	}
	f, err := fileHeader.Open()
	if err != nil {
		response.BadRequest(c, "读取图片失败")
		return
	}
	defer f.Close()
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	head = head[:n]
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		response.BadRequest(c, "读取图片失败")
		return
	}
	ext := strings.ToLower(path.Ext(fileHeader.Filename))
	isPNG := n >= 8 && strings.HasPrefix(string(head), "\x89PNG")
	isJPG := n >= 3 && head[0] == 0xFF && head[1] == 0xD8
	isSVG := ext == ".svg" && strings.Contains(strings.ToLower(string(head)), "<svg")
	if !isPNG && !isJPG && !isSVG {
		response.BadRequest(c, "仅支持 PNG / JPG / SVG 格式校徽")
		return
	}
	dir := "_site"
	if err := a.Store.MkdirAll(dir); err != nil {
		response.ServerError(c, "存储目录创建失败")
		return
	}
	var logoRel, faviconRel, mimeType string
	now := time.Now().Unix()
	switch {
	case isSVG:
		logoRel = path.Join(dir, fmt.Sprintf("logo_%d.svg", now))
		faviconRel = logoRel
		mimeType = "image/svg+xml"
		abs, _ := a.Store.Abs(logoRel)
		dst, err := os.Create(abs)
		if err != nil {
			response.ServerError(c, "保存校徽失败")
			return
		}
		if _, err := io.Copy(dst, f); err != nil {
			dst.Close()
			response.ServerError(c, "保存校徽失败")
			return
		}
		dst.Close()
	default:
		src, _, err := image.Decode(f)
		if err != nil {
			response.BadRequest(c, "图片解析失败")
			return
		}
		logoRel = path.Join(dir, fmt.Sprintf("logo_%d.png", now))
		faviconRel = path.Join(dir, fmt.Sprintf("favicon_%d.png", now))
		if err := a.saveScaledPNG(src, logoRel, 512); err != nil {
			response.ServerError(c, "保存校徽失败")
			return
		}
		if err := a.saveScaledPNG(src, faviconRel, 64); err != nil {
			response.ServerError(c, "生成 Favicon 失败")
			return
		}
		mimeType = "image/png"
	}
	_ = mimeType
	old, _ := a.settings()
	if err := a.DB.Model(&model.SiteSetting{}).Where("id = 1").
		Updates(map[string]any{"logo_path": logoRel, "favicon_path": faviconRel,
			"updated_by": a.currentUser(c).ID, "updated_at": time.Now()}).Error; err != nil {
		response.ServerError(c, "保存配置失败")
		return
	}
	if old.LogoPath != "" {
		if p := old.LogoPath; p != logoRel && p != faviconRel {
			_ = a.Store.Remove(p)
		}
		if p := old.FaviconPath; p != logoRel && p != faviconRel && p != old.LogoPath {
			_ = a.Store.Remove(p)
		}
	}
	a.audit(c, "CONFIG", a.currentUser(c).DisplayName()+" · 修改配置 · 校徽", map[string]any{
		"item": "logo", "before": old.LogoPath, "after": logoRel, "action": "update_logo",
	}, a.currentUser(c))
	response.OK(c, gin.H{"logo_path": logoRel, "favicon_path": faviconRel,
		"logo_url": "/api/media/logo", "favicon_url": "/api/media/favicon"})
}

func (a *App) saveScaledPNG(src image.Image, rel string, size int) error {
	dst := image.NewRGBA(image.Rect(0, 0, size, size))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Over, nil)
	abs, err := a.Store.Abs(rel)
	if err != nil {
		return err
	}
	out, err := os.Create(abs)
	if err != nil {
		return err
	}
	defer out.Close()
	return png.Encode(out, dst)
}

func (a *App) logoAsset(c *gin.Context) {
	s, err := a.settings()
	if err != nil || s.LogoPath == "" {
		c.Status(http.StatusNotFound)
		return
	}
	a.serveAsset(c, s.LogoPath)
}

func (a *App) faviconAsset(c *gin.Context) {
	s, err := a.settings()
	if err != nil || s.FaviconPath == "" {
		c.Status(http.StatusNotFound)
		return
	}
	a.serveAsset(c, s.FaviconPath)
}

func (a *App) serveAsset(c *gin.Context, rel string) {
	abs, err := a.Store.Abs(rel)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	f, err := os.Open(abs)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	mimeType := "image/png"
	if strings.HasSuffix(rel, ".svg") {
		mimeType = "image/svg+xml"
	} else if strings.HasSuffix(rel, ".jpg") || strings.HasSuffix(rel, ".jpeg") {
		mimeType = "image/jpeg"
	}
	c.Header("Content-Type", mimeType)
	c.Header("Cache-Control", "public, max-age=86400")
	c.Header("Last-Modified", info.ModTime().UTC().Format(http.TimeFormat))
	http.ServeContent(c.Writer, c.Request, info.Name(), info.ModTime(), f)
}
