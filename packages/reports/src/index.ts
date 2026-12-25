// @helogen/reports — read-only business reports for the Admin CMS (platform brief Phase 5). Server-side only.
export { cleanRange, previousRange, validDay, MAX_DAYS, type DayRange } from './range.ts';
export { kpis, change, share, type Kpis, type Counts, type MoneyLine } from './kpis.ts';
export { incomeRisk, type IncomeRisk, type IncomeLine, type DayLine, type RiskSymbol } from './income-risk.ts';
export { writeXlsx, zip, crc32, sheetName, XLSX_TYPE, type Sheet, type Cell } from './xlsx.ts';
export { cleanMoneyFilter, moneyReport, moneyTable, moneyCsv, moneyXlsx, amountText, MONEY_PAGE_ROWS, MONEY_EXPORT_ROWS, DEPOSIT_STATUSES, WITHDRAWAL_STATUSES, type MoneyFilter, type MoneyRow, type MoneyReport } from './money-report.ts';
export { barChart, fillDays, niceStep, shortNumber, type BarChart, type ChartPoint, type Bar } from './charts.ts';
export { cleanRegulatory, buildTable, renderTable, generateRegulatory, listRegulatory, regulatoryFile, REGULATORY_KINDS, REGULATORY_NAMES, DEFAULT_LARGE_THRESHOLD, type RegulatoryInput, type RegulatoryKind, type RegulatoryListItem, type Reconcile } from './regulatory.ts';
