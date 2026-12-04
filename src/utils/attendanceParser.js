import * as XLSX from 'xlsx';

export function normalizeNameKey(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const NAME_HEADER_PATTERN = /^(full\s*name|member\s*name|student\s*name|participant\s*name|name|names)$/i;
const INDEX_HEADER_PATTERN = /^(s\.?\s*no\.?|sr\.?\s*no\.?|sl\.?\s*no\.?|#|id|no\.?)$/i;

function splitCsvLine(line, delimiter = ',') {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function extractNamesFromRows(rawRows) {
  const rows = (rawRows || [])
    .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : [String(row ?? '').trim()]))
    .filter((row) => row.some((cell) => cell.length > 0));

  if (rows.length === 0) return [];

  const firstRow = rows[0];
  let targetCol = -1;
  let startIndex = 0;

  for (let col = 0; col < firstRow.length; col += 1) {
    if (NAME_HEADER_PATTERN.test(firstRow[col])) {
      targetCol = col;
      startIndex = 1;
      break;
    }
  }

  if (targetCol === -1) {
    // No explicit "Name" header found: pick the first column that isn't an index column
    if (firstRow.length > 1 && INDEX_HEADER_PATTERN.test(firstRow[0])) {
      targetCol = 1;
      startIndex = 1;
    } else if (firstRow.length > 1 && /^\d+$/.test(firstRow[0])) {
      targetCol = 1;
    } else {
      targetCol = 0;
    }
  }

  const seen = new Set();
  const names = [];

  for (let i = startIndex; i < rows.length; i += 1) {
    const rawCell = String(rows[i][targetCol] ?? '').trim().replace(/\s+/g, ' ');
    if (!rawCell) continue;
    if (i === 0 && NAME_HEADER_PATTERN.test(rawCell)) continue;

    const key = rawCell.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(rawCell);
  }

  return names;
}

export function parseAttendanceText(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const usesTabs = lines.some((line) => line.includes('\t'));
  const usesCommas = !usesTabs && lines.some((line) => line.includes(','));

  const rows = lines.map((line) => {
    if (usesTabs) return splitCsvLine(line, '\t');
    if (usesCommas) return splitCsvLine(line, ',');
    return [line];
  });

  return extractNamesFromRows(rows);
}

export async function parseAttendanceFile(file) {
  if (!file) return [];
  const fileName = String(file.name || '').toLowerCase();

  if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    return extractNamesFromRows(rows);
  }

  const text = await file.text();
  return parseAttendanceText(text);
}

export function matchNamesToMembers(names, members) {
  const byName = new Map();
  const byEmail = new Map();

  for (const member of members || []) {
    const nameKey = normalizeNameKey(member.name);
    if (nameKey) {
      const list = byName.get(nameKey) || [];
      list.push(member);
      byName.set(nameKey, list);
    }
    const emailKey = normalizeNameKey(member.email);
    if (emailKey) {
      byEmail.set(emailKey, member);
    }
  }

  return (names || []).map((uploadedName, index) => {
    const key = normalizeNameKey(uploadedName);
    let matchedMember = null;

    if (byEmail.has(key)) {
      matchedMember = byEmail.get(key);
    } else if (byName.has(key) && byName.get(key).length === 1) {
      matchedMember = byName.get(key)[0];
    } else {
      const emailInside = uploadedName.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (emailInside) {
        matchedMember = byEmail.get(emailInside[0].toLowerCase()) || null;
      }
    }

    return {
      rowKey: `${index}-${key}`,
      uploadedName,
      matchedMember,
      status: 'present',
      nightSlipMissed: false,
    };
  });
}
