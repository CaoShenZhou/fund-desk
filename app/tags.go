package main

import (
	"slices"
	"strings"
	"time"
)

type holdingTag string

const (
	tagNasdaq holdingTag = "nasdaq"
	tagSP500  holdingTag = "sp500"
	tagGold   holdingTag = "gold"
	tagOther  holdingTag = "other"
)

var holdingTags = [...]holdingTag{tagNasdaq, tagSP500, tagGold, tagOther}

type tagSummary struct {
	Tag holdingTag `json:"tag"`
	holdingTotals
}

func newTagSummaries() []tagSummary {
	summaries := make([]tagSummary, len(holdingTags))
	for i, tag := range holdingTags {
		summaries[i].Tag = tag
	}
	return summaries
}

func summarizePortfolio(p portfolio) portfolioSnapshot {
	tags := newTagSummaries()
	day := time.Now().In(chinaTime).Format(time.DateOnly)
	for _, holding := range p.Positions {
		tags[holding.tagIndex()].add(holding, day)
	}
	return portfolioSnapshot{portfolio: p, Tags: tags}
}

func (tag holdingTag) valid() bool {
	return tag == "" || slices.Contains(holdingTags[:], tag)
}

func (p position) tagIndex() int {
	return slices.Index(holdingTags[:], p.effectiveTag())
}

func (p position) effectiveTag() holdingTag {
	if p.Tag != "" {
		return p.Tag
	}
	name := strings.ToLower(strings.Join(strings.Fields(*p.Name), ""))
	switch {
	case strings.Contains(name, "纳斯达克"), strings.Contains(name, "纳指"), strings.Contains(name, "nasdaq"):
		return tagNasdaq
	case strings.Contains(name, "标普500"), strings.Contains(name, "标准普尔500"),
		strings.Contains(name, "s&p500"), strings.Contains(name, "s&p-500"), name == "标普":
		return tagSP500
	case strings.Contains(name, "黄金"), strings.Contains(name, "金价"):
		return tagGold
	default:
		return tagOther
	}
}
