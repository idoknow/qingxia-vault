// Package crypto 提供密码哈希、对称加解密、密钥托管与随机凭证生成能力。
package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"strings"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/hkdf"
)

const (
	argonMemory  = 64 * 1024
	argonTime    = 3
	argonThreads = 2
	argonKeyLen  = 32
	saltLen      = 16
)

var ErrInvalidHash = errors.New("密码哈希格式不正确")

// HashPassword 使用 Argon2id 生成 PHC 字符串，数据库中只保存该哈希。
func HashPassword(password string) (string, error) {
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, argonMemory, argonTime, argonThreads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key)), nil
}

// VerifyPassword 常量时间校验密码。
func VerifyPassword(encoded, password string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var memory uint32
	var iterations uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &threads); err != nil {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, iterations, memory, threads, uint32(len(want)))
	if len(got) != len(want) {
		return false
	}
	var diff byte
	for i := range got {
		diff |= got[i] ^ want[i]
	}
	return diff == 0
}

// KeyManager 托管系统主密钥 KEK，并对文件级 DEK 做信封加密。
type KeyManager struct {
	kek []byte
}

func NewKeyManager(kekFile, kekHex string, allowDevFallback bool) (*KeyManager, error) {
	var raw []byte
	switch {
	case kekFile != "":
		data, err := os.ReadFile(kekFile)
		if err != nil {
			return nil, fmt.Errorf("读取 KEK 文件失败: %w", err)
		}
		raw = []byte(strings.TrimSpace(string(data)))
	case kekHex != "":
		raw = []byte(strings.TrimSpace(kekHex))
	default:
		if !allowDevFallback {
			return nil, errors.New("未配置 KEK")
		}
		// 开发环境回退：基于固定口令派生，仅用于本地调试。
		sum := sha256.Sum256([]byte("qingxia-dev-kek-do-not-use-in-production"))
		return &KeyManager{kek: sum[:]}, nil
	}
	key, err := decodeKey(raw)
	if err != nil {
		return nil, err
	}
	return &KeyManager{kek: key}, nil
}

func decodeKey(raw []byte) ([]byte, error) {
	s := string(raw)
	if len(s) == 64 {
		if b, err := hex.DecodeString(s); err == nil && len(b) == 32 {
			return b, nil
		}
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	if len(raw) == 32 {
		return raw, nil
	}
	return nil, fmt.Errorf("KEK 必须是 32 字节原始值、64 位 hex 或 base64")
}

// Derive 基于 HKDF 从 KEK 派生子密钥（用于 JWT 签名、下载令牌等）。
func (km *KeyManager) Derive(label string, length int) []byte {
	h := hkdf.New(sha256.New, km.kek, nil, []byte(label))
	out := make([]byte, length)
	_, _ = io.ReadFull(h, out)
	return out
}

// NewDEK 生成文件级数据密钥。
func NewDEK() ([]byte, error) {
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		return nil, err
	}
	return k, nil
}

// WrapDEK 用 KEK 加密 DEK（nonce||ciphertext，AES-256-GCM）。
func (km *KeyManager) WrapDEK(dek []byte) ([]byte, error) {
	return EncryptGCM(km.kek, dek)
}

// UnwrapDEK 解出 DEK。
func (km *KeyManager) UnwrapDEK(wrapped []byte) ([]byte, error) {
	return DecryptGCM(km.kek, wrapped)
}

// EncryptGCM 使用 AES-256-GCM 加密，输出 nonce(12) || ciphertext || tag。
func EncryptGCM(key, plaintext []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plaintext, nil), nil
}

// EncryptGCMWithNonce 使用指定 nonce 加密（分块落盘时逐块生成）。
func EncryptGCMWithNonce(key, plaintext, nonce []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(nonce) != gcm.NonceSize() {
		return nil, errors.New("nonce 长度错误")
	}
	return gcm.Seal(nil, nonce, plaintext, nil), nil
}

// DecryptGCM 解析 nonce 前缀并解密。
func DecryptGCM(key, payload []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	ns := gcm.NonceSize()
	if len(payload) < ns+16 {
		return nil, errors.New("密文长度不足")
	}
	return gcm.Open(nil, payload[:ns], payload[ns:], nil)
}

// DecryptGCMWithNonce 指定 nonce 解密。
func DecryptGCMWithNonce(key, ciphertext, nonce []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return gcm.Open(nil, nonce, ciphertext, nil)
}

// NewNonce 生成 12 字节 GCM nonce。
func NewNonce() ([]byte, error) {
	n := make([]byte, 12)
	_, err := rand.Read(n)
	return n, err
}

// RandomHex 生成 n 字节随机数的 hex 字符串。
func RandomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

const passwordAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*"

// RandomPassword 生成 12 位初始密码，保证包含大小写字母、数字与特殊字符。
func RandomPassword() (string, error) {
	upper := "ABCDEFGHJKLMNPQRSTUVWXYZ"
	lower := "abcdefghijkmnpqrstuvwxyz"
	digits := "23456789"
	special := "!@#$%^&*"
	all := upper + lower + digits + special
	out := make([]byte, 12)
	sets := []string{upper, lower, digits, special}
	for i, set := range sets {
		ch, err := randomChar(set)
		if err != nil {
			return "", err
		}
		out[i] = ch
	}
	for i := len(sets); i < len(out); i++ {
		ch, err := randomChar(all)
		if err != nil {
			return "", err
		}
		out[i] = ch
	}
	// Fisher-Yates 洗牌，避免固定位置分布规律。
	for i := len(out) - 1; i > 0; i-- {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return "", err
		}
		j := int(n.Int64())
		out[i], out[j] = out[j], out[i]
	}
	return string(out), nil
}

func randomChar(set string) (byte, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(int64(len(set))))
	if err != nil {
		return 0, err
	}
	return set[n.Int64()], nil
}

// SHA256Bytes 返回十六进制摘要。
func SHA256Bytes(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
