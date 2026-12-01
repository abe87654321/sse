import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { authMiddleware } from '@sse/auth';
import { PgAiRunRepo, PgCategoryAliasRepo } from '@sse/db';
import { AppError } from '../middleware/error';
import {
  createFillProvider,
  createOCREngine,
  createVisionFillProvider,
  getSmartFillEngine,
  getSmartFillVisionEngine,
  loadAiConfig,
} from '../services/ai-engines';
import { buildAiStatus } from '../services/ai-status';
import { loadTestHistory } from '../services/ai-test-history';
import { createRateLimiter } from '../middleware/rate-limit';
import { loadCaptureCatalog } from '../services/capture-catalog';
import { CaptureError, runCapture } from '../services/ai-capture';
import type { CaptureInput } from '../services/ai-capture';

const router = Router();
router.use(authMiddleware);

function asyncWrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function ocrToExpenseItems(ocr: any) {
  const items: Array<{ categoryName: string; amount: number; expenseDate: string; description: string }> = [];
  const amount = ocr.totalAmount || ocr.amount || 0;
  if (amount > 0) {
    const date = ocr.invoiceDate || new Date().toISOString().slice(0, 10);
    const desc = ocr.sellerName ? `${ocr.sellerName}` : '发票报销';
    items.push({
      categoryName: '其他',
      amount: Number(amount),
      expenseDate: date,
      description: desc,
    });
  }
  return items;
}

const uploadMemory = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const captureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 20 },
});

const captureRateLimiter = createRateLimiter({
  scope: 'ai-capture',
  limit: 20,
  windowMs: 60 * 60 * 1000,
  keyGenerator: (req) => req.user?.userId || req.ip || 'unknown',
});

function handleCaptureUploadError(
  err: any,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (err?.code === 'LIMIT_FILE_SIZE' || err?.code === 'LIMIT_FILE_COUNT') {
    next(new AppError(413, 'CAPTURE_TOO_LARGE', '文件太大或数量过多'));
    return;
  }
  next(err);
}

function looksLikeImage(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 4) return false;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer.subarray(0, 3).toString('ascii') === 'GIF') return true;
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return true;
  return false;
}

function looksLikeInvoice(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 4) return false;
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return true;
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) return true;
  return false;
}

function isImageFile(file: Express.Multer.File): boolean {
  const nameOk = /^image\//.test(file.mimetype) || /\.(png|jpe?g|webp|gif)$/i.test(file.originalname);
  return nameOk && looksLikeImage(file.buffer);
}

function isInvoiceFile(file: Express.Multer.File): boolean {
  return /\.(pdf|ofd)$/i.test(file.originalname) && looksLikeInvoice(file.buffer);
}

router.get(
  '/status',
  asyncWrap(async (req, res) => {
    const isAdmin = req.user?.role === 'admin';
    res.json(
      buildAiStatus(loadAiConfig(), {
        includeDetails: isAdmin,
        history: isAdmin ? loadTestHistory() : [],
      }),
    );
  }),
);

const FEEDBACK_FIELDS = ['category', 'amount', 'date', 'description'] as const;

router.post(
  '/runs/:id/feedback',
  asyncWrap(async (req, res) => {
    const { itemIndex, field, suggested, accepted } = req.body ?? {};
    if (
      !Number.isInteger(itemIndex) ||
      itemIndex < 0 ||
      !FEEDBACK_FIELDS.includes(field)
    ) {
      throw new AppError(400, 'INVALID_PARAMS', '反馈字段不合法');
    }

    const runRepo = new PgAiRunRepo();
    const run = await runRepo.findById(req.params.id);
    if (!run) throw new AppError(404, 'NOT_FOUND', '识别记录不存在');
    if (run.userId !== req.user!.userId) {
      throw new AppError(403, 'FORBIDDEN', '无权反馈此识别记录');
    }

    const feedback = await runRepo.recordFeedback({
      runId: run.id,
      userId: req.user!.userId,
      itemIndex,
      field,
      suggested: typeof suggested === 'string' ? suggested : null,
      accepted: typeof accepted === 'string' ? accepted : null,
    });

    if (field === 'category' && typeof suggested === 'string' && typeof accepted === 'string') {
      await new PgCategoryAliasRepo().learnAlias(accepted, suggested);
    }

    res.status(201).json(feedback);
  }),
);

router.post(
  '/capture',
  captureRateLimiter,
  captureUpload.any(),
  handleCaptureUploadError,
  asyncWrap(async (req, res) => {
    if (process.env.AI_CAPTURE_V2 !== 'true') {
      throw new AppError(503, 'AI_CAPTURE_DISABLED', 'AI 采集功能尚未启用');
    }

    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'UNAUTHORIZED', '未登录');

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 100 * 1024 * 1024) {
      throw new AppError(413, 'CAPTURE_TOO_LARGE', '文件总量过大');
    }

    const requestedMode = typeof req.body?.mode === 'string' ? req.body.mode : '';
    const mode =
      requestedMode === 'text' || requestedMode === 'image' || requestedMode === 'invoice'
        ? requestedMode
        : files.some(isImageFile)
          ? 'image'
          : files.length > 0
            ? 'invoice'
            : 'text';

    const input: CaptureInput = {
      userId,
      mode,
      text: typeof req.body?.text === 'string' ? req.body.text : undefined,
      imageBase64: typeof req.body?.image === 'string' ? req.body.image : undefined,
      imageMimeType: files[0]?.mimetype,
      invoiceFiles: [],
    };

    if (mode === 'text') {
      if (!input.text?.trim()) throw new AppError(400, 'INVALID_PARAMS', '请输入要识别的文字');
    } else if (mode === 'image') {
      const MAX_IMAGE_BASE64_LENGTH = 14 * 1024 * 1024;
      if (input.imageBase64 && input.imageBase64.length > MAX_IMAGE_BASE64_LENGTH) {
        throw new AppError(413, 'CAPTURE_TOO_LARGE', '图片太大');
      }
      const imageFile = files.find(isImageFile);
      if (files.some((file) => !isImageFile(file))) {
        throw new AppError(400, 'INVALID_PARAMS', '截图识别仅支持图片文件');
      }
      if (!imageFile && !input.imageBase64) {
        throw new AppError(400, 'INVALID_PARAMS', '请上传或粘贴图片');
      }
      if (imageFile) {
        input.imageBase64 = imageFile.buffer.toString('base64');
        input.imageMimeType = imageFile.mimetype;
      }
    } else {
      const invoiceFiles = files.filter(isInvoiceFile);
      if (invoiceFiles.length === 0) {
        throw new AppError(400, 'INVALID_PARAMS', '请上传 PDF 或 OFD 发票');
      }
      if (invoiceFiles.length !== files.length) {
        throw new AppError(400, 'INVALID_PARAMS', '仅支持 PDF 或 OFD 发票');
      }
      input.invoiceFiles = invoiceFiles.map((file) => ({
        buffer: file.buffer,
        fileName: file.originalname,
      }));
    }

    const config = loadAiConfig();
    const fillProvider = createFillProvider(config);
    const visionProvider = createVisionFillProvider(config);
    const ocrEngine = createOCREngine(config);

    const engines = {
      fill: fillProvider
        ? {
            model: config.fillEngine.model,
            analyzeText: (text: string, prompt: string) => fillProvider.analyzeText(text, prompt),
          }
        : undefined,
      vision: visionProvider
        ? {
            model: config.visionEngine.model,
            analyzeImage: (base64: string, prompt: string, mimeType: string) =>
              visionProvider.analyzeImage(base64, prompt, mimeType),
          }
        : undefined,
      invoice: ocrEngine
        ? {
            engine: config.ocrEngine.provider,
            parseInvoice: (buffer: Buffer, fileName: string) =>
              ocrEngine.parseInvoice(buffer, fileName),
          }
        : undefined,
    };

    const runRepo = new PgAiRunRepo();
    try {
      const result = await runCapture(input, {
        catalog: await loadCaptureCatalog(),
        engines,
        recordRun: (runInput) => runRepo.record(runInput),
        companyTaxId: process.env.COMPANY_TAX_ID,
      });
      res.json(result);
    } catch (error) {
      if (error instanceof CaptureError) {
        throw new AppError(error.status, error.code, error.message);
      }
      throw error;
    }
  }),
);

router.post(
  '/parse',
  asyncWrap(async (req, res) => {
    const { image, text } = req.body;

    if (!image && !text) {
      throw new AppError(400, 'INVALID_PARAMS', '请提供 image(base64) 或 text 参数');
    }

    let items;
    if (image) {
      const engine = getSmartFillVisionEngine();
      if (!engine) {
        throw new AppError(
          503,
          'VISION_AI_DISABLED',
          '截图识别视觉模型未启用，请在系统管理中配置',
        );
      }
      const base64 = image.replace(/^data:image\/\w+;base64,/, '');
      items = await engine.parseFromImage(base64);
    } else {
      const engine = getSmartFillEngine();
      if (!engine) {
        throw new AppError(503, 'AI_DISABLED', '智能填单引擎未启用');
      }
      items = await engine.parseFromText(text);
    }

    res.json({ items });
  })
);

router.post(
  '/parse-invoice',
  uploadMemory.single('file'),
  asyncWrap(async (req, res) => {
    const file = req.file;
    if (!file) {
      throw new AppError(400, 'INVALID_PARAMS', '请上传发票文件');
    }

    const ext = file.originalname.split('.').pop()?.toLowerCase();
    if (ext !== 'pdf' && ext !== 'ofd') {
      throw new AppError(400, 'INVALID_PARAMS', '仅支持 PDF 和 OFD 格式的文件');
    }

    const engine = createOCREngine();
    if (!engine) {
      throw new AppError(503, 'OCR_DISABLED', '发票 OCR 引擎未启用');
    }

    const ocrResult = await engine.parseInvoice(file.buffer, file.originalname);
    const items = ocrToExpenseItems(ocrResult);

    res.json({ items });
  })
);

function cleanPolishedText(raw: string): string {
  let text = String(raw || '').trim();
  // Some models wrap the answer in a fenced block despite the instruction.
  const fenced = text.match(/^```[a-z]*\s*\n([\s\S]*?)\n```$/i);
  if (fenced) text = fenced[1].trim();
  // Drop a leading label such as "润色后：" that some models add.
  text = text.replace(/^(润色后|修改后|优化后)\s*[:：]\s*/u, '');
  return text.trim();
}

router.post(
  '/polish',
  asyncWrap(async (req, res) => {
    const { body, instruction, previous } = req.body;
    const source = typeof body === 'string' ? body.trim() : '';
    if (!source) throw new AppError(400, 'INVALID_PARAMS', '请提供原文 body');
    if (source.length > 20000) {
      throw new AppError(400, 'INVALID_PARAMS', '正文过长，请分段后再润色');
    }

    const config = loadAiConfig();
    if (!config.fillEngine.enabled) {
      throw new AppError(503, 'AI_DISABLED', '系统管理中的智能填单引擎未启用');
    }
    if (!config.fillEngine.endpoint || !config.fillEngine.model) {
      throw new AppError(503, 'AI_NOT_CONFIGURED', '请先在系统管理中配置 AI 模型');
    }

    const provider = createFillProvider(config);
    if (!provider) {
      throw new AppError(503, 'AI_DISABLED', '系统管理中的智能填单引擎未启用');
    }

    const requirement = typeof instruction === 'string' ? instruction.trim() : '';
    const previousDraft = typeof previous === 'string' ? previous.trim() : '';
    const prompt = [
      '你是企业通知编辑助手。请润色用户提供的通知正文。',
      '要求：保持原意不变，不要添加原文没有的信息；语气专业、简洁、友好。',
      requirement ? `用户额外要求：${requirement}` : '',
      previousDraft ? `上一版润色结果（请在此基础上按要求调整）：\n${previousDraft}` : '',
      '只返回润色后的正文，不要添加任何额外说明，不要使用 Markdown 代码块。',
    ].filter(Boolean).join('\n');

    const startedAt = Date.now();
    try {
      const result = cleanPolishedText(await provider.analyzeText(source, prompt));
      if (!result) {
        throw new AppError(502, 'AI_EMPTY_RESPONSE', '模型未返回润色结果，请调整模型或稍后重试');
      }
      res.json({
        polished_body: result,
        model: config.fillEngine.model,
        elapsed_ms: Date.now() - startedAt,
      });
    } catch (error: any) {
      if (error instanceof AppError) throw error;
      const detail = error?.message ? `：${error.message}` : '';
      throw new AppError(502, 'AI_FAILED', `模型调用失败${detail}`);
    }
  })
);

export { router as aiRoutes };
