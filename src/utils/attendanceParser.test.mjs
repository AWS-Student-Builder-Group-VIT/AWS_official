import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';

import {
  extractEntriesFromRows,
  extractNamesFromRows,
  matchNamesToMembers,
  parseAttendanceEntries,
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

test('extracts reg no, email, and name entries from xlsx and rows', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Reg No', 'Email Address', 'Name', 'Domain'],
    ['23bce1001', 'new.member@gmail.com', 'New Member', 'Technical'],
    ['23bce1002', 'second@gmail.com', 'Second Member', ''],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Roster');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const entries = await parseAttendanceEntries({
    name: 'roster.xlsx',
    arrayBuffer: async () => buf,
  });

  assert.deepEqual(entries, [
    { name: 'New Member', email: 'new.member@gmail.com', regNo: '23BCE1001', domain: 'Technical' },
    { name: 'Second Member', email: 'second@gmail.com', regNo: '23BCE1002', domain: '' },
  ]);

  const headerless = extractEntriesFromRows([
    ['23BCE9999', 'auto@gmail.com', 'Auto Person'],
  ]);
  assert.deepEqual(headerless, [
    { name: 'Auto Person', email: 'auto@gmail.com', regNo: '23BCE9999', domain: '' },
  ]);
});
