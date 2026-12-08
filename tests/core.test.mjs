import { test } from 'node:test';
import assert from 'node:assert/strict';
import './setup-fonts.mjs';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import * as ops from '../src/core/pdf-ops.js';
import { parseRanges, chunkPages, formatPageLabel, anchorPosition } from '../src/core/utils.js';

async function sample(pages = 3, label = 'Page') {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([595, 842]).drawText(`${label} ${i + 1}`, { x: 50, y: 780, size: 24, font: f });
  return d.save();
}
const count = async (b) => (await PDFDocument.load(b)).getPageCount();

test('parseRanges handles lists, open ends and reverse ranges', () => {
  assert.deepEqual(parseRanges('1-3, 5', 6), [[0, 1, 2], [4]]);
  assert.deepEqual(parseRanges('4-end', 5), [[3, 4]]);
  assert.deepEqual(parseRanges('3-1', 3), [[2, 1, 0]]);
  assert.throws(() => parseRanges('9', 3));
  assert.throws(() => parseRanges('abc', 3));
});

test('chunkPages and labels', () => {
  assert.deepEqual(chunkPages(5, 2), [[0, 1], [2, 3], [4]]);
  assert.equal(formatPageLabel('Page {n} of {total}', 2, 9), 'Page 2 of 9');
  assert.deepEqual(anchorPosition('bottom-right', 600, 800, 100, 10, 20), { x: 480, y: 20 });
});

test('merge, split, extract, organize, rotate', async () => {
  const a = await sample(2); const b = await sample(3);
  const merged = await ops.mergePdfs([a, b]);
  assert.equal(await count(merged), 5);
  const parts = await ops.splitPdf(merged, [[0, 1], [2, 3, 4]]);
  assert.equal(parts.length, 2);
  assert.equal(await count(parts[1]), 3);
  assert.equal(await count(await ops.extractPages(merged, [4, 0])), 2);
  const org = await ops.organizePdf(merged, [{ source: 4, rotate: 90 }, { blank: true }, { source: 0, rotate: 0 }]);
  const od = await PDFDocument.load(org);
  assert.equal(od.getPageCount(), 3);
  assert.equal(od.getPage(0).getRotation().angle, 90);
  const rot = await PDFDocument.load(await ops.rotatePdf(a, 270));
  assert.equal(rot.getPage(1).getRotation().angle, 270);
});

test('watermark, page numbers, metadata', async () => {
  const a = await sample(2);
  assert.equal(await count(await ops.addWatermark(a, { text: 'DRAFT', tile: true })), 2);
  assert.equal(await count(await ops.addPageNumbers(a, { template: 'Page {n} of {total}' })), 2);
  const m = await ops.setMetadata(a, { title: 'Quarterly report', author: 'Codexus', keywords: 'a, b' });
  const meta = await ops.getMetadata(m);
  assert.equal(meta.title, 'Quarterly report');
  assert.equal(meta.author, 'Codexus');
  assert.equal(meta.pages, 2);
});

test('protect and unlock round trip', async () => {
  const a = await sample(1);
  const locked = await ops.protectPdf(a, { userPassword: 'secret' });
  await assert.rejects(() => ops.pageCount(locked), /password/i);
  const unlocked = await ops.unlockPdf(locked, 'secret');
  assert.equal(await count(unlocked), 1);
  await assert.rejects(() => ops.unlockPdf(locked, 'wrong'));
});

test('forms: read, fill and flatten', async () => {
  const d = await PDFDocument.create();
  const p = d.addPage();
  const form = d.getForm();
  form.createTextField('full_name').addToPage(p, { x: 50, y: 700 });
  form.createCheckBox('agree').addToPage(p, { x: 50, y: 650 });
  const bytes = await d.save();
  const fields = await ops.getFormFields(bytes);
  assert.deepEqual(fields.map((f) => f.name).sort(), ['agree', 'full_name']);
  const filled = await ops.fillForm(bytes, { full_name: 'Ada Lovelace', agree: true });
  const f2 = await ops.getFormFields(filled);
  assert.equal(f2.find((f) => f.name === 'full_name').value, 'Ada Lovelace');
  assert.equal(f2.find((f) => f.name === 'agree').value, true);
  const flat = await ops.fillForm(bytes, { full_name: 'X' }, { flatten: true });
  assert.equal((await ops.getFormFields(flat)).length, 0);
});

test('annotations are drawn', async () => {
  const a = await sample(1);
  const out = await ops.applyAnnotations(a, [
    { type: 'text', pageIndex: 0, x: 100, y: 500, size: 14, text: 'Approved', color: '#d32f4f' },
    { type: 'highlight', pageIndex: 0, x: 40, y: 770, width: 200, height: 30, color: '#ffd43b' },
    { type: 'rect', pageIndex: 0, x: 40, y: 400, width: 100, height: 50, color: '#2f6fe0' },
    { type: 'ink', pageIndex: 0, points: [{ x: 10, y: 10 }, { x: 60, y: 40 }, { x: 90, y: 20 }], color: '#111111' },
  ]);
  assert.ok(out.length > a.length);
});

test('optimize keeps pages', async () => {
  const a = await sample(4);
  assert.equal(await count(await ops.optimizePdf(a)), 4);
});
