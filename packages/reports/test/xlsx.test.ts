/**
 * The .xlsx writer (Step 25): a valid zip with the parts Excel needs; text never becomes a formula; XML-breaking and
 * invalid characters are escaped or dropped; sheet names are cleaned and unique; same rows give the same bytes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeXlsx, crc32, sheetName } from '../src/xlsx.ts';
import { unzip } from './unzip.ts';

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('workbook parts, cells and escaping', () => {
  const b = writeXlsx([
    { name: 'Deposits', rows: [['id', 'amount', 'note'], ['a1', 12.5, '=HYPERLINK("http://x","click")'], ['a2', 7n, '<b>&"x"\u0000\u0007ok'], ['a3', null, '']] },
    { name: 'Deposits', rows: [] },
  ]);
  assert.equal(b.subarray(0, 4).toString('hex'), '504b0304', 'zip signature');
  const f = unzip(b);
  assert.deepEqual([...f.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
  const s1 = f.get('xl/worksheets/sheet1.xml')!;
  assert.ok(!s1.includes('<f>'), 'no formulas, ever');
  assert.ok(s1.includes('<c r="B2"><v>12.5</v></c>'));
  assert.ok(s1.includes('<c r="B3"><v>7</v></c>'));
  assert.ok(s1.includes('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;http://x&quot;,&quot;click&quot;)</t>'), 'formula text kept as plain text');
  assert.ok(s1.includes('&lt;b&gt;&amp;&quot;x&quot;ok'), 'escaped, control characters dropped');
  assert.ok(!/[\u0000-\u0008]/.test(s1));
  assert.ok(s1.includes('<c r="A1" t="inlineStr" s="1">'), 'header bold');
  assert.ok(!s1.includes('r="B4"') && !s1.includes('r="C4"'), 'empty cells left out');
  const wb = f.get('xl/workbook.xml')!;
  assert.ok(wb.includes('name="Deposits"') && wb.includes('name="Deposits 2"'), 'unique sheet names');
  assert.ok(f.get('[Content_Types].xml')!.includes('/xl/worksheets/sheet2.xml'));
  assert.deepEqual(writeXlsx([{ name: 'A', rows: [['x', 1]] }]), writeXlsx([{ name: 'A', rows: [['x', 1]] }]), 'same bytes');
});

test('limits and names', () => {
  assert.throws(() => writeXlsx([]), /1 to 20/);
  assert.throws(() => writeXlsx(Array.from({ length: 21 }, (_, i) => ({ name: `s${i}`, rows: [] }))), /1 to 20/);
  assert.throws(() => writeXlsx([{ name: 'big', rows: [Array.from({ length: 201 }, () => 'x')] }]), /columns/);
  const t = new Set<string>();
  assert.equal(sheetName("'a/b:c*?[d]'", t), 'a b c   d');
  assert.equal(sheetName('', t), 'Sheet');
  assert.equal(sheetName('x'.repeat(40), t).length, 31);
  assert.equal(sheetName('x'.repeat(40), t), `${'x'.repeat(29)} 2`);
});
