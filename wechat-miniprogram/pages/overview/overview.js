const P = require('../../utils/portfolio.js')
const S = require('../../utils/summary.js')
const Store = require('../../utils/storage.js')
const Nav = require('../../utils/nav.js')
const View = require('../../utils/view.js')
const Capture = require('../../utils/capture.js')

const dailySortOptions = [
  { value: 'date-desc', label: '披露日期 · 由新到旧' },
  { value: 'date-asc', label: '披露日期 · 由旧到新' },
  { value: 'change-desc', label: '市值变化 · 从高到低' },
  { value: 'change-asc', label: '市值变化 · 从低到高' },
  { value: 'name-asc', label: '基金名称 · 正序' },
  { value: 'name-desc', label: '基金名称 · 倒序' },
]
const sortOptions = [
  { value: '', label: '默认顺序' },
  { value: 'name-asc', label: '基金名称 · 正序' },
  { value: 'name-desc', label: '基金名称 · 倒序' },
  { value: 'shares-desc', label: '持有份额 · 从高到低' },
  { value: 'cost-desc', label: '总成本 · 从高到低' },
  { value: 'nav-desc', label: '单位净值 · 从高到低' },
  { value: 'value-desc', label: '持仓市值 · 从高到低' },
  { value: 'profit-desc', label: '持有盈亏 · 从高到低' },
  { value: 'rate-desc', label: '持有收益率 · 从高到低' },
  { value: 'plan-desc', label: '工作日定投 · 从高到低' },
]
const sourceOptions = [
  { value: 'auto', label: '自动（天天优先）' },
  { value: 'eastmoney', label: '天天基金' },
  { value: 'sina', label: '新浪财经' },
]

Page({
  data: {
    ready: false,
    loadError: '',
    day: '',
    demo: false,
    report: '',
    message: '',
    refreshBusy: false,
    capturing: false,
    accountId: 'default',
    accountName: '',
    accountNames: [],
    accountIndex: 0,
    accounts: [],
    source: 'auto',
    sourceLabel: '自动（天天优先）',
    sourceOptions,
    sourceIndex: 0,
    summary: null,
    tagCards: [],
    tagChart: '#dbe5f5',
    allocation: null,
    daily: [],
    dailySort: 'date-desc',
    dailySortOptions,
    dailySortLabels: dailySortOptions.map((o) => o.label),
    dailySortIndex: 0,
    plans: null,
    positions: [],
    search: '',
    sortValue: '',
    sortOptions,
    sortLabels: sortOptions.map((o) => o.label),
    sortIndex: 0,
  },

  onLoad() {
    this.nextRefresh = new Map()
    this.toastTimer = null
    try {
      this.render()
    } catch (e) {
      this.setData({ loadError: '读取本地持仓失败 · ' + e.message })
    }
  },

  onShow() {
    try {
      this.render()
      const settings = Store.readSettings()
      if (settings.pendingRefresh && !this.data.demo) {
        const code = settings.pendingRefresh
        Store.writeSettings({ pendingRefresh: '' })
        this.refresh(false, [code])
      } else {
        this.autoTick()
      }
    } catch (e) {
      this.setData({ loadError: '读取本地持仓失败 · ' + e.message })
    }
  },

  onUnload() {
    clearTimeout(this.toastTimer)
  },

  onPullDownRefresh() {
    const done = () => wx.stopPullDownRefresh()
    if (this.data.demo || this.data.refreshBusy || !this.data.positions.length) {
      done()
      return
    }
    this.refresh(false).then(done, done)
  },

  notify(text) {
    this.setData({ message: text })
    clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => this.setData({ message: '' }), 5000)
  },

  render() {
    const model = View.loadModel()
    this.accountGeneration = model.db.generation
    const demo = Store.readSettings().demo === true
    const day = model.day
    const positions = demo ? P.demoPositions(day) : model.positions
    const summary = S.summarize(positions, day)
    const tags = S.summarizeTags(positions, day)
    const accountNames = model.db.file.accounts.map((a) => a.name)
    const accountIndex = Math.max(
      0,
      model.db.file.accounts.findIndex((a) => a.id === model.accountId)
    )
    const sourceIndex = Math.max(
      0,
      sourceOptions.findIndex((o) => o.value === model.source)
    )
    this.setData({
      ready: true,
      loadError: '',
      day,
      demo,
      accountId: model.accountId,
      accountName: model.account.name,
      accounts: model.db.file.accounts,
      accountNames,
      accountIndex,
      source: model.source,
      sourceLabel: model.sourceLabel,
      sourceIndex,
      summary: View.formatOverviewSummary(summary),
      tagCards: View.formatTagCards(tags, summary.cost),
      tagChart: S.ringGradient(tags.map((t) => ({ color: t.color, amount: t.cost }))),
      allocation: View.buildAllocation(positions),
      daily: View.buildDaily(positions, day, this.data.dailySort),
      plans: View.buildPlans(positions, day, demo),
      positions: this.sortedPositions(positions),
    })
  },

  sortedPositions(positions) {
    const demo = Store.readSettings().demo === true
    const query = (this.data.search || '').trim().toLowerCase()
    let result = positions.filter((p) => (p.code + ' ' + P.fundName(p)).toLowerCase().includes(query))
    const parts = (this.data.sortValue || '').split('-')
    const get = P.positionSortFields[parts[0]]
    if (get) {
      result = result.slice().sort((a, b) => P.compareSortValues(get(a), get(b), parts[1] !== 'asc'))
    }
    return result.map((p) => View.formatPosition(p, this.data.day, demo))
  },

  accountChange(e) {
    const index = Number(e.detail.value)
    const account = this.data.accounts[index]
    if (!account) return
    Store.writeSettings({ activeAccount: account.id, demo: false })
    this.setData({ demo: false, report: '' })
    this.render()
  },

  deleteAccount() {
    const target = this.data.accounts[this.data.accountIndex]
    if (this.data.demo || !target || target.id === 'default') return
    const generation = this.accountGeneration
    const count = target.portfolio.positions.length
    const detail = count ? '该账户的 ' + count + ' 笔持仓及定投计划将一并删除。' : '该账户暂无持仓。'
    wx.showModal({
      title: '删除账户',
      content: '确定删除账户「' + target.name + '」？' + detail + '此操作无法撤销。',
      confirmText: '删除',
      confirmColor: '#c42236',
      success: (res) => {
        if (!res.confirm) return
        try {
          Store.updateStore((latest) => Store.removeAccount(latest, target, generation))
        } catch (e) {
          this.notify('删除失败 · ' + e.message)
          this.render()
          return
        }
        this.nextRefresh.delete(target.id)
        Store.writeSettings({ activeAccount: 'default', pendingRefresh: '' })
        this.setData({ search: '', report: '' })
        this.render()
        this.notify('已删除账户「' + target.name + '」')
      },
    })
  },

  openEditor(e) {
    const kind = e.currentTarget.dataset.kind
    const code = e.currentTarget.dataset.code || ''
    wx.navigateTo({
      url: '/pages/editor/editor?kind=' + encodeURIComponent(kind) + '&code=' + encodeURIComponent(code),
    })
  },

  searchInput(e) {
    const search = e.detail.value
    this.setData({ search })
    const model = View.loadModel()
    const positions = this.data.demo ? P.demoPositions(model.day) : model.positions
    this.setData({ positions: this.sortedPositions(positions) })
  },

  sortChange(e) {
    const index = Number(e.detail.value)
    const option = sortOptions[index]
    this.setData({ sortValue: option.value, sortIndex: index })
    const model = View.loadModel()
    const positions = this.data.demo ? P.demoPositions(model.day) : model.positions
    this.setData({ positions: this.sortedPositions(positions) })
  },

  dailySortChange(e) {
    const index = Number(e.detail.value)
    const option = dailySortOptions[index]
    this.setData({ dailySort: option.value, dailySortIndex: index })
    const model = View.loadModel()
    const positions = this.data.demo ? P.demoPositions(model.day) : model.positions
    this.setData({ daily: View.buildDaily(positions, model.day, option.value) })
  },

  toggleDemo() {
    Store.writeSettings({ demo: !Store.readSettings().demo })
    this.setData({ report: '' })
    this.render()
  },

  returnMy() {
    Store.writeSettings({ demo: false })
    this.setData({ demo: false, report: '' })
    this.render()
  },

  async refresh(all, onlyCodes) {
    if (this.data.demo || this.data.refreshBusy) return
    const model = View.loadModel()
    const generation = model.db.generation
    const originalAccount = model.accountId
    const accounts = all ? model.db.file.accounts : [model.account]
    const revisions = new Map(accounts.map((a) => [a.id, a.portfolio.revision]))
    const codes = onlyCodes || accounts.reduce((list, a) => list.concat(a.portfolio.positions.map((p) => p.code)), [])
    if (!codes.length) return
    if (!onlyCodes) {
      for (const a of accounts) this.nextRefresh.set(a.id, Date.now() + 30 * 60 * 1000)
    }
    this.setData({ refreshBusy: true, report: '' })
    wx.showNavigationBarLoading()
    try {
      const result = await Nav.fetchQuotes(codes, model.source)
      let skipped = false
      const db = Store.updateStore((latest) => {
        if (latest.generation !== generation) {
          skipped = true
          return false
        }
        let changed = false
        for (const a of latest.file.accounts) {
          if (!revisions.has(a.id)) continue
          const revision = revisions.get(a.id)
          if (revision !== a.portfolio.revision) {
            skipped = true
            continue
          }
          if (Nav.applyQuotes(a, { revision }, result.funds)) changed = true
        }
        return changed
      })
      let report = db.generation !== generation
        ? '持仓已在其他页面更新，请核对最新数据。'
        : result.errors.size
          ? result.errors.size + ' 只基金未能刷新，已保留原有净值。' +
            Array.from(result.errors.entries()).slice(0, 3).map((entry) => entry[0] + ' · ' + entry[1]).join('；')
          : '已查询 ' + result.funds.size + ' 只基金。'
      if (skipped) report += ' 编辑期间有数据变化，请重新刷新。'
      const visible = this.data.accountId === originalAccount || all
      this.setData({ report: visible ? report : '' })
      this.render()
    } catch (e) {
      this.setData({ report: '刷新失败 · ' + (e.message || '未知错误') })
    } finally {
      wx.hideNavigationBarLoading()
      this.setData({ refreshBusy: false })
    }
  },

  autoTick() {
    if (this.data.demo || this.data.refreshBusy || !this.data.positions.length) return
    const id = this.data.accountId
    if ((this.nextRefresh.get(id) || 0) <= Date.now()) {
      this.nextRefresh.set(id, Date.now() + 30 * 60 * 1000)
      this.refresh(false)
    }
  },

  goTools() {
    wx.switchTab({ url: '/pages/tools/tools' })
  },

  goTags() {
    wx.switchTab({ url: '/pages/tags/tags' })
  },

  async capture() {
    if (this.data.capturing) return
    this.setData({ capturing: true })
    try {
      const path = await Capture.renderOverview(this)
      wx.previewImage({ urls: [path] })
      this.notify('已生成页面截图，可长按保存')
    } catch (e) {
      this.notify('截图失败 · ' + (e.message || '未知错误'))
    } finally {
      this.setData({ capturing: false })
    }
  },
})
