import { getDateKey, timestampToDate } from './money';
import type { CashSession, Expense } from '../types/pos';

export interface ShiftExpenseSummary {
  shiftExpenses: Expense[];
  cashDrawerExpensesMinor: number;
  totalShiftExpensesMinor: number;
}

/**
 * Matches non-rejected expenses belonging to a cash register shift:
 * 1) explicitly linked via `cashSessionId === session.sessionId`, or
 * 2) unlinked branch expenses recorded during the shift's [openedAt, closedAt] window.
 */
export function getShiftExpenseSummary(
  session: CashSession | null | undefined,
  expenses: Expense[]
): ShiftExpenseSummary {
  if (!session) {
    return {
      shiftExpenses: [],
      cashDrawerExpensesMinor: 0,
      totalShiftExpensesMinor: 0,
    };
  }

  const openedDate = timestampToDate(session.openedAt);
  const openedMs = openedDate.getTime();
  const closedMs = session.closedAt ? timestampToDate(session.closedAt).getTime() : Date.now();
  const windowEnd = closedMs > 0 ? closedMs + 5000 : Date.now() + 5000;
  const openedDateKey = openedMs > 0 ? getDateKey(openedDate) : '';

  const shiftExpenses = expenses.filter((e) => {
    if (e.branchId !== session.branchId || e.approvalStatus === 'rejected') return false;
    if (e.cashSessionId) return e.cashSessionId === session.sessionId;
    const expMs = timestampToDate(e.createdAt).getTime();
    if (openedMs > 0 && expMs > 0) {
      return expMs >= openedMs && expMs <= windowEnd;
    }
    return Boolean(openedDateKey && e.expenseDate === openedDateKey);
  });

  const cashDrawerExpensesMinor = shiftExpenses
    .filter((e) => e.paymentSource === 'cash_drawer' && e.cashDeducted)
    .reduce((sum, e) => sum + (e.amountMinor || 0), 0);

  const totalShiftExpensesMinor = shiftExpenses.reduce(
    (sum, e) => sum + (e.amountMinor || 0),
    0
  );

  return {
    shiftExpenses,
    cashDrawerExpensesMinor,
    totalShiftExpensesMinor,
  };
}
