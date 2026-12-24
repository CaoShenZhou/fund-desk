const P = require('../../utils/portfolio.js')
const S = require('../../utils/summary.js')
const Store = require('../../utils/storage.js')
const Nav = require('../../utils/nav.js')
const View = require('../../utils/view.js')

Page({
  data: {
    ready: false,
    loadError: '',
    day: '',
    summary: null,
    tagCards: [],
    tagChart: '#dbe5f5',
    rows: [],
    refreshBusy: false,
    report: '',
    message: '',
    hasAny: false,
  },

  onLoad() {
    this.toastTimer = null
    this.render()
  },

  onShow() {
    this.render()
  },

  onUnload() {
    clearTimeout(this.toastTimer)
  },

  onPullDownRefresh() {
    const done = () => wx.stopPullDownRefresh()
    this.refresh().then(done, done)
  },

  notify(text) {
    this.setData({ message: text })
    clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => this.setData({ message: '' }), 5000)
  },

  render() {
    try {
      const model = View.loadModel()
      const accounts = model.db.file.accounts
      const built = View.buildAccountRows(accounts, model.day)
      const all = accounts.reduce((list, a) => list.concat(a.portfolio.positions), [])
      const tags = S.summarizeTags(all, model.day)
      const hasAny = built.rows.some((r) => r.quotedText !== '0 / 0')
      this.setData({
        ready: true,
        loadError: '',
        day: model.day,
        summary: View.formatAccountSummary(built.total),
        tagCards: View.formatTagCards(tags, built.total.cost),
        tagChart: S.ringGradient(tags.map((t) => ({ color: t.color, amount: t.cost }))),
        rows: built.rows,
        hasAny,
      })
    } catch (e) {
      this.setData({ loadError: '读取本地持仓失败 · ' + e.message })
    }
  },

  async refresh() {
    if (this.data.refreshBusy) return
    const model = View.loadModel()
    const generation = model.db.generation
    const accounts = model.db.file.accounts
    const revisions = new Map(accounts.map((a) => [a.id, a.portfolio.revision]))
    const codes = accounts.reduce((list, a) => list.concat(a.portfolio.positions.map((p) => p.code)), [])
    if (!codes.length) return
    this.setData({ refreshBusy: true, report: '' })
    wx.showNavigationBarLoading()
    try {
      const result = await Nav.fetchQuotes(codes, model.source)
      let skipped = false
      Store.updateStore((latest) => {
        if (latest.generation !== generation) {
          skipped = true
          return false
        }
        for (const a of latest.file.accounts) {
          if (revisions.get(a.id) !== a.portfolio.revision) {
            skipped = true
            continue
          }
          Nav.applyQuotes(a, { revision: revisions.get(a.id) }, result.funds)
        }
      })
      let report = result.errors.size
        ? result.errors.size + ' 只基金未能刷新，已保留原有净值。' +
          Array.from(result.errors.entries()).slice(0, 3).map((entry) => entry[0] + ' · ' + entry[1]).join('；')
        : '已查询 ' + result.funds.size + ' 只基金。'
      if (skipped) report += ' 编辑期间有数据变化，请重新刷新。'
      this.setData({ report })
      this.render()
    } catch (e) {
      this.setData({ report: '刷新失败 · ' + (e.message || '未知错误') })
    } finally {
      wx.hideNavigationBarLoading()
      this.setData({ refreshBusy: false })
    }
  },

  selectAccount(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    Store.writeSettings({ activeAccount: id })
    wx.switchTab({ url: '/pages/overview/overview' })
  },

  goTags() {
    wx.switchTab({ url: '/pages/tags/tags' })
  },
})
