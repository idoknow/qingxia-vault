package security

import (
	"fmt"
	"strings"
	"unicode"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

var weakPasswords = map[string]struct{}{
	"123456": {}, "12345678": {}, "123456789": {}, "1234567890": {}, "password": {},
	"passw0rd": {}, "qwerty": {}, "qwerty123": {}, "abc123456": {}, "admin123": {},
	"administrator": {}, "iloveyou": {}, "welcome": {}, "letmein": {}, "monkey": {},
	"1qaz2wsx": {}, "qazwsx": {}, "zxcvbnm": {}, "asdfgh": {}, "qwer1234": {},
	"woaini1314": {}, "a123456789": {}, "123qweasd": {}, "qq123456": {}, "aa123456": {},
}

var sequences = []string{
	"0123456789", "9876543210", "abcdefghijklmnopqrstuvwxyz", "zyxwvutsrqponmlkjihgfedcba",
	"qwertyuiop", "poiuytrewq", "asdfghjkl", "lkjhgfdsa", "zxcvbnm", "mnbvcxz",
}

// CheckPasswordStrength 返回不满足的规则说明，空切片表示通过。
// 规则：≥10 位，大写/小写/数字/特殊字符至少三类，
// 不含学号、不含连续数字或键盘序列、不含内置弱口令。
func CheckPasswordStrength(password string, user *model.User) []string {
	var problems []string
	if len([]rune(password)) < 10 {
		problems = append(problems, "密码长度不得少于 10 位")
	}
	if len(password) > 128 {
		problems = append(problems, "密码长度不得超过 128 位")
	}
	var hasUpper, hasLower, hasDigit, hasSpecial bool
	for _, r := range password {
		switch {
		case unicode.IsUpper(r):
			hasUpper = true
		case unicode.IsLower(r):
			hasLower = true
		case unicode.IsDigit(r):
			hasDigit = true
		case unicode.IsPunct(r) || unicode.IsSymbol(r):
			hasSpecial = true
		}
	}
	classes := 0
	for _, ok := range []bool{hasUpper, hasLower, hasDigit, hasSpecial} {
		if ok {
			classes++
		}
	}
	if classes < 3 {
		problems = append(problems, "必须包含大写字母、小写字母、数字、特殊字符中的至少三类")
	}
	if user != nil && user.StudentNo != "" && strings.Contains(password, user.StudentNo) {
		problems = append(problems, "密码不得包含本人学号")
	}
	if user != nil && user.Name != "" && strings.Contains(password, user.Name) {
		problems = append(problems, "密码不得包含本人姓名")
	}
	lower := strings.ToLower(password)
	if _, bad := weakPasswords[lower]; bad {
		problems = append(problems, "密码过于常见，请更换")
	}
	seqHit := false
	for _, seq := range sequences {
		for i := 0; i+6 <= len(seq); i++ {
			if strings.Contains(lower, seq[i:i+6]) {
				seqHit = true
				break
			}
		}
		if seqHit {
			break
		}
	}
	if seqHit {
		problems = append(problems, "密码不得包含连续数字或键盘序列")
	}
	if hasRun(lengthLongestRun(password), 4) {
		problems = append(problems, "密码不得包含 4 位以上重复字符")
	}
	return problems
}

func lengthLongestRun(s string) int {
	longest, cur := 1, 1
	for i := 1; i < len(s); i++ {
		if s[i] == s[i-1] {
			cur++
			if cur > longest {
				longest = cur
			}
		} else {
			cur = 1
		}
	}
	return longest
}

func hasRun(n, threshold int) bool { return n >= threshold }

// DescribeProblems 将问题列表合并为易读提示。
func DescribeProblems(problems []string) string {
	if len(problems) == 0 {
		return ""
	}
	return fmt.Sprintf("密码不符合安全策略：%s", strings.Join(problems, "；"))
}
