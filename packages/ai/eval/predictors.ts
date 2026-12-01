import {
  InvoiceOCREngine,
  LocalProvider,
  MinerUProvider,
  PaddleProvider,
  VisionOCRProvider,
  buildFillPrompt,
  parseFillOutput,
  type PromptCategory,
} from '../src';
import type { OcrResult } from '@sse/shared';

export type TextPredictor = (
  input: string,
) => Promise<{ items: ReturnType<typeof parseFillOutput>; latencyMs: number }>;
export type InvoicePredictor = (
  buffer: Buffer,
  fileName: string,
) => Promise<{ result: OcrResult; latencyMs: number }>;

function env(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

export function createTextPredictor(categories: PromptCategory[]): TextPredictor {
  const endpoint = env('AI_ENDPOINT', 'http://localhost:11434');
  const model = env('AI_MODEL', 'llama3.1:8b');
  if (!endpoint || !model) {
    throw new Error('AI_ENDPOINT and AI_MODEL are required for text evaluation');
  }

  const provider = new LocalProvider({
    endpoint,
    modelName: model,
    apiKey: env('AI_API_KEY'),
    timeoutMs: 120000,
  });
  const prompt = buildFillPrompt(categories);

  return async (input: string) => {
    const started = Date.now();
    const raw = await provider.analyzeText(input, prompt);
    const items = parseFillOutput(raw);
    return { items, latencyMs: Date.now() - started };
  };
}

export function createInvoicePredictor(providerName: string): InvoicePredictor {
  if (!['mineru', 'paddle', 'vision'].includes(providerName)) {
    throw new Error(`Unknown OCR provider: ${providerName}. Use mineru, paddle, or vision.`);
  }

  let engine: InvoiceOCREngine;

  if (providerName === 'paddle') {
    engine = new InvoiceOCREngine(
      new PaddleProvider({ endpoint: env('PADDLE_ENDPOINT', 'http://localhost:8899') }),
    );
  } else if (providerName === 'vision') {
    const provider = new LocalProvider({
      endpoint: env('AI_VISION_ENDPOINT', env('AI_ENDPOINT', 'http://localhost:11434')),
      modelName: env('AI_VISION_MODEL', 'glm-ocr'),
      apiKey: env('AI_VISION_API_KEY'),
      timeoutMs: 120000,
    });
    engine = new InvoiceOCREngine(new VisionOCRProvider(provider));
  } else {
    const token = env('MINERU_TOKEN');
    if (!token) throw new Error('MINERU_TOKEN is required for mineru evaluation');
    engine = new InvoiceOCREngine(
      new MinerUProvider({
        endpoint: env('MINERU_ENDPOINT', 'https://mineru.net'),
        apiKey: token,
      }),
    );
  }

  return async (buffer: Buffer, fileName: string) => {
    const started = Date.now();
    const result = await engine.parseInvoice(buffer, fileName);
    return { result, latencyMs: Date.now() - started };
  };
}
