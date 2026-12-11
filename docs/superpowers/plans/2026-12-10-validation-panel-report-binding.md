# 本体「报销校验」面板升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `ValidationPanel` 能绑定真实报销单预检、类别改为下拉选择、结果加人话摘要,纯前端改动。

**Architecture:** 只改 `packages/web` 的 `ValidationPanel.vue` 与其 vitest 测试。数据复用三个现成端点:`GET /expenses`(已按角色分权,取前 50 条)、`GET /categories`、`POST /ontology/validate`(已支持 `report_id` 参数,后端零改动)。

**Tech Stack:** Vue 3 `<script setup>` + TS、vitest + @vue/test-utils、axios(`api` 默认导出)。

**Spec:** `docs/superpowers/specs/2026-12-10-validation-panel-report-binding-design.md`

## Global Constraints

- 纯前端:`packages/api`、`packages/ontology` 等后端包**零改动**、零迁移。
- `/ontology/validate` 接口契约不变;`report_id` 为既有可选参数,选中单据才传。
- 面板依赖 `ONTOLOGY_V2=on|shadow`;503 `ONTOLOGY_V2_UNAVAILABLE` 的现有错误展示行为保持。
- 保留:evidence URI 点击 `emit('select', uri)` 定位图谱、`source` 显示、金额干跑模式、`errorMessage` 错误展示。
- 测试风格沿用现有 `ValidationPanel.test.ts`(vi.hoisted mock + mount + flushPromises)。
- 每个任务结束:测试全绿 + 独立 commit;commit message 用 conventional commits。

## Review Focus

1. **`/expenses` 返回超过 50 条** → 下拉只取第一页 50 条(不引入分页/搜索),不阻塞;Task 1 测试锁定。
2. **员工校验越权单据(后端 403)** → 面板展示后端错误 message,不崩溃;Task 1 测试锁定。
3. **`/categories` 返回空数组** → 类别下拉只剩占位项,校验请求照常发出(不带 category_id);Task 2 测试锁定。
4. **选单据后手改金额** → 提交用手改后的值,不是单据 totalAmount;Task 1 测试锁定。
5. **重复点击「校验」** → loading 期间按钮禁用,不发第二个请求;Task 3 测试锁定。

---

### Task 1: 报销单下拉 + `report_id` 绑定

**Files:**
- Modify: `packages/web/src/components/ontology/ValidationPanel.vue`
- Test: `packages/web/src/components/ontology/__tests__/ValidationPanel.test.ts`

**Interfaces:**
- Consumes: `api`(默认导出,`../../../api/index`)的 `get(url, config?)`;`GET /expenses` 返回 `{ results: Array<{ id, serialNo, title, totalAmount, status }>, total }`;`ontologyApi.validate(body)` 现有行为。
- Produces: 组件内 `reportId: Ref<string>`(选中单据 id,未选为 `''`)、`reports: Ref<ExpenseOption[]>`;提交 payload 在选中单据时含 `report_id: string`。后续任务依赖的既有 payload 形态:`{ amount: number, report_id?: string }`。

- [ ] **Step 1: 写失败测试(在现有测试文件基础上追加,保留现有 2 个测试)**

追加 mock(与现有 `ontology` mock 并列):

```ts
const mocks = vi.hoisted(() => ({
  validate: vi.fn(),
  apiGet: vi.fn(),
}))

vi.mock('../../../api/index', () => ({ default: { get: mocks.apiGet } }))
```

`beforeEach` 里为 `apiGet` 设默认实现(按 url 分发):

```ts
mocks.apiGet.mockReset()
mocks.apiGet.mockImplementation((url: string) => {
  if (url === '/expenses') return Promise.resolve({ data: { results: sampleReports, total: sampleReports.length } })
  if (url === '/categories') return Promise.resolve({ data: [] })
  return Promise.reject(new Error('unexpected url ' + url))
})
```

其中 `sampleReports = [{ id: 'r1', serialNo: 'RE-20260101-001', title: '测试单据', totalAmount: 1200, status: 'draft' }]`。

新增测试(断言用精确值):

```ts
it('loads the first 50 expense reports on mount', async () => {
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  expect(mocks.apiGet).toHaveBeenCalledWith('/expenses', { params: { page: 1, pageSize: 50 } })
})

it('truncates the report dropdown to the 50 loaded options', async () => {
  // apiGet 的 /expenses 分支改为返回 50 条(生成 id r0..r49)
  // 断言 select[aria-label="报销单"] 内 <option> 数量 === 51(含占位项)
})

it('selecting a report auto-fills the amount and sends report_id', async () => {
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('select[aria-label="报销单"]').setValue('r1')
  expect((wrapper.find('input[aria-label="金额"]').element as HTMLInputElement).value).toBe('1200')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.validate).toHaveBeenCalledWith({ amount: 1200, report_id: 'r1' })
})

it('manual amount overrides the report total when edited after selection', async () => {
  // 选中 r1 后把金额改为 999 再提交
  expect(mocks.validate).toHaveBeenCalledWith({ amount: 999, report_id: 'r1' })
})

it('does not send report_id when no report is selected', async () => {
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额"]').setValue('88')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.validate).toHaveBeenCalledWith({ amount: 88 })
})

it('keeps manual mode working when /expenses fails to load', async () => {
  mocks.apiGet.mockRejectedValueOnce(new Error('boom')) // /expenses 分支
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额"]').setValue('50')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.validate).toHaveBeenCalledWith({ amount: 50 })
})

it('shows the backend error message when validate is rejected (403 out of scope)', async () => {
  mocks.validate.mockRejectedValueOnce({ response: { data: { error: { message: '无权校验该报销单' } } } })
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额"]').setValue('50')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(wrapper.text()).toContain('无权校验该报销单')
})
```

注意:`keeps manual mode working` 用例中 `/expenses` 的 mockRejectedValueOnce 会先消耗掉,`/categories` 仍走默认实现;若分发实现使顺序不确定,改为把 `sampleReports` 置空数组 + 让 `/expenses` 分支 reject,以保证只影响单据下拉。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ValidationPanel`
Expected: 新增 7 个测试 FAIL(下拉不存在 / payload 无 report_id),原有 2 个 PASS。

- [ ] **Step 3: 实现报销单下拉**

`ValidationPanel.vue`:
- 新增 `import api from '../../api/index'` 与 `reports: Ref<{ id, serialNo, title, totalAmount, status }[]>`、`reportId: Ref<string>('')`;
- `onMounted` 中 `api.get('/expenses', { params: { page: 1, pageSize: 50 } }).then(res => reports.value = res.data.results || [])`,catch 静默(reports 保持 `[]`);
- 表单里、金额输入前加 `<select v-model="reportId" aria-label="报销单">`:占位项 `<option value="">不绑定单据(金额试算)</option>`,选项 `:value="r.id"`,文案 `{{ r.serialNo }} {{ r.title }}`;
- `watch(reportId)`:选中时把对应 `totalAmount` 写入 `amount`(用 `Number(...)`);
- `runValidation` 的 payload 改为 `{ amount: value, ...(reportId.value ? { report_id: reportId.value } : {}) }`(类别字段暂保持现状,Task 2 再改)。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ValidationPanel`
Expected: 9 个测试全 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ValidationPanel.vue packages/web/src/components/ontology/__tests__/ValidationPanel.test.ts
git commit -m "feat(web): bind ValidationPanel to real expense reports via report_id"
```

---

### Task 2: 类别下拉替换裸输入框

**Files:**
- Modify: `packages/web/src/components/ontology/ValidationPanel.vue`
- Test: `packages/web/src/components/ontology/__tests__/ValidationPanel.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `reportId` 与 payload 组装方式;`GET /categories` 返回 `Array<{ id: string; name: string }>`(数组直接在 `res.data`)。
- Produces: `category: Ref<string>`(选中类别 id,未选 `''`);payload 在选中时含 `category_id: string`。

- [ ] **Step 1: 改测试(删旧增新)**

删除现有两个以 `input[aria-label="类别 ID"]` / `input[aria-label="类别名称"]` 为准的测试(该控件被移除,断言失去对象)。新增:

```ts
it('lists /categories options and sends category_id when one is selected', async () => {
  // /categories 分支返回 [{ id: 'c1', name: '差旅' }]
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  expect(mocks.apiGet).toHaveBeenCalledWith('/categories')
  await wrapper.find('select[aria-label="类别"]').setValue('c1')
  await wrapper.find('input[aria-label="金额"]').setValue('300')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.validate).toHaveBeenCalledWith({ amount: 300, category_id: 'c1' })
})

it('submits without category_id when no category is selected', async () => {
  // /categories 返回 []
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额"]').setValue('300')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.validate).toHaveBeenCalledWith({ amount: 300 })
})
```

同时更新 Task 1 中受影响的 payload 断言:凡同时选了单据+类别的用例按新 payload 调整;未选类别的用例保持不变(不传 category 字段)。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ValidationPanel`
Expected: 2 个新测试 FAIL(下拉不存在),其余 PASS。

- [ ] **Step 3: 实现类别下拉**

- 移除 `categoryId` / `categoryName` 两个 ref 与两个 `<label>` 输入块;
- 新增 `categories: Ref<{ id, name }[]>`、`category: Ref<string>('')`;`onMounted` 里 `api.get('/categories').then(res => categories.value = res.data || [])`,catch 静默;
- 加 `<select v-model="category" aria-label="类别">`:占位 `<option value="">全部类别(可选)</option>`,选项 `:value="c.id"` 文案 `{{ c.name }}`;
- `runValidation` payload 追加 `...(category.value ? { category_id: category.value } : {})`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ValidationPanel`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ValidationPanel.vue packages/web/src/components/ontology/__tests__/ValidationPanel.test.ts
git commit -m "feat(web): replace raw category inputs with a category dropdown in ValidationPanel"
```

---

### Task 3: 人话摘要 + 重复提交保护

**Files:**
- Modify: `packages/web/src/components/ontology/ValidationPanel.vue`
- Test: `packages/web/src/components/ontology/__tests__/ValidationPanel.test.ts`

**Interfaces:**
- Consumes: Task 1/2 的表单与提交;`ValidateResult`(`packages/web/src/api/ontology.ts`):`{ valid, category, matched_rule: { approval_chain: Array<{ step?, role?, label? }> } | null, issues: Array<{ code, message, evidence }>, suggestions: string[], source }`。
- Produces: 计算属性 `plainSummary: string`(渲染于结果区顶部 `<p class="plain-summary">`),文案精确为:
  - 命中规则:`会走:第 {step} 步 {label} → 第 {step} 步 {label}`(步骤号取 `step.step ?? index + 1`,label 取 `step.label || step.role || '未知审批人'`,与既有命中规则区一致);
  - 未命中规则(`matched_rule` 为空):`未匹配到审批规则`;
  - 有问题(`valid === false`):`{issues.length} 个问题需要处理`;
  - `result` 为空:`''`(不渲染)。
  优先级:未命中规则 > 问题数 > 会走(即先看 `matched_rule` 是否为空,再看 `valid`)。

- [ ] **Step 1: 写失败测试**

```ts
it('shows the plain-language approval chain on a passing result', async () => {
  mocks.validate.mockResolvedValueOnce({ data: { ...emptyResult, matched_rule: {
    id: 'rule1', uri: 'https://sse.local/rule/rule1', name: '小额', min_amount: 0, max_amount: 5000,
    amount_range: '0 - 5000', approval_steps: 2,
    approval_chain: [{ step: 1, role: 'dept_approver', label: '部门审批人' }, { step: 2, role: 'finance', label: '财务' }],
  } } })
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额"]').setValue('100')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(wrapper.find('.plain-summary').text()).toBe('会走:第 1 步 部门审批人 → 第 2 步 财务')
})

it('shows the no-rule notice when no rule matches', async () => {
  // valid:false, issues:[{code:'no_matching_rule', message:'未匹配到有效的审批规则', evidence:[]}], matched_rule:null
  expect(wrapper.find('.plain-summary').text()).toBe('未匹配到审批规则')
})

it('shows the issue count summary when validation fails', async () => {
  // valid:false, issues 两条
  expect(wrapper.find('.plain-summary').text()).toBe('2 个问题需要处理')
})

it('disables the submit button while a validation is in flight', async () => {
  let resolveValidate!: (v: unknown) => void
  mocks.validate.mockImplementationOnce(() => new Promise((r) => { resolveValidate = r }))
  const wrapper = mount(ValidationPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额"]').setValue('10')
  await wrapper.find('form').trigger('submit')
  expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(true)
  resolveValidate({ data: emptyResult })
  await flushPromises()
  expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(false)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ValidationPanel`
Expected: 3 个摘要测试 FAIL(元素不存在);按钮禁用测试若已通过(现有 `:disabled="loading || !amount"` 已覆盖),记录为既有行为,PASS 亦可。

- [ ] **Step 3: 实现 `plainSummary`**

按 Interfaces 中的优先级与精确文案实现计算属性;模板在 `<template v-if="result">` 内、`result-summary` 之前插入 `<p v-if="plainSummary" class="plain-summary">{{ plainSummary }}</p>`(加一行基础样式:字号 0.88rem、`--text-primary`)。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ValidationPanel`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ValidationPanel.vue packages/web/src/components/ontology/__tests__/ValidationPanel.test.ts
git commit -m "feat(web): add plain-language summary to ValidationPanel results"
```

---

### Task 4: 全量回归 + 文档入库

**Files:**
- Commit: `docs/superpowers/specs/2026-12-10-validation-panel-report-binding-design.md`、`docs/superpowers/plans/2026-12-10-validation-panel-report-binding.md`

- [ ] **Step 1: 跑 @sse/web 全量测试**

Run: `pnpm --filter @sse/web test`
Expected: 全部套件 PASS(含改写的 ValidationPanel 测试),无新增报错。

- [ ] **Step 2: 跑全仓回归**

Run: `pnpm test`
Expected: 全部包 PASS(本改动只涉及 web,其余包结果应与改动前一致)。

- [ ] **Step 3: 提交设计文档与计划文档**

```bash
git add docs/superpowers/specs/2026-12-10-validation-panel-report-binding-design.md docs/superpowers/plans/2026-12-10-validation-panel-report-binding.md
git commit -m "docs: record validation panel report-binding design and plan"
```

- [ ] **Step 4: 交付部署说明**

告知用户:改动仅 `packages/web`,部署时按标准流程 `git pull && pnpm build` 后刷新前端即可(API 无需重启);在测试机 192.168.3.107 上用员工账号(如 17604502504)验证:选自己的单据 → 校验 → 看到人话摘要与发票核对问题。
