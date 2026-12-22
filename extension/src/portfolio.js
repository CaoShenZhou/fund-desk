const navProviderLabels = { eastmoney: '天天基金', sina: '新浪财经' }
const tagLabels = { nasdaq: '纳指', sp500: '标普', gold: '黄金', other: '其他' }
const maxDailyFen = 1e9
const formatters = new Map()
function format(value, min = 2, max = min) {
  const key = min + ',' + max
  if (!formatters.has(key))
    formatters.set(
      key,
      new Intl.NumberFormat('zh-CN', {
        minimumFractionDigits: min,
        maximumFractionDigits: max,
      })
    )
  return formatters.get(key).format(value)
}
const money = (value) => '¥' + format(value)
const signed = (value, digits = 2) =>
  Math.abs(value) < 0.5 * 10 ** -digits
    ? format(0, digits)
    : (value > 0 ? '+' : '−') + format(Math.abs(value), digits)
const direction = (value) => (Math.abs(value) < 0.005 ? '' : value > 0 ? 'up' : 'down')
const dayFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const localDay = () => dayFormatter.format(new Date())
const palette = ['#2684e8', '#6b70ce', '#45b6ac', '#e6aa60', '#b37ca9', '#a6b5cc']
const validNumber = (x, min, max) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max
const validDate = (x) => {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false
  const date = new Date(x + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === x && x <= localDay()
}
function cleanQuote(q) {
  if (!q || !validNumber(q.nav, 0.000001, 1e6) || !validDate(q.date)) throw Error('净值或日期无效。')
  if (q.previous != null && !validNumber(q.previous, 0.000001, 1e6)) throw Error('上一期净值无效。')
  const result = {
    nav: q.nav,
    date: q.date,
    previous: q.adjusted ? null : q.previous ?? null,
    source: q.source === 'online' ? 'online' : 'manual',
    adjusted: q.adjusted === true,
  }
  if (result.source === 'online' && Object.hasOwn(navProviderLabels, q.provider)) result.provider = q.provider
  return result
}
function cleanState(input) {
  if (!input || input.version !== 1 || !Array.isArray(input.positions) || input.positions.length > 200) {
    throw Error('备份格式无效，或持仓超过 200 只。')
  }
  const codes = new Set()
  const positions = input.positions.map((p) => {
    if (
      !p ||
      typeof p.code !== 'string' ||
      !/^[0-9]{6}$/.test(p.code) ||
      codes.has(p.code) ||
      typeof p.name !== 'string' ||
      p.name.length > 100 ||
      !validNumber(p.shares, 0.000001, 1e12) ||
      !validNumber(p.cost, 0, 1e12)
    ) {
      throw Error('备份含有无效或重复的持仓。')
    }
    const dailyFen = p.dailyFen ?? 0
    if (!Number.isSafeInteger(dailyFen) || !validNumber(dailyFen, 0, maxDailyFen)) {
      throw Error('备份含有无效的定投金额。')
    }
    const tag = p.tag ?? ''
    if (typeof tag !== 'string' || (tag !== '' && !Object.hasOwn(tagLabels, tag))) {
      throw Error('备份含有无效的基金标签。')
    }
    codes.add(p.code)
    return {
      code: p.code,
      name: p.name.trim(),
      ...(tag ? { tag } : {}),
      shares: p.shares,
      cost: p.cost,
      dailyFen,
      quote: p.quote == null ? null : cleanQuote(p.quote),
    }
  })
  return { version: 1, positions }
}
function previousCalendarDay(day) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}
const demoPositions = (day) => [
  {
    code: '012345',
    name: '示例 · 纳斯达克100联接',
    shares: 16500,
    cost: 22000,
    dailyFen: 5000,
    quote: { nav: 1.3289, previous: 1.3426, date: previousCalendarDay(day) },
  },
  {
    code: '023456',
    name: '示例 · 标普500联接',
    shares: 22000,
    cost: 34000,
    dailyFen: 10000,
    quote: { nav: 1.6314, previous: 1.6341, date: day },
  },
  {
    code: '034567',
    name: '示例 · 黄金ETF联接',
    shares: 17500,
    cost: 22500,
    dailyFen: 3000,
    quote: { nav: 1.4762, previous: 1.4616, date: day },
  },
]
const fundName = (p) => p.name || '基金 ' + p.code
const marketValue = (p) => (p.quote ? p.shares * p.quote.nav : null)
const valueChange = (p) => (p.quote?.previous != null ? p.shares * (p.quote.nav - p.quote.previous) : null)
const holdingProfit = (p) => (p.quote ? marketValue(p) - p.cost : null)
const holdingReturnRate = (profit, cost) => (profit != null && cost > 0 ? (100 * profit) / cost : null)
const formatRate = (rate) => (rate == null ? '—' : signed(rate) + '%')
const positionSortFields = {
  name: fundName,
  shares: (p) => p.shares,
  cost: (p) => p.cost,
  nav: (p) => p.quote?.nav,
  value: marketValue,
  profit: holdingProfit,
  rate: (p) => holdingReturnRate(holdingProfit(p), p.cost),
  plan: (p) => p.dailyFen,
}
const dailySortFields = { date: (p) => p.quote.date, change: valueChange, name: fundName }
const sortCollator = new Intl.Collator('zh-CN', { numeric: true })
function compareSortValues(a, b, descending) {
  if (a == null) return b == null ? 0 : 1
  if (b == null) return -1
  const result = typeof a === 'string' ? sortCollator.compare(a, b) : a - b
  return descending ? -result : result
}
const flatSum = (positions, getter) => positions.reduce((sum, p) => sum + getter(p), 0)
function isWeekday(date) {
  const weekday = date.getUTCDay()
  return weekday >= 1 && weekday <= 5
}
function monthWeekdays(day) {
  const date = new Date(day.slice(0, 7) + '-01T00:00:00Z')
  const month = date.getUTCMonth()
  let count = 0
  while (date.getUTCMonth() === month) {
    if (isWeekday(date)) count++
    date.setUTCDate(date.getUTCDate() + 1)
  }
  return count
}

export {
  navProviderLabels,
  tagLabels,
  format,
  money,
  signed,
  direction,
  localDay,
  palette,
  validDate,
  validNumber,
  cleanQuote,
  cleanState,
  demoPositions,
  fundName,
  marketValue,
  valueChange,
  holdingProfit,
  holdingReturnRate,
  formatRate,
  positionSortFields,
  dailySortFields,
  compareSortValues,
  flatSum,
  isWeekday,
  monthWeekdays,
}
