<script setup>
import { computed, ref } from 'vue'
import {
  formatRate,
  money,
  signed,
  direction,
  tagLabels,
  fundName,
  marketValue,
  holdingProfit,
  compareSortValues,
  positionSortFields,
} from './portfolio.js'
import { effectiveTag, summarize, summarizeTags } from './summary.js'
import TagAllocation from './TagAllocation.vue'
const props = defineProps({ accounts: Array, day: String, page: String })
const emit = defineEmits(['select'])
const filter = ref('')
const summarySort = ref('')
const detailSort = ref('')
const summaryFields = {
  cost: '持仓成本',
  profit: '持有净盈亏',
  rate: '持有收益率',
}
const columns = {
  name: '基金',
  account: '账户',
  tag: '标签',
  cost: '持仓成本',
  value: '已知市值',
  profit: '持有盈亏',
  rate: '持有收益率',
}
const detailFields = {
  ...positionSortFields,
  account: (p) => p.accountName,
  tag: (p) => tagLabels[effectiveTag(p)],
}
const textFields = ['name', 'account', 'tag']
function sortOptions(labels) {
  const options = [{ value: '', label: '默认排序' }]
  for (const [field, label] of Object.entries(labels)) {
    const text = textFields.includes(field)
    for (const order of text ? ['asc', 'desc'] : ['desc', 'asc']) {
      options.push({ value: field + '-' + order, label: label + (order === 'asc' ? ' ↑' : ' ↓') })
    }
  }
  return options
}
const summaryOptions = sortOptions(summaryFields)
const detailOptions = sortOptions(columns)
function sortBy(field) {
  const [current, order] = detailSort.value.split('-')
  const ascending = current === field ? order === 'desc' : textFields.includes(field)
  detailSort.value = field + (ascending ? '-asc' : '-desc')
}
function sortDirection(field) {
  const [current, order] = detailSort.value.split('-')
  if (current === field) return order === 'asc' ? 'ascending' : 'descending'
}
const positions = computed(() =>
  props.accounts.flatMap((a) =>
    a.portfolio.positions.map((p) => ({ ...p, accountId: a.id, accountName: a.name }))
  )
)
const total = computed(() => summarize(positions.value, props.day))
const accountsWithTotals = computed(() =>
  props.accounts.map((a) => ({ id: a.id, name: a.name, ...summarize(a.portfolio.positions, props.day) }))
)
const rows = computed(() => [...accountsWithTotals.value, { ...total.value, name: '全部账户' }])
const tags = computed(() => {
  const groups = summarizeTags(positions.value, props.day)
  if (props.page !== 'tags' || !summarySort.value) return groups
  const [field, order] = summarySort.value.split('-')
  const get = (t) => field === 'profit' && !t.quoted ? null : t[field]
  return groups.sort((a, b) => compareSortValues(get(a), get(b), order === 'desc'))
})
const filtered = computed(() => {
  const result = positions.value.filter((p) => !filter.value || effectiveTag(p) === filter.value)
  const [field, order] = detailSort.value.split('-')
  const get = detailFields[field]
  if (get) result.sort((a, b) => compareSortValues(get(a), get(b), order === 'desc'))
  return result
})
const net = (t) => (t.quoted ? signed(t.profit) : '—')
</script>

<template>
  <section v-if="page === 'all-accounts'" class="stats overview-stats" aria-label="全部账户资产与盈亏">
    <article class="primary-card">
      <div>
        <p class="stat-label">{{ total.quoted < total.count ? '已知总市值' : '持仓总市值' }}</p>
        <p class="stat-value num">{{ total.quoted ? money(total.value) : '—' }}</p>
        <p class="hint">{{ total.count ? `${total.quoted} / ${total.count} 笔持仓已有净值` : '暂无持仓' }}</p>
      </div>
      <div class="cost-line">
        <p class="stat-label">持仓总成本</p>
        <p class="num">{{ money(total.cost) }}</p>
      </div>
    </article>
    <div class="multi-stat">
      <article class="stat">
        <p class="stat-label">持有净盈亏</p>
        <p class="stat-value" :class="direction(total.profit)">{{ net(total) }}</p>
        <p class="hint">持有收益率 {{ formatRate(total.rate) }}</p>
      </article>
      <article class="stat today">
        <p class="stat-label">今日盈亏（估算）</p>
        <p class="stat-value" :class="direction(total.today)">
          {{ total.todayCount ? signed(total.today) : '—' }}
        </p>
        <p class="hint">{{ total.todayCount }} 笔计入</p>
      </article>
      <article class="stat">
        <p class="stat-label">盈利持仓合计</p>
        <p class="stat-value" :class="direction(total.gains)">
          {{ total.quoted ? signed(total.gains) : '—' }}
        </p>
      </article>
      <article class="stat">
        <p class="stat-label">亏损持仓合计</p>
        <p class="stat-value" :class="direction(total.losses)">
          {{ total.quoted ? signed(total.losses) : '—' }}
        </p>
      </article>
    </div>
  </section>
  <section v-else class="panel plan-summary tag-total">
    <div class="plan-tile">
      <p class="sub">持仓总成本</p>
      <strong>{{ money(total.cost) }}</strong>
    </div>
    <div class="plan-tile">
      <p class="sub">已知总市值</p>
      <strong>{{ total.quoted ? money(total.value) : '—' }}</strong>
    </div>
    <div class="plan-tile">
      <p class="sub">持有净盈亏</p>
      <strong :class="direction(total.profit)">{{ net(total) }}</strong>
    </div>
    <div class="plan-tile">
      <p class="sub">合计收益率</p>
      <strong :class="direction(total.rate)">{{ formatRate(total.rate) }}</strong>
    </div>
  </section>
  <TagAllocation :tags="tags" :total="total.cost">
    <a v-if="page === 'all-accounts'" href="#tags">查看标签明细 →</a>
    <label v-else class="sort-picker">
      <select v-model="summarySort" class="daily-sort" aria-label="标签汇总排序">
        <option v-for="option in summaryOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
    </label>
  </TagAllocation>
  <section v-if="page === 'all-accounts'" class="panel">
    <div class="panel-head"><h2>账户明细</h2></div>
    <div class="table-wrap">
      <table class="overview-table">
        <thead>
          <tr>
            <th>账户</th>
            <th>已有净值 / 持仓</th>
            <th>总成本</th>
            <th>已知市值</th>
            <th>持有净盈亏</th>
            <th>持有收益率</th>
            <th>今日盈亏</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in rows" :key="t.id ?? null">
            <th>
              <a v-if="t.id" href="#overview" @click="emit('select', t.id)">{{ t.name }}</a>
              <span v-else>{{ t.name }}</span>
            </th>
            <td data-label="已有净值 / 持仓">{{ t.quoted }} / {{ t.count }}</td>
            <td data-label="总成本">{{ money(t.cost) }}</td>
            <td data-label="已知市值">{{ t.quoted ? money(t.value) : '—' }}</td>
            <td data-label="持有净盈亏" :class="direction(t.profit)">{{ net(t) }}</td>
            <td data-label="持有收益率" :class="direction(t.rate)">{{ formatRate(t.rate) }}</td>
            <td data-label="今日盈亏" :class="direction(t.today)">
              {{ t.todayCount ? signed(t.today) : '—' }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <section v-else class="panel">
    <div class="panel-head">
      <div>
        <h2>标签持仓明细</h2>
        <p class="sub">{{ filtered.length }} 笔持仓</p>
      </div>
      <div class="tag-tools">
        <label class="sort-picker">
          <select v-model="filter" class="daily-sort" aria-label="按标签筛选">
            <option value="">全部标签</option>
            <option v-for="(label, tag) in tagLabels" :key="tag" :value="tag">{{ label }}</option>
          </select>
        </label>
        <label class="sort-picker">
          <select v-model="detailSort" class="daily-sort" aria-label="标签持仓排序">
            <option v-for="option in detailOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </label>
      </div>
    </div>
    <div v-if="filtered.length" class="table-wrap">
      <table class="overview-table tag-table">
        <thead>
          <tr>
            <th v-for="(label, field) in columns" :key="field" scope="col" :aria-sort="sortDirection(field)">
              <button type="button" class="sort-column" @click="sortBy(field)">
                {{ label }}<span class="sort-indicator" aria-hidden="true"></span>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in filtered" :key="p.accountId + '/' + p.code">
            <th>
              {{ fundName(p) }}
              <div class="sub">{{ p.code }}</div>
            </th>
            <td data-label="账户">
              <a href="#positions" @click="emit('select', p.accountId)">{{ p.accountName }}</a>
            </td>
            <td data-label="标签">{{ tagLabels[effectiveTag(p)] }}</td>
            <td data-label="持仓成本">{{ money(p.cost) }}</td>
            <td data-label="已知市值">{{ p.quote ? money(marketValue(p)) : '—' }}</td>
            <td data-label="持有盈亏" :class="direction(holdingProfit(p))">
              {{ p.quote ? signed(holdingProfit(p)) : '—' }}
            </td>
            <td data-label="持有收益率" :class="direction(positionSortFields.rate(p))">
              {{ formatRate(positionSortFields.rate(p)) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="row-empty muted">这个标签暂无持仓</p>
  </section>
  <footer>收益率按已有净值的持仓成本计算。今日盈亏仅纳入北京时间今日披露且有可比较净值的持仓。</footer>
</template>
