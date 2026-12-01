import { afterEach, describe, expect, it } from 'vitest'
import {
  buildExpenseCopy,
  clearExpenseCopy,
  EXPENSE_COPY_KEY,
  loadExpenseCopy,
  saveExpenseCopy,
} from '../expense-copy'

afterEach(() => {
  sessionStorage.removeItem(EXPENSE_COPY_KEY)
})

describe('expense copy', () => {
  it('keeps title/category/amount/description, sets today and drops invoices', () => {
    const copy = buildExpenseCopy(
      {
        title: '差旅',
        items: [
          { categoryId: 'c1', amount: 100, description: '打车', invoiceId: 'inv1' } as any,
          { categoryId: 'c2', amount: 600, description: '' },
        ],
      },
      '2026-12-01',
    )

    expect(copy).toEqual({
      title: '差旅',
      items: [
        { categoryId: 'c1', amount: 100, description: '打车', expenseDate: '2026-12-01' },
        { categoryId: 'c2', amount: 600, description: '', expenseDate: '2026-12-01' },
      ],
    })
    expect(JSON.stringify(copy)).not.toContain('invoice')
  })

  it('round-trips through sessionStorage and clears', () => {
    const copy = buildExpenseCopy({ title: 'x', items: [{ categoryId: 'c1', amount: 5 }] }, '2026-12-01')
    saveExpenseCopy(copy)
    expect(loadExpenseCopy()).toEqual(copy)
    clearExpenseCopy()
    expect(loadExpenseCopy()).toBeNull()
  })
})
