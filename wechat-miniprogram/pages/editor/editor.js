const P = require('../../utils/portfolio.js')
const Store = require('../../utils/storage.js')
const View = require('../../utils/view.js')

const titles = {
  new: '新建账户',
  rename: '重命名账户',
  position: '编辑基金',
  nav: '手动录入净值',
  plan: '设置每日定投',
}
const costModes = ['总成本（元）', '每份成本（元）']
const tagKeys = Object.keys(P.tagLabels)
const tagNames = ['自动识别'].concat(tagKeys.map((k) => P.tagLabels[k]))

Page({
  data: {
    kind: 'position',
    title: '',
    submitLabel: '保存持仓',
    hasQuote: false,
    day: '',
    accountId: 'default',
    accountName: '',
    code: '',
    isEdit: false,
    positions: [],
    positionOptions: [],
    positionIndex: 0,
    costModes,
    costModeIndex: 0,
    costModeText: '总成本（元）',
    tagKeys,
    tagNames,
    tagIndex: 0,
    tagText: '自动识别',
    positionText: '',
    f: {
      accountName: '',
      code: '',
      name: '',
      shares: '',
      cost: '',
      tag: '',
      nav: '',
      previous: '',
      date: '',
      amount: '',
    },
    totalCostHint: '',
    error: '',
    saving: false,
  },

  onLoad(options) {
    try {
      const kind = P.hasOwn(titles, options.kind) ? options.kind : 'position'
      const model = View.loadModel()
      const account = model.account
      const positions = account.portfolio.positions
      const code = options.code || ''
      const position = positions.find((p) => p.code === code) || null
      const f = {
        accountName: kind === 'rename' ? account.name : '',
        code: position ? position.code : kind === 'plan' && positions.length ? positions[0].code : '',
        name: position ? position.name : '',
        shares: position ? String(position.shares) : '',
        cost: position ? String(position.cost) : '',
        tag: position && position.tag ? position.tag : '',
        nav: position && position.quote ? String(position.quote.nav) : '',
        previous: position && position.quote && position.quote.previous != null ? String(position.quote.previous) : '',
        date: (position && position.quote && position.quote.date) || model.day,
        amount: '',
      }
      const positionIndex = Math.max(0, positions.findIndex((p) => p.code === f.code))
      if (kind === 'plan' && f.code) {
        const fen = positions[positionIndex] ? positions[positionIndex].dailyFen : 0
        f.amount = fen ? String(fen / 100) : ''
      }
      const tagIndex = f.tag ? Math.max(0, tagKeys.indexOf(f.tag) + 1) : 0
      const submitLabels = { new: '保存账户', rename: '保存账户', position: '保存持仓', nav: '保存净值', plan: '保存计划' }
      this.setData({
        kind,
        title: titles[kind],
        submitLabel: submitLabels[kind],
        hasQuote: !!(position && position.quote),
        day: model.day,
        accountId: account.id,
        accountName: account.name,
        code,
        isEdit: !!position,
        positions,
        positionOptions: positions.map((p) => P.fundName(p) + ' · ' + p.code),
        positionIndex,
        positionText: positions[positionIndex] ? P.fundName(positions[positionIndex]) + ' · ' + positions[positionIndex].code : '',
        tagIndex,
        tagText: tagNames[tagIndex],
        costModeText: costModes[0],
        f,
      })
      this.updateHint()
    } catch (e) {
      this.setData({ error: e.message })
    }
  },

  inputChange(e) {
    const field = e.currentTarget.dataset.field
    const patch = {}
    patch['f.' + field] = e.detail.value
    this.setData(patch)
    if (field === 'shares' || field === 'cost' || field === 'code') this.updateHint()
  },

  costModeChange(e) {
    const index = Number(e.detail.value)
    this.setData({ costModeIndex: index, costModeText: costModes[index] })
    this.updateHint()
  },

  tagChange(e) {
    const index = Number(e.detail.value)
    this.setData({ tagIndex: index, tagText: tagNames[index], 'f.tag': index === 0 ? '' : tagKeys[index - 1] })
  },

  dateChange(e) {
    this.setData({ 'f.date': e.detail.value })
  },

  planCodeChange(e) {
    const index = Number(e.detail.value)
    const positions = this.data.positions
    const p = positions[index]
    this.setData({
      positionIndex: index,
      positionText: p ? P.fundName(p) + ' · ' + p.code : '',
      'f.code': p ? p.code : '',
      'f.amount': p && p.dailyFen ? String(p.dailyFen / 100) : '',
    })
  },

  updateHint() {
    const f = this.data.f
    const shares = Number(f.shares)
    const cost = Number(f.cost)
    if (!(shares > 0) || !isFinite(shares) || !isFinite(cost) || f.cost === '') {
      this.setData({ totalCostHint: '' })
      return
    }
    const total = this.data.costModeIndex === 1 ? shares * cost : cost
    this.setData({
      totalCostHint:
        this.data.costModeIndex === 1
          ? '折合总成本 ' + P.money(total)
          : '折合每份成本 ¥' + P.format(cost / shares, 4, 8),
    })
  },

  confirm(action) {
    return new Promise((resolve) => {
      wx.showModal({
        title: '确认操作',
        content: action === 'remove'
          ? '删除 ' + P.fundName(this.data.positions.find((p) => p.code === this.data.code)) + ' 的持仓和净值记录？'
          : '清除这只基金的净值记录？',
        success: (res) => resolve(res.confirm),
      })
    })
  },

  async submitAction(action) {
    if (this.data.saving) return
    const { kind, accountId, code, isEdit, positions, f } = this.data
    if (action === 'remove' || action === 'clear') {
      const ok = await this.confirm(action)
      if (!ok) return
    }
    this.setData({ error: '', saving: true })
    try {
      let addedCode = ''
      Store.updateStore((latest) => {
        const account = latest.file.accounts.find((a) => a.id === accountId)
        if (!account) throw Error('账户不存在，请返回重试。')
        const list = account.portfolio.positions
        if (kind === 'new' || kind === 'rename') {
          const name = Store.cleanAccountName(f.accountName, latest.file.accounts, kind === 'rename' ? accountId : undefined)
          if (kind === 'rename') {
            account.name = name
          } else {
            if (latest.file.accounts.length >= 50) throw Error('最多支持 50 个账户。')
            const selected = P.uuid()
            latest.file.accounts.push({ id: selected, name, portfolio: { version: 1, revision: 0, positions: [] } })
            Store.writeSettings({ activeAccount: selected })
          }
          return
        }
        let nextPositions
        if (action === 'remove') {
          nextPositions = list.filter((p) => p.code !== code)
        } else if (kind === 'position') {
          const nextCode = String(f.code || '').trim()
          if (!/^\d{6}$/.test(nextCode)) throw Error('基金代码须为 6 位数字。')
          if (String(f.shares).trim() === '' || String(f.cost).trim() === '') {
            throw Error('请填写持有份额和成本。')
          }
          const next = {
            code: nextCode,
            name: String(f.name || '').trim(),
            shares: Number(f.shares),
            cost: this.data.costModeIndex === 1 ? Number(f.shares) * Number(f.cost) : Number(f.cost),
            tag: f.tag || '',
            quote: isEdit ? (list.find((p) => p.code === code) || {}).quote || null : null,
            dailyFen: isEdit ? (list.find((p) => p.code === code) || {}).dailyFen || 0 : 0,
          }
          nextPositions = isEdit
            ? list.map((p) => (p.code === code ? next : p))
            : list.concat([next])
          if (!isEdit) addedCode = nextCode
        } else if (kind === 'nav') {
          const quote = action === 'clear'
            ? null
            : P.cleanQuote({
                nav: Number(f.nav),
                date: f.date,
                previous: f.previous === '' ? null : Number(f.previous),
                source: 'manual',
              })
          nextPositions = list.map((p) => (p.code === code ? Object.assign({}, p, { quote }) : p))
        } else {
          const amount = Number(f.amount)
          if (!isFinite(amount) || amount < 0 || amount > 1e7) throw Error('定投金额无效。')
          const dailyFen = Math.round(amount * 100)
          nextPositions = list.map((p) => (p.code === f.code ? Object.assign({}, p, { dailyFen }) : p))
        }
        Store.setPositions(account, nextPositions)
      })
      if (addedCode) Store.writeSettings({ pendingRefresh: addedCode })
      wx.navigateBack()
    } catch (e) {
      this.setData({ error: e.message || '保存失败' })
    } finally {
      this.setData({ saving: false })
    }
  },

  submit() {
    this.submitAction('')
  },

  goBack() {
    wx.navigateBack()
  },

  removePosition() {
    this.submitAction('remove')
  },

  clearNav() {
    this.submitAction('clear')
  },
})
