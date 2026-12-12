package security

import (
	"testing"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

func TestPasswordPolicy(t *testing.T) {
	user := &model.User{StudentNo: "20260301", Name: "张三"}
	cases := []struct {
		pw   string
		want bool
	}{
		{"Qx!2026Vault#9", true},
		{"short1A!", false},
		{"alllowercase1", false},
		{"Qx!20260301abc", false}, // 含学号
		{"Qx!123456abcD", false},  // 连续数字
		{"Qx!aaaaAAA1#", false},   // 4 位重复
		{"password123", false},
	}
	for _, c := range cases {
		problems := CheckPasswordStrength(c.pw, user)
		if (len(problems) == 0) != c.want {
			t.Errorf("密码 %q 校验结果不符：%v", c.pw, problems)
		}
	}
}

func TestValidateExtension(t *testing.T) {
	if err := ValidateExtension("pdf", nil); err != nil {
		t.Errorf("pdf 应被允许: %v", err)
	}
	if err := ValidateExtension("exe", nil); err == nil {
		t.Error("exe 必须被拒绝")
	}
	if err := ValidateExtension("pdf", []string{"docx"}); err == nil {
		t.Error("任务级白名单应拒绝 pdf")
	}
}

func TestSniffMagic(t *testing.T) {
	if err := SniffMagic("pdf", []byte("%PDF-1.7 something")); err != nil {
		t.Errorf("合法 PDF 被拒: %v", err)
	}
	if err := SniffMagic("pdf", []byte("<?php echo 1; ?>")); err == nil {
		t.Error("伪装 PDF 必须被拒绝")
	}
	if err := SniffMagic("docx", []byte{'P', 'K', 3, 4, 0, 0, 0, 0}); err != nil {
		t.Errorf("合法 docx 被拒: %v", err)
	}
}

func TestAnalyzeTrack(t *testing.T) {
	human := []Point{
		{0, 0, 0}, {6, 1, 40}, {18, 2, 90}, {34, 1, 140}, {52, 3, 200},
		{70, 2, 280}, {86, 2, 390}, {96, 1, 520}, {100, 2, 700},
	}
	if err := analyzeTrack(human, 100); err != nil {
		t.Errorf("自然轨迹被误判: %v", err)
	}
	bot := []Point{{0, 0, 0}, {25, 0, 50}, {50, 0, 100}, {75, 0, 150}, {100, 0, 200}}
	if err := analyzeTrack(bot, 100); err == nil {
		t.Error("匀速直线轨迹必须被拒绝")
	}
}
