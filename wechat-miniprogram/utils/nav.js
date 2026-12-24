// 净值查询：与 Chrome 扩展 extension/src/nav.js 使用相同数据源与解析逻辑，改用 wx.request。
const { cleanQuote, localDay, validDate, validNumber } = require('./portfolio.js')
const { setPositions } = require('./storage.js')

class UnsupportedFund extends Error {
  constructor(message) {
    super(message)
    this.unsupported = true
  }
}

function checkFund(name, moneyFund) {
  if (/美元现汇|美元现钞|美元份额|美元[ABC]?\)?$|港币[ABC]?\)?$/.test(name)) {
    throw new UnsupportedFund('自动查询暂支持人民币份额。')
  }
  if (moneyFund) throw new UnsupportedFund('货币基金的万份收益暂不适用。')
}

const inRange = (n) => validNumber(n, 0.000001, 1e6)
const missing = '未找到已披露的单位净值。'

// 只解析数据源用到的四个 JSON 赋值语句。
function parseEastmoney(text, code) {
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
    if (fields[match[1]] === undefined) fields[match[1]] = JSON.parse(text.slice(start, end))
    assignment.lastIndex = end + 1
  }
  const name = fields.fS_name ? fields.fS_name.trim() : ''
  if (fields.fS_code !== code || !name || typeof fields.ishb !== 'boolean') {
    throw Error('天天基金返回的基金信息无效。')
  }
  checkFund(name, fields.ishb)
  const trend = fields.Data_netWorthTrend
  if (!Array.isArray(trend)) throw Error(missing)
  const today = localDay()
  let quote
  for (let i = trend.length - 1; i >= 0; i--) {
    const item = trend[i]
    if (!item || !inRange(item.y) || !validNumber(item.x, 1, 4e12 - 1)) continue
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

function parseSina(info, rows, code) {
  const name = info && info.jjcj ? info.jjcj.trim() : ''
  if (!name || info.symbol !== code) throw Error('新浪返回的基金信息无效。')
  checkFund(name, name.includes('货币') || (info.jjqc && info.jjqc.includes('货币市场基金')))
  if (!Array.isArray(rows)) throw Error(missing)
  const entries = rows
    .map((row) => ({
      date: row.fbrq ? row.fbrq.split(' ')[0] : '',
      unit: Number(row.jjjz),
      cumulative: Number(row.ljjz),
    }))
    .filter((row) => validDate(row.date) && inRange(row.unit))
    .sort((a, b) => b.date.localeCompare(a.date))
  if (!entries.length) throw Error(missing)
  const last = entries[0]
  const prev = entries.find((row) => row.date < last.date)
  const quote = { nav: last.unit, date: last.date, source: 'online', provider: 'sina' }
  if (prev && inRange(prev.cumulative) && inRange(last.cumulative)) {
    quote.adjusted = Math.abs(last.cumulative - last.unit - (prev.cumulative - prev.unit)) > 0.00011
    if (!quote.adjusted) quote.previous = prev.unit
  }
  return { name, quote: cleanQuote(quote) }
}

function wxRequest(url, dataType, timeout) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      dataType,
      timeout,
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(Error('数据源响应 ' + res.statusCode))
          return
        }
        resolve(res.data)
      },
      fail(err) {
        const msg = (err && err.errMsg) || '网络请求失败'
        if (/domain list|ssl|certificate/i.test(msg)) {
          reject(Error('请配置 request 合法域名，或在开发版开启「不校验合法域名」'))
        } else if (/timeout/i.test(msg)) {
          reject(Error('查询超时'))
        } else {
          reject(Error(msg))
        }
      },
    })
  })
}

async function eastmoney(code, timeout) {
  const text = await wxRequest('https://fund.eastmoney.com/pingzhongdata/' + code + '.js', 'text', timeout)
  if (typeof text !== 'string') throw Error('天天基金返回的基金信息无效。')
  return parseEastmoney(text, code)
}

async function sina(code, timeout) {
  async function get(method, query) {
    const url =
      'https://stock.finance.sina.com.cn/fundInfo/api/openapi.php/' + method + '?symbol=' + code + '&' + query
    const data = await wxRequest(url, 'json', timeout)
    const result = data && data.result
    if (!result || !result.status || result.status.code !== 0) throw Error('新浪暂未返回有效数据。')
    return result.data
  }
  const [info, history] = await Promise.all([
    get('FundPageInfoService.tabjjgk', 'format=json'),
    get('CaihuiFundInfoService.getNav', 'page=1'),
  ])
  return parseSina(info, history && history.data, code)
}

async function fetchFund(code, provider) {
  if (!/^\d{6}$/.test(code)) throw Error('无效的基金代码。')
  if (provider === 'sina') return sina(code, 12000)
  if (provider === 'eastmoney') return eastmoney(code, 12000)
  let primary
  try {
    primary = await eastmoney(code, 6000)
    if (primary.quote.date === localDay()) return primary
  } catch (error) {
    if (error && error.unsupported) throw error
  }
  try {
    const backup = await sina(code, 12000)
    if (!primary || backup.quote.date > primary.quote.date) return backup
  } catch (error) {
    if (!primary) throw error
  }
  return primary
}

async function fetchQuotes(codes, source) {
  const unique = []
  const seen = new Set()
  for (const code of codes) {
    if (!seen.has(code)) {
      seen.add(code)
      unique.push(code)
    }
  }
  const funds = new Map()
  const errors = new Map()
  let index = 0
  async function worker() {
    while (index < unique.length) {
      const code = unique[index++]
      try {
        funds.set(code, await fetchFund(code, source))
      } catch (error) {
        errors.set(code, error && error.message ? error.message : '查询失败')
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, () => worker()))
  return { funds, errors }
}

// 仅当账户版本未变化时才写入网络结果。
function applyQuotes(account, snapshot, funds) {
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
    return Object.assign({}, p, { name, quote: fund.quote })
  })
  if (changed) setPositions(account, positions)
  return changed
}

module.exports = {
  UnsupportedFund,
  parseEastmoney,
  parseSina,
  fetchFund,
  fetchQuotes,
  applyQuotes,
}
