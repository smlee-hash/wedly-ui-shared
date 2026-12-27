/** Private data helpers bundled with the Data Grid registry item. */
export type GridCell = { rowId: string; columnKey: string };
export type GridEdit<T> = { rowId: string; key: keyof T; before: T[keyof T]; after: T[keyof T] };

export function columnLetter(index: number): string {
  let result = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    result = String.fromCharCode(65 + ((n - 1) % 26)) + result;
  }
  return result;
}

export function parseGridValue(value: string | null | undefined, column: { type?: "text" | "number" | "select"; options?: readonly string[]; min?: number; max?: number }): string | number {
  const safeValue = value === null || value === undefined ? "" : String(value);
  if (column.type === "number") {
    const number = Number(safeValue.trim());
    if (!safeValue.trim() || !Number.isFinite(number)) throw new Error("올바른 숫자를 입력해 주세요.");
    if (column.min !== undefined && number < column.min) throw new Error(`최솟값은 ${column.min}입니다.`);
    if (column.max !== undefined && number > column.max) throw new Error(`최댓값은 ${column.max}입니다.`);
    return number;
  }
  if (column.type === "select" && !column.options?.includes(safeValue)) throw new Error("허용된 선택지 중에서 골라 주세요.");
  return safeValue;
}

export function applyGridEdits<T>(data: readonly T[], getRowId: (row: T) => string, edits: readonly GridEdit<T>[], undo = false): T[] {
  const byRow = new Map<string, GridEdit<T>[]>();
  for (const edit of edits) {
    const row = byRow.get(edit.rowId) ?? [];
    row.push(edit);
    byRow.set(edit.rowId, row);
  }
  return data.map((row) => {
    const changes = byRow.get(getRowId(row));
    if (!changes) return row;
    const next = { ...row };
    for (const change of changes) next[change.key] = undo ? change.before : change.after;
    return next;
  });
}

/** Round-trips quotes, tabs, and newlines copied from a spreadsheet. */
export function parseGridClipboard(text: string | null | undefined, stripSpreadsheetFormulaQuote = false): string[][] {
  const safeText = text === null || text === undefined ? "" : String(text);
  const rows: string[][] = [[]];
  let field = "", quoted = false;
  const source = safeText.replace(/\r\n?/g, "\n");
  const pushField = (raw: string) => {
    const clean = stripSpreadsheetFormulaQuote && /^'[\s]*[=+@-]/.test(raw) ? raw.slice(1) : raw;
    rows[rows.length - 1].push(clean);
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && (quoted || field === "")) {
      if (quoted && source[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (char === "\t" || char === "\n")) {
      pushField(field);
      field = "";
      if (char === "\n") rows.push([]);
    } else field += char;
  }
  pushField(field);
  if (source.endsWith("\n") && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") rows.pop();
  return rows;
}

export function serializeGridRows(
  rows: readonly (readonly unknown[])[],
  separator = ",",
  escapeSpreadsheetFormulas = separator === ",",
): string {
  return rows.map((row) => row.map((value) => {
    let text = String(value ?? "");
    // CSV 내보내기 시 엑셀 수식 실행을 방지하고, 내부 TSV 복사-붙여넣기는 원문을 그대로 보존한다.
    if (escapeSpreadsheetFormulas && typeof value === "string" && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
    return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(separator)).join("\r\n");
}
