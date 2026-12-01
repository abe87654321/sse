export const EXPENSE_COPY_KEY = 'sse:expense-copy'

export type ExpenseCopyItem = {
  categoryId: string
  amount: number
  description: string
  expenseDate: string
}

export type ExpenseCopy = {
  title: string
  items: ExpenseCopyItem[]
}

export function buildExpenseCopy(
  source: {
    title: string
    items: Array<{ categoryId: string; amount: number; description?: string }>
  },
  today: string,
): ExpenseCopy {
  return {
    title: source.title,
    items: source.items.map((item) => ({
      categoryId: item.categoryId,
      amount: item.amount,
      description: item.description ?? '',
      expenseDate: today,
    })),
  }
}

export function saveExpenseCopy(copy: ExpenseCopy): void {
  try {
    sessionStorage.setItem(EXPENSE_COPY_KEY, JSON.stringify(copy))
  } catch {
    /* storage unavailable */
  }
}

export function loadExpenseCopy(): ExpenseCopy | null {
  try {
    const raw = sessionStorage.getItem(EXPENSE_COPY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.items)) return null
    return parsed as ExpenseCopy
  } catch {
    return null
  }
}

export function clearExpenseCopy(): void {
  try {
    sessionStorage.removeItem(EXPENSE_COPY_KEY)
  } catch {
    /* storage unavailable */
  }
}
