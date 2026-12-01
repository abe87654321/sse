export type AiRunKind =
  | 'capture_text'
  | 'capture_image'
  | 'capture_invoice'
  | 'assistant'
  | 'verify';

export type AiRunStatus = 'success' | 'partial' | 'failed';

export interface AiRun {
  id: string;
  userId: string;
  reportId?: string;
  kind: AiRunKind;
  status: AiRunStatus;
  engine?: string;
  model?: string;
  latencyMs?: number;
  inputHash?: string;
  errorCode?: string;
  result?: unknown;
  createdAt: Date | string;
}

export interface RecordAiRunInput {
  userId: string;
  reportId?: string | null;
  kind: AiRunKind;
  status: AiRunStatus;
  engine?: string | null;
  model?: string | null;
  latencyMs?: number | null;
  inputHash?: string | null;
  errorCode?: string | null;
  result?: unknown;
}

export type AiFeedbackField = 'category' | 'amount' | 'date' | 'description';

export interface AiFeedback {
  id: string;
  runId: string;
  userId: string;
  itemIndex: number;
  field: AiFeedbackField;
  suggested?: string;
  accepted?: string;
  createdAt: Date | string;
}

export interface RecordAiFeedbackInput {
  runId: string;
  userId: string;
  itemIndex: number;
  field: AiFeedbackField;
  suggested?: string | null;
  accepted?: string | null;
}

export type CategoryAliasSource = 'seed' | 'learned' | 'admin';

export interface ExpenseCategoryAlias {
  id: string;
  categoryId: string;
  alias: string;
  source: CategoryAliasSource;
  weight: number;
  createdAt: Date | string;
}
