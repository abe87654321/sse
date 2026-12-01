export type ExpenseSortBy = 'createdAt' | 'amount'
export type ExpenseSortOrder = 'asc' | 'desc'

export interface ExpenseListFilters {
  status: string
  keyword: string
  dateFrom: string
  dateTo: string
  categoryId: string
  amountMin: string
  amountMax: string
  sortBy: ExpenseSortBy
  sortOrder: ExpenseSortOrder
}

export const DEFAULT_EXPENSE_LIST_FILTERS: ExpenseListFilters = {
  status: '',
  keyword: '',
  dateFrom: '',
  dateTo: '',
  categoryId: '',
  amountMin: '',
  amountMax: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
}

export type ExpenseListParams = Record<string, string | number>

function numeric(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const number = Number(trimmed)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

export function buildExpenseListParams(
  filters: ExpenseListFilters,
  page: number,
  pageSize: number,
): ExpenseListParams {
  const params: ExpenseListParams = {
    page,
    pageSize,
    sortBy: filters.sortBy,
    sortOrder: filters.sortOrder,
  }

  if (filters.status) params.status = filters.status
  if (filters.keyword.trim()) params.keyword = filters.keyword.trim()
  if (filters.dateFrom) params.dateFrom = filters.dateFrom
  if (filters.dateTo) params.dateTo = filters.dateTo
  if (filters.categoryId) params.categoryId = filters.categoryId

  const amountMin = numeric(filters.amountMin)
  if (amountMin !== undefined) params.amountMin = amountMin
  const amountMax = numeric(filters.amountMax)
  if (amountMax !== undefined) params.amountMax = amountMax

  return params
}
