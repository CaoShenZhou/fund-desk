package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

const (
	maxPortfolioBytes = 2_000_000
	maxQuantity       = 1_000_000_000_000
	maxDailyFen       = 1_000_000_000
	maxRevision       = 9_007_199_254_740_991
	maxNAV            = 1_000_000
	minNAV            = 0.000001
)

var chinaTime = time.FixedZone("UTC+8", 8*60*60)

var errWriteBusy = errors.New("数据文件正在写入，请稍后再试")

var errDataDirectoryInUse = errors.New("这个数据目录已被另一个基金持仓台实例使用，请先停止另一种启动方式")

type quote struct {
	NAV      float64  `json:"nav"`
	Date     string   `json:"date"`
	Previous *float64 `json:"previous"`
	Source   string   `json:"source"`
	Adjusted bool     `json:"adjusted"`
}

type position struct {
	Code     string   `json:"code"`
	Name     *string  `json:"name"`
	Shares   float64  `json:"shares"`
	Cost     *float64 `json:"cost"`
	DailyFen int64    `json:"dailyFen"`
	Quote    *quote   `json:"quote"`
}

type portfolio struct {
	Version   int        `json:"version"`
	Positions []position `json:"positions"`
	Revision  *int64     `json:"revision"`
}

type inputError string

func (e inputError) Error() string { return string(e) }

type revisionConflict struct{ current portfolio }

func (*revisionConflict) Error() string {
	return "另一页面已更新持仓，已加载最新数据，请核对后再保存"
}

func validCode(code string) bool {
	if len(code) != 6 {
		return false
	}
	for _, char := range code {
		if char < '0' || char > '9' {
			return false
		}
	}
	return true
}

func bounded(value, lower, upper float64) bool {
	return value >= lower && value <= upper
}

func (q *quote) normalize() error {
	if !bounded(q.NAV, minNAV, maxNAV) {
		return inputError("单位净值无效")
	}
	date, err := time.Parse(time.DateOnly, q.Date)
	if err != nil || q.Date != date.Format(time.DateOnly) {
		return inputError("净值日期无效")
	}
	if q.Date > time.Now().In(chinaTime).Format(time.DateOnly) {
		return inputError("净值日期不能在未来")
	}
	if q.Previous != nil && !bounded(*q.Previous, minNAV, maxNAV) {
		return inputError("上一期净值无效")
	}
	if q.Adjusted {
		q.Previous = nil
	}
	if q.Source != "online" {
		q.Source = "manual"
	}
	return nil
}

func (p *portfolio) normalize() error {
	if p.Version != 1 || p.Positions == nil || len(p.Positions) > 200 {
		return inputError("持仓文件格式无效，或超过 200 只基金")
	}
	if p.Revision != nil && (*p.Revision < 0 || *p.Revision > maxRevision) {
		return inputError("保存版本号无效")
	}

	seen := make(map[string]bool, len(p.Positions))
	for i := range p.Positions {
		record := &p.Positions[i]
		if !validCode(record.Code) || seen[record.Code] {
			return inputError("备份含无效或重复的基金代码")
		}
		if record.Name == nil || len(utf16.Encode([]rune(*record.Name))) > 100 {
			return inputError("基金名称无效")
		}
		*record.Name = strings.TrimSpace(*record.Name)
		if !bounded(record.Shares, minNAV, maxQuantity) || record.Cost == nil ||
			!bounded(*record.Cost, 0, maxQuantity) {
			return inputError("基金份额或成本无效")
		}
		if record.DailyFen < 0 || record.DailyFen > maxDailyFen {
			return inputError("定投金额无效")
		}
		if record.Quote != nil {
			if err := record.Quote.normalize(); err != nil {
				return err
			}
		}
		seen[record.Code] = true
	}
	return nil
}

type portfolioStore struct {
	path string
	mu   sync.Mutex
}

// Docker Desktop and macOS can maintain separate flock tables on a shared mount.
// Reserve the write using an exclusive file creation that both sides can see.
func (s *portfolioStore) reserveWrite() (func(), error) {
	path := filepath.Join(filepath.Dir(s.path), ".holdings-write.lock")
	marker, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		return nil, errWriteBusy
	}
	if err != nil {
		return nil, err
	}
	return func() {
		_ = marker.Close()
		_ = os.Remove(path)
	}, nil
}

// Initialization creates a file when it is absent and verifies an existing file before serving it.
func (s *portfolioStore) initialize() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	_, err := s.readFile()
	if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	release, err := s.reserveWrite()
	if err != nil {
		return err
	}
	defer release()
	if _, err := s.readFile(); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	revision := int64(0)
	return s.writeFile(portfolio{Version: 1, Positions: []position{}, Revision: &revision})
}

func (s *portfolioStore) read() (portfolio, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.readFile()
}

func (s *portfolioStore) readFile() (portfolio, error) {
	var p portfolio
	file, err := os.Open(s.path)
	if err != nil {
		return p, err
	}
	defer file.Close()

	raw, err := io.ReadAll(io.LimitReader(file, maxPortfolioBytes+1))
	if err != nil {
		return p, err
	}
	if len(raw) > maxPortfolioBytes {
		return p, fmt.Errorf("holdings.json 超过大小限制，原文件已保留")
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return p, fmt.Errorf("holdings.json 格式无效，原文件已保留: %w", err)
	}
	if err := p.normalize(); err != nil {
		return p, fmt.Errorf("holdings.json 格式无效，原文件已保留: %w", err)
	}
	if p.Revision == nil {
		revision := int64(0)
		p.Revision = &revision
	}
	return p, nil
}

func (s *portfolioStore) write(p portfolio) (portfolio, error) {
	if err := p.normalize(); err != nil {
		return portfolio{}, err
	}
	if p.Revision == nil {
		return portfolio{}, inputError("缺少保存版本号")
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	release, err := s.reserveWrite()
	if err != nil {
		return portfolio{}, err
	}
	defer release()
	current, err := s.readFile()
	if err != nil {
		return portfolio{}, err
	}
	if *current.Revision != *p.Revision {
		return portfolio{}, &revisionConflict{current: current}
	}
	if reflect.DeepEqual(current.Positions, p.Positions) {
		return current, nil
	}
	if *p.Revision == maxRevision {
		return portfolio{}, fmt.Errorf("保存版本号已达到上限")
	}
	revision := *p.Revision + 1
	p.Revision = &revision
	if err := s.writeFile(p); err != nil {
		return portfolio{}, err
	}
	return p, nil
}

func (s *portfolioStore) writeFile(p portfolio) error {
	temp, err := os.CreateTemp(filepath.Dir(s.path), ".holdings-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())

	encoder := json.NewEncoder(temp)
	encoder.SetIndent("", "  ")
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(p); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Sync(); err != nil {
		_ = temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(temp.Name(), s.path)
}
