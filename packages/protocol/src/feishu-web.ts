export interface FeishuWebTask {
  title: string;
  status: 'open' | 'completed' | 'unknown';
  due?: string;
  assignee?: string;
  description?: string;
  url?: string;
}

export interface FeishuWebTasks {
  tasks: FeishuWebTask[];
  warnings: string[];
}

export interface FeishuWebGrid {
  id: string;
  title: string;
  kind: 'bitable';
  fields: Array<{ key: string; label: string; type: 'readonly' }>;
  rows: Array<{ id: string; values: Record<string, string> }>;
  warnings: string[];
}

// Parse only plain text from a user-initiated paste or the authorized web grid.
// Keep cell values verbatim. Column position disambiguates blank or repeated labels.
export function parseFeishuGrid(text: string, title: string, headers?: string[]): FeishuWebGrid {
  if (text.length > 2_000_000 || headers && headers.length > 300) throw new Error('飞书表格过大，请缩小视图范围后重试。');
  if (!text.trim()) throw new Error('飞书表格没有可读取的内容。');
  const records: string[][] = [];
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let width = headers?.length ?? 0;
  for (let i = 0; i <= input.length; i++) {
    const c = i === input.length ? '\n' : input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"' && (i + 1 === input.length || /[\n\t]/.test(input[i + 1]))) quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === '\t' || c === '\n') {
      row.push(cell);
      cell = '';
      width = Math.max(width, row.length);
      if (width > 300 || records.length > 10_000 || width * (records.length + 1) > 150_000) {
        throw new Error('飞书表格行列过多，请缩小视图范围后重试。');
      }
      if (c === '\n') {
        records.push(row);
        row = [];
      }
    } else cell += c;
  }
  if (quoted) throw new Error('飞书表格中的多行单元格不完整，请重新复制。');
  const labels = headers ?? records.shift() ?? [];
  const fields = Array.from({ length: width }, (_, index) => ({
    key: 'c' + index, label: labels[index]?.trim() || '列 ' + (index + 1), type: 'readonly' as const,
  }));
  return {
    kind: 'bitable', id: 'web-grid', title, fields,
    rows: records.map((values, index) => ({
      id: 'r' + index, values: Object.fromEntries(fields.map(({ key }, i) => [key, values[i] ?? ''])),
    })),
    warnings: labels.length < width ? ['部分列没有表头，已按列号显示。'] : [],
  };
}
