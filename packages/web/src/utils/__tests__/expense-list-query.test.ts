import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EXPENSE_LIST_FILTERS,
  buildExpenseListParams,
} from '../expense-list-query'

describe('buildExpenseListParams', () => {
  it('sends only page and page size by default', () => {
    expect(buildExpenseListParams(DEFAULT_EXPENSE_LIST_FILTERS, 1, 20)).toEqual({
      page: 1,
      pageSize: 20,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    })
  })

  it('includes populated filters and numeric amounts', () => {
    expect(
      buildExpenseListParams(
        {
          status: 'pending',
          keyword: ' 机场 ',
          dateFrom: '2026-11-01',
          dateTo: '2026-11-30',
          categoryId: 'c1',
          amountMin: '10',
          amountMax: '500',
          sortBy: 'amount',
          sortOrder: 'asc',
        },
        2,
        50,
      ),
    ).toEqual({
      page: 2,
      pageSize: 50,
      status: 'pending',
      keyword: '机场',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      categoryId: 'c1',
      amountMin: 10,
      amountMax: 500,
      sortBy: 'amount',
      sortOrder: 'asc',
    })
  })

  it('drops invalid amount input', () => {
    const params = buildExpenseListParams(
      { ...DEFAULT_EXPENSE_LIST_FILTERS, amountMin: 'abc', amountMax: '-5' },
      1,
      20,
    )
    expect(params.amountMin).toBeUndefined()
    expect(params.amountMax).toBeUndefined()
  })
})
