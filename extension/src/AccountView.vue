<script setup>
import { computed, ref } from 'vue'
import {
  money,
  format,
  signed,
  direction,
  fundName,
  marketValue,
  holdingProfit,
  holdingReturnRate,
  formatRate,
  flatSum,
  palette,
  navProviderLabels,
  compareSortValues,
  dailySortFields,
  positionSortFields,
  valueChange,
  monthWeekdays,
  isWeekday,
} from './portfolio.js'
import { summarize, summarizeTags, ringGradient } from './summary.js'
import TagAllocation from './TagAllocation.vue'

const props = defineProps({ positions: Array, day: String, demo: Boolean })
const emit = defineEmits(['edit'])
const search = ref('')
const dailySort = ref('date-desc')
const sortField = ref('')
const descending = ref(true)
const columns = {
  name: '基金',
  shares: '持有份额',
  cost: '总成本',
  nav: '单位净值',
  value: '持仓市值',
  profit: '持有盈亏',
  rate: '持有收益率',
  plan: '工作日定投',
}
const totals = computed(() => summarize(props.positions, props.day))
const tags = computed(() => summarizeTags(props.positions, props.day))
const quoted = computed(() => props.positions.filter((p) => p.quote))
const sortedDaily = computed(() => {
  const [field, order] = dailySort.value.split('-')
  const get = dailySortFields[field]
  return [...quoted.value].sort((a, b) => compareSortValues(get(a), get(b), order === 'desc'))
})
const allocation = computed(() => {
  const ranked = [...quoted.value].sort((a, b) => marketValue(b) - marketValue(a))
  const parts = ranked
    .slice(0, 5)
    .map((p, i) => ({ label: fundName(p), amount: marketValue(p), color: palette[i] }))
  if (ranked.length > 5)
    parts.push({
      label: '其他 ' + (ranked.length - 5) + ' 只',
      amount: flatSum(ranked.slice(5), marketValue),
      color: palette[5],
    })
  return parts
})
const scheduled = computed(() => props.positions.filter((p) => p.dailyFen > 0))
const dailyAmount = computed(() => flatSum(scheduled.value, (p) => p.dailyFen) / 100)
const weekdays = computed(() => monthWeekdays(props.day))
const workingToday = computed(() => isWeekday(new Date(props.day + 'T00:00:00Z')))
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  const result = props.positions.filter((p) => (p.code + ' ' + fundName(p)).toLowerCase().includes(query))
  const get = positionSortFields[sortField.value]
  if (get) result.sort((a, b) => compareSortValues(get(a), get(b), descending.value))
  return result
})
function sortBy(field) {
  descending.value = sortField.value === field ? !descending.value : field !== 'name'
  sortField.value = field
}
function dataPage(p) {
  return p.quote?.provider === 'sina'
    ? 'https://stock.finance.sina.com.cn/fundInfo/view/FundInfo_LSJZ.php?symbol=' + p.code
    : 'https://fund.eastmoney.com/' + p.code + '.html'
}
</script>

<template>
  <section class="stats holding-stats" aria-label="账户汇总">
    <article class="primary-card">
      <div>
        <p class="stat-label">{{ totals.count > totals.quoted ? '已知持仓市值' : '持仓总市值' }}</p>
        <p class="stat-value num">{{ totals.quoted ? money(totals.value) : '—' }}</p>
        <p class="hint">
          {{ totals.count ? totals.quoted + ' / ' + totals.count + ' 只已有净值' : '等待录入基金' }}
        </p>
      </div>
      <div class="cost-line">
        <p class="stat-label">持仓总成本</p>
        <p class="num">{{ totals.count ? money(totals.cost) : '—' }}</p>
      </div>
    </article>
    <div class="multi-stat">
      <article class="stat">
        <p class="stat-label">今日盈亏（估算）</p>
        <p class="stat-value" :class="direction(totals.today)">
          {{ totals.todayCount ? signed(totals.today) : '—' }}
        </p>
        <p class="hint">{{ totals.todayCount }}/{{ totals.count }} 只计入</p>
      </article>
      <article class="stat">
        <p class="stat-label">{{ totals.count > totals.quoted ? '已知持仓盈亏' : '持有盈亏' }}</p>
        <p class="stat-value" :class="direction(totals.profit)">
          {{ totals.quoted ? signed(totals.profit) : '—' }}
        </p>
      </article>
      <article class="stat">
        <p class="stat-label">最新披露日市值变化</p>
        <p class="stat-value" :class="direction(totals.latestChange)">
          {{ totals.latestCount ? signed(totals.latestChange) : '—' }}
        </p>
        <p class="hint">{{ totals.latest || '等待净值' }} · {{ totals.latestCount }} 只计入</p>
      </article>
      <article class="stat">
        <p class="stat-label">持有收益率</p>
        <p class="stat-value" :class="direction(totals.rate)">{{ formatRate(totals.rate) }}</p>
        <p class="hint">按已有净值的持仓成本计算</p>
      </article>
    </div>
  </section>
  <TagAllocation :tags="tags" :total="totals.cost" />
  <div class="mid">
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>资产分布</h2>
          <p class="sub">按已知市值计算</p>
        </div>
      </div>
      <div class="allocated">
        <div class="ring" :style="{ '--chart': ringGradient(allocation) }">
          <div>
            <strong>{{ totals.quoted }}</strong>
            <span class="sub">已有净值</span>
          </div>
        </div>
        <div class="legend">
          <div v-for="(part, i) in allocation" :key="i" class="legend-line">
            <i class="swatch" :style="{ background: part.color }"></i>
            <span class="name" :title="part.label">{{ part.label }}</span>
            <span class="num">{{ format((100 * part.amount) / totals.value, 1) }}%</span>
          </div>
          <p v-if="!allocation.length" class="sub">取得净值后显示各基金的市值占比。</p>
        </div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>每日净值概况</h2>
          <p class="sub">按各基金最新披露日期</p>
        </div>
        <label class="sort-picker">
          <select v-model="dailySort" class="daily-sort" aria-label="每日净值排序">
            <option value="date-desc">披露日期 · 由新到旧</option>
            <option value="date-asc">披露日期 · 由旧到新</option>
            <option value="change-desc">市值变化 · 从高到低</option>
            <option value="change-asc">市值变化 · 从低到高</option>
            <option value="name-asc">基金名称 · 正序</option>
            <option value="name-desc">基金名称 · 倒序</option>
          </select>
        </label>
      </div>
      <div class="daily-list">
        <div v-for="p in sortedDaily" :key="p.code" class="daily-line">
          <span class="name" :title="fundName(p)">{{ fundName(p) }}</span>
          <span class="sub">{{ p.quote.date }}</span>
          <span class="delta" :class="direction(valueChange(p))">
            {{ valueChange(p) == null ? '—' : signed(valueChange(p)) + ' 元' }}
          </span>
        </div>
        <div v-if="!quoted.length" class="daily-empty"><p>等待基金净值</p></div>
      </div>
    </section>
  </div>
  <section id="plans" class="panel plans">
    <div class="panel-head">
      <div>
        <h2>每日定投</h2>
        <p class="sub">按周一至周五计算，未扣除节假日。</p>
      </div>
      <button
        v-if="!demo"
        class="btn"
        id="setPlan"
        @click="emit('edit', positions.length ? 'plan' : 'position')"
      >
        {{ positions.length ? '设置定投' : '添加基金' }}
      </button>
    </div>
    <div class="plan-summary">
      <div class="plan-tile">
        <p class="sub">每工作日合计</p>
        <strong>{{ money(dailyAmount) }}</strong>
      </div>
      <div class="plan-tile">
        <p class="sub">{{ workingToday ? '今日计划' : '今日计划 · 周末' }}</p>
        <strong>{{ money(workingToday ? dailyAmount : 0) }}</strong>
      </div>
      <div class="plan-tile">
        <p class="sub">本月估算 · {{ weekdays }} 天</p>
        <strong>{{ money(dailyAmount * weekdays) }}</strong>
      </div>
    </div>
    <div v-if="scheduled.length" class="table-wrap">
      <table class="plan-list">
        <thead>
          <tr>
            <th>基金</th>
            <th>每工作日</th>
            <th>本月估算</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in scheduled" :key="p.code">
            <td>
              {{ fundName(p) }}
              <div class="sub">{{ p.code }}</div>
            </td>
            <td>{{ money(p.dailyFen / 100) }}</td>
            <td>{{ money((weekdays * p.dailyFen) / 100) }}</td>
            <td><button v-if="!demo" class="inline" @click="emit('edit', 'plan', p)">调整</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="plan-empty sub">选择一只已添加的基金，设置每个工作日的计划金额。</p>
  </section>
  <section class="panel holdings" id="positions">
    <div class="panel-head">
      <div>
        <h2>基金明细</h2>
        <p class="sub">{{ search ? filtered.length + ' / ' : '' }}{{ positions.length }} 只基金</p>
      </div>
      <input
        id="search"
        v-model="search"
        class="search"
        type="search"
        aria-label="搜索持仓"
        placeholder="搜索代码或基金名称"
      />
    </div>
    <div v-if="filtered.length" class="table-wrap" id="tableWrap">
      <table>
        <thead>
          <tr>
            <th
              v-for="(label, field) in columns"
              :key="field"
              :aria-sort="sortField === field ? (descending ? 'descending' : 'ascending') : undefined"
            >
              <button class="sort-column" @click="sortBy(field)">
                {{ label }}
                <span class="sort-indicator"></span>
              </button>
            </th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in filtered" :key="p.code">
            <td>
              <span class="fund-name" :title="fundName(p)">{{ fundName(p) }}</span>
              <div class="sub code">
                <span v-if="demo">{{ p.code }}</span>
                <a v-else :href="dataPage(p)" target="_blank" rel="noopener noreferrer">{{ p.code }} ↗</a>
              </div>
            </td>
            <td>{{ format(p.shares, 0, 6) }}</td>
            <td>{{ format(p.cost) }}</td>
            <td>
              {{ p.quote ? format(p.quote.nav, 4, 6) : '待更新' }}
              <div v-if="p.quote" class="sub">
                {{ p.quote.date }}
                <template v-if="!demo">
                  ·
                  {{
                    p.quote.source === 'manual' ? '手动' : navProviderLabels[p.quote.provider || 'eastmoney']
                  }}
                </template>
              </div>
            </td>
            <td>{{ p.quote ? format(marketValue(p)) : '—' }}</td>
            <td :class="direction(holdingProfit(p))">{{ p.quote ? signed(holdingProfit(p)) : '—' }}</td>
            <td :class="direction(holdingProfit(p))">
              {{ formatRate(holdingReturnRate(holdingProfit(p), p.cost)) }}
            </td>
            <td>
              <span v-if="demo">{{ p.dailyFen ? money(p.dailyFen / 100) : '—' }}</span>
              <button v-else class="inline" @click="emit('edit', 'plan', p)">
                {{ p.dailyFen ? money(p.dailyFen / 100) : '设置' }}
              </button>
            </td>
            <td>
              <template v-if="!demo">
                <button class="inline" @click="emit('edit', 'position', p)">编辑</button>
                <button class="inline" @click="emit('edit', 'nav', p)">录净值</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="row-empty">
      <h3>{{ positions.length ? '没有匹配的基金' : '还没有持仓' }}</h3>
      <p>
        {{
          positions.length
            ? '可以换一个代码或名称搜索。'
            : '填写基金代码、持有份额与成本，或从侧栏导入已有备份。'
        }}
      </p>
      <button
        v-if="!positions.length && !demo"
        id="emptyAdd"
        class="btn primary"
        @click="emit('edit', 'position')"
      >
        添加第一只基金
      </button>
    </div>
  </section>
  <footer>今日盈亏按北京时间筛选今日披露且有上期净值的持仓，以当前份额估算。未计买卖、分红和赎回费。</footer>
</template>
