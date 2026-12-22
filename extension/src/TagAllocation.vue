<script setup>
import { computed } from 'vue'
import { money, format, signed, direction, formatRate } from './portfolio.js'
import { ringGradient } from './summary.js'
const props = defineProps({ tags: Array, total: Number })
const chart = computed(() =>
  ringGradient(props.tags.map((t) => ({ color: 'var(--tag-' + t.tag + ')', amount: t.cost })))
)
</script>

<template>
  <section class="panel tag-panel">
    <div class="panel-head">
      <h2>标签汇总</h2>
      <slot />
    </div>
    <div class="tag-allocation">
      <div class="ring" :style="{ '--chart': chart }" aria-hidden="true">
        <div><strong>成本占比</strong></div>
      </div>
      <div class="tag-grid">
        <article v-for="t in tags" :key="t.tag" class="tag-card" :data-tag="t.tag">
          <header>
            <h3>
              <i class="tag-dot"></i>
              {{ t.label }}
            </h3>
            <span class="tag-share">{{ total ? format((100 * t.cost) / total, 1) : '0' }}%</span>
          </header>
          <dl>
            <div>
              <dt>持仓成本</dt>
              <dd>{{ money(t.cost) }}</dd>
            </div>
            <div>
              <dt>持有净盈亏</dt>
              <dd :class="direction(t.profit)">{{ t.quoted ? signed(t.profit) : '—' }}</dd>
            </div>
            <div>
              <dt>持有收益率</dt>
              <dd :class="direction(t.rate)">{{ formatRate(t.rate) }}</dd>
            </div>
          </dl>
        </article>
      </div>
    </div>
  </section>
</template>
