package storage

import (
	"bytes"
	"io"
	"testing"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
)

func TestBlobRoundTrip(t *testing.T) {
	dir := t.TempDir()
	store, err := New(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	dek, err := crypto.NewDEK()
	if err != nil {
		t.Fatal(err)
	}
	rel := store.NewBlobPath("task_1", "2026级_3班_20260301", "file-1")
	writer, err := store.NewBlobWriter(rel, dek)
	if err != nil {
		t.Fatal(err)
	}
	chunks := [][]byte{[]byte("第一块内容"), bytes.Repeat([]byte("A"), 1024)}
	for _, chunk := range chunks {
		if err := writer.WriteChunk(chunk); err != nil {
			t.Fatal(err)
		}
	}
	abs, err := store.Abs(rel)
	if err != nil {
		t.Fatal(err)
	}
	if err := writer.Commit(abs); err != nil {
		t.Fatal(err)
	}

	reader, err := store.OpenBlob(rel, dek)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	got, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	want := append(append([]byte{}, chunks[0]...), chunks[1]...)
	if !bytes.Equal(got, want) {
		t.Fatalf("解密内容不一致：%d != %d", len(got), len(want))
	}

	// 使用错误密钥必须解密失败，验证静态加密有效。
	wrong, _ := crypto.NewDEK()
	badReader, err := store.OpenBlob(rel, wrong)
	if err != nil {
		t.Fatal(err)
	}
	defer badReader.Close()
	if _, err := io.ReadAll(badReader); err == nil {
		t.Fatal("错误密钥不应成功解密")
	}
}

func TestSecureFileName(t *testing.T) {
	cases := map[string]string{
		"../../etc/passwd": "_etc_passwd",
		"正常文件.pdf":         "正常文件.pdf",
		"a\x00b.txt":       "a_b.txt",
	}
	for in, want := range cases {
		if got := SecureFileName(in); got != want {
			t.Errorf("SecureFileName(%q)=%q, want %q", in, got, want)
		}
	}
}
