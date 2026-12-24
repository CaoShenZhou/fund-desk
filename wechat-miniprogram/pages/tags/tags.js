const P = require('../../utils/portfolio.js')
const S = require('../../utils/summary.js')
const Store = require('../../utils/storage.js')
const View = require('../../utils/view.js')

const filters = [{ value: '', label: '全部标签' }].concat(
  Object.keys(P.tagLabels).map((tag) => ({ value: tag, label: P.tagLabels[tag] }))
)
function sortOptions(labels) {
  const options = [{ value: '', label: '默认排序' }]
  for (const field of Object.keys(labels)) {
    const text = ['name', 'account', 'tag'].includes(field)
    for (const order of text ? ['asc', 'desc'] : ['desc', 'asc']) {
      options.push({ value: field + '-' + order, label: labels[field] + (order === 'asc' ? ' ↑' : ' ↓') })
    }
  }
  return options
}
const summaryOptions = sortOptions({ cost: '持仓成本', profit: '持有净盈亏', rate: '持有收益率' })
const detailOptions = sortOptions({
  name: '基金', account: '账户', tag: '标签', cost: '持仓成本',
  value: '已知市值', profit: '持有盈亏', rate: '持有收益率',
})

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
    summaryLabels: summaryOptions.map((option) => option.label),
    summaryIndex: 0,
    detailLabels: detailOptions.map((option) => option.label),
    detailIndex: 0,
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
      const built = View.buildTagRows(model.db.file.accounts, day, this.data.filter, detailOptions[this.data.detailIndex].value)
      const tags = S.summarizeTags(built.all, day)
      const [field, order] = summaryOptions[this.data.summaryIndex].value.split('-')
      if (field) {
        const get = (t) => field === 'profit' && !t.quoted ? null : t[field]
        tags.sort((a, b) => P.compareSortValues(get(a), get(b), order === 'desc'))
      }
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

  summarySortChange(e) {
    this.setData({ summaryIndex: Number(e.detail.value) })
    this.render()
  },

  detailSortChange(e) {
    this.setData({ detailIndex: Number(e.detail.value) })
    this.render()
  },

  selectAccount(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    Store.writeSettings({ activeAccount: id })
    wx.switchTab({ url: '/pages/overview/overview' })
  },
})
