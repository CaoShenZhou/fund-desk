import { cleanQuote, localDay, validDate, validNumber } from './portfolio.js'
import { setPositions } from './storage.js'

class UnsupportedFund extends Error {}
function checkFund(name, moneyFund) {
  if (/美元现汇|美元现钞|美元份额|美元[ABC]?\)?$|港币[ABC]?\)?$/.test(name))
    throw new UnsupportedFund('自动查询暂支持人民币份额。')
  if (moneyFund) throw new UnsupportedFund('货币基金的万份收益暂不适用。')
}

const inRange = (n) => validNumber(n, 0.000001, 1e6)
const missing = '未找到已披露的单位净值。'

// Only decode the four JSON-valued assignments used by the original provider.
export function parseEastmoney(text, code) {
  const fields = {}
  const assignment = /\bvar\s+(fS_code|fS_name|ishb|Data_netWorthTrend)\s*=\s*/g
  let match
  while ((match = assignment.exec(text))) {
    const start = assignment.lastIndex
    let quoted = false
    let end = start
    for (; end < text.length; end++) {
      const ch = text[end]
      if (quoted && ch === '\\') end++
      else if (ch === '"') quoted = !quoted
      else if (!quoted && ch === ';') break
    }
    fields[match[1]] ??= JSON.parse(text.slice(start, end))
    assignment.lastIndex = end + 1
  }
  const name = fields.fS_name?.trim()
  if (fields.fS_code !== code || !name || typeof fields.ishb !== 'boolean')
    throw Error('天天基金返回的基金信息无效。')
  checkFund(name, fields.ishb)
  const trend = fields.Data_netWorthTrend
  if (!Array.isArray(trend)) throw Error(missing)
  const today = localDay()
  let quote
  for (let i = trend.length - 1; i >= 0; i--) {
    const item = trend[i]
    if (!inRange(item?.y) || !validNumber(item.x, 1, 4e12 - 1)) continue
    const date = new Date(item.x + 8 * 3600000).toISOString().slice(0, 10)
    if (date > today) continue
    if (!quote) {
      quote = {
        nav: item.y,
        date,
        adjusted: Boolean(item.unitMoney),
        source: 'online',
        provider: 'eastmoney',
      }
      if (quote.adjusted) break
    } else if (date < quote.date) {
      quote.previous = item.y
      break
    }
  }
  if (!quote) throw Error(missing)
  return { name, quote: cleanQuote(quote) }
}

export function parseSina(info, rows, code) {
  const name = info?.jjjc?.trim()
  if (!name || info.symbol !== code) throw Error('新浪返回的基金信息无效。')
  checkFund(name, name.includes('货币') || info.jjqc?.includes('货币市场基金'))
  if (!Array.isArray(rows)) throw Error(missing)
  const entries = rows
    .map((row) => ({ date: row.fbrq?.split(' ')[0], unit: Number(row.jjjz), cumulative: Number(row.ljjz) }))
    .filter((row) => validDate(row.date) && inRange(row.unit))
    .sort((a, b) => b.date.localeCompare(a.date))
  if (!entries.length) throw Error(missing)
  const [last] = entries
  const prev = entries.find((row) => row.date < last.date)
  const quote = { nav: last.unit, date: last.date, source: 'online', provider: 'sina' }
  if (prev && inRange(prev.cumulative) && inRange(last.cumulative)) {
    quote.adjusted = Math.abs(last.cumulative - last.unit - (prev.cumulative - prev.unit)) > 0.00011
    if (!quote.adjusted) quote.previous = prev.unit
  }
  return { name, quote: cleanQuote(quote) }
}

async function request(url, signal, limit) {
  const response = await fetch(url, { signal, credentials: 'omit', cache: 'no-store', redirect: 'error' })
  if (!response.ok) throw Error('数据源响应 ' + response.status)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parts = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw Error('净值数据过大。')
    }
    parts.push(decoder.decode(value, { stream: true }))
  }
  return parts.join('') + decoder.decode()
}

async function eastmoney(code, signal) {
  const text = await request('https://fund.eastmoney.com/pingzhongdata/' + code + '.js', signal, 15e6)
  return parseEastmoney(text, code)
}

async function sina(code, signal) {
  async function get(method, query) {
    const url =
      'https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/' + method + '?symbol=' + code + '&' + query
    const { result } = JSON.parse(await request(url, signal, 1e6))
    if (result?.status?.code !== 0) throw Error('新浪暂未返回有效数据。')
    return result.data
  }
  const [info, history] = await Promise.all([
    get('FundPageInfoService.tabjjgk', 'format=json'),
    get('CaihuiFundInfoService.getNav', 'page=1'),
  ])
  return parseSina(info, history?.data, code)
}

export async function fetchFund(code, provider) {
  if (!/^\d{6}$/.test(code)) throw Error('无效的基金代码。')
  const signal = AbortSignal.timeout(12000)
  if (provider === 'sina') return sina(code, signal)
  if (provider === 'eastmoney') return eastmoney(code, signal)
  let primary
  try {
    primary = await eastmoney(code, AbortSignal.timeout(6000))
    if (primary.quote.date === localDay()) return primary
  } catch (error) {
    if (error instanceof UnsupportedFund) throw error
  }
  try {
    const backup = await sina(code, signal)
    if (!primary || backup.quote.date > primary.quote.date) return backup
  } catch (error) {
    if (!primary) throw error
  }
  return primary
}

export async function fetchQuotes(codes, source) {
  const unique = [...new Set(codes)]
  const funds = new Map()
  const errors = new Map()
  let index = 0
  async function worker() {
    while (index < unique.length) {
      const code = unique[index++]
      try {
        funds.set(code, await fetchFund(code, source))
      } catch (error) {
        errors.set(code, error.name === 'TimeoutError' ? '查询超时' : error.message)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, worker))
  return { funds, errors }
}

// Apply the network result to the same account revision that started the lookup.
export function applyQuotes(account, snapshot, funds) {
  if (account.portfolio.revision !== snapshot.revision) return false
  let changed = false
  const positions = account.portfolio.positions.map((p) => {
    const fund = funds.get(p.code)
    if (!fund) return p
    const q = p.quote
    if (q && (q.date > fund.quote.date || (q.date === fund.quote.date && q.source === 'manual'))) return p
    const name = p.name || fund.name.slice(0, 100)
    if (p.name === name && JSON.stringify(q) === JSON.stringify(fund.quote)) return p
    changed = true
    return { ...p, name, quote: fund.quote }
  })
  if (changed) setPositions(account, positions)
  return changed
}
