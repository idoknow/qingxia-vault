package app

import (
	"testing"

	"github.com/gin-gonic/gin"
)

// 验证 Gin 路由树在“静态段 + 参数段”混用时不会冲突（文件管理器 / 账号管理依赖此模式）。
func TestRouteTreeCompatibility(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	api := r.Group("/api")
	files := api.Group("/files")
	files.GET("", func(c *gin.Context) {})
	files.GET("/trash", func(c *gin.Context) {})
	files.GET("/folders", func(c *gin.Context) {})
	files.POST("/folders", func(c *gin.Context) {})
	files.GET("/:id", func(c *gin.Context) {})
	files.PATCH("/:id", func(c *gin.Context) {})
	files.GET("/:id/preview", func(c *gin.Context) {})
	files.POST("/:id/copy", func(c *gin.Context) {})
	files.POST("/delete", func(c *gin.Context) {})

	users := api.Group("/users")
	users.GET("", func(c *gin.Context) {})
	users.POST("", func(c *gin.Context) {})
	users.POST("/batch", func(c *gin.Context) {})
	users.POST("/import/preview", func(c *gin.Context) {})
	users.POST("/import/commit", func(c *gin.Context) {})
	users.PATCH("/:id", func(c *gin.Context) {})
	users.POST("/:id/reset-password", func(c *gin.Context) {})
	users.DELETE("/:id", func(c *gin.Context) {})

	t.Log("路由注册成功，无冲突")
}
