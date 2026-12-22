<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { cleanQuote, format, fundName, money, tagLabels } from './portfolio.js'
const props = defineProps({ edit: Object, save: Function, day: String })
const emit = defineEmits(['close'])
const { kind, account, position } = props.edit
const { positions } = account.portfolio
const dialog = ref(null)
const error = ref('')
const saving = ref(false)
const f = reactive({
  accountName: kind === 'rename' ? account.name : '',
  code: position?.code ?? (kind === 'plan' ? positions[0]?.code : ''),
  name: position?.name ?? '',
  shares: position?.shares ?? '',
  costMode: 'total',
  cost: position?.cost ?? '',
  tag: position?.tag ?? '',
  nav: position?.quote?.nav ?? '',
  previous: position?.quote?.previous ?? '',
  date: position?.quote?.date ?? props.day,
  amount: '',
})
function fillAmount() {
  const fen = positions.find((p) => p.code === f.code)?.dailyFen
  f.amount = fen ? fen / 100 : ''
}
if (kind === 'plan') fillAmount()
const title = {
  new: '新建账户',
  rename: '重命名账户',
  position: position ? '编辑基金' : '添加基金',
  nav: '手动录入净值',
  plan: '设置每日定投',
}[kind]
const totalCost = computed(() => (f.costMode === 'unit' ? f.shares * f.cost : f.cost))
onMounted(() => dialog.value.showModal())
async function submit(action) {
  if (saving.value) return
  if (action === 'remove' && !confirm('删除 ' + fundName(position) + ' 的持仓和净值记录？')) return
  if (action === 'clear' && !confirm('清除这只基金的净值记录？')) return
  error.value = ''
  saving.value = true
  try {
    if (kind === 'new' || kind === 'rename') {
      await props.save({ name: f.accountName })
    } else {
      let list
      if (action === 'remove') list = positions.filter((p) => p.code !== position.code)
      else if (kind === 'position') {
        const next = {
          code: f.code,
          name: f.name.trim(),
          shares: f.shares,
          cost: totalCost.value,
          tag: f.tag,
          quote: position?.quote ?? null,
          dailyFen: position?.dailyFen ?? 0,
        }
        list = position ? positions.map((p) => (p.code === position.code ? next : p)) : [...positions, next]
      } else if (kind === 'nav') {
        const quote =
          action === 'clear'
            ? null
            : cleanQuote({
                nav: f.nav,
                date: f.date,
                previous: f.previous === '' ? null : f.previous,
                source: 'manual',
              })
        list = positions.map((p) => (p.code === f.code ? { ...p, quote } : p))
      } else {
        const dailyFen = Math.round(f.amount * 100)
        list = positions.map((p) => (p.code === f.code ? { ...p, dailyFen } : p))
      }
      await props.save({ positions: list, added: kind === 'position' && !position ? f.code : null })
    }
    emit('close')
  } catch (e) {
    error.value = e.message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="editTitle" @cancel.prevent="!saving && emit('close')">
    <form @submit.prevent="submit()">
      <div class="dialog-head">
        <h2 id="editTitle">{{ title }}</h2>
        <button type="button" :disabled="saving" aria-label="关闭" @click="emit('close')">×</button>
      </div>
      <div class="form-grid">
        <label v-if="kind === 'new' || kind === 'rename'" class="field full">
          <span>账户名称</span>
          <input v-model="f.accountName" required maxlength="40" />
        </label>
        <template v-if="kind === 'position'">
          <label class="field">
            <span>基金代码</span>
            <input
              v-model="f.code"
              required
              :readonly="!!position"
              maxlength="6"
              pattern="[0-9]{6}"
              inputmode="numeric"
              placeholder="例如 000051"
            />
          </label>
          <label class="field">
            <span>基金名称（选填）</span>
            <input v-model="f.name" maxlength="100" placeholder="联网后可自动获取" />
          </label>
          <label class="field">
            <span>持有份额</span>
            <input
              v-model.number="f.shares"
              required
              type="number"
              min=".000001"
              max="1000000000000"
              step="any"
            />
          </label>
          <label class="field">
            <span>成本类型</span>
            <select v-model="f.costMode">
              <option value="total">总成本（元）</option>
              <option value="unit">每份成本（元）</option>
            </select>
          </label>
          <label class="field full">
            <span>{{ f.costMode === 'unit' ? '每份成本（元）' : '总成本（元）' }}</span>
            <input v-model.number="f.cost" required type="number" min="0" max="1000000000000" step="any" />
          </label>
          <label class="field full">
            <span>标签</span>
            <select v-model="f.tag">
              <option value="">自动识别</option>
              <option v-for="(label, tag) in tagLabels" :key="tag" :value="tag">{{ label }}</option>
            </select>
          </label>
          <p v-if="f.shares > 0 && f.cost !== ''" class="sub">
            {{
              f.costMode === 'unit'
                ? '折合总成本 ' + money(totalCost)
                : '折合每份成本 ¥' + format(f.cost / f.shares, 4, 8)
            }}
          </p>
        </template>
        <template v-if="kind === 'nav'">
          <p class="sub field full">{{ fundName(position) }} · {{ position.code }}</p>
          <label class="field">
            <span>单位净值（元）</span>
            <input v-model.number="f.nav" type="number" required min=".000001" max="1000000" step="any" />
          </label>
          <label class="field">
            <span>净值日期</span>
            <input v-model="f.date" type="date" required :max="day" />
          </label>
          <label class="field full">
            <span>上一披露日单位净值（选填）</span>
            <input v-model.number="f.previous" type="number" min=".000001" max="1000000" step="any" />
          </label>
        </template>
        <template v-if="kind === 'plan'">
          <label class="field full">
            <span>基金</span>
            <select v-model="f.code" @change="fillAmount">
              <option v-for="p in positions" :key="p.code" :value="p.code">
                {{ fundName(p) }} · {{ p.code }}
              </option>
            </select>
          </label>
          <label class="field full">
            <span>每个工作日定投金额（元）</span>
            <input v-model.number="f.amount" required type="number" min="0" max="10000000" step=".01" />
          </label>
          <p class="sub field full">填 0 可关闭这只基金的计划。</p>
        </template>
      </div>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div class="form-foot">
        <button
          v-if="kind === 'position' && position"
          class="btn danger"
          type="button"
          :disabled="saving"
          @click="submit('remove')"
        >
          删除持仓
        </button>
        <button
          v-if="kind === 'nav' && position.quote"
          class="btn danger"
          type="button"
          :disabled="saving"
          @click="submit('clear')"
        >
          清除净值
        </button>
        <button type="button" class="btn" :disabled="saving" @click="emit('close')">取消</button>
        <button class="btn primary" :disabled="saving">
          {{
            { new: '保存账户', rename: '保存账户', position: '保存持仓', plan: '保存计划', nav: '保存净值' }[
              kind
            ]
          }}
        </button>
      </div>
    </form>
  </dialog>
</template>
