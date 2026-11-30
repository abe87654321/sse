import type { AiConfig } from '@sse/ai';
import type { EngineTestHistoryEntry } from '@sse/ai';
import { buildAiStatus } from '../services/ai-status';

function baseConfig(): AiConfig {
  return {
    fillEngine: {
      endpoint: 'http://localhost:11434',
      apiKey: '',
      model: 'llama3.1:8b',
      enabled: true,
      catalogs: {},
    },
    visionEngine: {
      endpoint: 'http://vision.local',
      apiKey: '',
      model: 'qwen2.5vl:7b',
      enabled: true,
      catalogs: {},
    },
    ocrEngine: {
      provider: 'mineru',
      mineruEndpoint: 'https://mineru.net',
      mineruToken: 'token-123',
      mineruTokenSource: 'saved',
      mineruTokenCleared: false,
      paddleEndpoint: 'http://localhost:8899',
      visionEndpoint: 'http://localhost:11434',
      visionModel: 'glm-ocr',
      visionApiKey: '',
      enabled: true,
    },
  };
}

function entry(overrides: Partial<EngineTestHistoryEntry>): EngineTestHistoryEntry {
  return {
    id: 'e1',
    createdAt: '2026-11-30T00:00:00.000Z',
    type: 'fill',
    success: false,
    elapsedMs: 100,
    ...overrides,
  };
}

const now = () => new Date('2026-11-30T12:00:00.000Z');

describe('buildAiStatus', () => {
  it('marks a disabled fill engine and disables text capture', () => {
    const config = baseConfig();
    config.fillEngine.enabled = false;

    const status = buildAiStatus(config, { now });

    expect(status.checkedAt).toBe('2026-11-30T12:00:00.000Z');
    expect(status.engines.fill).toMatchObject({
      state: 'disabled',
      reason: 'AI_DISABLED',
      action: 'admin',
    });
    expect(status.features.captureText).toBe(false);
  });

  it('marks fill as not configured when model is missing', () => {
    const config = baseConfig();
    config.fillEngine.model = '';

    expect(buildAiStatus(config, { now }).engines.fill).toMatchObject({
      state: 'disabled',
      reason: 'AI_NOT_CONFIGURED',
    });
  });

  it('marks fill ready when configured and no history exists', () => {
    expect(buildAiStatus(baseConfig(), { now }).engines.fill).toMatchObject({
      state: 'ready',
      reason: null,
    });
    expect(buildAiStatus(baseConfig(), { now }).features.captureText).toBe(true);
  });

  it('degrades fill when the latest matching test failed', () => {
    const status = buildAiStatus(baseConfig(), {
      now,
      includeDetails: true,
      history: [
        entry({
          type: 'fill',
          endpoint: 'http://localhost:11434',
          success: false,
          error: { code: 'ADDRESS', message: 'connection refused', suggestion: '' },
        }),
      ],
    });

    expect(status.engines.fill).toMatchObject({
      state: 'degraded',
      reason: 'AI_LAST_CALL_FAILED',
      lastError: 'connection refused',
    });
  });

  it('marks vision disabled by default and disables image capture', () => {
    const config = baseConfig();
    config.visionEngine.enabled = false;

    const status = buildAiStatus(config, { now });

    expect(status.engines.vision).toMatchObject({
      state: 'disabled',
      reason: 'VISION_DISABLED',
    });
    expect(status.features.captureImage).toBe(false);
  });

  it('marks vision as not configured when the model is missing', () => {
    const config = baseConfig();
    config.visionEngine.model = '';

    expect(buildAiStatus(config, { now }).engines.vision).toMatchObject({
      state: 'disabled',
      reason: 'VISION_NOT_CONFIGURED',
    });
  });

  it('marks vision ready and degrades on a matching failed connection', () => {
    expect(buildAiStatus(baseConfig(), { now }).engines.vision.state).toBe('ready');

    const status = buildAiStatus(baseConfig(), {
      now,
      history: [entry({ type: 'connection', endpoint: 'http://vision.local', success: false })],
    });
    expect(status.engines.vision.state).toBe('degraded');
  });

  it('marks ocr disabled and not configured for missing mineru token', () => {
    const disabled = baseConfig();
    disabled.ocrEngine.enabled = false;
    expect(buildAiStatus(disabled, { now }).engines.ocr).toMatchObject({
      state: 'disabled',
      reason: 'OCR_DISABLED',
    });

    const noToken = baseConfig();
    noToken.ocrEngine.mineruToken = '';
    const status = buildAiStatus(noToken, { now });
    expect(status.engines.ocr).toMatchObject({
      state: 'disabled',
      reason: 'OCR_NOT_CONFIGURED',
    });
    expect(status.features.captureInvoice).toBe(false);
  });

  it('marks ocr ready with a token and degrades on a failed ocr test', () => {
    expect(buildAiStatus(baseConfig(), { now }).engines.ocr.state).toBe('ready');

    const status = buildAiStatus(baseConfig(), {
      now,
      history: [entry({ type: 'ocr', endpoint: 'https://mineru.net', success: false })],
    });
    expect(status.engines.ocr.state).toBe('degraded');
  });

  it('omits endpoint/model/provider/lastError unless details are requested', () => {
    const history = [
      entry({
        type: 'fill',
        endpoint: 'http://localhost:11434',
        success: false,
        error: { code: 'UNKNOWN', message: 'boom', suggestion: '' },
      }),
    ];

    const employee = buildAiStatus(baseConfig(), { now, history });
    expect(employee.engines.fill).not.toHaveProperty('endpoint');
    expect(employee.engines.fill).not.toHaveProperty('model');
    expect(employee.engines.ocr).not.toHaveProperty('provider');
    expect(employee.engines.ocr).not.toHaveProperty('endpoint');
    expect(employee.engines.vision).not.toHaveProperty('endpoint');
    expect(employee.engines.vision).not.toHaveProperty('model');
    expect(employee.engines.fill).not.toHaveProperty('lastError');
    expect(employee.engines.fill.reason).toBe('AI_LAST_CALL_FAILED');

    const admin = buildAiStatus(baseConfig(), { now, includeDetails: true, history });
    expect(admin.engines.fill.endpoint).toBe('http://localhost:11434');
    expect(admin.engines.fill.model).toBe('llama3.1:8b');
    expect(admin.engines.ocr.provider).toBe('mineru');
    expect(admin.engines.fill.lastError).toBe('boom');
  });

  it('always reports the assistant feature as off', () => {
    expect(buildAiStatus(baseConfig(), { now }).features.assistant).toBe(false);
  });

  it('checks paddle configuration by endpoint', () => {
    const missing = baseConfig();
    missing.ocrEngine.provider = 'paddle';
    missing.ocrEngine.paddleEndpoint = '';
    expect(buildAiStatus(missing, { now }).engines.ocr).toMatchObject({
      state: 'disabled',
      reason: 'OCR_NOT_CONFIGURED',
    });

    const ready = baseConfig();
    ready.ocrEngine.provider = 'paddle';
    ready.ocrEngine.paddleEndpoint = 'http://paddle.local';
    expect(buildAiStatus(ready, { now }).engines.ocr.state).toBe('ready');
  });

  it('checks vision-provider OCR configuration by endpoint and model', () => {
    const missing = baseConfig();
    missing.ocrEngine.provider = 'vision';
    missing.ocrEngine.visionModel = '';
    expect(buildAiStatus(missing, { now }).engines.ocr).toMatchObject({
      state: 'disabled',
      reason: 'OCR_NOT_CONFIGURED',
    });

    const ready = baseConfig();
    ready.ocrEngine.provider = 'vision';
    ready.ocrEngine.visionEndpoint = 'http://vision.local';
    ready.ocrEngine.visionModel = 'glm-ocr';
    const status = buildAiStatus(ready, { now, includeDetails: true });
    expect(status.engines.ocr.state).toBe('ready');
    expect(status.engines.ocr.model).toBe('glm-ocr');
  });
});
