// Package migrations 以 embed 方式携带 SQL 迁移文件，供 golang-migrate 的 iofs 源读取。
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
