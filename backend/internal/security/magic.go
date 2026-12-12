package security

import (
	"bytes"
	"fmt"
	"path"
	"strings"
)

// SafeExtensions 是系统全局安全白名单（任务可在此范围内进一步收窄）。
var SafeExtensions = map[string]bool{
	"pdf": true, "doc": true, "docx": true, "xls": true, "xlsx": true,
	"ppt": true, "pptx": true, "txt": true, "md": true, "csv": true,
	"jpg": true, "jpeg": true, "png": true, "webp": true, "gif": true,
	"zip": true, "rar": true, "7z": true,
}

// DangerousExtensions 无论白名单如何配置都禁止上传。
var DangerousExtensions = map[string]bool{
	"exe": true, "bat": true, "cmd": true, "sh": true, "bash": true,
	"php": true, "jsp": true, "jspx": true, "asp": true, "aspx": true,
	"js": true, "mjs": true, "cjs": true, "vbs": true, "vbe": true,
	"ps1": true, "psm1": true, "jar": true, "msi": true, "dll": true,
	"com": true, "scr": true, "hta": true, "cgi": true, "pl": true,
	"py": true, "rb": true, "war": true, "so": true, "bin": true,
	"html": true, "htm": true, "svg": true,
}

// NormalizeExt 统一小写并去掉前导点。
func NormalizeExt(ext string) string {
	ext = strings.ToLower(strings.TrimSpace(ext))
	return strings.TrimPrefix(ext, ".")
}

// ExtOf 从文件名提取扩展名。
func ExtOf(name string) string {
	return NormalizeExt(path.Ext(name))
}

// ValidateExtension 校验全局白名单、危险后缀与任务级扩展名限制。
func ValidateExtension(ext string, allowed []string) error {
	ext = NormalizeExt(ext)
	if ext == "" {
		return fmt.Errorf("文件缺少扩展名")
	}
	if DangerousExtensions[ext] {
		return fmt.Errorf("禁止上传可执行或脚本文件（.%s）", ext)
	}
	if !SafeExtensions[ext] {
		return fmt.Errorf("不支持的文件类型：.%s", ext)
	}
	if len(allowed) > 0 {
		ok := false
		for _, a := range allowed {
			if NormalizeExt(a) == ext {
				ok = true
				break
			}
		}
		if !ok {
			return fmt.Errorf("该任务仅允许上传：%s", strings.Join(allowed, "、"))
		}
	}
	return nil
}

// SniffMagic 校验文件头魔数，阻止改后缀伪装上传。
func SniffMagic(ext string, head []byte) error {
	ext = NormalizeExt(ext)
	if len(head) < 8 {
		if ext == "txt" || ext == "md" || ext == "csv" {
			return nil
		}
		return fmt.Errorf("文件内容为空或过短")
	}
	check := func(sig []byte) bool { return bytes.HasPrefix(head, sig) }
	switch ext {
	case "pdf":
		if !check([]byte("%PDF")) {
			return fmt.Errorf("文件头与 .pdf 扩展名不符")
		}
	case "docx", "xlsx", "pptx", "zip":
		if !(check([]byte{'P', 'K', 3, 4}) || check([]byte{'P', 'K', 5, 6}) || check([]byte{'P', 'K', 7, 8})) {
			return fmt.Errorf("文件头与 .%s 扩展名不符", ext)
		}
	case "doc", "xls", "ppt":
		if !check([]byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}) {
			return fmt.Errorf("文件头与 .%s 扩展名不符", ext)
		}
	case "jpg", "jpeg":
		if !check([]byte{0xFF, 0xD8, 0xFF}) {
			return fmt.Errorf("文件头与 .jpg 扩展名不符")
		}
	case "png":
		if !check([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
			return fmt.Errorf("文件头与 .png 扩展名不符")
		}
	case "gif":
		if !(check([]byte("GIF87a")) || check([]byte("GIF89a"))) {
			return fmt.Errorf("文件头与 .gif 扩展名不符")
		}
	case "webp":
		if len(head) < 12 || string(head[:4]) != "RIFF" || string(head[8:12]) != "WEBP" {
			return fmt.Errorf("文件头与 .webp 扩展名不符")
		}
	case "rar":
		if !check([]byte{'R', 'a', 'r', '!', 0x1A, 0x07}) {
			return fmt.Errorf("文件头与 .rar 扩展名不符")
		}
	case "7z":
		if !check([]byte{'7', 'z', 0xBC, 0xAF, 0x27, 0x1C}) {
			return fmt.Errorf("文件头与 .7z 扩展名不符")
		}
	case "txt", "md", "csv":
		if bytes.IndexByte(head, 0) >= 0 {
			return fmt.Errorf("文本文件包含二进制内容")
		}
	}
	return nil
}

// MimeOf 返回粗略 MIME 类型，用于前端预览选择。
func MimeOf(ext string) string {
	switch NormalizeExt(ext) {
	case "pdf":
		return "application/pdf"
	case "doc":
		return "application/msword"
	case "docx":
		return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	case "xls":
		return "application/vnd.ms-excel"
	case "xlsx":
		return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	case "ppt":
		return "application/vnd.ms-powerpoint"
	case "pptx":
		return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
	case "jpg", "jpeg":
		return "image/jpeg"
	case "png":
		return "image/png"
	case "webp":
		return "image/webp"
	case "gif":
		return "image/gif"
	case "zip":
		return "application/zip"
	case "rar":
		return "application/vnd.rar"
	case "7z":
		return "application/x-7z-compressed"
	case "txt", "md", "csv":
		return "text/plain; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}
