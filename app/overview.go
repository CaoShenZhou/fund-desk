package main

import (
	"context"
	"net/http"
	"reflect"
	"sync"
	"time"
	"unicode/utf16"
)

type holdingTotals struct {
	Positions  int     `json:"positions"`
	Quoted     int     `json:"quoted"`
	TodayCount int     `json:"todayCount"`
	Cost       float64 `json:"cost"`
	QuotedCost float64 `json:"quotedCost"`
	Value      float64 `json:"value"`
	Gains      float64 `json:"gains"`
	Losses     float64 `json:"losses"`
	Today      float64 `json:"today"`
}

func (t *holdingTotals) add(p position, day string) {
	t.Positions++
	t.Cost += *p.Cost
	if p.Quote == nil {
		return
	}
	t.Quoted++
	t.QuotedCost += *p.Cost
	value := p.Shares * p.Quote.NAV
	t.Value += value
	if profit := value - *p.Cost; profit > 0 {
		t.Gains += profit
	} else {
		t.Losses += profit
	}
	if p.Quote.Date == day && p.Quote.Previous != nil && !p.Quote.Adjusted {
		t.TodayCount++
		t.Today += p.Shares * (p.Quote.NAV - *p.Quote.Previous)
	}
}

type accountTotals struct {
	accountInfo
	holdingTotals
}

type taggedHolding struct {
	AccountID string `json:"accountId"`
	position
}

type tagTotals struct {
	Tag holdingTag `json:"tag"`
	holdingTotals
	Holdings []taggedHolding `json:"holdings"`
}

type overviewSnapshot struct {
	Day      string          `json:"day"`
	Accounts []accountTotals `json:"accounts"`
	Total    holdingTotals   `json:"total"`
	Tags     []tagTotals     `json:"tags"`
}

func summarizeHoldings(f holdingsFile, day string) overviewSnapshot {
	result := overviewSnapshot{
		Day:      day,
		Accounts: make([]accountTotals, 0, len(f.Accounts)),
		Tags:     make([]tagTotals, len(holdingTags)),
	}
	tags := make(map[holdingTag]*tagTotals, len(holdingTags))
	for i, tag := range holdingTags {
		result.Tags[i] = tagTotals{Tag: tag, Holdings: []taggedHolding{}}
		tags[tag] = &result.Tags[i]
	}
	for _, account := range f.Accounts {
		totals := accountTotals{accountInfo: account.accountInfo}
		for _, p := range account.Portfolio.Positions {
			totals.add(p, day)
			result.Total.add(p, day)
			tag := tags[p.effectiveTag()]
			tag.add(p, day)
			tag.Holdings = append(tag.Holdings, taggedHolding{AccountID: account.ID, position: p})
		}
		result.Accounts = append(result.Accounts, totals)
	}
	return result
}

func (app *dashboardHandler) getOverview(w http.ResponseWriter) {
	f, err := app.store.snapshot()
	if err != nil {
		sendStorageError(w, err)
		return
	}
	sendJSON(w, http.StatusOK, summarizeHoldings(f, time.Now().In(chinaTime).Format(time.DateOnly)))
}

type overviewRefreshResult struct {
	overviewSnapshot
	Updated int `json:"updated"`
	Checked int `json:"checked"`
	Failed  int `json:"failed"`
}

func (app *dashboardHandler) refreshOverview(w http.ResponseWriter, r *http.Request) {
	provider, ok := requestNAVProvider(w, r)
	if !ok {
		return
	}
	if !app.overviewRefresh.TryLock() {
		sendError(w, http.StatusConflict, "已有全账户净值刷新正在进行，请稍后再试")
		return
	}
	defer app.overviewRefresh.Unlock()

	f, err := app.store.snapshot()
	if err != nil {
		sendStorageError(w, err)
		return
	}
	initialQuotes := make(map[string]map[string]*quote, len(f.Accounts))
	seen := make(map[string]bool)
	var codes []string
	for _, account := range f.Accounts {
		quotes := make(map[string]*quote, len(account.Portfolio.Positions))
		initialQuotes[account.ID] = quotes
		for _, p := range account.Portfolio.Positions {
			quotes[p.Code] = p.Quote
			if !seen[p.Code] {
				seen[p.Code] = true
				codes = append(codes, p.Code)
			}
		}
	}

	// One refresh can require several rounds of upstream requests.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	funds := app.fetchOverviewQuotes(r.Context(), codes, provider)
	if r.Context().Err() != nil {
		return
	}
	result := overviewRefreshResult{Checked: len(codes), Failed: len(codes) - len(funds)}
	if len(funds) > 0 {
		err = app.store.update(func(latest *holdingsFile) (bool, error) {
			for i := range latest.Accounts {
				account := &latest.Accounts[i]
				quotes := initialQuotes[account.ID]
				updated := applyOverviewQuotes(&account.Portfolio, quotes, funds)
				if updated == 0 {
					continue
				}
				if *account.Portfolio.Revision == maxRevision {
					return false, inputError("保存版本号已达到上限")
				}
				revision := *account.Portfolio.Revision + 1
				account.Portfolio.Revision = &revision
				result.Updated += updated
			}
			f = *latest
			return result.Updated > 0, nil
		})
	} else {
		f, err = app.store.snapshot()
	}
	if err != nil {
		sendStorageError(w, err)
		return
	}
	result.overviewSnapshot = summarizeHoldings(f, time.Now().In(chinaTime).Format(time.DateOnly))
	sendJSON(w, http.StatusOK, result)
}

func (app *dashboardHandler) fetchOverviewQuotes(ctx context.Context, codes []string, provider navProvider) map[string]publishedFund {
	results := make([]publishedFund, len(codes))
	workers := min(4, len(codes))
	var group sync.WaitGroup
	for worker := range workers {
		group.Go(func() {
			for i := worker; i < len(codes) && ctx.Err() == nil; i += workers {
				fund, err := fetchFundNAV(ctx, app.navClient, codes[i], provider)
				if err == nil {
					results[i] = fund
				}
			}
		})
	}
	group.Wait()
	funds := make(map[string]publishedFund)
	for i, fund := range results {
		if fund.Date != "" {
			funds[codes[i]] = fund
		}
	}
	return funds
}

func applyOverviewQuotes(p *portfolio, initial map[string]*quote, funds map[string]publishedFund) int {
	updated := 0
	for i := range p.Positions {
		position := &p.Positions[i]
		before, wasHeld := initial[position.Code]
		fund, fetched := funds[position.Code]
		if !wasHeld || !fetched || !reflect.DeepEqual(before, position.Quote) {
			continue
		}
		current := position.Quote
		if current != nil && (current.Date > fund.Date || current.Date == fund.Date && current.Source == "manual") {
			continue
		}
		fillName := *position.Name == "" && len(utf16.Encode([]rune(fund.Name))) <= 100
		if reflect.DeepEqual(current, &fund.quote) && !fillName {
			continue
		}
		if fillName {
			position.Name = &fund.Name
		}
		position.Quote = &fund.quote
		updated++
	}
	return updated
}
