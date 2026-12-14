export function exportLocalMySQL(
  env: Record<string, string | undefined>,
): Promise<{
  sql: string;
  database: string;
  tables: Record<string, { schema: string; columns: string[]; rows: any[] }>;
}>;
