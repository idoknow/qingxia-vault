// Package storage 实现本地磁盘加密存储：分块落盘使用 QXV1 容器格式，
// 磁盘上不出现任何明文，读取时在内存中流式解密。
package storage

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
)

const recordHeaderLen = 4 + 12

var (
	ErrBadContainer = errors.New("加密容器格式损坏")
	magic           = []byte("QXV1")
)

type Store struct {
	Root string
	KM   *crypto.KeyManager
}

func New(root string, km *crypto.KeyManager) (*Store, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(abs, 0o750); err != nil {
		return nil, err
	}
	return &Store{Root: abs, KM: km}, nil
}

// Abs 将相对存储路径转为绝对路径，并阻止路径穿越。
func (s *Store) Abs(rel string) (string, error) {
	clean := path.Clean("/" + strings.ReplaceAll(rel, "\\", "/"))
	if strings.Contains(clean, "..") {
		return "", errors.New("非法存储路径")
	}
	abs := filepath.Join(s.Root, filepath.FromSlash(strings.TrimPrefix(clean, "/")))
	if !strings.HasPrefix(abs, s.Root) {
		return "", errors.New("非法存储路径")
	}
	return abs, nil
}

// NewBlobPath 生成 `任务目录/班级目录/uuid.qxv` 形式的物理相对路径。
func (s *Store) NewBlobPath(taskDir, subDir, id string) string {
	return path.Join(taskDir, subDir, id+".qxv")
}

func (s *Store) MkdirAll(rel string) error {
	abs, err := s.Abs(rel)
	if err != nil {
		return err
	}
	return os.MkdirAll(abs, 0o750)
}

func (s *Store) Remove(rel string) error {
	abs, err := s.Abs(rel)
	if err != nil {
		return err
	}
	return os.Remove(abs)
}

// BlobWriter 逐块加密写入容器文件。
type BlobWriter struct {
	f        *os.File
	dek      []byte
	tmpPath  string
	relPath  string
	chunks   int
	finished bool
}

// NewBlobWriter 在临时目录写入，Close 时原子重命名到目标路径。
func (s *Store) NewBlobWriter(relPath string, dek []byte) (*BlobWriter, error) {
	final, err := s.Abs(relPath)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(final), 0o750); err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(final), ".upload-*.part")
	if err != nil {
		return nil, err
	}
	if _, err := tmp.Write(magic); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return nil, err
	}
	return &BlobWriter{f: tmp, dek: dek, tmpPath: tmp.Name(), relPath: relPath}, nil
}

// WriteChunk 加密单个分片并追加到容器。
func (w *BlobWriter) WriteChunk(plain []byte) error {
	nonce, err := crypto.NewNonce()
	if err != nil {
		return err
	}
	ct, err := crypto.EncryptGCMWithNonce(w.dek, plain, nonce)
	if err != nil {
		return err
	}
	var head [recordHeaderLen]byte
	binary.BigEndian.PutUint32(head[:4], uint32(len(ct)))
	copy(head[4:], nonce)
	if _, err := w.f.Write(head[:]); err != nil {
		return err
	}
	if _, err := w.f.Write(ct); err != nil {
		return err
	}
	w.chunks++
	return nil
}

// Abort 放弃写入并清理临时文件。
func (w *BlobWriter) Abort() {
	if w.finished {
		return
	}
	w.finished = true
	w.f.Close()
	os.Remove(w.tmpPath)
}

// Commit 将临时文件同步落盘并原子重命名为最终物理文件。
func (w *BlobWriter) Commit(finalAbs string) error {
	if w.finished {
		return errors.New("写入器已结束")
	}
	if err := w.f.Sync(); err != nil {
		w.Abort()
		return err
	}
	if err := w.f.Close(); err != nil {
		os.Remove(w.tmpPath)
		w.finished = true
		return err
	}
	w.finished = true
	if err := os.Rename(w.tmpPath, finalAbs); err != nil {
		os.Remove(w.tmpPath)
		return err
	}
	return nil
}

// Chunks 返回已写入的分片数量。
func (w *BlobWriter) Chunks() int { return w.chunks }

// BlobReader 顺序读取容器并流式解密。
type BlobReader struct {
	f       *os.File
	dek     []byte
	buf     []byte
	readPos int
	remain  int64
	closed  bool
}

// OpenBlob 打开加密文件用于流式读取。
func (s *Store) OpenBlob(relPath string, dek []byte) (*BlobReader, error) {
	abs, err := s.Abs(relPath)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, err
	}
	head := make([]byte, len(magic))
	if _, err := io.ReadFull(f, head); err != nil || string(head) != string(magic) {
		f.Close()
		return nil, ErrBadContainer
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	return &BlobReader{f: f, dek: dek, remain: st.Size() - int64(len(magic))}, nil
}

func (r *BlobReader) Read(p []byte) (int, error) {
	if r.closed {
		return 0, io.EOF
	}
	if r.readPos >= len(r.buf) {
		if r.remain <= 0 {
			return 0, io.EOF
		}
		if err := r.loadRecord(); err != nil {
			return 0, err
		}
	}
	n := copy(p, r.buf[r.readPos:])
	r.readPos += n
	return n, nil
}

func (r *BlobReader) loadRecord() error {
	var head [recordHeaderLen]byte
	if _, err := io.ReadFull(r.f, head[:]); err != nil {
		return err
	}
	size := binary.BigEndian.Uint32(head[:4])
	if size == 0 || size > 64<<20 {
		return ErrBadContainer
	}
	ct := make([]byte, size)
	if _, err := io.ReadFull(r.f, ct); err != nil {
		return err
	}
	plain, err := crypto.DecryptGCMWithNonce(r.dek, ct, head[4:])
	if err != nil {
		return fmt.Errorf("分片解密失败: %w", err)
	}
	r.buf = plain
	r.readPos = 0
	r.remain -= int64(recordHeaderLen) + int64(size)
	return nil
}

func (r *BlobReader) Close() error {
	if r.closed {
		return nil
	}
	r.closed = true
	return r.f.Close()
}

// ReadPlainRange 解密整个文件并写入 w，用于查杀、校验与打包。
func (s *Store) StreamPlain(relPath string, dek []byte, w io.Writer) (int64, error) {
	r, err := s.OpenBlob(relPath, dek)
	if err != nil {
		return 0, err
	}
	defer r.Close()
	return io.Copy(w, r)
}

var dangerousChars = regexp.MustCompile(`[\x00-\x1f<>:"/\\|?*]+`)

// SecureFileName 洗白文件名，仅保留安全字符并限制长度。
func SecureFileName(name string) string {
	name = strings.TrimSpace(name)
	name = strings.ReplaceAll(name, "..", "")
	name = dangerousChars.ReplaceAllString(name, "_")
	name = strings.Trim(name, ". ")
	if name == "" {
		name = "未命名文件"
	}
	if len(name) > 180 {
		ext := path.Ext(name)
		if len(ext) > 16 {
			ext = ""
		}
		base := strings.TrimSuffix(name, ext)
		if len(base) > 150 {
			base = base[:150]
		}
		name = base + ext
	}
	return name
}

// DirSize 统计目录占用字节数。
func DirSize(root string) int64 {
	var total int64
	_ = filepath.WalkDir(root, func(_ string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if info, err := d.Info(); err == nil {
			total += info.Size()
		}
		return nil
	})
	return total
}
