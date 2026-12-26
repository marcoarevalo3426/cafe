export type Records = Record<string, any[]>;
export function aws(
  args: string[],
  options?: { region?: string; profile?: string },
): any;
export function decodeSnapshot(items: any[]): Records;
export const excludedRestoreKinds: string[];
export function prepareAccountRestore(source: Records): Records;
export function restoreTransaction(
  table: string,
  rows: Records,
): { TransactItems: any[]; ClientRequestToken: string };
export function pausedTemplate(template: any): any;
export function runtimeTableName(template: any, stack: string): string;
export function scanTable(
  call: (args: string[]) => any,
  table: string,
): Promise<any[]>;
export function consistentSnapshot(
  call: (args: string[]) => any,
  table: string,
): Promise<{ revision: string; Items: any[] }>;
export function assetRestoreTransactions(
  table: string,
  items: any[],
  rows: Record<string, any[]>,
): { TransactItems: any[]; ClientRequestToken: string }[];
