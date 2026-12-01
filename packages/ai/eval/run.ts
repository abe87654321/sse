import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';
import type { OcrResult } from '@sse/shared';
import type { PromptCategory } from '../src';
import {
  aggregateInvoiceScores,
  aggregateTextScores,
  percentile,
  scoreDuplicateRecall,
  scoreInvoiceCase,
  scoreTextCase,
} from './scoring';
import { buildReport, formatMarkdown } from './report';
import { createInvoicePredictor, createTextPredictor } from './predictors';
import type {
  DuplicatePair,
  EvalFailure,
  InvoiceCaseScore,
  InvoiceEvalCase,
  TextCaseScore,
  TextEvalCase,
} from './types';

interface Args {
  mode: 'text' | 'invoice';
  data: string;
  out?: string;
  categories?: string;
  fixtures?: string;
  provider: string;
  datasetVersion: string;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const mode = get('mode') === 'invoice' ? 'invoice' : 'text';
  const data = get('data');
  if (!data) throw new Error('--data <file.jsonl> is required');
  return {
    mode,
    data,
    out: get('out'),
    categories: get('categories'),
    fixtures: get('fixtures'),
    provider: get('provider') || 'mineru',
    datasetVersion:
      get('dataset-version') ||
      `${mode}-${createHash('sha1').update(readFileSync(data)).digest('hex').slice(0, 8)}`,
  };
}

function readJsonl<T>(file: string): T[] {
  return readFileSync(file, 'utf-8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

function loadCategories(file?: string): PromptCategory[] {
  if (!file) {
    return [
      { name: '交通', aliases: ['打车', '地铁', '公交', '高铁'] },
      { name: '住宿', aliases: ['酒店', '宾馆', '民宿'] },
      { name: '餐饮', aliases: ['吃饭', '聚餐', '外卖'] },
      { name: '招待', aliases: ['客户', '宴请'] },
      { name: '办公用品', aliases: ['文具', '打印', '耗材'] },
      { name: '通讯', aliases: ['话费', '流量'] },
      { name: '培训', aliases: ['课程', '考试'] },
      { name: '其他', aliases: ['杂费'] },
    ];
  }
  return JSON.parse(readFileSync(file, 'utf-8')) as PromptCategory[];
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

async function runText(args: Args, categories: PromptCategory[]) {
  const cases = readJsonl<TextEvalCase>(args.data);
  const predict = createTextPredictor(categories);
  const scores: TextCaseScore[] = [];
  const failures: EvalFailure[] = [];
  const latencies: number[] = [];

  for (const testCase of cases) {
    try {
      const prediction = await predict(testCase.input);
      latencies.push(prediction.latencyMs);
      const score = scoreTextCase(testCase, prediction.items);
      scores.push(score);
      const failedFields = (['amount', 'date', 'categoryTop1', 'categoryTop3'] as const)
        .filter((field) => !score[field]);
      if (failedFields.length > 0) failures.push({ caseId: score.caseId, fields: failedFields });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ caseId: testCase.id, fields: [`error: ${message}`] });
      scores.push({
        caseId: testCase.id,
        amount: false,
        date: false,
        categoryTop1: false,
        categoryTop3: false,
        countMatched: false,
      });
    }
  }

  return buildReport({
    mode: 'text',
    datasetVersion: args.datasetVersion,
    generatedAt: new Date().toISOString(),
    caseCount: cases.length,
    latencyMs: { avg: average(latencies), p95: percentile(latencies, 95) },
    metrics: aggregateTextScores(scores),
    failures,
  });
}

async function runInvoice(args: Args) {
  const cases = readJsonl<InvoiceEvalCase>(args.data);
  const predict = createInvoicePredictor(args.provider);
  const scores: InvoiceCaseScore[] = [];
  const failures: EvalFailure[] = [];
  const latencies: number[] = [];
  const predictions = new Map<string, OcrResult>();
  const fixturesRoot = args.fixtures ? resolve(args.fixtures) : dirname(resolve(args.data));

  for (const testCase of cases) {
    try {
      const filePath = isAbsolute(testCase.file)
        ? testCase.file
        : join(fixturesRoot, testCase.file);
      if (!existsSync(filePath)) throw new Error(`fixture not found: ${filePath}`);
      const prediction = await predict(readFileSync(filePath), testCase.file);
      latencies.push(prediction.latencyMs);
      predictions.set(testCase.id, prediction.result);
      const score = scoreInvoiceCase(testCase, prediction.result);
      scores.push(score);
      const failedFields = (
        ['invoiceNo', 'invoiceCode', 'buyerTaxId', 'amount', 'date', 'sellerName'] as const
      ).filter((field) => !score[field]);
      if (failedFields.length > 0) failures.push({ caseId: score.caseId, fields: failedFields });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ caseId: testCase.id, fields: [`error: ${message}`] });
      scores.push({
        caseId: testCase.id,
        invoiceNo: false,
        invoiceCode: false,
        buyerTaxId: false,
        amount: false,
        date: false,
        sellerName: false,
      });
    }
  }

  const report = buildReport({
    mode: 'invoice',
    datasetVersion: args.datasetVersion,
    generatedAt: new Date().toISOString(),
    caseCount: cases.length,
    latencyMs: { avg: average(latencies), p95: percentile(latencies, 95) },
    metrics: aggregateInvoiceScores(scores),
    failures,
  });

  return { report, predictions };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const categories = loadCategories(args.categories);

  let report;
  let duplicateRecall: { correct: number; total: number; accuracy: number } | undefined;

  if (args.mode === 'text') {
    report = await runText(args, categories);
  } else {
    const { report: invoiceReport, predictions } = await runInvoice(args);
    report = invoiceReport;

    const duplicateFile = join(dirname(resolve(args.data)), 'duplicates.jsonl');
    if (existsSync(duplicateFile)) {
      const pairs = readJsonl<DuplicatePair>(duplicateFile);
      duplicateRecall = scoreDuplicateRecall(pairs, predictions);
      report.metrics.duplicateRecall = duplicateRecall;
    }
  }

  if (args.out) {
    mkdirSync(dirname(resolve(args.out)), { recursive: true });
    writeFileSync(resolve(args.out), JSON.stringify(report, null, 2), 'utf-8');
    const markdownPath = resolve(args.out).replace(/\.json$/i, '.md');
    writeFileSync(markdownPath, formatMarkdown(report), 'utf-8');
    console.log(`Wrote ${args.out} and ${markdownPath}`);
  }

  console.log(
    `[eval:${report.mode}] cases=${report.caseCount} passed=${report.passed} ` +
      Object.entries(report.metrics)
        .map(([key, value]) => `${key}=${(value.accuracy * 100).toFixed(1)}%`)
        .join(' '),
  );
  if (duplicateRecall) {
    console.log(`duplicateRecall=${(duplicateRecall.accuracy * 100).toFixed(1)}%`);
  }

  process.exit(report.passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
