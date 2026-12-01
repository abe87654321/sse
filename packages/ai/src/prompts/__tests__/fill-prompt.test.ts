import { buildFillPrompt } from '../fill-prompt';

describe('buildFillPrompt', () => {
  it('lists database categories and aliases instead of the hardcoded eight', () => {
    const prompt = buildFillPrompt([
      { name: '交通', aliases: ['打车', '高铁'] },
      { name: '宠物寄养' },
    ]);

    expect(prompt).toContain('交通（别名：打车、高铁）');
    expect(prompt).toContain('宠物寄养');
    expect(prompt).not.toContain('"办公用品" "通讯" "培训"');
  });

  it('falls back to the default category list when no categories are supplied', () => {
    const prompt = buildFillPrompt();
    expect(prompt).toContain('交通');
    expect(prompt).toContain('其他');
  });
});
