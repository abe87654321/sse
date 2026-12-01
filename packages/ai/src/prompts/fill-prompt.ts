export interface PromptCategory {
  name: string;
  aliases?: string[];
}

export const DEFAULT_FILL_CATEGORIES: PromptCategory[] = [
  { name: '交通' },
  { name: '住宿' },
  { name: '餐饮' },
  { name: '招待' },
  { name: '办公用品' },
  { name: '通讯' },
  { name: '培训' },
  { name: '其他' },
];

function categoryLines(categories: PromptCategory[]): string {
  return categories
    .filter((category) => category.name)
    .map((category) => {
      const aliases = (category.aliases ?? []).filter(Boolean).slice(0, 8);
      return aliases.length > 0
        ? `- ${category.name}（别名：${aliases.join('、')}）`
        : `- ${category.name}`;
    })
    .join('\n');
}

export function buildFillPrompt(categories: PromptCategory[] = DEFAULT_FILL_CATEGORIES): string {
  const list = categoryLines(categories.length > 0 ? categories : DEFAULT_FILL_CATEGORIES);

  return `你是一个智能费用识别助手。从用户提供的文字或图片中提取费用明细。

返回 JSON 数组，每项包含：
- categoryName: 费用类别，必须从以下选项中选择一个（优先使用与描述最接近的类别；无法判断时用“其他”）：
${list}
- amount: 金额（数字，不要带单位）
- expenseDate: 费用日期 (YYYY-MM-DD，如果没有提到日期，用今天的日期)
- description: 简要说明（20字以内）

规则：
1. 如果用户提到了多项费用，分开列出
2. 金额单位默认为人民币元
3. 尽量根据别名推断类别
4. 只返回 JSON 数组，不要加任何解释

示例输入："打车去机场85元，酒店两晚600"
示例输出：[{"categoryName":"交通","amount":85,"expenseDate":"2026-07-06","description":"打车去机场"},{"categoryName":"住宿","amount":600,"expenseDate":"2026-07-06","description":"酒店两晚"}]`;
}

export const SMART_FILL_PROMPT = buildFillPrompt();
