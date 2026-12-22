package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const (
	eastmoneyURL = "https://fund.eastmoney.com"
	maxNAVBytes  = 15_000_000
)

type navProvider string

const (
	navAuto      navProvider = "auto"
	navEastmoney navProvider = "eastmoney"
	navSina      navProvider = "sina"
)

var (
	fundAssignments = regexp.MustCompile(`\bvar\s+(fS_code|fS_name|ishb|Data_netWorthTrend)\s*=\s*`)
	foreignShare    = regexp.MustCompile(`美元现汇|美元现钞|美元份额|美元[ABC]?\)?$|港币[ABC]?\)?$`)
	errFundMissing  = errors.New("找不到已披露的净值，请检查代码")
	errFundNetwork  = errors.New("暂时无法连接，可稍后重试或手动补录")
	errFundUpstream = errors.New("暂未返回有效数据，可稍后重试或手动补录")
	errFundForeign  = errors.New("自动估算暂支持人民币份额，请确认基金币种")
	errFundMoney    = errors.New("货币基金的万份收益暂不适用")
)

type publishedFund struct {
	Name string `json:"name"`
	quote
}

type navEntry struct {
	Timestamp int64           `json:"x"`
	Value     float64         `json:"y"`
	UnitMoney json.RawMessage `json:"unitMoney"`
}

func parseFundNAV(script []byte, code string) (publishedFund, error) {
	assignments := make(map[string][]byte, 4)
	for _, match := range fundAssignments.FindAllSubmatchIndex(script, -1) {
		key := string(script[match[2]:match[3]])
		if _, exists := assignments[key]; !exists {
			assignments[key] = script[match[1]:]
		}
	}
	var name, returnedCode string
	var moneyFund bool
	for key, target := range map[string]any{"fS_code": &returnedCode, "fS_name": &name, "ishb": &moneyFund} {
		if err := decodeAssignment(assignments[key], target); err != nil {
			return publishedFund{}, err
		}
	}
	if returnedCode != code {
		return publishedFund{}, errors.New("数据源返回的基金代码不匹配")
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return publishedFund{}, errors.New("基金名称缺失")
	}
	if foreignShare.MatchString(name) {
		return publishedFund{}, errFundForeign
	}
	if moneyFund {
		return publishedFund{}, errFundMoney
	}
	var trend []navEntry
	if err := decodeAssignment(assignments["Data_netWorthTrend"], &trend); err != nil {
		return publishedFund{}, err
	}
	var result quote
	for i := len(trend) - 1; i >= 0; i-- {
		item := trend[i]
		if item.Timestamp <= 0 || item.Timestamp >= 4_000_000_000_000 ||
			!bounded(item.Value, minNAV, maxNAV) {
			continue
		}
		day := time.UnixMilli(item.Timestamp).In(chinaTime).Format(time.DateOnly)
		if result.Date == "" {
			if day > time.Now().In(chinaTime).Format(time.DateOnly) {
				continue
			}
			event := string(bytes.TrimSpace(item.UnitMoney))
			adjusted := event != "" && event != "null" && event != `""` && event != "0" && event != "false"
			result = quote{NAV: item.Value, Date: day, Source: "online", Provider: navEastmoney, Adjusted: adjusted}
			if adjusted {
				break
			}
		} else if day < result.Date {
			result.Previous = &item.Value
			break
		}
	}
	if result.Date == "" {
		return publishedFund{}, errors.New("未找到已披露的单位净值")
	}
	return publishedFund{Name: name, quote: result}, nil
}

func decodeAssignment(raw []byte, value any) error {
	if len(raw) == 0 {
		return errors.New("缺少公开净值字段")
	}
	if err := json.NewDecoder(bytes.NewReader(raw)).Decode(value); err != nil {
		return errors.New("上游数据格式变化，请手动补录净值")
	}
	return nil
}

func fetchFundNAV(ctx context.Context, client *http.Client, code string, provider navProvider) (publishedFund, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	if provider == navSina {
		return fetchSinaNAV(ctx, client, code)
	}
	if provider == navEastmoney {
		return fetchEastmoneyNAV(ctx, client, code)
	}

	primaryCtx, cancelPrimary := context.WithTimeout(ctx, 6*time.Second)
	primary, primaryErr := fetchEastmoneyNAV(primaryCtx, client, code)
	cancelPrimary()
	if primary.Date == time.Now().In(chinaTime).Format(time.DateOnly) || errors.Is(primaryErr, errFundForeign) || errors.Is(primaryErr, errFundMoney) {
		return primary, primaryErr
	}
	backup, backupErr := fetchSinaNAV(ctx, client, code)
	if backupErr == nil && (primaryErr != nil || backup.Date > primary.Date) {
		return backup, nil
	}
	if primaryErr == nil {
		return primary, nil
	}
	return publishedFund{}, errors.Join(primaryErr, backupErr)
}

func fetchEastmoneyNAV(ctx context.Context, client *http.Client, code string) (publishedFund, error) {
	data, err := requestNAV(ctx, client, eastmoneyURL+"/pingzhongdata/"+code+".js", eastmoneyURL+"/"+code+".html", maxNAVBytes)
	if err == nil {
		var fund publishedFund
		fund, err = parseFundNAV(data, code)
		if err == nil {
			return fund, nil
		}
	}
	return publishedFund{}, fmt.Errorf("天天基金：%w", err)
}

func requestNAV(ctx context.Context, client *http.Client, url, referer string, limit int64) ([]byte, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, errFundUpstream
	}
	request.Header.Set("User-Agent", "Mozilla/5.0")
	request.Header.Set("Referer", referer)
	response, err := client.Do(request)
	if err != nil {
		return nil, errFundNetwork
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return nil, errFundMissing
	}
	if response.StatusCode != http.StatusOK {
		return nil, errFundUpstream
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, errFundUpstream
	}
	return data, nil
}
