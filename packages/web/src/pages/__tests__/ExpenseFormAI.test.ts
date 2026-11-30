import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'

function aiStatusFixture() {
  const engine = (label: string) => ({ state: 'ready', label, reason: null, action: 'admin' })
  return {
    checkedAt: new Date().toISOString(),
    engines: {
      fill: engine('文字识别'),
      vision: engine('截图识别'),
      ocr: engine('发票 OCR'),
    },
    features: {
      captureText: true,
      captureImage: true,
      captureInvoice: true,
      assistant: false,
    },
  }
}

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../../api/index', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
    delete: mocks.delete,
  },
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useRoute: () => ({ name: 'ExpenseCreate', params: {} }),
}))

const draftMocks = vi.hoisted(() => ({
  loadDraftFields: vi.fn(),
  saveDraftFields: vi.fn(),
  clearDraftFields: vi.fn(),
  loadDraftFiles: vi.fn(),
  saveDraftFiles: vi.fn(),
  clearDraftFiles: vi.fn(),
  hasDraftContent: vi.fn(),
}))

vi.mock('../../utils/expense-draft', () => ({
  loadDraftFields: draftMocks.loadDraftFields,
  saveDraftFields: draftMocks.saveDraftFields,
  clearDraftFields: draftMocks.clearDraftFields,
  loadDraftFiles: draftMocks.loadDraftFiles,
  saveDraftFiles: draftMocks.saveDraftFiles,
  clearDraftFiles: draftMocks.clearDraftFiles,
  hasDraftContent: draftMocks.hasDraftContent,
}))

import ExpenseForm from '../ExpenseForm.vue'

function mountPage() {
  mocks.get.mockImplementation((url: string) =>
    url === '/ai/status'
      ? Promise.resolve({ data: aiStatusFixture() })
      : Promise.resolve({ data: [] }),
  )
  return mount(ExpenseForm, {
    global: { plugins: [createPinia()], stubs: { InvoiceVerificationPanel: true } },
  })
}

async function openAI(wrapper: ReturnType<typeof mountPage>) {
  await wrapper.find('.ai-card-header').trigger('click')
  await flushPromises()
}

async function submitText(wrapper: ReturnType<typeof mountPage>, text = '打车50元') {
  await wrapper.find('.ai-input-row textarea').setValue(text)
  await wrapper.find('.btn-ai').trigger('click')
  await flushPromises()
}

function pdfFile(name: string, content = 'x') {
  return new File([content], name, { type: 'application/pdf' })
}

async function selectFiles(
  wrapper: ReturnType<typeof mountPage>,
  selector: string,
  files: File[],
) {
  const input = wrapper.find(selector)
  Object.defineProperty(input.element, 'files', { value: files, configurable: true })
  await input.trigger('change')
  await flushPromises()
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.put.mockReset()
  mocks.delete.mockReset()

  draftMocks.loadDraftFields.mockReset()
  draftMocks.saveDraftFields.mockReset()
  draftMocks.clearDraftFields.mockReset()
  draftMocks.loadDraftFiles.mockReset()
  draftMocks.saveDraftFiles.mockReset()
  draftMocks.clearDraftFiles.mockReset()
  draftMocks.hasDraftContent.mockReset()

  draftMocks.loadDraftFields.mockReturnValue(null)
  draftMocks.loadDraftFiles.mockResolvedValue([])
  draftMocks.saveDraftFields.mockImplementation(() => {})
  draftMocks.saveDraftFiles.mockResolvedValue(undefined)
  draftMocks.clearDraftFiles.mockResolvedValue(undefined)
  draftMocks.hasDraftContent.mockImplementation((fields: any) => !!fields && (
    !!(fields.title || '').trim()
    || !!(fields.description || '').trim()
    || (fields.items || []).some((item: any) =>
      item.categoryId || Number(item.amount) > 0 || (item.description || '').trim())
  ))
})

describe('ExpenseForm AI recognition feedback', () => {
  it('gives AI requests a long timeout so slow models are not cut off', async () => {
    mocks.post.mockResolvedValue({
      data: { items: [{ categoryName: '交通', amount: 50, expenseDate: '2026-11-27', description: '打车' }] },
    })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)
    await submitText(wrapper)

    expect(mocks.post).toHaveBeenCalledWith(
      '/ai/parse',
      { text: '打车50元' },
      { timeout: 120000 }
    )
    expect(wrapper.text()).toContain('识别结果')
  })

  it('shows an inline message when recognition returns no items', async () => {
    mocks.post.mockResolvedValue({ data: { items: [] } })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)
    await submitText(wrapper)

    expect(wrapper.text()).toContain('未识别到内容')
  })

  it('appends recognized items to the existing expense details instead of clearing them', async () => {
    mocks.post.mockResolvedValue({
      data: { items: [{ categoryName: '餐饮', amount: 88, expenseDate: '2026-11-27', description: '午饭' }] },
    })
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.find('.items-table input[type="number"]').setValue(100)
    await wrapper.find('.items-table input[type="text"]').setValue('原有费用')

    await openAI(wrapper)
    await submitText(wrapper)

    const applyButton = wrapper.findAll('button').find(button => button.text().includes('填入表单'))
    expect(applyButton).toBeTruthy()
    await applyButton!.trigger('click')
    await flushPromises()

    const amounts = wrapper
      .findAll('.items-table input[type="number"]')
      .map(input => (input.element as HTMLInputElement).value)
    expect(amounts).toEqual(['100', '88'])

    const descriptions = wrapper
      .findAll('.items-table input[type="text"]')
      .map(input => (input.element as HTMLInputElement).value)
    expect(descriptions[0]).toBe('原有费用')
  })

  it('drops the blank placeholder row when the form had no real items yet', async () => {
    mocks.post.mockResolvedValue({
      data: { items: [{ categoryName: '交通', amount: 50, expenseDate: '2026-11-27', description: '打车' }] },
    })
    const wrapper = mountPage()
    await flushPromises()

    await openAI(wrapper)
    await submitText(wrapper)
    await wrapper.findAll('button').find(button => button.text().includes('填入表单'))!.trigger('click')
    await flushPromises()

    const amounts = wrapper
      .findAll('.items-table input[type="number"]')
      .map(input => (input.element as HTMLInputElement).value)
    expect(amounts).toEqual(['50'])
  })

  it('shows the AI error next to the AI card instead of only at the page footer', async () => {
    mocks.post.mockRejectedValue({
      response: { data: { error: { message: '截图识别视觉模型未启用，请在系统管理中配置' } } },
    })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)
    await submitText(wrapper)

    const alert = wrapper.find('.ai-card [role="alert"]')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('截图识别视觉模型未启用')
    expect(wrapper.find('.error-msg').exists()).toBe(false)
  })

  it('opens an invoice picker menu with file and folder options', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    await wrapper.find('.ai-invoice-picker-btn').trigger('click')
    const menu = wrapper.find('.ai-invoice-menu')
    expect(menu.exists()).toBe(true)
    expect(menu.text()).toContain('选择发票文件')
    expect(menu.text()).toContain('选择发票文件夹')
  })

  it('adds multiple PDF/OFD files and ignores other extensions', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    await selectFiles(wrapper, '.ai-text-invoice-input', [
      pdfFile('a.pdf'),
      pdfFile('b.ofd', 'yy'),
      new File(['x'], 'c.txt', { type: 'text/plain' }),
    ])

    expect(wrapper.findAll('.ai-file-chip')).toHaveLength(2)
    expect(wrapper.find('.ai-file-notice').text()).toContain('忽略')
  })

  it('caps folder selection at 20 invoice files', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    const files = Array.from({ length: 22 }, (_, index) => pdfFile(`f${index}.pdf`))
    await selectFiles(wrapper, '.ai-text-invoice-dir', files)

    expect(wrapper.findAll('.ai-file-chip')).toHaveLength(20)
    expect(wrapper.find('.ai-file-notice').text()).toContain('忽略')
  })

  it('parses the text and every selected invoice, merging the results', async () => {
    mocks.post.mockImplementation((url: string) => {
      if (url === '/ai/parse') {
        return Promise.resolve({
          data: { items: [{ categoryName: '交通', amount: 50, expenseDate: '2026-11-27', description: '打车' }] },
        })
      }
      if (url === '/ai/parse-invoice') {
        return Promise.resolve({
          data: { items: [{ categoryName: '餐饮', amount: 88, expenseDate: '2026-11-27', description: '午饭' }] },
        })
      }
      return Promise.reject(new Error(`unexpected ${url}`))
    })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    await selectFiles(wrapper, '.ai-text-invoice-input', [pdfFile('a.pdf'), pdfFile('b.pdf')])
    await wrapper.find('.ai-input-row textarea').setValue('打车50元')
    await wrapper.find('.btn-ai').trigger('click')
    await flushPromises()

    expect(mocks.post.mock.calls.filter(call => call[0] === '/ai/parse')).toHaveLength(1)
    const invoiceCalls = mocks.post.mock.calls.filter(call => call[0] === '/ai/parse-invoice')
    expect(invoiceCalls).toHaveLength(2)
    expect(invoiceCalls[0][2]).toMatchObject({ timeout: 120000 })
    expect(wrapper.findAll('.ai-result-item')).toHaveLength(3)
  })

  it('keeps successful invoices and lists the failed ones', async () => {
    let invoiceCall = 0
    mocks.post.mockImplementation((url: string) => {
      if (url === '/ai/parse-invoice') {
        invoiceCall += 1
        if (invoiceCall === 1) {
          return Promise.reject({ response: { data: { error: { message: 'MinerU 解析失败' } } } })
        }
        return Promise.resolve({
          data: { items: [{ categoryName: '餐饮', amount: 88, expenseDate: '2026-11-27', description: '午饭' }] },
        })
      }
      return Promise.resolve({ data: { items: [] } })
    })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    await selectFiles(wrapper, '.ai-text-invoice-input', [pdfFile('bad.pdf'), pdfFile('good.pdf')])
    await wrapper.find('.btn-ai').trigger('click')
    await flushPromises()

    expect(mocks.post.mock.calls.filter(call => call[0] === '/ai/parse-invoice')).toHaveLength(2)
    expect(wrapper.find('.ai-file-errors').text()).toContain('bad.pdf')
    expect(wrapper.findAll('.ai-result-item')).toHaveLength(1)
  })

  it('attaches the uploaded invoice file to the filled expense item', async () => {
    mocks.post.mockResolvedValue({
      data: { items: [{ categoryName: '餐饮', amount: 88, expenseDate: '2026-11-27', description: '午饭' }] },
    })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    await wrapper.findAll('.ai-tab').find(tab => tab.text().includes('上传发票'))!.trigger('click')
    await selectFiles(wrapper, '.ai-file-row input[type="file"]', [pdfFile('invoice.pdf')])
    await wrapper.find('.btn-ai').trigger('click')
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text().includes('填入表单'))!.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.invoice-row').map(row => row.text()).join(' ')).toContain('invoice.pdf')
  })

  it('attaches each selected invoice file to its recognized item', async () => {
    mocks.post.mockImplementation((url: string) => {
      if (url === '/ai/parse-invoice') {
        return Promise.resolve({
          data: { items: [{ categoryName: '餐饮', amount: 88, expenseDate: '2026-11-27', description: '午饭' }] },
        })
      }
      return Promise.resolve({ data: { items: [] } })
    })
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    await selectFiles(wrapper, '.ai-text-invoice-input', [pdfFile('a.pdf'), pdfFile('b.ofd')])
    await wrapper.find('.btn-ai').trigger('click')
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text().includes('填入表单'))!.trigger('click')
    await flushPromises()

    const invoiceText = wrapper.findAll('.invoice-row').map(row => row.text()).join(' ')
    expect(invoiceText).toContain('a.pdf')
    expect(invoiceText).toContain('b.ofd')
  })

  it('keeps the recognize button disabled until text or invoice files are provided', async () => {
    const wrapper = mountPage()
    await flushPromises()
    await openAI(wrapper)

    expect(wrapper.find('.btn-ai').attributes('disabled')).toBeDefined()

    await selectFiles(wrapper, '.ai-text-invoice-input', [pdfFile('a.pdf')])
    expect(wrapper.find('.btn-ai').attributes('disabled')).toBeUndefined()
  })

  it('restores an unsaved draft (fields and invoice files) on mount', async () => {
    draftMocks.loadDraftFields.mockReturnValue({
      version: 1,
      title: '恢复的草稿',
      description: '备注',
      aiTab: 'text',
      items: [{
        categoryId: 'c0000000-0000-0000-0000-000000000001',
        amount: 12,
        expenseDate: '2026-11-27',
        description: '打车',
      }],
      updatedAt: 1,
    })
    draftMocks.loadDraftFiles.mockResolvedValue([pdfFile('draft.pdf')])

    const wrapper = mountPage()
    await flushPromises()

    expect((wrapper.find('[data-test="expense-title"]').element as HTMLInputElement).value).toBe('恢复的草稿')
    expect((wrapper.find('.items-table input[type="number"]').element as HTMLInputElement).value).toBe('12')
    expect(wrapper.findAll('.invoice-row').map(row => row.text()).join(' ')).toContain('draft.pdf')
    expect(wrapper.find('.draft-notice').exists()).toBe(true)
  })

  it('auto-saves the form to the draft store while editing', async () => {
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.find('[data-test="expense-title"]').setValue('自动保存标题')
    await new Promise(resolve => setTimeout(resolve, 600))

    const saved = draftMocks.saveDraftFields.mock.calls.some((call: any[]) => call[0]?.title === '自动保存标题')
    expect(saved).toBe(true)
  })

  it('clears the draft after a successful save', async () => {
    mocks.post.mockResolvedValue({
      data: {
        id: 'expense-1',
        items: [{
          id: 'item-1',
          categoryId: 'c0000000-0000-0000-0000-000000000001',
          amount: 12,
          expenseDate: '2026-11-27',
          description: '打车',
        }],
      },
    })
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.find('[data-test="expense-title"]').setValue('已保存')
    await wrapper.find('.items-table select').setValue('c0000000-0000-0000-0000-000000000001')
    await wrapper.find('.items-table input[type="number"]').setValue(12)

    const saveButton = wrapper.findAll('button').find(button => button.text().includes('保存草稿'))
    expect(saveButton).toBeTruthy()
    await saveButton!.trigger('click')
    await flushPromises()
    await flushPromises()

    expect(draftMocks.clearDraftFields).toHaveBeenCalled()
    expect(draftMocks.clearDraftFiles).toHaveBeenCalled()
  })
})
