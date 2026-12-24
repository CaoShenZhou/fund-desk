// 视图数据组装：把业务模型转换成 WXML 可直接绑定的展示字段。
const P = require('./portfolio.js')
const S = require('./summary.js')
const Store = require('./storage.js')

function loadModel() {
  const db = Store.readStore()
  const settings = Store.readSettings()
  const day = P.localDay()
  const accountId = settings.activeAccount || 'default'
  const account = db.file.accounts.find((a) => a.id === accountId) || db.file.accounts[0]
  const savedSource = settings.navSource || ''
  const source = P.hasOwn(P.navProviderLabels, savedSource) ? savedSource : 'auto'
  return {
    db,
    accountId: account.id,
    account,
    source,
    sourceLabel: source === 'auto' ? '自动（天天优先）' : P.navProviderLabels[source],
    day,
    demo: false,
    positions: account.portfolio.positions,
  }
}

function formatPosition(p, day, demo) {
  const profit = P.holdingProfit(p)
  const rate = P.holdingReturnRate(profit, p.cost)
  const change = P.valueChange(p)
  const provider = p.quote && p.quote.provider ? p.quote.provider : 'eastmoney'
  const sourceText = !p.quote
    ? ''
    : p.quote.source === 'manual'
      ? '手动'
      : P.navProviderLabels[provider] || P.navProviderLabels.eastmoney
  return {
    code: p.code,
    name: P.fundName(p),
    sharesText: P.format(p.shares, 0, 6),
    costText: P.format(p.cost),
    navText: p.quote ? P.format(p.quote.nav, 4, 6) : '待更新',
    navDate: p.quote ? p.quote.date : '',
    sourceText,
    valueText: p.quote ? P.format(P.marketValue(p)) : '—',
    profitText: p.quote ? P.signed(profit) : '—',
    rateText: P.formatRate(rate),
    dirProfit: P.direction(profit),
    changeText: change == null ? '—' : P.signed(change) + ' 元',
    dirChange: P.direction(change),
    dailyText: p.dailyFen ? P.money(p.dailyFen / 100) : '—',
    dailyFen: p.dailyFen,
    tagLabel: P.tagLabels[S.effectiveTag(p)],
    demo: !!demo,
    dataPage: provider === 'sina'
      ? 'https://stock.finance.sina.com.cn/fundInfo/view/FundInfo_LSJZ.php?symbol=' + p.code
      : 'https://fund.eastmoney.com/' + p.code + '.html',
  }
}

function formatOverviewSummary(t) {
  return {
    count: t.count,
    quoted: t.quoted,
    mainLabel: t.count > t.quoted ? '已知持仓市值' : '持仓总市值',
    valueText: t.quoted ? P.money(t.value) : '—',
    costText: t.count ? P.money(t.cost) : '—',
    todayText: t.todayCount ? P.signed(t.today) : '—',
    dirToday: P.direction(t.today),
    todayCount: t.todayCount,
    profitLabel: t.count > t.quoted ? '已知持仓盈亏' : '持有盈亏',
    profitText: t.quoted ? P.signed(t.profit) : '—',
    dirProfit: P.direction(t.profit),
    latestText: t.latestCount ? P.signed(t.latestChange) : '—',
    dirLatest: P.direction(t.latestChange),
    latestHint: (t.latest || '等待净值') + ' · ' + t.latestCount + ' 只计入',
    rateText: P.formatRate(t.rate),
    dirRate: P.direction(t.rate),
  }
}

function formatAccountSummary(t) {
  return {
    quoted: t.quoted,
    count: t.count,
    costText: P.money(t.cost),
    valueText: t.quoted ? P.money(t.value) : '—',
    todayCount: t.todayCount,
    profitText: t.quoted ? P.signed(t.profit) : '—',
    dirProfit: P.direction(t.profit),
    rateText: P.formatRate(t.rate),
    todayText: t.todayCount ? P.signed(t.today) : '—',
    dirToday: P.direction(t.today),
    gainsText: t.quoted ? P.signed(t.gains) : '—',
    dirGains: P.direction(t.gains),
    lossesText: t.quoted ? P.signed(t.losses) : '—',
    dirLosses: P.direction(t.losses),
  }
}

function formatTagCards(tags, totalCost) {
  return tags.map((t) => ({
    tag: t.tag,
    label: t.label,
    color: t.color,
    shareText: (totalCost ? P.format((100 * t.cost) / totalCost, 1) : '0') + '%',
    costText: P.money(t.cost),
    profitText: t.quoted ? P.signed(t.profit) : '—',
    dirProfit: P.direction(t.profit),
    rateText: P.formatRate(t.rate),
    dirRate: P.direction(t.rate),
  }))
}

function buildAllocation(positions) {
  const quoted = positions.filter((p) => p.quote)
  const ranked = quoted.slice().sort((a, b) => P.marketValue(b) - P.marketValue(a))
  const parts = ranked.slice(0, 5).map((p, i) => ({
    label: P.fundName(p),
    amount: P.marketValue(p),
    color: P.palette[i],
  }))
  if (ranked.length > 5) {
    parts.push({
      label: '其他 ' + (ranked.length - 5) + ' 只',
      amount: P.flatSum(ranked.slice(5), P.marketValue),
      color: P.palette[5],
    })
  }
  const total = P.flatSum(parts, (part) => part.amount)
  const legend = parts.map((part) => ({
    label: part.label,
    color: part.color,
    percentText: total ? P.format((100 * part.amount) / total, 1) + '%' : '0%',
  }))
  return { gradient: S.ringGradient(parts), legend, quoted: quoted.length }
}

function buildDaily(positions, day, sortValue) {
  const quoted = positions.filter((p) => p.quote)
  const parts = (sortValue || 'date-desc').split('-')
  const get = P.dailySortFields[parts[0]] || P.dailySortFields.date
  const descending = parts[1] !== 'asc'
  const sorted = quoted.slice().sort((a, b) => P.compareSortValues(get(a), get(b), descending))
  return sorted.map((p) => {
    const change = P.valueChange(p)
    return {
      code: p.code,
      name: P.fundName(p),
      date: p.quote.date,
      deltaText: change == null ? '—' : P.signed(change) + ' 元',
      dir: P.direction(change),
    }
  })
}

function buildPlans(positions, day, demo) {
  const scheduled = positions.filter((p) => p.dailyFen > 0)
  const dailyAmount = P.flatSum(scheduled, (p) => p.dailyFen) / 100
  const weekdays = P.monthWeekdays(day)
  const workingToday = P.isWeekday(new Date(day + 'T00:00:00Z'))
  const rows = scheduled.map((p) => ({
    code: p.code,
    name: P.fundName(p),
    dailyText: P.money(p.dailyFen / 100),
    monthText: P.money((weekdays * p.dailyFen) / 100),
    demo: !!demo,
  }))
  return {
    dailyText: P.money(dailyAmount),
    todayLabel: workingToday ? '今日计划' : '今日计划 · 周末',
    todayText: P.money(workingToday ? dailyAmount : 0),
    weekdays,
    monthText: P.money(dailyAmount * weekdays),
    rows,
  }
}

function buildAccountRows(accounts, day) {
  const all = accounts.reduce((list, a) => list.concat(a.portfolio.positions), [])
  const rows = accounts.map((a) => {
    const t = S.summarize(a.portfolio.positions, day)
    return {
      id: a.id,
      name: a.name,
      quotedText: t.quoted + ' / ' + t.count,
      costText: P.money(t.cost),
      valueText: t.quoted ? P.money(t.value) : '—',
      profitText: t.quoted ? P.signed(t.profit) : '—',
      dirProfit: P.direction(t.profit),
      rateText: P.formatRate(t.rate),
      dirRate: P.direction(t.rate),
      todayText: t.todayCount ? P.signed(t.today) : '—',
      dirToday: P.direction(t.today),
      isTotal: false,
    }
  })
  const total = S.summarize(all, day)
  rows.push({
    id: '',
    name: '全部账户',
    quotedText: total.quoted + ' / ' + total.count,
    costText: P.money(total.cost),
    valueText: total.quoted ? P.money(total.value) : '—',
    profitText: total.quoted ? P.signed(total.profit) : '—',
    dirProfit: P.direction(total.profit),
    rateText: P.formatRate(total.rate),
    dirRate: P.direction(total.rate),
    todayText: total.todayCount ? P.signed(total.today) : '—',
    dirToday: P.direction(total.today),
    isTotal: true,
  })
  return { rows, total }
}

const tagSortFields = Object.assign({}, P.positionSortFields, {
  account: (p) => p.accountName,
  tag: (p) => P.tagLabels[S.effectiveTag(p)],
})

function buildTagRows(accounts, day, filter, sortValue = '') {
  const all = accounts.reduce(
    (list, a) => list.concat(a.portfolio.positions.map((p) => Object.assign({}, p, { accountId: a.id, accountName: a.name }))),
    []
  )
  const filtered = all.filter((p) => !filter || S.effectiveTag(p) === filter)
  const [field, order] = sortValue.split('-')
  const get = tagSortFields[field]
  if (get) filtered.sort((a, b) => P.compareSortValues(get(a), get(b), order === 'desc'))
  const rows = filtered.map((p) => ({
    key: p.accountId + '/' + p.code,
    name: P.fundName(p),
    code: p.code,
    accountId: p.accountId,
    accountName: p.accountName,
    tagLabel: P.tagLabels[S.effectiveTag(p)],
    rateText: P.formatRate(P.positionSortFields.rate(p)),
    dirRate: P.direction(P.positionSortFields.rate(p)),
    costText: P.money(p.cost),
    valueText: p.quote ? P.money(P.marketValue(p)) : '—',
    profitText: p.quote ? P.signed(P.holdingProfit(p)) : '—',
    dirProfit: P.direction(P.holdingProfit(p)),
  }))
  return { rows, all, count: filtered.length, total: S.summarize(all, day) }
}

function exportPayload(db, accountId, all) {
  const account = db.file.accounts.find((a) => a.id === accountId) || db.file.accounts[0]
  const data = all
    ? db.file
    : { version: 1, positions: account.portfolio.positions }
  return JSON.stringify(data, null, 2)
}

function importPayload(text, db, accountId, target, mode) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch (e) {
    throw Error('备份不是有效的 JSON 文件。')
  }
  if (mode === 'all' || Array.isArray(raw && raw.accounts)) {
    const imported = Store.cleanFile(raw)
    const next = Store.updateStore((latest) => {
      latest.file = imported
      latest.generation = P.uuid()
    })
    Store.writeSettings({ activeAccount: 'default' })
    return { db: next, accountId: 'default', message: '已导入 ' + imported.accounts.length + ' 个账户' }
  }
  const portfolio = P.cleanState(raw)
  if (accountId !== target.id) throw Error('账户已切换，请重新导入。')
  const next = Store.updateStore((latest) => Store.replacePortfolio(latest, target, portfolio.positions))
  return { db: next, accountId, message: '已导入 ' + portfolio.positions.length + ' 只基金' }
}

function safeName(name) {
  return String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
}

module.exports = {
  loadModel,
  formatPosition,
  formatOverviewSummary,
  formatAccountSummary,
  formatTagCards,
  buildAllocation,
  buildDaily,
  buildPlans,
  buildAccountRows,
  buildTagRows,
  exportPayload,
  importPayload,
  safeName,
}
