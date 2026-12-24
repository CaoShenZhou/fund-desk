// 本地存储层，与 Chrome 扩展共用全账户备份格式。
const { cleanState, uuid } = require('./portfolio.js')

const storageKey = 'fundDesk'
const settingsKey = 'fundDeskSettings'

function emptyFile() {
  return {
    version: 2,
    accounts: [{ id: 'default', name: '默认账户', portfolio: { version: 1, revision: 0, positions: [] } }],
  }
}

function cleanAccountName(value, accounts, ownId) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 40) throw Error('账户名称须为 1 至 40 个字符。')
  for (const a of accounts) {
    if (a.id !== ownId && a.name.toLowerCase() === name.toLowerCase()) throw Error('账户名称已存在。')
  }
  return name
}

function cleanFile(input) {
  if (!input || input.version !== 2 || !Array.isArray(input.accounts)) {
    throw Error('请选择新版的全部账户 JSON 备份。')
  }
  if (input.accounts.length > 50) throw Error('最多支持 50 个账户。')
  const ids = new Set()
  const accounts = []
  for (const account of input.accounts) {
    if (!account || typeof account.id !== 'string' || !account.id || ids.has(account.id)) {
      throw Error('账户编号无效或重复。')
    }
    ids.add(account.id)
    const name = cleanAccountName(account.name, accounts)
    const portfolio = cleanState(account.portfolio)
    const revision = account.portfolio.revision == null ? 0 : account.portfolio.revision
    if (!Number.isSafeInteger(revision) || revision < 0) throw Error('账户版本无效。')
    accounts.push({ id: account.id, name, portfolio: { version: 1, revision, positions: portfolio.positions } })
  }
  if (!ids.has('default')) throw Error('备份缺少默认账户。')
  return { version: 2, accounts }
}

function readStore() {
  let saved = null
  try {
    saved = wx.getStorageSync(storageKey)
  } catch (e) {
    throw Error('读取小程序本地存储失败。')
  }
  if (!saved || typeof saved !== 'object' || !saved.file) {
    return { file: emptyFile(), token: '', generation: '' }
  }
  return saved
}

function saveStore(db) {
  db.token = uuid()
  wx.setStorageSync(storageKey, db)
  return db
}

function updateStore(edit) {
  const db = readStore()
  if (edit(db) !== false) saveStore(db)
  return db
}

function readSettings() {
  try {
    const saved = wx.getStorageSync(settingsKey)
    return saved && typeof saved === 'object' ? saved : {}
  } catch (e) {
    return {}
  }
}

function writeSettings(patch) {
  const next = Object.assign({}, readSettings(), patch)
  wx.setStorageSync(settingsKey, next)
  return next
}

const conflict = '持仓已在其他页面更新，请核对最新数据。'

function removeAccount(db, target, generation) {
  if (target.id === 'default') throw Error('不能删除默认账户。')
  const accounts = db.file.accounts
  const index = accounts.findIndex((a) => a.id === target.id)
  const current = accounts[index]
  if (
    db.generation !== generation ||
    !current ||
    current.name !== target.name ||
    current.portfolio.revision !== target.portfolio.revision
  ) throw Error('账户或持仓已更新，请核对后重新删除。')
  accounts.splice(index, 1)
}

function setPositions(account, positions) {
  const revision = account.portfolio.revision + 1
  if (!Number.isSafeInteger(revision)) throw Error('保存版本号已达到上限。')
  const clean = cleanState({ version: 1, positions })
  account.portfolio = { version: 1, revision, positions: clean.positions }
}

function replacePortfolio(db, snapshot, positions) {
  const account = db.file.accounts.find((a) => a.id === snapshot.id)
  if (db.generation !== snapshot.generation || !account || account.portfolio.revision !== snapshot.revision) {
    throw Error(conflict)
  }
  setPositions(account, positions)
}

module.exports = {
  storageKey,
  settingsKey,
  emptyFile,
  cleanAccountName,
  cleanFile,
  readStore,
  saveStore,
  updateStore,
  readSettings,
  writeSettings,
  conflict,
  removeAccount,
  setPositions,
  replacePortfolio,
}
