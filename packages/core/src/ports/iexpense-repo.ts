import type { ExpenseReport, CreateReportDto } from '@sse/shared';
import type { SqlExecutor } from './sql-executor';

export interface ExpenseQuery {
  dateFrom?: string;
  dateTo?: string;
  applicantId?: string;
  status?: string;
  categoryId?: string;
  amountMin?: number;
  amountMax?: number;
  keyword?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'amount';
  sortOrder?: 'asc' | 'desc';
}

export interface IExpenseRepo {
  findById(id: string): Promise<ExpenseReport | null>;
  findMany(query: ExpenseQuery): Promise<{ results: ExpenseReport[]; total: number }>;
  findManyByApprover(approverId: string, page: number, pageSize: number): Promise<{ results: ExpenseReport[]; total: number }>;
  findManyByUser(userId: string, query: ExpenseQuery): Promise<{ results: ExpenseReport[]; total: number }>;
  create(dto: CreateReportDto, userId: string, serialNo: string): Promise<ExpenseReport>;
  updateStatus(id: string, status: string, currentStep?: number, db?: SqlExecutor): Promise<void>;
  markPaid(id: string, paidBy: string, paymentRef?: string, paymentComment?: string): Promise<boolean>;
  updatePayment(
    id: string,
    input: { paymentRef?: string | null; paymentComment?: string | null; updatedBy: string }
  ): Promise<boolean>;
  revertPayment(id: string, updatedBy: string): Promise<boolean>;
  getStatistics(
    dateFrom?: string,
    dateTo?: string,
    department?: string,
    userId?: string,
    departments?: string[]
  ): Promise<any>;
  getUserSummary(userId: string, dateFrom?: string, dateTo?: string): Promise<any>;
}
