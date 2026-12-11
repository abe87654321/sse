# 本体「影响分析」面板可用化升级 设计文档

日期:2026-12-10 · 状态:待批准
姊妹文档:`2026-12-10-validation-panel-report-binding-design.md`(校验面板,已完成)

## 意图与为什么

影响分析面板(`ImpactPanel.vue`)当前面向业务/管理人员做「如果规则或条件变了,会
影响哪些报销单和人员」的 what-if 模拟,但表单里有三个裸输入(规则 ID 文本框、
部门文本框)和一个语义陷阱(`amount_delta` 不选规则时空转),业务人员实际用不起来。
与校验面板是同类问题,做同款的原位升级:选择器替裸输入、结果加人话摘要。

## 目标

- 规则 ID 文本框 → **规则下拉**:数据源 `GET /ontology/entities?type=ApprovalRule`
  (图投影,含 name/minAmount/maxAmount),选项文案「规则名(minAmount - maxAmount)」,
  提交值取 `localName(uri)`(后端 `findRule` 按 id 或 IRI 匹配)。
- 部门文本框 → **部门下拉**:数据源 `GET /ontology/entities?type=Department`,
  选项与提交值都是部门**名称**(后端按名称精确比较,`impact.ts:156`)。
- 费用类别下拉保留,数据源从图谱实体改为 `GET /categories`(与升级后的校验面板一致,
  同一 id 空间)。
- **新增金额下限/上限两个输入**(后端 `min_amount`/`max_amount` 已支持、面板从未暴露):
  不选规则时也能按金额区间模拟;与规则同时存在时两者叠加(后端语义:规则区间 ±delta
  后再与 min/max 取交集——实际是各自过滤,见 `impact.ts:134-140`、`148`)。
- **金额平移 ±(现有 amountDelta)只在选中规则时可用**:未选规则时禁用 + 提示
  「需先选规则(模拟规则金额区间平移)」。修复现有陷阱:不选规则时 delta 在后端
  完全不起过滤作用,用户会得到无变化的全量结果。
- 结果区顶部加**人话摘要**(`.plain-summary`,与校验面板同款式):
  - 模拟(`hypothetical: true`):`模拟结果:影响 {reports} 张报销单、{people} 人,其中 {pending} 张待审批`
  - 现状:`当前条件下共 {reports} 张报销单、{people} 人`
- 结果「原因」列中后端生成的 `类别 <raw-id>` 片段,用 `/categories` 查表替换为
  `类别 <名称>`(纯前端渲染层替换,5 行以内)。

## 非目标

- 绑定具体报销单做影响分析(该面板语义是条件 what-if,不是单据级预检;单据级已有
  校验面板和 explain 端点)。
- 改 `impactAnalysis` 后端逻辑、`/impact` 契约、任何迁移。
- 受影响人员表显示经办链角色(沿用现状:姓名 + 部门)。

## 约束

- **纯前端**:`packages/web` 单包改动(`ImpactPanel.vue` + 新建测试),后端零改动、零迁移。
- 保留既有行为:计数卡(含 模拟/现状 标记)、两张结果表、URI 点击 `emit('select', uri)`
  定位图谱、`loading` 期间按钮禁用、503 `ONTOLOGY_V2_UNAVAILABLE` 经 `errorMessage` 展示。
- 三个下拉/数据源加载失败均静默降级为「该控件为空/仅占位项」,不阻塞提交(与校验面板一致)。
- 面板沿用 `ONTOLOGY_V2=on|shadow` 依赖;未启用时 503 行为不变。

## 方案(已选)

| 方案 | 说明 | 结论 |
|---|---|---|
| **A 面板原位升级(纯前端)** | 同校验面板方案 A | **选定**:模式已被验证,成本最低 |
| B 独立 what-if 页 | 挪出本体工作台,独立路由 | 否决:与校验面板否决 B 同理,入口分散 |
| C 只加使用说明 | 不动控件,加文案 | 否决:治标;裸 ID 输入对业务人员仍是墙 |

金额控件三选(用户已选 **B 变体**):
- 仅保留 delta(置灰无规则场景)→ 能力最窄
- **delta(仅规则时可用)+ 新增 min/max 区间** → 选定:覆盖「规则阈值平移」与「纯金额区间」两种模拟
- 删 delta → 丢掉后端已有能力

## 留给实施者的决定

- 控件排布:6 个控件 flex-wrap 折行即可,无需栅格重做;「金额下限/上限/平移±」三个
  金额控件放同一视觉分组(同一行)降低阅读负担。
- 测试:新建 `__tests__/ImpactPanel.test.ts`(现无),沿用 `ValidationPanel.test.ts`
  的 `vi.hoisted` mock + `flushPromises` 风格;mock `../../api/index` 默认导出
  (`/categories`)与 `../../api/ontology`(`entities`/`impact`)。
- 规则下拉是否需要过滤 `isActive` 属性:过滤,但加载失败或属性缺失时不隐藏(保守)。
