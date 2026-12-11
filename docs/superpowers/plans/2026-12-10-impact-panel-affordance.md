# 本体「影响分析」面板可用化升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `ImpactPanel` 的规则/部门/类别选择器全部换成真实数据下拉,暴露金额区间模拟,修复「金额平移」空转陷阱,结果加人话摘要——纯前端。

**Architecture:** 只改 `packages/web` 的 `ImpactPanel.vue` + 新建其 vitest 测试。数据源:`GET /ontology/entities?type=ApprovalRule|Department`(图投影,无 pageSize 时返回纯数组 `[{uri, properties}]`)、`GET /categories`(DB,`res.data` 直接是数组)、`POST /ontology/impact`(已支持 `rule_id`/`category_id`/`department`/`min_amount`/`max_amount`/`amount_delta`,后端零改动)。

**Tech Stack:** Vue 3 `<script setup>` + TS、vitest + @vue/test-utils、axios(`api` 默认导出)。

**Spec:** `docs/superpowers/specs/2026-12-10-impact-panel-affordance-design.md`

## Global Constraints

- 纯前端:`packages/api`、`packages/ontology` 等后端包**零改动**、零迁移;`/impact` 契约不变。
- 保留既有行为:计数卡(含 模拟/现状 标记)、两张结果表、URI 点击 `emit('select', uri)`、`loading` 期间按钮禁用、`errorMessage` 对 4xx/5xx(含 503 `ONTOLOGY_V2_UNAVAILABLE`)的展示。
- 所有数据源加载失败静默降级(下拉只剩占位项),不阻塞提交。
- 精确文案(spec 锁定):
  - 规则下拉 `aria-label="规则"`,占位「全部规则(可选)」,选项 `{{ name }} ({{ min }} - {{ max }})`,min/max 缺失时只显示 name;
  - 部门下拉 `aria-label="部门"`,占位「全部部门(可选)」,选项与提交值都是部门**名称**(后端 `impact.ts` 按名称精确比较);
  - 类别下拉 `aria-label="费用类别"`,占位「全部类别」,选项只显示名称;
  - `aria-label="金额下限"`、`aria-label="金额上限"`、`aria-label="金额平移"`;
  - 摘要(`.plain-summary`):`hypothetical: true` → `模拟结果:影响 {reports} 张报销单、{people} 人,其中 {pending} 张待审批`;`false` → `当前条件下共 {reports} 张报销单、{people} 人`。
- 测试风格沿用 `ValidationPanel.test.ts`:`vi.hoisted` mock + `mount` + `flushPromises`;命令 `pnpm --filter @sse/web test -- ImpactPanel`。
- 每个任务结束:测试全绿 + 独立 conventional commit。

## Review Focus

1. **非管理员角色:实体列表按 `toScope` 过滤** → 规则/部门下拉可能只有很少甚至 0 条;期望是占位项照常、可提交、不崩溃;Task 1 测试锁定(空列表 + 加载失败)。
2. **规则缺 minAmount/maxAmount 属性** → 选项不能渲染出 `undefined`;只显示规则名;Task 1 测试锁定。
3. **先填金额平移、再取消规则** → 提交不得带 `amount_delta`(后端空转陷阱);Task 3 测试锁定。
4. **重复点击「分析」** → loading 期间按钮禁用,不发第二个请求;Task 4 测试锁定。
5. **503 `ONTOLOGY_V2_UNAVAILABLE`** → 展示后端 error message,不崩溃;Task 1 测试锁定。

---

### Task 1: 测试脚手架 + 规则下拉

**Files:**
- Modify: `packages/web/src/components/ontology/ImpactPanel.vue`
- Create: `packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts`

**Interfaces:**
- Consumes: `ontologyApi.entities({ type })` 返回 `{ data: Array<{ uri, properties: Record<string, unknown> }>`(无 pageSize 时纯数组);`localName`(`./utils`);`POST /impact` 现有 payload 组装方式(空表单 → `{}`)。
- Produces: `ruleId: Ref<string>`(选中规则的 `localName(uri)`,未选 `''`);`rules: Ref<RuleOption[]>`,`RuleOption = { id: string; name: string; label: string }`。payload 选中时含 `rule_id: string`。Task 2 依赖测试文件里的 `mockEntities` 分发器与 `emptyImpact` fixture。

- [ ] **Step 1: 写失败测试(新建测试文件)**

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  impact: vi.fn(),
  entities: vi.fn(),
  apiGet: vi.fn(),
}))

vi.mock('../../../api/ontology', () => ({
  ontologyApi: {
    entities: mocks.entities,
    impact: mocks.impact,
  },
}))

vi.mock('../../../api/index', () => ({ default: { get: mocks.apiGet } }))

<!-- 注意:测试文件在 __tests__/ 里,比组件目录深一层;vi.mock 路径相对测试文件解析,
     所以是 ../../../api/... (与 ValidationPanel.test.ts 一致)。写成 ../../ 会 mock 到
     不存在的模块,真实 api/index 的 useAuthStore() 拦截器会在测试里抛 pinia 错误。 -->

import ImpactPanel from '../ImpactPanel.vue'

const emptyImpact = {
  affected_reports: [],
  affected_people: [],
  counts: { reports: 0, people: 0, pending: 0 },
  hypothetical: false,
}

const ruleRows = [
  { uri: 'https://sse.local/rule/rule-1', properties: { name: '小额', minAmount: '0', maxAmount: '5000', isActive: true } },
  { uri: 'https://sse.local/rule/rule-2', properties: { name: '大额', minAmount: '5000', maxAmount: '20000', isActive: false } },
]

function mockEntities(overrides: { rules?: typeof ruleRows } = {}) {
  mocks.entities.mockImplementation((params: { type?: string }) => {
    if (params.type === 'ApprovalRule') {
      return Promise.resolve({ data: overrides.rules ?? ruleRows })
    }
    return Promise.reject(new Error('unexpected entity type ' + params.type))
  })
}

describe('ImpactPanel', () => {
  beforeEach(() => {
    mocks.impact.mockReset()
    mocks.impact.mockResolvedValue({ data: emptyImpact })
    mocks.entities.mockReset()
    mocks.apiGet.mockReset()
    mockEntities()
  })

  it('loads active approval rules into the rule dropdown', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    expect(mocks.entities).toHaveBeenCalledWith({ type: 'ApprovalRule' })
    const options = wrapper.find('select[aria-label="规则"]').findAll('option')
    expect(options.map((o) => o.text())).toContain('小额 (0 - 5000)')
    expect(options.map((o) => o.text())).not.toContain('大额') // isActive: false 被过滤
  })

  it('renders a rule without amount bounds by name only', async () => {
    mockEntities({ rules: [{ uri: 'https://sse.local/rule/rule-9', properties: { name: '无区间规则' } }] })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    const options = wrapper.find('select[aria-label="规则"]').findAll('option')
    expect(options.map((o) => o.text())).toContain('无区间规则')
  })

  it('selecting a rule sends rule_id as the rule local name', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('select[aria-label="规则"]').setValue('rule-1')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({ rule_id: 'rule-1' })
  })

  it('submits an empty body when no rule is selected', async () => {
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({})
  })

  it('keeps the form working when the rule list fails to load', async () => {
    mocks.entities.mockRejectedValueOnce(new Error('boom'))
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    const options = wrapper.find('select[aria-label="规则"]').findAll('option')
    expect(options).toHaveLength(1) // 仅占位项
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.impact).toHaveBeenCalledWith({})
  })

  it('shows the backend error message when impact is rejected (503/4xx contract)', async () => {
    mocks.impact.mockRejectedValueOnce({ response: { data: { error: { message: '本体服务未启用' } } } })
    const wrapper = mount(ImpactPanel)
    await flushPromises()
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('本体服务未启用')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 6 个测试全部 FAIL(`select[aria-label="规则"]` 不存在;当前是 `input` 无 aria-label)。

- [ ] **Step 3: 实现规则下拉**

`ImpactPanel.vue`:
- 移除 `ruleId` 的裸输入语义:模板里「规则 ID」`<label>` 内的 `<input v-model="ruleId">` 换成 `<select v-model="ruleId" aria-label="规则" class="input-sm">`,占位 `<option value="">全部规则(可选)</option>`,选项 `v-for="r in rules"` `:value="r.id"` 文案 `{{ r.label }}`;
- 新增 `interface RuleOption { id: string; name: string; label: string }`、`rules: Ref<RuleOption[]>([])`;
- `loadRules()`:与现有 `loadCategories` 同样的响应形态处理(纯数组或 `{results}`);`id = localName(uri)`;`name = properties.name || localName(uri)`;`label = properties.minAmount != null && properties.maxAmount != null ? `${name} (${properties.minAmount} - ${properties.maxAmount})` : name`;过滤 `properties.isActive === false`(属性缺失保留);catch 静默置 `[]`;
- `onMounted` 里加 `void loadRules()`;
- `runImpact` 的 rule 分支改为 `if (ruleId.value) body.rule_id = ruleId.value`(select 值无需 trim)。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 6 个测试全 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ImpactPanel.vue packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts
git commit -m "feat(web): replace raw rule-id input with an approval-rule dropdown in ImpactPanel"
```

---

### Task 2: 部门下拉 + 类别数据源切换 `/categories`

**Files:**
- Modify: `packages/web/src/components/ontology/ImpactPanel.vue`
- Test: `packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `mockEntities` 分发器(在其上加 `Department` 分支)、`mocks.apiGet`(加 `/categories` 分支);`api.get('/categories')` 返回 `{ data: Array<{ id, name }> }`(数组直接在 `res.data`)。
- Produces: `department: Ref<string>`(部门**名称**,未选 `''`);`departments: Ref<string[]>`;`categories: Ref<CategoryOption[]>` 数据源改为 `/categories`(`CategoryOption = { id, name }` 结构不变,`categoryId` ref 保留,值为 DB id)。Task 3/4 依赖:payload 在选中时含 `department: string`、`category_id: string`;`categories` 可供 Task 4 做 id→名称替换。

- [ ] **Step 1: 改测试(加分发分支 + 新增 4 个用例)**

`mockEntities` 增加参数与分支(department 行形态:`{ uri: 'https://sse.local/dept/研发', properties: { name: '研发' } }`):

```ts
const departmentRows = [
  { uri: 'https://sse.local/dept/研发', properties: { name: '研发' } },
  { uri: 'https://sse.local/dept/行政部', properties: { name: '行政部' } },
]

function mockEntities(overrides: { rules?: typeof ruleRows; departments?: typeof departmentRows } = {}) {
  mocks.entities.mockImplementation((params: { type?: string }) => {
    if (params.type === 'ApprovalRule') return Promise.resolve({ data: overrides.rules ?? ruleRows })
    if (params.type === 'Department') return Promise.resolve({ data: overrides.departments ?? departmentRows })
    return Promise.reject(new Error('unexpected entity type ' + params.type))
  })
}
```

`beforeEach` 里为 `apiGet` 设默认分发:`/categories` → `{ data: [{ id: 'cat-1', name: '差旅' }] }`,其余 reject。

新增测试:

```ts
it('loads departments into the department dropdown by name', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  expect(mocks.entities).toHaveBeenCalledWith({ type: 'Department' })
  const options = wrapper.find('select[aria-label="部门"]').findAll('option')
  expect(options.map((o) => o.text())).toContain('研发')
})

it('selecting a department sends the department name', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('select[aria-label="部门"]').setValue('研发')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.impact).toHaveBeenCalledWith({ department: '研发' })
})

it('loads categories from /categories and shows names without ids', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  expect(mocks.apiGet).toHaveBeenCalledWith('/categories')
  const options = wrapper.find('select[aria-label="费用类别"]').findAll('option')
  expect(options.map((o) => o.text())).toContain('差旅')
  expect(wrapper.find('select[aria-label="费用类别"]').text()).not.toContain('cat-1')
  await wrapper.find('select[aria-label="费用类别"]').setValue('cat-1')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.impact).toHaveBeenCalledWith({ category_id: 'cat-1' })
})

it('keeps the form working when /categories fails to load', async () => {
  mocks.apiGet.mockRejectedValueOnce(new Error('boom')) // 消耗 /categories 分支
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  const options = wrapper.find('select[aria-label="费用类别"]').findAll('option')
  expect(options).toHaveLength(1) // 仅占位项
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.impact).toHaveBeenCalledWith({})
})
```

注意:`mockEntities` 里 `ExpenseCategory` 分支删除——组件改调 `/categories` 后不再请求该类型,若仍请求,分发器 reject 会被现有 catch 吞掉,但「/categories 被调用」断言会失败,可被发现。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 4 个新测试 FAIL(部门是 input 无 aria-label;类别来自图谱实体,`/categories` 未被调用);Task 1 的 6 个仍 PASS。

- [ ] **Step 3: 实现**

- 部门:`department: Ref<string>('')` 保留(值语义从手打文本变为下拉名称);`departments: Ref<string[]>([])`;`loadDepartments()`:同 `loadRules` 形态处理,`name = properties.name || localName(uri)`,去重;catch 静默;`onMounted` 加 `void loadDepartments()`;模板「部门」`<input>` 换 `<select v-model="department" aria-label="部门" class="input-sm">`,占位「全部部门(可选)」,选项 `:value="d"` 文案 `{{ d }}`;
- 类别:重写 `loadCategories()` 为 `api.get('/categories')` → `categories.value = (res.data as CategoryOption[]) || []`,catch 静默;需 `import api from '../../api/index'`;删除 `categoryIdFromUri` 及 `localName` 在类别路径的使用(规则路径仍用);模板类别选项文案从 `{{ category.name }}({{ category.id }})` 改为 `{{ category.name }}`,占位保留「全部类别」。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 10 个测试全 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ImpactPanel.vue packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts
git commit -m "feat(web): use department and /categories dropdowns in ImpactPanel"
```

---

### Task 3: 金额区间模拟 + 金额平移门控

**Files:**
- Modify: `packages/web/src/components/ontology/ImpactPanel.vue`
- Test: `packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `ruleId`(门控依据);`POST /impact` 的 `min_amount`/`max_amount`/`amount_delta` 参数(后端 `ImpactInput` 已支持)。
- Produces: `minAmount: Ref<number | null>`、`maxAmount: Ref<number | null>`;payload 在填了值时含 `min_amount`/`max_amount`(number),`amount_delta` **仅在 `ruleId` 非空时**含。Task 4 的测试依赖这三个控件的 aria-label(见 Global Constraints 文案)。

- [ ] **Step 1: 写失败测试(新增 4 个用例)**

```ts
it('sends min_amount and max_amount when the range inputs are filled', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('input[aria-label="金额下限"]').setValue('1000')
  await wrapper.find('input[aria-label="金额上限"]').setValue('5000')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.impact).toHaveBeenCalledWith({ min_amount: 1000, max_amount: 5000 })
})

it('disables the amount-delta input when no rule is selected', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  expect((wrapper.find('input[aria-label="金额平移"]').element as HTMLInputElement).disabled).toBe(true)
})

it('enables and sends amount_delta when a rule is selected', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('select[aria-label="规则"]').setValue('rule-1')
  const delta = wrapper.find('input[aria-label="金额平移"]')
  expect((delta.element as HTMLInputElement).disabled).toBe(false)
  await delta.setValue('500')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.impact).toHaveBeenCalledWith({ rule_id: 'rule-1', amount_delta: 500 })
})

it('drops amount_delta from the payload when the rule is deselected afterwards', async () => {
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('select[aria-label="规则"]').setValue('rule-1')
  await wrapper.find('input[aria-label="金额平移"]').setValue('500')
  await wrapper.find('select[aria-label="规则"]').setValue('')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(mocks.impact).toHaveBeenCalledWith({})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 4 个新测试 FAIL(三个 aria-label 控件不存在 / delta 无门控);既有 10 个仍 PASS。

- [ ] **Step 3: 实现**

- `minAmount`/`maxAmount` 两个 `ref<number | null>(null)`;
- 模板:现有「金额变化」label 拆成同一行的三个控件(金额三件套视觉分组):
  - `<input v-model.number="minAmount" aria-label="金额下限" type="number" step="0.01" class="input-sm" placeholder="可选,如 1000" />`(label 文案「金额下限」)
  - `<input v-model.number="maxAmount" aria-label="金额上限" type="number" step="0.01" class="input-sm" placeholder="可选,如 5000" />`(label 文案「金额上限」)
  - 原 `amountDelta` input 保留,加 `aria-label="金额平移"`、`:disabled="!ruleId"`,placeholder 改为「需先选规则,模拟区间 ±」(label 文案「金额平移」)
- `runImpact`:
  - `if (minAmount.value !== null && Number.isFinite(minAmount.value)) body.min_amount = minAmount.value`
  - `if (maxAmount.value !== null && Number.isFinite(maxAmount.value)) body.max_amount = maxAmount.value`
  - delta 分支加门控:`if (ruleId.value && amountDelta.value !== null && Number.isFinite(amountDelta.value)) body.amount_delta = amountDelta.value`

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 14 个测试全 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ImpactPanel.vue packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts
git commit -m "feat(web): add amount-range simulation and gate amount delta on rule selection"
```

---

### Task 4: 人话摘要 + 原因列类别名称替换

**Files:**
- Modify: `packages/web/src/components/ontology/ImpactPanel.vue`
- Test: `packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `categories: Ref<{ id, name }[]>`(id→名称查表);`ImpactResult`(`packages/web/src/api/ontology.ts`):`{ affected_reports, affected_people, counts: { reports, people, pending }, hypothetical }`。
- Produces: 计算属性 `plainSummary: string`(渲染于 `<template v-if="result">` 内、`count-grid` 之前,`<p v-if="plainSummary" class="plain-summary">`),文案见 Global Constraints;`displayReason(reason: string): string` 用于「原因」列渲染。

- [ ] **Step 1: 写失败测试(新增 4 个用例)**

```ts
it('shows the plain-language summary for a hypothetical result', async () => {
  mocks.impact.mockResolvedValueOnce({ data: { ...emptyImpact, counts: { reports: 3, people: 2, pending: 1 }, hypothetical: true } })
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(wrapper.find('.plain-summary').text()).toBe('模拟结果:影响 3 张报销单、2 人,其中 1 张待审批')
})

it('shows the current-state summary when nothing is simulated', async () => {
  mocks.impact.mockResolvedValueOnce({ data: { ...emptyImpact, counts: { reports: 5, people: 4, pending: 0 } } })
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(wrapper.find('.plain-summary').text()).toBe('当前条件下共 5 张报销单、4 人')
})

it('replaces the raw category id in the reason column with the category name', async () => {
  mocks.impact.mockResolvedValueOnce({ data: {
    ...emptyImpact,
    counts: { reports: 1, people: 0, pending: 1 },
    affected_reports: [{ uri: 'https://sse.local/report/RE-1', serialNo: 'RE-1', amount: 100, status: 'pending', reason: '类别 cat-1;金额 100 落在 [0, 5000)' }],
  } })
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('select[aria-label="费用类别"]').setValue('cat-1')
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(wrapper.find('.result-table .reason').text()).toContain('类别 差旅')
  expect(wrapper.find('.result-table .reason').text()).not.toContain('cat-1')
})

it('disables the submit button while an impact run is in flight', async () => {
  let resolveImpact!: (value: unknown) => void
  mocks.impact.mockImplementationOnce(() => new Promise((resolve) => { resolveImpact = resolve }))
  const wrapper = mount(ImpactPanel)
  await flushPromises()
  await wrapper.find('form').trigger('submit')
  expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(true)
  resolveImpact({ data: emptyImpact })
  await flushPromises()
  expect((wrapper.find('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(false)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 前 3 个 FAIL(`.plain-summary` 不存在 / 原因列未替换);按钮禁用测试若已通过(现有 `:disabled="loading"`),记录为既有行为。

- [ ] **Step 3: 实现**

- `plainSummary` 计算属性,按 Global Constraints 的精确文案与 `hypothetical` 分支;
- `displayReason(reason)`:遍历 `categories.value`,把 `类别 ${c.id}` 替换为 `类别 ${c.name}`;模板原因列 `{{ report.reason }}` 改 `{{ displayReason(report.reason) }}`;
- 模板 `<template v-if="result">` 内、`count-grid` 之前插入 `<p v-if="plainSummary" class="plain-summary">`;加 scoped 样式(字号 0.88rem、`--text-primary`,与 ValidationPanel 同款)。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @sse/web test -- ImpactPanel`
Expected: 18 个测试全 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ontology/ImpactPanel.vue packages/web/src/components/ontology/__tests__/ImpactPanel.test.ts
git commit -m "feat(web): add plain-language summary and category-name reasons to ImpactPanel"
```

---

### Task 5: 全量回归 + 文档入库

**Files:**
- Commit: `docs/superpowers/specs/2026-12-10-impact-panel-affordance-design.md`、`docs/superpowers/plans/2026-12-10-impact-panel-affordance.md`

- [ ] **Step 1: 跑 @sse/web 全量测试**

Run: `pnpm --filter @sse/web test`
Expected: 全部套件 PASS(含新 ImpactPanel 测试),无新增报错。

- [ ] **Step 2: 跑全仓回归**

Run: `pnpm test`
Expected: 全部包 PASS(本改动只涉及 web)。

- [ ] **Step 3: 提交设计文档与计划文档**

```bash
git add docs/superpowers/specs/2026-12-10-impact-panel-affordance-design.md docs/superpowers/plans/2026-12-10-impact-panel-affordance.md
git commit -m "docs: record impact panel affordance design and plan"
```

- [ ] **Step 4: 交付部署说明**

改动仅 `packages/web`:部署 `git pull && pnpm build` 后刷新前端即可(API 无需重启)。验证路径:本体工作台 → 影响分析 tab → 选规则「小额」→ 金额平移 +1000 → 分析,结果顶部应出现「模拟结果:影响 N 张报销单…」摘要;不选规则时金额平移置灰。
