<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import AccountView from './AccountView.vue'
import AggregateView from './AggregateView.vue'
import Editor from './Editor.vue'
import { demoPositions, localDay, navProviderLabels } from './portfolio.js'
import {
  storageKey,
  readStore,
  updateStore,
  emptyFile,
  cleanFile,
  cleanAccountName,
  removeAccount,
  replacePortfolio,
  conflict,
} from './storage.js'
import { applyQuotes, fetchQuotes } from './nav.js'
import { downloadFile, dashboardScreenshot } from './download.js'

const db = shallowRef({ file: emptyFile(), token: '', generation: '' })
const ready = ref(false)
const loadError = ref('')
const accountId = ref(localStorage.getItem('activeAccount') || 'default')
const savedSource = localStorage.getItem('navSource')
const source = ref(Object.hasOwn(navProviderLabels, savedSource) ? savedSource : 'auto')
const account = computed(
  () => db.value.file.accounts.find((a) => a.id === accountId.value) ??
    db.value.file.accounts.find((a) => a.id === 'default')
)
const labels = {
  'all-accounts': '所有账户总览',
  tags: '标签统计',
  overview: '持仓概况',
  plans: '每日定投',
  positions: '基金明细',
}
const currentPage = () =>
  Object.hasOwn(labels, location.hash.slice(1)) ? location.hash.slice(1) : 'overview'
const page = ref(currentPage())
const aggregate = computed(() => page.value === 'all-accounts' || page.value === 'tags')
const day = ref(localDay())
const demo = ref(false)
const positions = computed(() => (demo.value ? demoPositions(day.value) : account.value.portfolio.positions))
const editor = shallowRef(null)
const refreshBusy = ref(false)
const capturing = ref(false)
const report = ref('')
const message = ref('')
const fileInput = ref(null)
const nextRefresh = new Map()
let toastTimer, tickTimer
function notify(text) {
  message.value = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    message.value = ''
  }, 5000)
}
function localStorageSource() {
  localStorage.setItem('navSource', source.value)
}
function selectFromMenu(event) {
  select(event.target.value)
  tick()
}
function select(id) {
  accountId.value = id
  localStorage.setItem('activeAccount', id)
  demo.value = false
  report.value = ''
}
async function deleteAccount() {
  const target = account.value
  if (!ready.value || demo.value || target.id === 'default') return
  const generation = db.value.generation
  const count = target.portfolio.positions.length
  const detail = count ? `该账户的 ${count} 笔持仓及定投计划将一并删除。` : '该账户暂无持仓。'
  if (!confirm(`确定删除账户「${target.name}」？\n${detail}此操作无法撤销。`)) return
  try {
    db.value = await updateStore((latest) => removeAccount(latest, target, generation))
    nextRefresh.delete(target.id)
    select('default')
    notify(`已删除账户「${target.name}」`)
  } catch (e) {
    notify('删除失败 · ' + e.message)
  }
}
function accountStamp(a = account.value) {
  return { id: a.id, revision: a.portfolio.revision, generation: db.value.generation }
}
function edit(kind, position = null) {
  if (!ready.value || demo.value) return
  editor.value = { kind, position, account: account.value, ...accountStamp() }
}
async function saveEditor(change) {
  const e = editor.value
  let selected
  db.value = await updateStore((latest) => {
    if (change.positions) {
      replacePortfolio(latest, e, change.positions)
      return
    }
    const accounts = latest.file.accounts
    if (latest.generation !== e.generation) throw Error(conflict)
    const name = cleanAccountName(change.name, accounts, e.kind === 'rename' ? e.id : undefined)
    if (e.kind === 'rename') {
      const target = accounts.find((a) => a.id === e.id)
      if (!target || target.name !== e.account.name) throw Error(conflict)
      target.name = name
    } else {
      if (accounts.length >= 50) throw Error('最多支持 50 个账户。')
      selected = crypto.randomUUID()
      accounts.push({ id: selected, name, portfolio: { version: 1, revision: 0, positions: [] } })
    }
  })
  if (selected) select(selected)
  report.value = ''
  notify('已保存')
  if (change.added) {
    if (refreshBusy.value) nextRefresh.delete(e.id)
    else void refresh(false, [change.added])
  }
}

async function refresh(all = aggregate.value, onlyCodes = null) {
  if (!ready.value || demo.value || refreshBusy.value) return
  const generation = db.value.generation
  const originalAccount = account.value.id
  const accounts = all ? db.value.file.accounts : [account.value]
  const revisions = new Map(accounts.map((a) => [a.id, a.portfolio.revision]))
  const codes = onlyCodes ?? accounts.flatMap((a) => a.portfolio.positions.map((p) => p.code))
  if (!codes.length) return
  if (!onlyCodes) {
    for (const a of accounts) nextRefresh.set(a.id, Date.now() + 30 * 60 * 1000)
  }
  refreshBusy.value = true
  report.value = ''
  const visible = () =>
    !demo.value && (all ? aggregate.value : !aggregate.value && account.value.id === originalAccount)
  try {
    const { funds, errors } = await fetchQuotes(codes, source.value)
    let skipped = false
    db.value = await updateStore((latest) => {
      if (latest.generation !== generation) {
        skipped = true
        return false
      }
      let changed = false
      for (const a of latest.file.accounts) {
        if (!revisions.has(a.id)) continue
        const revision = revisions.get(a.id)
        if (revision !== a.portfolio.revision || editor.value?.id === a.id) {
          skipped = true
          continue
        }
        if (applyQuotes(a, { revision }, funds)) changed = true
      }
      return changed
    })
    if (visible()) {
      report.value = errors.size
        ? `${errors.size} 只基金未能刷新，已保留原有净值。${[...errors]
            .slice(0, 3)
            .map(([code, reason]) => code + ' · ' + reason)
            .join('；')}`
        : `已查询 ${funds.size} 只基金。`
      if (skipped) report.value += ' 编辑期间有数据变化，请重新刷新。'
    }
  } catch (e) {
    if (visible()) report.value = '刷新失败 · ' + e.message
  } finally {
    refreshBusy.value = false
  }
}
function tick() {
  day.value = localDay()
  if (
    document.hidden ||
    !ready.value ||
    aggregate.value ||
    demo.value ||
    editor.value ||
    refreshBusy.value ||
    !positions.value.length
  )
    return
  const id = account.value.id
  if ((nextRefresh.get(id) ?? 0) <= Date.now()) {
    nextRefresh.set(id, Date.now() + 30 * 60 * 1000)
    void refresh(false)
  }
}
function route() {
  page.value = currentPage()
  if (aggregate.value) demo.value = false
  report.value = ''
  nextTick(() => {
    if (page.value === 'plans' || page.value === 'positions')
      document.getElementById(page.value)?.scrollIntoView()
    else window.scrollTo(0, 0)
    tick()
  })
}
function toggleDemo() {
  demo.value = !demo.value
  report.value = ''
  if (aggregate.value) location.hash = '#overview'
}
function downloadBackup() {
  const data = { version: 2, accounts: db.value.file.accounts }
  downloadFile(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    '基金持仓备份-全部账户-' + day.value + '.json'
  )
}
async function importFile(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file || !ready.value || demo.value) return
  const token = db.value.token
  try {
    if (file.size > 16 * 1024 * 1024) throw Error('备份超过 16 MB。')
    const imported = cleanFile(JSON.parse(await file.text()))
    const count = imported.accounts.length
    if (!confirm(`用备份中的 ${count} 个账户替换扩展内全部 ${db.value.file.accounts.length} 个账户？此操作会覆盖现有持仓。`)) return
    db.value = await updateStore((latest) => {
      if (latest.token !== token) throw Error(conflict)
      latest.file = imported
      latest.generation = crypto.randomUUID()
    })
    select('default')
    notify(`已导入 ${count} 个账户`)
  } catch (e) {
    notify('导入失败 · ' + (e instanceof SyntaxError ? '备份不是有效的 JSON 文件。' : e.message))
  }
}
function safeName(name) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
}
async function capture() {
  capturing.value = true
  const label = demo.value ? '示例持仓' : account.value.name
  try {
    const blob = await dashboardScreenshot(label)
    downloadFile(blob, '基金持仓-' + safeName(label) + '-' + day.value + '.png')
    notify('已生成页面截图')
  } catch (e) {
    notify('截图失败 · ' + e.message)
  } finally {
    capturing.value = false
  }
}
function storageChanged(changes, area) {
  if (area !== 'local' || !changes[storageKey]?.newValue) return
  db.value = changes[storageKey].newValue
  if (accountId.value !== account.value.id) select(account.value.id)
}
async function load() {
  try {
    db.value = await readStore()
    if (accountId.value !== account.value.id) select(account.value.id)
    ready.value = true
    loadError.value = ''
    route()
  } catch (e) {
    loadError.value = '读取本地持仓失败 · ' + e.message
  }
}
onMounted(() => {
  chrome.storage.onChanged.addListener(storageChanged)
  window.addEventListener('hashchange', route)
  document.addEventListener('visibilitychange', tick)
  tickTimer = setInterval(tick, 15000)
  void load()
})
onUnmounted(() => {
  chrome.storage.onChanged.removeListener(storageChanged)
  window.removeEventListener('hashchange', route)
  document.removeEventListener('visibilitychange', tick)
  clearTimeout(toastTimer)
  clearInterval(tickTimer)
})
</script>
<template>
  <div class="wallpaper" aria-hidden="true"></div>
  <div class="app">
    <aside class="sidebar">
      <div class="brand">
        <img class="logo" src="/icon-128.png" alt="" />
        基金持仓台
      </div>
      <nav aria-label="页面导航">
        <a
          id="allAccountsLink"
          href="#all-accounts"
          :class="{ active: page === 'all-accounts' }"
          :aria-current="page === 'all-accounts' ? 'location' : undefined"
        >
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z"
            />
          </svg>
          所有账户总览
        </a>
        <a
          id="tagsLink"
          href="#tags"
          :class="{ active: page === 'tags' }"
          :aria-current="page === 'tags' ? 'location' : undefined"
        >
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 4h8l9 9a2 2 0 0 1 0 2.8l-4.2 4.2a2 2 0 0 1-2.8 0L4 11V4ZM8 8h.01" />
          </svg>
          标签统计
        </a>
        <a
          id="holdingsLink"
          href="#overview"
          :class="{ active: page === 'overview' }"
          :aria-current="page === 'overview' ? 'location' : undefined"
        >
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 3a9 9 0 1 0 11 11H10ZM14 2v8h8a9 9 0 0 0-8-8Z" />
          </svg>
          持仓概况
        </a>
        <a
          class="detail-nav"
          href="#plans"
          :class="{ active: page === 'plans' }"
          :aria-current="page === 'plans' ? 'location' : undefined"
        >
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM7 3v4m10-4v4M3 10h18M8 15h1m5 0h1" />
          </svg>
          每日定投
        </a>
        <a
          class="detail-nav"
          href="#positions"
          :class="{ active: page === 'positions' }"
          :aria-current="page === 'positions' ? 'location' : undefined"
        >
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5h13M8 12h13M8 19h13M3 5h.4M3 12h.4M3 19h.4" />
          </svg>
          基金明细
        </a>
      </nav>
      <label class="source-picker">
        <span>净值来源</span>
        <select v-model="source" :disabled="refreshBusy" @change="localStorageSource">
          <option value="auto">自动（天天优先）</option>
          <option v-for="(label, id) in navProviderLabels" :key="id" :value="id">{{ label }}</option>
        </select>
      </label>
      <div class="side-bottom">
        <button class="side-btn" :disabled="!ready" @click="toggleDemo">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
          </svg>
          <span class="action-name">{{ demo ? '返回我的持仓' : '查看示例' }}</span>
        </button>
        <button class="side-btn" :disabled="!ready || demo" @click="downloadBackup">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3v12m-5-5 5 5 5-5M3 15v3q0 3 3 3h12q3 0 3-3v-3" />
          </svg>
          <span class="action-name">导出全部账户</span>
        </button>
        <button class="side-btn" :disabled="!ready || demo" @click="fileInput.click()">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 15V3m-5 5 5-5 5 5M3 15v3q0 3 3 3h12q3 0 3-3v-3" />
          </svg>
          <span class="action-name">导入备份</span>
        </button>
        <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="importFile" />
      </div>
    </aside>
    <main :id="aggregate ? page : 'overview'">
      <header class="top">
        <div>
          <div class="title-line">
            <h1>{{ aggregate ? labels[page] : '持仓概况' }}</h1>
            <p class="kicker">{{ day }} · 人民币</p>
          </div>
          <div v-if="ready && !aggregate && !demo" class="account-controls">
            <label class="account-picker">
              <select
                :value="account.id"
                aria-label="投资账户"
                @change="selectFromMenu"
              >
                <option v-for="a in db.file.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
              </select>
            </label>
            <button class="inline" @click="edit('new')">新建账户</button>
            <button class="inline" @click="edit('rename')">重命名</button>
            <button v-if="account.id !== 'default'" class="inline red" @click="deleteAccount">删除账户</button>
          </div>
        </div>
        <div v-if="ready" class="top-tools">
          <div class="actions">
            <button v-if="!aggregate" class="btn" :disabled="capturing" @click="capture">
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M5 6h3l2-3h4l2 3h3q3 0 3 3v8q0 3-3 3H5q-3 0-3-3V9q0-3 3-3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z"
                />
              </svg>
              {{ capturing ? '正在生成…' : '页面截图' }}
            </button>
            <button
              class="btn"
              :class="{ primary: aggregate }"
              :disabled="
                demo ||
                refreshBusy ||
                !(aggregate ? db.file.accounts.some((a) => a.portfolio.positions.length) : positions.length)
              "
              @click="refresh()"
            >
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 5v6h-6M20 11a8.5 8.5 0 1 0-1.3 6" />
              </svg>
              {{ refreshBusy ? '正在刷新…' : aggregate ? '刷新全部净值' : '刷新净值' }}
            </button>
            <button v-if="!aggregate && !demo" class="btn primary" @click="edit('position')">
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M12 4v16" /></svg>
              添加基金
            </button>
          </div>
        </div>
      </header>
      <div v-if="!ready" class="notice" role="status">
        {{ loadError || '正在读取本地持仓…' }}
        <button v-if="loadError" class="btn" @click="load">重试</button>
      </div>
      <template v-else>
        <div v-if="demo" class="notice">
          <span>示例持仓</span>
          <button class="btn" @click="toggleDemo">返回我的持仓</button>
        </div>
        <div v-if="report && !demo" class="notice" role="status">{{ report }}</div>
        <AggregateView
          v-if="aggregate"
          :page="page"
          :accounts="db.file.accounts"
          :day="day"
          @select="select"
        />
        <AccountView
          v-else
          :key="demo ? 'demo-view' : 'account-' + account.id"
          :positions="positions"
          :day="day"
          :demo="demo"
          @edit="edit"
        />
      </template>
    </main>
  </div>
  <Editor v-if="editor" :edit="editor" :save="saveEditor" :day="day" @close="editor = null" />
  <div class="toast" role="status" aria-live="polite">{{ message }}</div>
</template>
