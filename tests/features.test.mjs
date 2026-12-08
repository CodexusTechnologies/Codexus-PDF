import './setup-fonts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import * as ops from '../src/core/pdf-ops.js';
import { signWithCertificate, createDigitalId, readCertificate } from '../src/core/digital-sign.js';

const dir = mkdtempSync(join(tmpdir(), 'codexus-'));
const has = (cmd) => { try { execFileSync('which', [cmd]); return true; } catch { return false; } };
const text = (bytes) => { const f = join(dir, `t${Math.random()}.pdf`); writeFileSync(f, bytes); return execFileSync('pdftotext', ['-layout', f, '-']).toString(); };

async function sample(pages = 3, { rotate = 0, outline = false, field = false } = {}) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = d.addPage([595, 842]);
    p.drawText(`Body page ${i + 1}`, { x: 50, y: 700, size: 20, font: f });
    if (rotate) p.setRotation(degrees(rotate));
  }
  if (field) d.getForm().createTextField('client').addToPage(d.getPage(0), { x: 50, y: 600, width: 200, height: 20 });
  let bytes = await d.save();
  if (outline) bytes = await ops.setBookmarks(bytes, Array.from({ length: pages }, (_, i) => ({ title: `Chapter ${i + 1}`, pageIndex: i, children: i === 0 ? [{ title: 'Intro', pageIndex: 0, children: [] }] : [] })));
  return bytes;
}

test('bookmarks round trip with nesting', async () => {
  const b = await sample(3, { outline: true });
  const tree = await ops.getBookmarks(b);
  assert.equal(tree.length, 3);
  assert.equal(tree[0].children[0].title, 'Intro');
  assert.equal(tree[2].pageIndex, 2);
});

test('merge keeps bookmarks, adds file bookmarks and keeps fields without name clashes', async () => {
  const a = await sample(2, { outline: true, field: true });
  const m = await ops.mergePdfs([a, a], { names: ['First.pdf', 'Second.pdf'] });
  const tree = await ops.getBookmarks(m);
  assert.deepEqual(tree.map((t) => t.title), ['First', 'Second']);
  assert.equal(tree[1].pageIndex, 2);
  assert.equal(tree[1].children[1].pageIndex, 3);
  const fields = (await ops.getFormFields(m)).map((f) => f.name).sort();
  assert.deepEqual(fields, ['client', 'client_2']);
});

test('split and organize keep bookmarks that point at kept pages', async () => {
  const a = await sample(4, { outline: true });
  const [part] = await ops.splitPdf(a, [[2, 3]]);
  assert.deepEqual((await ops.getBookmarks(part)).map((t) => [t.title, t.pageIndex]), [['Chapter 3', 0], ['Chapter 4', 1]]);
  const org = await ops.organizePdf(a, [{ source: 3 }, { source: 0 }, { blank: true }, { insert: await sample(1), page: 0 }]);
  const od = await PDFDocument.load(org);
  assert.equal(od.getPageCount(), 4);
  assert.deepEqual((await ops.getBookmarks(org)).map((t) => [t.title, t.pageIndex]), [['Chapter 1', 1], ['Chapter 4', 0]]);
});

test('header, footer and Bates numbers', { skip: !has('pdftotext') }, async () => {
  const a = await sample(3);
  const out = await ops.addHeaderFooter(a, { header: { left: '{file}' }, footer: { center: 'Page {n} of {total}', right: '{bates}' }, fileName: 'Contract.pdf', bates: { prefix: 'CDX', start: 7, digits: 5 } });
  const t = text(out);
  assert.match(t, /Contract/);
  assert.match(t, /Page 3 of 3/);
  assert.match(t, /CDX00007/);
  assert.match(t, /CDX00009/);
});

/** Bounding box of dark pixels on a rendered page, as fractions of the page. */
function inkBox(bytes) {
  const f = join(dir, `ink${Math.random()}.pdf`); writeFileSync(f, bytes);
  const pgm = execFileSync('pdftoppm', ['-r', '40', '-gray', '-cropbox', f]);
  const header = pgm.toString('latin1', 0, 40).split(/\s+/);
  const [w, h] = [Number(header[1]), Number(header[2])];
  const start = pgm.length - w * h;
  let x0 = w; let y0 = h; let x1 = -1; let y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (pgm[start + y * w + x] < 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  return { x0: x0 / w, x1: (x1 + 1) / w, y0: y0 / h, y1: (y1 + 1) / h, w, h };
}

test('page numbers stay upright, centred and at the bottom on rotated and cropped pages', { skip: !has('pdftoppm') }, async () => {
  for (const rot of [0, 90, 180, 270]) {
    const d = await PDFDocument.create();
    const p = d.addPage([595, 842]);
    p.setRotation(degrees(rot));
    p.setCropBox(40, 60, 500, 700);
    const out = await ops.addPageNumbers(await d.save(), { template: 'Page {n} of {total}', position: 'bottom-center', fontSize: 14 });
    const b = inkBox(out);
    assert.ok(b.x1 > 0, `number drawn at rotation ${rot}`);
    assert.ok((b.x1 - b.x0) * b.w > (b.y1 - b.y0) * b.h * 3, `horizontal text at rotation ${rot}`);
    assert.ok(b.y0 > 0.85, `near the bottom at rotation ${rot}: ${b.y0}`);
    assert.ok(Math.abs((b.x0 + b.x1) / 2 - 0.5) < 0.03, `centred at rotation ${rot}`);
  }
});

test('watermarks shrink to fit and stay centred', { skip: !has('pdftoppm') }, async () => {
  const d = await PDFDocument.create(); d.addPage([595, 842]);
  const out = await ops.addWatermark(await d.save(), { text: 'A VERY LONG CONFIDENTIAL WATERMARK TEXT', rotation: 0, opacity: 1, fontSize: 80 });
  const b = inkBox(out);
  assert.ok(b.x0 > 0.02 && b.x1 < 0.98, 'fits inside the page');
  assert.ok(Math.abs((b.x0 + b.x1) / 2 - 0.5) < 0.03 && Math.abs((b.y0 + b.y1) / 2 - 0.5) < 0.03, 'centred');
});

test('Unicode text for Sinhala, Tamil and Cyrillic', { skip: !has('pdftotext') }, async () => {
  const out = await ops.addWatermark(await sample(1), { text: 'Café ශ්‍රී ලංකා தமிழ் Привет', rotation: 0, opacity: 1 });
  const t = text(out);
  assert.match(t, /Café/);
  assert.match(t, /Привет/);
  assert.match(t, /ලංකා/);
});

test('crop sets a visible box that matches the margins', async () => {
  const out = await ops.cropPdf(await sample(1), { top: 72, right: 36, bottom: 72, left: 36 });
  const p = (await PDFDocument.load(out)).getPage(0);
  const c = p.getCropBox();
  assert.deepEqual([Math.round(c.x), Math.round(c.y), Math.round(c.width), Math.round(c.height)], [36, 72, 523, 698]);
});

test('form builder creates working fields, Unicode answers fill, flatten removes fields', async () => {
  const withFields = await ops.addFormFields(await sample(1), [
    { type: 'text', name: 'name', pageIndex: 0, x: 50, y: 500, width: 200, height: 22 },
    { type: 'checkbox', name: 'agree', pageIndex: 0, x: 50, y: 460, width: 14, height: 14 },
    { type: 'dropdown', name: 'plan', pageIndex: 0, x: 50, y: 420, width: 150, height: 22, options: ['Basic', 'Pro'] },
  ]);
  const fields = await ops.getFormFields(withFields);
  assert.deepEqual(fields.map((f) => f.type).sort(), ['CheckBox', 'Dropdown', 'TextField']);
  const filled = await ops.fillForm(withFields, { name: 'අමර පෙරේරා', agree: true, plan: 'Pro' });
  const after = await ops.getFormFields(filled);
  assert.equal(after.find((f) => f.name === 'name').value, 'අමර පෙරේරා');
  assert.equal((await ops.getFormFields(await ops.flattenPdf(filled))).length, 0);
});

test('protect uses AES 256 and a separate owner password; unlock keeps structure', { skip: !has('qpdf') }, async () => {
  const a = await sample(2, { outline: true, field: true });
  const locked = await ops.protectPdf(a, { userPassword: 'open123', allowPrinting: false });
  const f = join(dir, 'locked.pdf'); writeFileSync(f, locked);
  const info = execFileSync('qpdf', ['--show-encryption', '--password=open123', f]).toString();
  assert.match(info, /R = 6/);
  assert.doesNotMatch(info, /Supplied password is owner password/);
  const open = await ops.unlockPdf(locked, 'open123');
  assert.equal((await ops.getBookmarks(open)).length, 2);
  assert.equal((await ops.getFormFields(open)).length, 1);
});

test('restricted files need owner confirmation', { skip: !has('qpdf') }, async () => {
  const src = join(dir, 'plain.pdf'); const dst = join(dir, 'restricted.pdf');
  writeFileSync(src, await sample(1));
  execFileSync('qpdf', ['--encrypt', '', 'owner', '256', '--modify=none', '--', src, dst]);
  const { readFileSync } = await import('node:fs');
  const r = new Uint8Array(readFileSync(dst));
  assert.equal(await ops.protectionOf(r), 'restricted');
  await assert.rejects(() => ops.addWatermark(r, {}), /restricted/);
  await assert.rejects(() => ops.unlockPdf(r, ''), /Confirm/);
  assert.equal(await ops.protectionOf(await ops.unlockPdf(r, '', { confirmOwner: true })), 'none');
});

test('remove hidden data clears metadata and scripts', async () => {
  const d = await PDFDocument.load(await sample(1));
  d.setAuthor('Secret Person'); d.setTitle('Internal');
  d.addJavaScript('hello', 'app.alert(1)');
  const clean = await ops.sanitizePdf(await d.save());
  const meta = await ops.getMetadata(clean);
  assert.equal(meta.author, '');
  assert.equal(meta.title, '');
  assert.ok(!Buffer.from(clean).toString('latin1').includes('app.alert'));
});

test('searchable text layer is extractable but invisible', { skip: !has('pdftotext') }, async () => {
  const out = await ops.addTextLayer(await sample(1), [{ pageIndex: 0, text: 'Invoice', x: 100, y: 400, width: 80, height: 14 }, { pageIndex: 0, text: '48213', x: 190, y: 400, width: 50, height: 14 }]);
  assert.match(text(out), /Invoice\s+48213/);
});

test('digital signatures validate and detect tampering', { skip: !has('pdfsig') }, async () => {
  const p12 = await createDigitalId({ name: 'Test Signer', organization: 'Codexus', password: 'secret1' });
  assert.equal(readCertificate(p12, 'secret1').name, 'Test Signer');
  assert.throws(() => readCertificate(p12, 'nope'), /password/);
  const { bytes } = await signWithCertificate(await sample(1), p12, { passphrase: 'secret1', reason: 'Approval', visible: { pageIndex: 0, x: 350, y: 50, width: 200, height: 60 } });
  const f = join(dir, 'signed.pdf'); writeFileSync(f, bytes);
  const ok = execFileSync('pdfsig', [f]).toString();
  assert.match(ok, /Signature is Valid/);
  assert.match(ok, /Test Signer/);
  const bad = Buffer.from(bytes); bad[300] ^= 1;
  const g = join(dir, 'bad.pdf'); writeFileSync(g, bad);
  let out = '';
  try { out = execFileSync('pdfsig', [g]).toString(); } catch (e) { out = String(e.stdout); }
  assert.doesNotMatch(out, /Signature is Valid/);
});
