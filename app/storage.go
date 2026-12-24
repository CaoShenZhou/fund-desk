package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

const (
	maxPortfolioBytes  = 2_000_000
	maxHoldingsBytes   = 16 * 1024 * 1024
	maxAccounts        = 50
	defaultAccountID   = "default"
	defaultAccountName = "默认账户"
	maxQuantity        = 1_000_000_000_000
	maxDailyFen        = 1_000_000_000
	maxRevision        = 9_007_199_254_740_991
	maxNAV             = 1_000_000
	minNAV             = 0.000001
)

var chinaTime = time.FixedZone("UTC+8", 8*60*60)

var errWriteBusy = errors.New("数据文件正在写入，请稍后再试")

var errDataDirectoryInUse = errors.New("这个数据目录已被另一个基金持仓台实例使用，请先停止另一种启动方式")

var errAccountMissing = errors.New("找不到该投资账户")

var errAccountChanged = errors.New("账户名称或持仓已更新，请核对后重新删除")

type quote struct {
	NAV      float64     `json:"nav"`
	Date     string      `json:"date"`
	Previous *float64    `json:"previous"`
	Source   string      `json:"source"`
	Provider navProvider `json:"provider,omitempty"`
	Adjusted bool        `json:"adjusted"`
}

type position struct {
	Code     string     `json:"code"`
	Name     *string    `json:"name"`
	Tag      holdingTag `json:"tag,omitempty"`
	Shares   float64    `json:"shares"`
	Cost     *float64   `json:"cost"`
	DailyFen int64      `json:"dailyFen"`
	Quote    *quote     `json:"quote"`
}

type portfolio struct {
	Version   int        `json:"version"`
	Positions []position `json:"positions"`
	Revision  *int64     `json:"revision"`
}

type accountInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type investorAccount struct {
	accountInfo
	Portfolio portfolio `json:"portfolio"`
}

type holdingsFile struct {
	Version  int               `json:"version"`
	Accounts []investorAccount `json:"accounts"`
}

type portfolioSnapshot struct {
	portfolio
	Tags []tagSummary `json:"tags"`
}

type holdingsSnapshot struct {
	portfolioSnapshot
	Accounts []accountInfo `json:"accounts"`
}

func newPortfolio() portfolio {
	revision := int64(0)
	return portfolio{Version: 1, Positions: []position{}, Revision: &revision}
}

func defaultHoldings(p portfolio) holdingsFile {
	return holdingsFile{Version: 2, Accounts: []investorAccount{{
		accountInfo: accountInfo{ID: defaultAccountID, Name: defaultAccountName}, Portfolio: p,
	}}}
}

func validAccountName(name string) bool {
	return name != "" && len(utf16.Encode([]rune(name))) <= 40
}

func (f *holdingsFile) findAccount(id string) *investorAccount {
	for i := range f.Accounts {
		if f.Accounts[i].ID == id {
			return &f.Accounts[i]
		}
	}
	return nil
}

func (f *holdingsFile) normalize() error {
	if len(f.Accounts) > maxAccounts || f.findAccount(defaultAccountID) == nil {
		return inputError("账户列表无效")
	}
	ids := make(map[string]bool, len(f.Accounts))
	for i := range f.Accounts {
		account := &f.Accounts[i]
		account.Name = strings.TrimSpace(account.Name)
		if account.ID == "" || ids[account.ID] || !validAccountName(account.Name) {
			return inputError("账户信息无效")
		}
		for _, previous := range f.Accounts[:i] {
			if strings.EqualFold(previous.Name, account.Name) {
				return inputError("账户名称重复")
			}
		}
		ids[account.ID] = true
		if err := account.Portfolio.normalize(); err != nil {
			return err
		}
		if account.Portfolio.Revision == nil {
			revision := int64(0)
			account.Portfolio.Revision = &revision
		}
	}
	return nil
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
	if q.Source != "online" || (q.Provider != navSina && q.Provider != navEastmoney) {
		q.Provider = ""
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
		if !record.Tag.valid() {
			return inputError("基金标签无效")
		}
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
	return s.writeFile(defaultHoldings(newPortfolio()))
}

func (s *portfolioStore) read(id string) (holdingsSnapshot, error) {
	f, err := s.snapshot()
	if err != nil {
		return holdingsSnapshot{}, err
	}
	account := f.findAccount(id)
	if account == nil {
		return holdingsSnapshot{}, errAccountMissing
	}
	accounts := make([]accountInfo, 0, len(f.Accounts))
	for _, entry := range f.Accounts {
		accounts = append(accounts, entry.accountInfo)
	}
	return holdingsSnapshot{portfolioSnapshot: summarizePortfolio(account.Portfolio), Accounts: accounts}, nil
}

func (s *portfolioStore) snapshot() (holdingsFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.readFile()
}

func (s *portfolioStore) readFile() (holdingsFile, error) {
	var f holdingsFile
	file, err := os.Open(s.path)
	if err != nil {
		return f, err
	}
	defer file.Close()

	raw, err := io.ReadAll(io.LimitReader(file, maxHoldingsBytes+1))
	if err != nil {
		return f, err
	}
	if len(raw) > maxHoldingsBytes {
		return f, fmt.Errorf("holdings.json 超过大小限制，原文件已保留")
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return f, fmt.Errorf("holdings.json 格式无效，原文件已保留: %w", err)
	}
	switch f.Version {
	case 1:
		var p portfolio
		if err := json.Unmarshal(raw, &p); err != nil {
			return f, fmt.Errorf("holdings.json 格式无效，原文件已保留: %w", err)
		}
		f = defaultHoldings(p)
	case 2:
	default:
		return f, fmt.Errorf("holdings.json 版本无效，原文件已保留")
	}
	if err := f.normalize(); err != nil {
		return f, fmt.Errorf("holdings.json 格式无效，原文件已保留: %w", err)
	}
	return f, nil
}

func (s *portfolioStore) write(id string, p portfolio) (portfolio, error) {
	if err := p.normalize(); err != nil {
		return portfolio{}, err
	}
	if p.Revision == nil {
		return portfolio{}, inputError("缺少保存版本号")
	}

	err := s.update(func(f *holdingsFile) (bool, error) {
		account := f.findAccount(id)
		if account == nil {
			return false, errAccountMissing
		}
		current := account.Portfolio
		if *current.Revision != *p.Revision {
			return false, &revisionConflict{current: current}
		}
		if reflect.DeepEqual(current.Positions, p.Positions) {
			p = current
			return false, nil
		}
		if *p.Revision == maxRevision {
			return false, fmt.Errorf("保存版本号已达到上限")
		}
		revision := *p.Revision + 1
		p.Revision = &revision
		account.Portfolio = p
		return true, nil
	})
	return p, err
}

func (s *portfolioStore) saveAccount(id, name string) (accountInfo, error) {
	name = strings.TrimSpace(name)
	if !validAccountName(name) {
		return accountInfo{}, inputError("账户名称须为 1 到 40 个字符")
	}
	info := accountInfo{ID: id, Name: name}
	err := s.update(func(f *holdingsFile) (bool, error) {
		for _, entry := range f.Accounts {
			if entry.ID != id && strings.EqualFold(entry.Name, name) {
				return false, inputError("这个账户名称已存在")
			}
		}
		if id == "" {
			if len(f.Accounts) >= maxAccounts {
				return false, inputError("账户数量已达到上限")
			}
			info.ID = rand.Text()
			f.Accounts = append(f.Accounts, investorAccount{accountInfo: info, Portfolio: newPortfolio()})
		} else {
			account := f.findAccount(id)
			if account == nil {
				return false, errAccountMissing
			}
			if account.Name == name {
				return false, nil
			}
			account.Name = name
		}
		return true, nil
	})
	return info, err
}

func (s *portfolioStore) deleteAccount(id, name string, revision int64) error {
	if id == defaultAccountID {
		return inputError("不能删除默认账户")
	}
	return s.update(func(f *holdingsFile) (bool, error) {
		for i, account := range f.Accounts {
			if account.ID != id {
				continue
			}
			if account.Name != name || *account.Portfolio.Revision != revision {
				return false, errAccountChanged
			}
			f.Accounts = slices.Delete(f.Accounts, i, i+1)
			return true, nil
		}
		return false, errAccountMissing
	})
}

func (s *portfolioStore) update(edit func(*holdingsFile) (bool, error)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	release, err := s.reserveWrite()
	if err != nil {
		return err
	}
	defer release()
	f, err := s.readFile()
	if err != nil {
		return err
	}
	changed, err := edit(&f)
	if err != nil || !changed {
		return err
	}
	return s.writeFile(f)
}

func (s *portfolioStore) writeFile(f holdingsFile) error {
	temp, err := os.CreateTemp(filepath.Dir(s.path), ".holdings-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())

	encoder := json.NewEncoder(temp)
	encoder.SetIndent("", "  ")
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(f); err != nil {
		_ = temp.Close()
		return err
	}
	info, err := temp.Stat()
	if err != nil {
		_ = temp.Close()
		return err
	}
	if info.Size() > maxHoldingsBytes {
		_ = temp.Close()
		return inputError("持仓文件超出大小限制")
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
