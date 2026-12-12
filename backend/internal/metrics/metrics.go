// Package metrics 以 5 秒为周期采集系统负载、磁盘与延迟指标，并提供流量计数。
package metrics

import (
	"context"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/load"
	"github.com/shirou/gopsutil/v4/mem"
)

type Sample struct {
	At         time.Time `json:"at"`
	CPU        float64   `json:"cpu"`
	Memory     float64   `json:"memory"`
	Load1      float64   `json:"load1"`
	Load5      float64   `json:"load5"`
	Load15     float64   `json:"load15"`
	LatencyP95 float64   `json:"latency_p95"`
}

type DiskUsage struct {
	TotalBytes uint64  `json:"total_bytes"`
	UsedBytes  uint64  `json:"used_bytes"`
	FreeBytes  uint64  `json:"free_bytes"`
	UsedPct    float64 `json:"used_pct"`
}

type Collector struct {
	storageRoot string

	mu        sync.RWMutex
	samples   []Sample
	latencies []float64

	uploadBytes   atomic.Int64
	downloadBytes atomic.Int64
	requests      atomic.Int64
}

func New(storageRoot string) *Collector {
	return &Collector{storageRoot: storageRoot, samples: make([]Sample, 0, 240)}
}

// Run 周期采集，直到 ctx 结束。
func (c *Collector) Run(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	c.collect()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			c.collect()
		}
	}
}

func (c *Collector) collect() {
	s := Sample{At: time.Now(), LatencyP95: c.P95()}
	if pcts, err := cpu.Percent(0, false); err == nil && len(pcts) > 0 {
		s.CPU = round2(pcts[0])
	}
	if vm, err := mem.VirtualMemory(); err == nil {
		s.Memory = round2(vm.UsedPercent)
	}
	if avg, err := load.Avg(); err == nil {
		s.Load1, s.Load5, s.Load15 = round2(avg.Load1), round2(avg.Load5), round2(avg.Load15)
	}
	c.mu.Lock()
	c.samples = append(c.samples, s)
	if len(c.samples) > 240 {
		c.samples = c.samples[len(c.samples)-240:]
	}
	c.mu.Unlock()
}

// ObserveRequest 记录一次 API 耗时（毫秒）。
func (c *Collector) ObserveRequest(d time.Duration) {
	c.requests.Add(1)
	ms := float64(d.Microseconds()) / 1000
	c.mu.Lock()
	c.latencies = append(c.latencies, ms)
	if len(c.latencies) > 600 {
		c.latencies = c.latencies[len(c.latencies)-600:]
	}
	c.mu.Unlock()
}

func (c *Collector) AddUpload(n int64)   { c.uploadBytes.Add(n) }
func (c *Collector) AddDownload(n int64) { c.downloadBytes.Add(n) }

func (c *Collector) Traffic() (up, down, requests int64) {
	return c.uploadBytes.Load(), c.downloadBytes.Load(), c.requests.Load()
}

// P95 返回最近窗口内的 P95 延迟（毫秒）。
func (c *Collector) P95() float64 {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.latencies) == 0 {
		return 0
	}
	cp := make([]float64, len(c.latencies))
	copy(cp, c.latencies)
	sort.Float64s(cp)
	idx := int(float64(len(cp)) * 0.95)
	if idx >= len(cp) {
		idx = len(cp) - 1
	}
	return round2(cp[idx])
}

func (c *Collector) Current() Sample {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.samples) == 0 {
		return Sample{At: time.Now()}
	}
	s := c.samples[len(c.samples)-1]
	s.LatencyP95 = c.P95()
	return s
}

func (c *Collector) History(limit int) []Sample {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if limit <= 0 || limit > len(c.samples) {
		limit = len(c.samples)
	}
	out := make([]Sample, limit)
	copy(out, c.samples[len(c.samples)-limit:])
	return out
}

// Disk 返回存储卷容量信息。
func (c *Collector) Disk() DiskUsage {
	u, err := disk.Usage(c.storageRoot)
	if err != nil {
		return DiskUsage{}
	}
	return DiskUsage{
		TotalBytes: u.Total,
		UsedBytes:  u.Used,
		FreeBytes:  u.Free,
		UsedPct:    round2(u.UsedPercent),
	}
}

func round2(v float64) float64 {
	return float64(int(v*100+0.5)) / 100
}
