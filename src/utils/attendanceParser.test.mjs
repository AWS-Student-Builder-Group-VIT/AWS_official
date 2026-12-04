import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';

import {
  extractNamesFromRows,
  matchNamesToMembers,
  parseAttendanceFile,
  parseAttendanceText,
} from './attendanceParser.js';

test('extracts names from plain text and CSV with headers', () => {
  const txtNames = parseAttendanceText('Abhishek Kumar\nRiya Verma\n\nAbhishek Kumar\n');
  assert.deepEqual(txtNames, ['Abhishek Kumar', 'Riya Verma']);

  const csvNames = parseAttendanceText('S.No,Member Name,Domain\n1,Aesha Singh,Ops\n2,"Ankit Subedi",Lead\n');
  assert.deepEqual(csvNames, ['Aesha Singh', 'Ankit Subedi']);
});

test('parses xlsx workbook with SheetJS and matches members case-insensitively', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Sr No', 'Name', 'Domain'],
    [1, 'abhishek   kumar', 'Technical'],
    [2, 'Unknown Person', 'Design'],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Members');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const fakeFile = {
    name: 'attendance.xlsx',
    arrayBuffer: async () => buf,
  };

  const names = await parseAttendanceFile(fakeFile);
  assert.deepEqual(names, ['abhishek kumar', 'Unknown Person']);

  const members = [
    { id: 10, name: 'Abhishek Kumar', email: 'abhishek.kumar529127@gmail.com', domain: 'Technical' },
  ];
  const matched = matchNamesToMembers(names, members);
  assert.equal(matched[0].matchedMember.id, 10);
  assert.equal(matched[0].status, 'present');
  assert.equal(matched[1].matchedMember, null);

  assert.deepEqual(extractNamesFromRows([['Name'], ['  Tanisha  ']]), ['Tanisha']);
});
