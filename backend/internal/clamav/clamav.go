// Package clamav 以最简协议对接 clamd 的 INSTREAM 接口，用于上传文件病毒扫描。
package clamav

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"time"
)

type Scanner struct {
	Addr       string
	Enabled    bool
	FailClosed bool
	Timeout    time.Duration
}

// Scan 将内容流式送入 clamd 扫描；命中病毒返回错误。
func (s *Scanner) Scan(r io.Reader) error {
	if s == nil || !s.Enabled {
		return nil
	}
	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	conn, err := net.DialTimeout("tcp", s.Addr, 5*time.Second)
	if err != nil {
		return s.transportError(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(timeout))

	if _, err := conn.Write([]byte("zINSTREAM\x00")); err != nil {
		return s.transportError(err)
	}
	buf := make([]byte, 64*1024)
	for {
		n, rerr := r.Read(buf)
		if n > 0 {
			var size [4]byte
			binary.BigEndian.PutUint32(size[:], uint32(n))
			if _, werr := conn.Write(size[:]); werr != nil {
				return s.transportError(werr)
			}
			if _, werr := conn.Write(buf[:n]); werr != nil {
				return s.transportError(werr)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return rerr
		}
	}
	if _, err := conn.Write([]byte{0, 0, 0, 0}); err != nil {
		return s.transportError(err)
	}
	resp, err := bufio.NewReader(conn).ReadString(0)
	if err != nil {
		return s.transportError(err)
	}
	resp = strings.TrimRight(resp, "\x00\r\n")
	if strings.HasSuffix(resp, "OK") {
		return nil
	}
	if strings.Contains(resp, "FOUND") {
		return fmt.Errorf("病毒扫描命中风险：%s", resp)
	}
	return s.transportError(errors.New(resp))
}

func (s *Scanner) transportError(err error) error {
	if s.FailClosed {
		return fmt.Errorf("病毒扫描服务不可用：%w", err)
	}
	return nil
}
