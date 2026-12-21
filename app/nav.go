package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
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

var (
	fundAssignments = regexp.MustCompile(`\bvar\s+(fS_code|fS_name|ishb|Data_netWorthTrend)\s*=\s*`)
	foreignShare    = regexp.MustCompile(`美元现汇|美元现钞|美元份额|美元[ABC]?\)?$|港币[ABC]?\)?$`)
	errFundMissing  = errors.New("找不到已披露的净值，请检查代码")
	errFundNetwork  = errors.New("暂时无法连接天天基金，可稍后重试或手动补录")
	errFundUpstream = errors.New("天天基金暂未返回数据，可稍后重试或手动补录")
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
		return publishedFund{}, errors.New("自动估算暂支持人民币份额，请确认基金币种")
	}
	if moneyFund {
		return publishedFund{}, errors.New("货币基金的万份收益暂不适用")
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
			result = quote{NAV: item.Value, Date: day, Source: "online", Adjusted: adjusted}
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

func fetchFundNAV(ctx context.Context, client *http.Client, code string) (publishedFund, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, eastmoneyURL+"/pingzhongdata/"+code+".js", nil)
	if err != nil {
		return publishedFund{}, errFundUpstream
	}
	request.Header.Set("User-Agent", "Mozilla/5.0")
	request.Header.Set("Referer", eastmoneyURL+"/"+code+".html")
	response, err := client.Do(request)
	if err != nil {
		return publishedFund{}, errFundNetwork
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return publishedFund{}, errFundMissing
	}
	if response.StatusCode != http.StatusOK {
		return publishedFund{}, errFundUpstream
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxNAVBytes+1))
	if err != nil || len(data) > maxNAVBytes {
		return publishedFund{}, errFundUpstream
	}
	return parseFundNAV(data, code)
}
