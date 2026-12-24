// 使用原生 canvas 2D 绘制持仓概况长图，替代浏览器版依赖 DOM 的 SVG 截图。
const P = require('./portfolio.js')

const WIDTH = 750
const PAD = 36
const ROW = 84
const UP = '#ce3240'
const DOWN = '#00845f'
const INK = '#202329'
const MUTED = '#646974'

function colorOf(dir) {
  return dir === 'up' ? UP : dir === 'down' ? DOWN : INK
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
  ctx.fill()
}

function renderOverview(page) {
  const d = page.data
  const label = d.demo ? '示例持仓' : d.accountName
  const rows = d.positions || []
  const height = Math.min(4000, Math.max(900, 700 + rows.length * ROW + 220))
  const visibleRows = Math.min(rows.length, Math.floor((height - 700 - 220) / ROW))
  const ctx = wx.createCanvasContext('captureCanvas', page)

  ctx.setFillStyle('#f3f4f6')
  ctx.fillRect(0, 0, WIDTH, height)

  ctx.setFillStyle(INK)
  ctx.setFontSize(40)
  ctx.fillText('基金持仓台', PAD, 84)
  ctx.setFillStyle(MUTED)
  ctx.setFontSize(22)
  ctx.fillText(d.day + ' · 人民币 · ' + label, PAD, 122)

  // 主卡
  ctx.setFillStyle('#ffffff')
  roundRect(ctx, PAD, 152, WIDTH - PAD * 2, 190, 24)
  ctx.setFillStyle(MUTED)
  ctx.setFontSize(22)
  ctx.fillText(d.summary.mainLabel, PAD + 28, 200)
  ctx.setFillStyle(INK)
  ctx.setFontSize(48)
  ctx.fillText(d.summary.valueText, PAD + 28, 264)
  ctx.setFillStyle(MUTED)
  ctx.setFontSize(22)
  ctx.fillText('持仓总成本 ' + d.summary.costText + ' · ' + d.summary.quoted + '/' + d.summary.count + ' 只已有净值', PAD + 28, 312)

  // 四项统计
  const stats = [
    ['今日盈亏（估算）', d.summary.todayText, d.summary.dirToday],
    [d.summary.profitLabel, d.summary.profitText, d.summary.dirProfit],
    ['最新披露日变化', d.summary.latestText, d.summary.dirLatest],
    ['持有收益率', d.summary.rateText, d.summary.dirRate],
  ]
  ctx.setFillStyle('#ffffff')
  roundRect(ctx, PAD, 360, WIDTH - PAD * 2, 220, 24)
  stats.forEach((stat, i) => {
    const col = i % 2
    const row = Math.floor(i / 2)
    const x = PAD + 28 + col * 330
    const y = 412 + row * 104
    ctx.setFillStyle(MUTED)
    ctx.setFontSize(20)
    ctx.fillText(stat[0], x, y)
    ctx.setFillStyle(colorOf(stat[2]))
    ctx.setFontSize(32)
    ctx.fillText(stat[1], x, y + 40)
  })

  // 定投与明细
  let y = 610
  ctx.setFillStyle(INK)
  ctx.setFontSize(28)
  ctx.fillText('基金明细', PAD, y)
  ctx.setFillStyle(MUTED)
  ctx.setFontSize(20)
  ctx.fillText('每工作日定投 ' + d.plans.dailyText + ' · 本月估算 ' + d.plans.monthText, PAD, y + 34)
  y += 64

  ctx.setFillStyle('#ffffff')
  roundRect(ctx, PAD, y, WIDTH - PAD * 2, visibleRows * ROW + 40, 24)
  y += 48
  rows.slice(0, visibleRows).forEach((p) => {
    ctx.setFillStyle(INK)
    ctx.setFontSize(24)
    ctx.fillText(p.name.slice(0, 14), PAD + 24, y)
    ctx.setFillStyle(colorOf(p.dirProfit))
    ctx.setFontSize(24)
    ctx.fillText(p.rateText, WIDTH - PAD - 24 - 110, y)
    ctx.setFillStyle(MUTED)
    ctx.setFontSize(19)
    ctx.fillText(p.code + ' · 净值 ' + p.navText + ' · 市值 ' + p.valueText, PAD + 24, y + 32)
    ctx.fillText('盈亏 ' + p.profitText + ' · 定投 ' + p.dailyText, PAD + 24, y + 56)
    y += ROW
  })

  ctx.setFillStyle(MUTED)
  ctx.setFontSize(18)
  const omitted = rows.length - visibleRows
  ctx.fillText(
    (omitted > 0 ? '另有 ' + omitted + ' 只基金未显示；' : '') + '今日盈亏为估算值，未计买卖、分红与赎回费。',
    PAD,
    height - 36
  )

  return new Promise((resolve, reject) => {
    ctx.draw(false, () => {
      wx.canvasToTempFilePath({
        canvasId: 'captureCanvas',
        width: WIDTH,
        height,
        destWidth: WIDTH * 2,
        destHeight: height * 2,
        fileType: 'png',
        success(res) {
          resolve(res.tempFilePath)
        },
        fail(err) {
          reject(Error((err && err.errMsg) || '生成图片失败'))
        },
      })
    })
  })
}

module.exports = { renderOverview }
