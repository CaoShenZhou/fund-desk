const P = require('../../utils/portfolio.js')
const S = require('../../utils/summary.js')
const Store = require('../../utils/storage.js')
const View = require('../../utils/view.js')

const filters = [{ value: '', label: '全部标签' }].concat(
  Object.keys(P.tagLabels).map((tag) => ({ value: tag, label: P.tagLabels[tag] }))
)

Page({
  data: {
    ready: false,
    loadError: '',
    day: '',
    tiles: null,
    tagCards: [],
    tagChart: '#dbe5f5',
    filter: '',
    filterText: '全部标签',
    filters,
    filterLabels: filters.map((f) => f.label),
    filterIndex: 0,
    rows: [],
    count: 0,
  },

  onLoad() {
    this.render()
  },

  onShow() {
    this.render()
  },

  render() {
    try {
      const model = View.loadModel()
      const day = model.day
      const built = View.buildTagRows(model.db.file.accounts, day, this.data.filter)
      const tags = S.summarizeTags(built.all, day)
      const total = built.total
      this.setData({
        ready: true,
        loadError: '',
        day,
        tiles: {
          costText: P.money(total.cost),
          valueText: total.quoted ? P.money(total.value) : '—',
          profitText: total.quoted ? P.signed(total.profit) : '—',
          dirProfit: P.direction(total.profit),
          rateText: P.formatRate(total.rate),
          dirRate: P.direction(total.rate),
        },
        tagCards: View.formatTagCards(tags, total.cost),
        tagChart: S.ringGradient(tags.map((t) => ({ color: t.color, amount: t.cost }))),
        rows: built.rows,
        count: built.count,
      })
    } catch (e) {
      this.setData({ loadError: '读取本地持仓失败 · ' + e.message })
    }
  },

  filterChange(e) {
    const index = Number(e.detail.value)
    this.setData({ filter: filters[index].value, filterText: filters[index].label, filterIndex: index })
    this.render()
  },

  selectAccount(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    Store.writeSettings({ activeAccount: id })
    wx.switchTab({ url: '/pages/overview/overview' })
  },
})
