import { cleanState } from './portfolio.js'

export const storageKey = 'fundDesk'
export function emptyFile() {
  return {
    version: 2,
    accounts: [{ id: 'default', name: '默认账户', portfolio: { version: 1, revision: 0, positions: [] } }],
  }
}

export function cleanAccountName(value, accounts, ownId) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 40) throw Error('账户名称须为 1 至 40 个字符。')
  if (accounts.some((a) => a.id !== ownId && a.name.toLowerCase() === name.toLowerCase()))
    throw Error('账户名称已存在。')
  return name
}

export function cleanFile(input) {
  if (input?.version !== 2 || !Array.isArray(input.accounts))
    throw Error('请选择新版的全部账户 JSON 备份。')
  if (input.accounts.length > 50) throw Error('最多支持 50 个账户。')
  const ids = new Set()
  const accounts = []
  for (const account of input.accounts) {
    if (typeof account?.id !== 'string' || !account.id || ids.has(account.id))
      throw Error('账户编号无效或重复。')
    ids.add(account.id)
    const name = cleanAccountName(account.name, accounts)
    const portfolio = cleanState(account.portfolio)
    const revision = account.portfolio.revision ?? 0
    if (!Number.isSafeInteger(revision) || revision < 0) throw Error('账户版本无效。')
    accounts.push({ id: account.id, name, portfolio: { ...portfolio, revision } })
  }
  if (!ids.has('default')) throw Error('备份缺少默认账户。')
  return { version: 2, accounts }
}

export async function readStore() {
  const saved = (await chrome.storage.local.get(storageKey))[storageKey]
  return saved ?? { file: emptyFile(), token: '', generation: '' }
}

// All extension tabs use the same origin lock. Always read the latest data inside it.
export function updateStore(edit) {
  return navigator.locks.request(storageKey, async () => {
    const db = await readStore()
    if (edit(db) !== false) {
      db.token = crypto.randomUUID()
      await chrome.storage.local.set({ [storageKey]: db })
    }
    return db
  })
}

export const conflict = '持仓已在另一页面更新，请关闭窗口并核对最新数据。'

export function removeAccount(db, target, generation) {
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

export function setPositions(account, positions) {
  const revision = account.portfolio.revision + 1
  if (!Number.isSafeInteger(revision)) throw Error('保存版本号已达到上限。')
  account.portfolio = { ...cleanState({ version: 1, positions }), revision }
}

export function replacePortfolio(db, snapshot, positions) {
  const account = db.file.accounts.find((a) => a.id === snapshot.id)
  if (db.generation !== snapshot.generation || !account || account.portfolio.revision !== snapshot.revision)
    throw Error(conflict)
  setPositions(account, positions)
}
