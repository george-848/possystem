import type { PayrollRunLine } from '../types/pos';

export interface GhanaPayrollBreakdown {
  basicSalaryMinor: number;
  allowancesMinor: number;
  grossPayMinor: number;
  ssnitEmployeeMinor: number;
  ssnitEmployerMinor: number;
  taxableIncomeMinor: number;
  payeTaxMinor: number;
  otherDeductionsMinor: number;
  netPayMinor: number;
}

// GRA 2024/2025/2026 Ghana Monthly PAYE Graduated Tax Brackets (in GHS minor pesewas)
// Bracket 1: First GHS 490.00 -> 0%
// Bracket 2: Next  GHS 110.00 -> 5%
// Bracket 3: Next  GHS 130.00 -> 10%
// Bracket 4: Next  GHS 3,166.67 -> 17.5%
// Bracket 5: Next  GHS 16,000.00 -> 25%
// Bracket 6: Next  GHS 30,520.00 -> 30%
// Bracket 7: Exceeding GHS 50,416.67 -> 35%
const GRA_MONTHLY_BRACKETS: Array<{ widthMinor: number | null; rate: number }> = [
  { widthMinor: 49_000, rate: 0 },
  { widthMinor: 11_000, rate: 0.05 },
  { widthMinor: 13_000, rate: 0.1 },
  { widthMinor: 316_667, rate: 0.175 },
  { widthMinor: 1_600_000, rate: 0.25 },
  { widthMinor: 3_052_000, rate: 0.3 },
  { widthMinor: null, rate: 0.35 },
];

export function calculateGhanaMonthlyPayeMinor(taxableIncomeMinor: number): number {
  if (!Number.isFinite(taxableIncomeMinor) || taxableIncomeMinor <= 0) {
    return 0;
  }
  let remaining = Math.round(taxableIncomeMinor);
  let totalTax = 0;

  for (const bracket of GRA_MONTHLY_BRACKETS) {
    if (remaining <= 0) break;
    const taxableInBand =
      bracket.widthMinor === null ? remaining : Math.min(remaining, bracket.widthMinor);
    totalTax += taxableInBand * bracket.rate;
    remaining -= taxableInBand;
  }

  return Math.round(totalTax);
}

export function calculateEmployeePayrollBreakdown(params: {
  basicSalaryMinor: number;
  allowancesMinor?: number;
  otherDeductionsMinor?: number;
}): GhanaPayrollBreakdown {
  const basicSalaryMinor = Math.max(0, Math.round(params.basicSalaryMinor || 0));
  const allowancesMinor = Math.max(0, Math.round(params.allowancesMinor || 0));
  const otherDeductionsMinor = Math.max(0, Math.round(params.otherDeductionsMinor || 0));

  const grossPayMinor = basicSalaryMinor + allowancesMinor;
  // Ghana SSNIT Tier 1 & Tier 2: 5.5% of Basic Salary (Employee), 13% of Basic Salary (Employer)
  const ssnitEmployeeMinor = Math.round(basicSalaryMinor * 0.055);
  const ssnitEmployerMinor = Math.round(basicSalaryMinor * 0.13);

  const taxableIncomeMinor = Math.max(0, grossPayMinor - ssnitEmployeeMinor);
  const payeTaxMinor = calculateGhanaMonthlyPayeMinor(taxableIncomeMinor);

  const netPayMinor = Math.max(
    0,
    grossPayMinor - ssnitEmployeeMinor - payeTaxMinor - otherDeductionsMinor
  );

  return {
    basicSalaryMinor,
    allowancesMinor,
    grossPayMinor,
    ssnitEmployeeMinor,
    ssnitEmployerMinor,
    taxableIncomeMinor,
    payeTaxMinor,
    otherDeductionsMinor,
    netPayMinor,
  };
}

export function summarizePayrollLines(lines: PayrollRunLine[]) {
  return lines.reduce(
    (acc, line) => {
      acc.employeeCount += 1;
      acc.totalGrossMinor += line.grossPayMinor;
      acc.totalSsnitEmployeeMinor += line.ssnitEmployeeMinor;
      acc.totalSsnitEmployerMinor += line.ssnitEmployerMinor;
      acc.totalPayeMinor += line.payeTaxMinor;
      acc.totalNetPayMinor += line.netPayMinor;
      return acc;
    },
    {
      employeeCount: 0,
      totalGrossMinor: 0,
      totalSsnitEmployeeMinor: 0,
      totalSsnitEmployerMinor: 0,
      totalPayeMinor: 0,
      totalNetPayMinor: 0,
    }
  );
}
