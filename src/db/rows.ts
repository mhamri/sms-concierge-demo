export type Row = Record<string, unknown>;

export function numberField(row: Row, column: string): number {
  const value = row[column];
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Column ${column} is not a number`);
}

export function textField(row: Row, column: string): string {
  const value = row[column];
  if (typeof value === "string") return value;
  throw new Error(`Column ${column} is not text`);
}

export function optionalTextField(row: Row, column: string): string | null {
  const value = row[column];
  return value === null || value === undefined ? null : textField(row, column);
}
