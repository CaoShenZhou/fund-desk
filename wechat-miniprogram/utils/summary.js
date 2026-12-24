// 与 Chrome 扩展 extension/src/summary.js 保持相同的汇总与标签口径。
const { marketValue, holdingProfit, valueChange, holdingReturnRate, tagLabels } = require('./portfolio.js')

const tagColors = { nasdaq: '#366dc7', sp500: '#7860c3', gold: '#b48729', other: '#788596' }

function effectiveTag(p) {
  if (p.tag) return p.tag
  const name = p.name.toLowerCase().replace(/\s+/g, '')
  if (/纳斯达克|纳指|nasdaq/.test(name)) return 'nasdaq'
  if (/标普500|标准普尔500|s&p-?500|^标普$/.test(name)) return 'sp500'
  if (/黄金|金价/.test(name)) return 'gold'
  return 'other'
}

function summarize(positions, today) {
  const t = {
    count: positions.length,
    quoted: 0,
    cost: 0,
    quotedCost: 0,
    value: 0,
    gains: 0,
    losses: 0,
    today: 0,
    todayCount: 0,
    latest: '',
    latestChange: 0,
    latestCount: 0,
  }
  for (const p of positions) {
    t.cost += p.cost
    if (!p.quote) continue
    t.quoted++
    t.quotedCost += p.cost
    t.value += marketValue(p)
    const pnl = holdingProfit(p)
    if (pnl > 0) t.gains += pnl
    else t.losses += pnl
    if (p.quote.date > t.latest) {
      t.latest = p.quote.date
      t.latestCount = 0
      t.latestChange = 0
    }
    const delta = valueChange(p)
    if (delta == null) continue
    if (p.quote.date === today) {
      t.today += delta
      t.todayCount++
    }
    if (p.quote.date === t.latest) {
      t.latestChange += delta
      t.latestCount++
    }
  }
  t.profit = t.gains + t.losses
  t.rate = holdingReturnRate(t.profit, t.quotedCost)
  return t
}

function summarizeTags(positions, today) {
  return Object.keys(tagLabels).map((tag) => {
    const label = tagLabels[tag]
    const summary = summarize(
      positions.filter((p) => effectiveTag(p) === tag),
      today
    )
    return Object.assign({ tag, label, color: tagColors[tag] }, summary)
  })
}

function ringGradient(parts) {
  const total = parts.reduce((sum, part) => sum + part.amount, 0)
  if (!total) return '#dbe5f5'
  let end = 0
  const segments = parts
    .filter((p) => p.amount > 0)
    .map((part) => {
      const start = end
      end += (100 * part.amount) / total
      return part.color + ' ' + start + '% ' + end + '%'
    })
  return 'conic-gradient(' + segments.join(', ') + ')'
}

module.exports = { tagColors, effectiveTag, summarize, summarizeTags, ringGradient }
