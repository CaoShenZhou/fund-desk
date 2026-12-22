package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

const sinaURL = "https://stock.finance.sina.com.cn"

type sinaFundInfo struct {
	Code     string `json:"symbol"`
	Name     string `json:"jjjc"`
	FullName string `json:"jjqc"`
}

type sinaNAVRow struct {
	Date       string      `json:"fbrq"`
	Unit       json.Number `json:"jjjz"`
	Cumulative json.Number `json:"ljjz"`
}

type sinaNAVHistory struct {
	Rows []sinaNAVRow `json:"data"`
}

func fetchSinaNAV(ctx context.Context, client *http.Client, code string) (publishedFund, error) {
	var group sync.WaitGroup
	var info sinaFundInfo
	var history sinaNAVHistory
	var infoErr, historyErr error
	group.Go(func() {
		info, infoErr = requestSina[sinaFundInfo](ctx, client, "FundPageInfoService.tabjjgk", code, url.Values{"format": {"json"}})
	})
	group.Go(func() {
		history, historyErr = requestSina[sinaNAVHistory](ctx, client, "CaihuiFundInfoService.getNav", code, url.Values{"page": {"1"}})
	})
	group.Wait()
	if infoErr != nil {
		return publishedFund{}, infoErr
	}
	info.Name = strings.TrimSpace(info.Name)
	switch {
	case info.Code == "" && info.Name == "":
		return publishedFund{}, fmt.Errorf("新浪财经：%w", errFundMissing)
	case info.Code != code || info.Name == "":
		return publishedFund{}, fmt.Errorf("新浪财经：%w", errFundUpstream)
	case foreignShare.MatchString(info.Name):
		return publishedFund{}, errFundForeign
	case strings.Contains(info.Name, "货币") || strings.Contains(info.FullName, "货币市场基金"):
		return publishedFund{}, errFundMoney
	case historyErr != nil:
		return publishedFund{}, historyErr
	}
	q, err := parseSinaNAV(history.Rows, time.Now().In(chinaTime).Format(time.DateOnly))
	if err != nil {
		return publishedFund{}, fmt.Errorf("新浪财经：%w", err)
	}
	return publishedFund{Name: info.Name, quote: q}, nil
}

func requestSina[T any](ctx context.Context, client *http.Client, method, code string, query url.Values) (T, error) {
	var response struct {
		Result struct {
			Status struct {
				Code *int `json:"code"`
			} `json:"status"`
			Data T `json:"data"`
		} `json:"result"`
	}
	query.Set("symbol", code)
	referer := sinaURL + "/fundInfo/view/FundInfo_LSJZ.php?symbol=" + code
	raw, err := requestNAV(ctx, client, sinaURL+"/fundInfo/api/openapi.php/"+method+"?"+query.Encode(), referer, 1_000_000)
	if err == nil {
		if json.Unmarshal(raw, &response) == nil && response.Result.Status.Code != nil && *response.Result.Status.Code == 0 {
			return response.Result.Data, nil
		}
		err = errFundUpstream
	}
	var empty T
	return empty, fmt.Errorf("新浪财经：%w", err)
}

func parseSinaNAV(rows []sinaNAVRow, today string) (quote, error) {
	type datedNAV struct {
		date       string
		unit       float64
		cumulative float64
	}
	entries := make([]datedNAV, 0, len(rows))
	for _, row := range rows {
		day, _, _ := strings.Cut(row.Date, " ")
		date, err := time.Parse(time.DateOnly, day)
		if err != nil || day != date.Format(time.DateOnly) || day > today {
			continue
		}
		unit, err := row.Unit.Float64()
		if err != nil || !bounded(unit, minNAV, maxNAV) {
			continue
		}
		cumulative, _ := row.Cumulative.Float64()
		entries = append(entries, datedNAV{date: day, unit: unit, cumulative: cumulative})
	}
	if len(entries) == 0 {
		return quote{}, errFundMissing
	}
	slices.SortStableFunc(entries, func(a, b datedNAV) int { return strings.Compare(b.date, a.date) })
	latest := entries[0]
	result := quote{NAV: latest.unit, Date: latest.date, Source: "online", Provider: navSina}
	for _, previous := range entries[1:] {
		if previous.date == latest.date {
			continue
		}
		if bounded(latest.cumulative, minNAV, maxNAV) && bounded(previous.cumulative, minNAV, maxNAV) {
			// Cash distributions and adjustments can change the gap between the two NAV series.
			gapChange := (latest.cumulative - latest.unit) - (previous.cumulative - previous.unit)
			result.Adjusted = math.Abs(gapChange) > 0.00011
			if !result.Adjusted {
				result.Previous = &previous.unit
			}
		}
		break
	}
	return result, nil
}
