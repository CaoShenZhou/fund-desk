package main

import (
	"slices"
	"strings"
)

type holdingTag string

const (
	tagNasdaq holdingTag = "nasdaq"
	tagSP500  holdingTag = "sp500"
	tagGold   holdingTag = "gold"
	tagOther  holdingTag = "other"
)

var holdingTags = [...]holdingTag{tagNasdaq, tagSP500, tagGold, tagOther}

func (tag holdingTag) valid() bool {
	return tag == "" || slices.Contains(holdingTags[:], tag)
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
