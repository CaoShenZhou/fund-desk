const P = require('../../utils/portfolio.js')
const Store = require('../../utils/storage.js')
const View = require('../../utils/view.js')

const sources = [
  { value: 'auto', label: '自动（天天优先）' },
  { value: 'eastmoney', label: '天天基金' },
  { value: 'sina', label: '新浪财经' },
]

Page({
  data: {
    ready: false,
    day: '',
    demo: false,
    accountName: '',
    accountCount: 0,
    positionCount: 0,
    source: 'auto',
    sourceLabel: '自动（天天优先）',
    sources,
    sourceLabels: sources.map((s) => s.label),
    sourceIndex: 0,
    message: '',
  },

  onShow() {
    this.render()
  },

  onUnload() {
    clearTimeout(this.toastTimer)
  },

  notify(text) {
    this.setData({ message: text })
    clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => this.setData({ message: '' }), 5000)
  },

  render() {
    try {
      const model = View.loadModel()
      const settings = Store.readSettings()
      const sourceIndex = Math.max(0, sources.findIndex((s) => s.value === model.source))
      this.setData({
        ready: true,
        day: model.day,
        demo: settings.demo === true,
        accountName: model.account.name,
        accountCount: model.db.file.accounts.length,
        positionCount: model.positions.length,
        source: model.source,
        sourceLabel: model.sourceLabel,
        sourceIndex,
      })
    } catch (e) {
      this.notify('读取本地持仓失败 · ' + e.message)
    }
  },

  sourceChange(e) {
    const index = Number(e.detail.value)
    Store.writeSettings({ navSource: sources[index].value })
    this.setData({ source: sources[index].value, sourceLabel: sources[index].label, sourceIndex: index })
    this.notify('净值来源已切换为「' + sources[index].label + '」')
  },

  toggleDemo() {
    const demo = !Store.readSettings().demo
    Store.writeSettings({ demo })
    this.setData({ demo })
    wx.switchTab({ url: '/pages/overview/overview' })
  },

  exportBackup(e) {
    const all = e.currentTarget.dataset.all === 'true'
    try {
      const model = View.loadModel()
      const payload = View.exportPayload(model.db, model.accountId, all)
      wx.setClipboardData({
        data: payload,
        success: () => this.notify('已复制' + (all ? '全部账户' : '「' + model.account.name + '」') + '备份到剪贴板'),
      })
    } catch (err) {
      this.notify('导出失败 · ' + err.message)
    }
  },

  chooseImport() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json', 'txt'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file) return
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: (data) => this.handleImport(data.data),
          fail: () => this.notify('导入失败 · 无法读取所选文件'),
        })
      },
      fail: (err) => {
        if (!/cancel/i.test((err && err.errMsg) || '')) this.notify('导入失败 · 未选择文件')
      },
    })
  },

  clipboardImport() {
    wx.getClipboardData({
      success: (res) => this.handleImport(res.data),
      fail: () => this.notify('导入失败 · 无法读取剪贴板'),
    })
  },

  handleImport(text) {
    const model = View.loadModel()
    const target = {
      id: model.accountId,
      revision: model.account.portfolio.revision,
      generation: model.db.generation,
    }
    let raw
    try {
      raw = JSON.parse(text)
    } catch (e) {
      this.notify('导入失败 · 备份不是有效的 JSON 内容。')
      return
    }
    const all = !!(raw && Array.isArray(raw.accounts))
    const count = all ? raw.accounts.length : raw && Array.isArray(raw.positions) ? raw.positions.length : 0
    const content = all
      ? '用备份中的 ' + count + ' 个账户替换小程序内的全部账户？'
      : '用备份中的 ' + count + ' 只基金替换「' + model.account.name + '」的持仓？'
    wx.showModal({
      title: all ? '导入全部账户' : '导入当前账户持仓',
      content,
      success: (res) => {
        if (!res.confirm) return
        try {
          const out = View.importPayload(text, model.db, model.accountId, target, all ? 'all' : 'single')
          this.notify(out.message)
          this.render()
        } catch (err) {
          this.notify('导入失败 · ' + err.message)
        }
      },
    })
  },

  goCapture() {
    wx.switchTab({ url: '/pages/overview/overview' })
    this.notify('在持仓概况页点击「页面截图」即可生成图片')
  },
})
