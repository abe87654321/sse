<template>
  <div class="expense-list-page">
    <div class="toolbar toolbar-filters">
      <select v-model="filters.status" class="filter-select" aria-label="状态">
        <option value="">全部状态</option>
        <option value="draft">草稿</option>
        <option value="pending">待审批</option>
        <option value="approved">已通过</option>
        <option value="rejected">已驳回</option>
        <option value="paid">已付款</option>
      </select>

      <select v-model="filters.categoryId" class="filter-select" aria-label="类别">
        <option value="">全部类别</option>
        <option v-for="category in categories" :key="category.id" :value="category.id">
          {{ category.name }}
        </option>
      </select>

      <input v-model="filters.dateFrom" type="date" class="filter-date" aria-label="开始日期" />
      <span class="filter-dash">–</span>
      <input v-model="filters.dateTo" type="date" class="filter-date" aria-label="结束日期" />

      <input
        v-model="filters.amountMin"
        type="number"
        min="0"
        step="0.01"
        class="filter-amount"
        placeholder="最低金额"
        aria-label="最低金额"
      />
      <span class="filter-dash">–</span>
      <input
        v-model="filters.amountMax"
        type="number"
        min="0"
        step="0.01"
        class="filter-amount"
        placeholder="最高金额"
        aria-label="最高金额"
      />

      <input v-model="filters.keyword" type="text" placeholder="搜索编号或标题..." class="search-input" />

      <select v-model="filters.sortBy" class="filter-select" aria-label="排序字段">
        <option value="createdAt">按提交时间</option>
        <option value="amount">按金额</option>
      </select>
      <select v-model="filters.sortOrder" class="filter-select" aria-label="排序方向">
        <option value="desc">从大到小 / 从新到旧</option>
        <option value="asc">从小到大 / 从旧到新</option>
      </select>

      <button type="button" class="btn-secondary btn-sm" @click="resetFilters">清除筛选</button>

      <div class="toolbar-spacer"></div>
      <button class="btn-primary" @click="$router.push('/expenses/new')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        新建报销
      </button>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>编号</th>
            <th>报销人</th>
            <th>标题</th>
            <th class="text-right">金额</th>
            <th>状态</th>
            <th>类别</th>
            <th class="text-right">日期</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in expenses" :key="item.id" @click="$router.push(`/expenses/${item.id}`)">
            <td class="text-muted" data-label="编号" style="font-size:0.8rem;">{{ item.serialNo }}</td>
            <td class="text-secondary" data-label="报销人">{{ item.applicantName || '-' }}</td>
            <td class="title-cell" data-label="标题">{{ item.title }}</td>
            <td class="text-right" data-label="金额">&yen;{{ (item.totalAmount || 0).toLocaleString() }}</td>
            <td data-label="状态"><span class="badge" :class="`badge-${item.status}`">{{ statusLabels[item.status] }}</span></td>
            <td data-label="类别">
              <div
                v-if="item.categoryNames && item.categoryNames.length"
                class="category-tags"
                :title="item.categoryNames.join('、')"
              >
                <span v-for="name in item.categoryNames.slice(0, 3)" :key="name" class="category-tag">{{ name }}</span>
                <span v-if="item.categoryNames.length > 3" class="category-more">+{{ item.categoryNames.length - 3 }}</span>
              </div>
              <span v-else class="text-secondary">-</span>
            </td>
            <td class="text-right text-muted" data-label="日期" style="font-size:0.82rem;">{{ (item.submittedAt || item.createdAt || '').slice(0, 10) }}</td>
            <td class="col-action">
              <span v-if="item.status === 'draft' || item.status === 'rejected'" class="table-link" @click.stop="$router.push(`/expenses/${item.id}/edit`)">编辑</span>
              <span v-else class="table-link" @click.stop="$router.push(`/expenses/${item.id}`)">查看</span>
            </td>
          </tr>
          <tr v-if="loading">
            <td colspan="8">
              <div class="empty-state">
                <div class="empty-state-text">加载中...</div>
              </div>
            </td>
          </tr>
          <tr v-else-if="expenses.length === 0">
            <td colspan="8">
              <div class="empty-state">
                <div class="empty-state-icon">&#128203;</div>
                <div class="empty-state-text">暂无报销记录</div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="pagination">
      <span class="pagination-info">共 {{ total }} 条记录</span>
      <div class="pagination-pages">
        <button class="pagination-btn" :disabled="page <= 1 || loading" @click="goToPage(page - 1)">&lt;</button>
        <button
          v-for="p in pageNumbers"
          :key="p"
          class="pagination-btn"
          :class="{ active: p === page }"
          :disabled="loading"
          @click="goToPage(p)"
        >{{ p }}</button>
        <button class="pagination-btn" :disabled="page >= totalPages || loading" @click="goToPage(page + 1)">&gt;</button>
      </div>
    </div>

    <button class="fab" @click="$router.push('/expenses/new')" title="新建报销">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import api from '../api/index'
import {
  DEFAULT_EXPENSE_LIST_FILTERS,
  buildExpenseListParams,
} from '../utils/expense-list-query'

const statusLabels: Record<string, string> = {
  draft: '草稿', pending: '待审批', approved: '已通过', rejected: '已驳回', paid: '已付款',
}

const filters = reactive({ ...DEFAULT_EXPENSE_LIST_FILTERS })
const categories = ref<Array<{ id: string; name: string }>>([])
const page = ref(1)
const pageSize = 20
const total = ref(0)
const loading = ref(false)
const expenses = ref<any[]>([])

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))

const pageNumbers = computed(() => {
  const last = totalPages.value
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  const start = Math.max(1, Math.min(page.value - 3, last - 6))
  return Array.from({ length: 7 }, (_, i) => start + i)
})

let searchTimer: ReturnType<typeof setTimeout> | null = null

async function fetchExpenses() {
  loading.value = true
  try {
    const res = await api.get('/expenses', {
      params: buildExpenseListParams(filters, page.value, pageSize),
    })
    expenses.value = res.data.results || []
    total.value = res.data.total || 0
  } catch {
    expenses.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

async function loadCategories() {
  try {
    const res = await api.get('/categories')
    categories.value = res.data || []
  } catch {
    categories.value = []
  }
}

function scheduleFetch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(fetchExpenses, 250)
}

function goToPage(next: number) {
  if (next < 1 || next > totalPages.value || next === page.value) return
  page.value = next
  fetchExpenses()
}

function resetFilters() {
  Object.assign(filters, DEFAULT_EXPENSE_LIST_FILTERS)
  page.value = 1
  fetchExpenses()
}

watch(
  () => [
    filters.status,
    filters.categoryId,
    filters.dateFrom,
    filters.dateTo,
    filters.amountMin,
    filters.amountMax,
    filters.sortBy,
    filters.sortOrder,
  ],
  () => {
    page.value = 1
    fetchExpenses()
  },
)

watch(
  () => filters.keyword,
  () => {
    page.value = 1
    scheduleFetch()
  },
)

onMounted(() => {
  void loadCategories()
  void fetchExpenses()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<style scoped>
.filter-select {
  width: auto;
  min-width: 130px;
}
.search-input { width: 220px; }
.title-cell { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; max-width: 220px; }
.category-tag {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--bg-warm);
  color: var(--text-secondary);
  font-size: 0.75rem;
  white-space: nowrap;
}
.category-more { font-size: 0.72rem; color: var(--text-muted); }

@media (max-width: 640px) {
  .toolbar { gap: 8px; }
  .filter-select { flex: 1 1 100%; min-width: 0; }
  .search-input { width: 100%; }
  .toolbar-spacer { display: none; }
  .toolbar > .btn-primary { display: none; }

  .table-wrap {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    overflow: visible;
  }
  .data-table { display: block; min-width: 0; }
  .data-table thead { display: none; }
  .data-table tbody { display: flex; flex-direction: column; gap: 12px; }
  .data-table tbody tr {
    display: flex;
    flex-direction: column;
    background: var(--bg-card);
    border: 1px solid var(--border-light);
    border-radius: var(--radius);
    box-shadow: var(--shadow-sm);
    padding: 12px 14px;
  }
  .data-table tbody tr:nth-child(even) { background: var(--bg-card); }
  .data-table td {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 4px 0;
    border: 0;
    font-size: 0.86rem;
  }
  .data-table td::before {
    content: attr(data-label);
    flex: 0 0 auto;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .data-table td.title-cell {
    order: -3;
    max-width: none;
    margin-bottom: 4px;
    padding-bottom: 8px;
    border-bottom: 1px dashed var(--border-light);
    font-weight: 600;
    font-size: 0.98rem;
    white-space: normal;
  }
  .data-table td.title-cell::before { display: none; }
  .data-table td[data-label="金额"] { order: -2; font-weight: 600; }
  .data-table td[data-label="状态"] { order: -1; }
  .data-table td.col-action {
    justify-content: flex-end;
    margin-top: 6px;
    padding-top: 8px;
    border-top: 1px dashed var(--border-light);
  }
  .data-table td.col-action::before { display: none; }
  .data-table td[colspan] {
    display: block;
    padding: 8px 0;
    text-align: center;
  }
  .data-table td[colspan]::before { display: none; }
  .data-table td .category-tags { max-width: none; justify-content: flex-end; }
  .pagination { justify-content: center; }
}
.toolbar-filters { flex-wrap: wrap; }
.filter-date,
.filter-amount { width: auto; min-width: 130px; }
.filter-amount { min-width: 100px; }
.filter-dash { color: var(--text-muted); font-size: 0.8rem; }

@media (max-width: 900px) {
  .toolbar-filters { gap: 8px; }
  .toolbar-filters .filter-select,
  .toolbar-filters .filter-date,
  .toolbar-filters .filter-amount,
  .toolbar-filters .search-input { flex: 1 1 45%; width: auto; min-width: 0; }
  .filter-dash { display: none; }
}
</style>
