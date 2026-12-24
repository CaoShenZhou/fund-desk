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
        accountCount: model.db.file.accounts.length,
        positionCount: model.db.file.accounts.reduce((sum, a) => sum + a.portfolio.positions.length, 0),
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

  exportBackup() {
    if (typeof wx.shareFileMessage !== 'function') {
      this.notify('当前微信不支持分享文件，请使用下方的复制备份。')
      return
    }
    try {
      const fs = wx.getFileSystemManager()
      const fileName = '基金持仓备份-全部账户-' + P.localDay() + '.json'
      const filePath = wx.env.USER_DATA_PATH + '/' + fileName
      fs.writeFile({
        filePath,
        data: View.exportPayload(Store.readStore()),
        encoding: 'utf8',
        success: () => wx.shareFileMessage({
          filePath,
          fileName,
          fail: (err) => {
            if (!/cancel/i.test(err.errMsg || '')) this.notify('分享失败，请使用下方的复制备份。')
          },
          complete: () => fs.unlink({ filePath }),
        }),
        fail: () => this.notify('无法生成文件，请使用下方的复制备份。'),
      })
    } catch (err) {
      this.notify('导出失败 · ' + err.message)
    }
  },

  copyBackup() {
    try {
      wx.setClipboardData({
        data: View.exportPayload(Store.readStore()),
        success: () => this.notify('已复制全部账户备份到剪贴板'),
        fail: () => this.notify('无法复制备份，请尝试导出文件。'),
      })
    } catch (err) {
      this.notify('导出失败 · ' + err.message)
    }
  },

  chooseImport() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0]
        if (!file) return
        if (file.size > 16 * 1024 * 1024) return this.notify('导入失败 · 备份超过 16 MB。')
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
    let imported, db
    try {
      imported = Store.cleanFile(JSON.parse(text.replace(/^\uFEFF/, '')))
      db = Store.readStore()
    } catch (e) {
      this.notify('导入失败 · ' + (e instanceof SyntaxError ? '备份不是有效的 JSON 文件。' : e.message))
      return
    }
    const count = imported.accounts.length
    wx.showModal({
      title: '导入全部账户',
      content: '用备份中的 ' + count + ' 个账户替换小程序内全部 ' + db.file.accounts.length + ' 个账户？此操作会覆盖现有持仓。',
      success: (res) => {
        if (!res.confirm) return
        try {
          View.importPayload(imported, db.token)
          this.notify('已导入 ' + count + ' 个账户')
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
