/**
 * Codexus PDF document engine.
 * Every operation runs locally on the device. Inputs and outputs are Uint8Array PDF bytes.
 * This module has no browser dependencies so it is covered by the Node test suite.
 */
import { PDFDocument, rgb, degrees, PageSizes, PDFName, PDFDict, PDFArray, PDFInvalidObject } from '@cantoo/pdf-lib';
import { hexToRgb01, formatPageLabel } from './utils.js';
import { textWriter } from './fonts.js';
import { visualFrame, anchorVisual, visibleBox } from './geometry.js';
import { readOutline, writeOutline, remapOutline, copyPagesPreserving } from './structure.js';

const PRODUCER = 'Codexus PDF by Codexus Technologies';

/**
 * Open a document for editing.
 * Files that only carry owner restrictions (no password to open) are reported clearly,
 * because changing them is only allowed for the owner.
 */
export async function load(bytes, password, { allowRestricted = false } = {}) {
  try {
    return await PDFDocument.load(bytes, password ? { password } : {});
  } catch (err) {
    if (!/encrypt/i.test(String(err && err.message))) throw err;
    if (!password) {
      let restricted = null;
      try { restricted = await PDFDocument.load(bytes, { password: '' }); } catch { /* needs a real password */ }
      if (restricted) {
        if (allowRestricted) return restricted;
        const e = new Error('The owner of this PDF has restricted changes. If you own it or have permission, remove the restriction with Unlock PDF first.');
        e.code = 'RESTRICTED';
        throw e;
      }
    }
    const e = new Error(password ? 'The password is not correct.' : 'This PDF is password protected. Use the Unlock tool first.');
    e.code = 'ENCRYPTED';
    throw e;
  }
}

/** Describe the protection of a file: 'none' | 'restricted' | 'password'. */
export async function protectionOf(bytes) {
  try { await PDFDocument.load(bytes); return 'none'; } catch (err) {
    if (!/encrypt/i.test(String(err && err.message))) throw err;
  }
  try { await PDFDocument.load(bytes, { password: '' }); return 'restricted'; } catch { return 'password'; }
}

/**
 * Drop leftovers from the source file that some readers misread, such as old
 * cross reference streams that still point at an encryption dictionary.
 */
function cleanup(doc) {
  const ctx = doc.context;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFInvalidObject) { ctx.delete(ref); continue; }
    const dict = obj instanceof PDFDict ? obj : obj && obj.dict instanceof PDFDict ? obj.dict : null;
    if (!dict) continue;
    const type = String(dict.get(PDFName.of('Type')));
    const isEncryptDict = !doc.isEncrypted && String(dict.get(PDFName.of('Filter'))) === '/Standard' && dict.get(PDFName.of('O')) && dict.get(PDFName.of('U'));
    if (type === '/XRef' || type === '/ObjStm' || isEncryptDict) ctx.delete(ref);
  }
  if (ctx.trailerInfo && ctx.trailerInfo.Encrypt && !doc.isEncrypted) delete ctx.trailerInfo.Encrypt;
}

async function finish(doc) {
  cleanup(doc);
  doc.setProducer(PRODUCER);
  doc.setModificationDate(new Date());
  return doc.save({ useObjectStreams: true });
}

/** Number of pages in a document. */
export async function pageCount(bytes) {
  return (await load(bytes)).getPageCount();
}

/**
 * Merge several PDFs, in order, into one document.
 * Bookmarks and form fields are kept. With bookmarkFiles, each file gets a bookmark
 * named after it, with its own bookmarks nested inside.
 */
export async function mergePdfs(list, { names = [], bookmarkFiles = true } = {}) {
  if (!list.length) throw new Error('Add at least one PDF to merge.');
  const out = await PDFDocument.create();
  const usedNames = new Set();
  const outline = [];
  let offset = 0;
  for (let k = 0; k < list.length; k++) {
    const src = await load(list[k]);
    const n = src.getPageCount();
    await copyPagesPreserving(out, src, src.getPageIndices(), usedNames);
    const map = new Map(Array.from({ length: n }, (_, i) => [i, i + offset]));
    const own = remapOutline(readOutline(src), map);
    if (bookmarkFiles && names[k]) outline.push({ title: names[k].replace(/\.pdf$/i, ''), pageIndex: offset, children: own });
    else outline.push(...own);
    if (k === 0) {
      out.setTitle(src.getTitle() || '');
      out.setAuthor(src.getAuthor() || '');
    }
    offset += n;
  }
  writeOutline(out, outline);
  return finish(out);
}

async function buildFrom(src, indices) {
  const out = await PDFDocument.create();
  await copyPagesPreserving(out, src, indices);
  const map = new Map();
  indices.forEach((srcIdx, outIdx) => { if (!map.has(srcIdx)) map.set(srcIdx, outIdx); });
  writeOutline(out, remapOutline(readOutline(src), map));
  out.setTitle(src.getTitle() || '');
  out.setAuthor(src.getAuthor() || '');
  return finish(out);
}

/** Build a new document from selected zero based page indices, keeping bookmarks and fields. */
export async function extractPages(bytes, indices) {
  return buildFrom(await load(bytes), indices);
}

/** Split into several documents, one per group of page indices. */
export async function splitPdf(bytes, groups) {
  const src = await load(bytes);
  const results = [];
  for (const group of groups) results.push(await buildFrom(src, group));
  return results;
}

/**
 * Rebuild a document from an ordered plan.
 * plan items: { source: index, rotate } | { blank: true, rotate } | { insert: Uint8Array, page: index, rotate }
 */
export async function organizePdf(bytes, plan) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const fb = src.getPageCount() ? visualFrame(src.getPage(0)) : { width: 595.28, height: 841.89 };
  const usedNames = new Set();
  const map = new Map();
  const inserted = new Map();
  for (const item of plan) {
    let page;
    if (item.blank) {
      page = out.addPage([fb.width, fb.height]);
    } else if (item.insert) {
      if (!inserted.has(item.insert)) inserted.set(item.insert, await load(item.insert));
      [page] = await copyPagesPreserving(out, inserted.get(item.insert), [item.page], usedNames);
    } else {
      [page] = await copyPagesPreserving(out, src, [item.source], usedNames);
      if (!map.has(item.source)) map.set(item.source, out.getPageCount() - 1);
    }
    const current = page.getRotation().angle || 0;
    page.setRotation(degrees((((current + (item.rotate || 0)) % 360) + 360) % 360));
  }
  writeOutline(out, remapOutline(readOutline(src), map));
  out.setTitle(src.getTitle() || '');
  return finish(out);
}

/** Rotate every page (or a subset) by a multiple of 90 degrees. Everything else is kept. */
export async function rotatePdf(bytes, angle, indices = null) {
  const doc = await load(bytes);
  doc.getPages().forEach((p, i) => {
    if (indices && !indices.includes(i)) return;
    const cur = p.getRotation().angle || 0;
    p.setRotation(degrees((((cur + angle) % 360) + 360) % 360));
  });
  return finish(doc);
}

/** Crop pages by margins (in points) measured on the page as displayed. */
export async function cropPdf(bytes, { top = 0, right = 0, bottom = 0, left = 0 }, indices = null) {
  const doc = await load(bytes);
  doc.getPages().forEach((page, i) => {
    if (indices && !indices.includes(i)) return;
    const f = visualFrame(page);
    if (left + right >= f.width - 10 || top + bottom >= f.height - 10) throw new Error('The margins are larger than the page.');
    const [ax, ay] = f.toPdf(left, bottom);
    const [bx, by] = f.toPdf(f.width - right, f.height - top);
    const x = Math.min(ax, bx);
    const y = Math.min(ay, by);
    page.setCropBox(x, y, Math.abs(bx - ax), Math.abs(by - ay));
    page.setTrimBox(x, y, Math.abs(bx - ax), Math.abs(by - ay));
  });
  return finish(doc);
}

const PAGE_PRESETS = { a4: PageSizes.A4, letter: PageSizes.Letter, legal: PageSizes.Legal, a3: PageSizes.A3 };

/**
 * Create a PDF from images.
 * images: [{ bytes: Uint8Array, type: 'png' | 'jpg' }]
 * options: { pageSize: 'fit' | 'a4' | 'letter' | 'legal' | 'a3', orientation: 'auto' | 'portrait' | 'landscape', margin: points }
 */
export async function imagesToPdf(images, { pageSize = 'a4', orientation = 'auto', margin = 24 } = {}) {
  if (!images.length) throw new Error('Add at least one image.');
  const doc = await PDFDocument.create();
  for (const img of images) {
    const embedded = img.type === 'png' ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
    const iw = img.width || embedded.width;
    const ih = img.height || embedded.height;
    if (pageSize === 'fit') {
      const page = doc.addPage([iw, ih]);
      page.drawImage(embedded, { x: 0, y: 0, width: iw, height: ih });
      continue;
    }
    let [pw, ph] = PAGE_PRESETS[pageSize] || PageSizes.A4;
    const landscape = orientation === 'landscape' || (orientation === 'auto' && iw > ih);
    if (landscape) [pw, ph] = [Math.max(pw, ph), Math.min(pw, ph)];
    else [pw, ph] = [Math.min(pw, ph), Math.max(pw, ph)];
    const page = doc.addPage([pw, ph]);
    const scale = Math.min((pw - margin * 2) / iw, (ph - margin * 2) / ih);
    const w = iw * scale;
    const h = ih * scale;
    page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return finish(doc);
}

/** Stamp a text watermark on every page, upright as the reader sees the page. */
export async function addWatermark(bytes, {
  text = 'CONFIDENTIAL',
  fontSize = 64,
  color = '#d32f4f',
  opacity = 0.18,
  rotation = 45,
  position = 'middle-center',
  tile = false,
  bold = true,
} = {}) {
  const doc = await load(bytes);
  const tw = textWriter(doc);
  const baseW = await tw.width(text, fontSize, { bold });
  const rad = (rotation * Math.PI) / 180;
  for (const page of doc.getPages()) {
    const f = visualFrame(page);
    // Shrink the text when it would not fit on this page.
    let size = fontSize;
    if (!tile) {
      const c = Math.abs(Math.cos(rad)); const sn = Math.abs(Math.sin(rad));
      const maxLen = Math.min(c > 0.01 ? (f.width * 0.9) / c : Infinity, sn > 0.01 ? (f.height * 0.9) / sn : Infinity);
      if (baseW > maxLen) size = (fontSize * maxLen) / baseW;
    }
    const textW = (baseW * size) / fontSize;
    const textH = size * 0.7;
    const drawCentered = async (cx, cy) => {
      // Start point so the text is centred on (cx, cy) after rotating by the chosen angle.
      const sx = cx - (Math.cos(rad) * textW) / 2 + (Math.sin(rad) * textH) / 2;
      const sy = cy - (Math.sin(rad) * textW) / 2 - (Math.cos(rad) * textH) / 2;
      const [x, y] = f.toPdf(sx, sy);
      await tw.draw(page, text, { x, y, size, color, opacity, rotate: f.angle + rotation, bold });
    };
    if (tile) {
      const stepX = Math.abs(Math.cos(rad)) * textW + 90;
      const stepY = Math.abs(Math.sin(rad)) * textW * 0.6 + size * 2.5;
      for (let y = stepY / 2; y < f.height + stepY; y += stepY) {
        for (let x = stepX / 2; x < f.width + stepX; x += stepX) await drawCentered(x, y);
      }
    } else {
      const margin = 36;
      const ext = (Math.abs(Math.sin(rad)) * textW) / 2 + textH;
      const cy = position.startsWith('top') ? f.height - margin - ext : position.startsWith('bottom') ? margin + ext : f.height / 2;
      await drawCentered(f.width / 2, cy);
    }
  }
  return finish(doc);
}

/** Add page numbers using a template such as "Page {n} of {total}". */
export async function addPageNumbers(bytes, {
  template = '{n}', position = 'bottom-center', fontSize = 11, color = '#333333', startAt = 1, margin = 28, skipFirst = false,
} = {}) {
  const [v, h] = position.split('-');
  return addHeaderFooter(bytes, { [v === 'top' ? 'header' : 'footer']: { [h]: template }, fontSize, color, startAt, margin, skipFirst });
}

/**
 * Headers, footers and Bates numbers.
 * header and footer: { left, center, right } text templates.
 * Tokens: {n} page number, {total} page count, {date} today, {file} file name, {bates} Bates number.
 * bates: { prefix, start, digits, suffix }
 */
export async function addHeaderFooter(bytes, {
  header = {}, footer = {}, fontSize = 10, color = '#333333', startAt = 1, margin = 28,
  skipFirst = false, fileName = '', bates = null, dateText = new Date().toLocaleDateString(),
} = {}) {
  const doc = await load(bytes);
  const tw = textWriter(doc);
  const pages = doc.getPages();
  const counted = skipFirst ? pages.length - 1 : pages.length;
  const batesStart = bates ? Number(bates.start) || 1 : 1;
  let batesIndex = 0;
  for (let i = 0; i < pages.length; i++) {
    if (skipFirst && i === 0) continue;
    const page = pages[i];
    const f = visualFrame(page);
    const n = (skipFirst ? i - 1 : i) + startAt;
    const batesNo = bates ? `${bates.prefix || ''}${String(batesStart + batesIndex++).padStart(Number(bates.digits) || 6, '0')}${bates.suffix || ''}` : '';
    const fill = (t) => formatPageLabel(t, n, counted + startAt - 1)
      .replace(/\{date\}/g, dateText).replace(/\{file\}/g, fileName.replace(/\.pdf$/i, '')).replace(/\{bates\}/g, batesNo);
    for (const [band, slots] of [['top', header], ['bottom', footer]]) {
      for (const pos of ['left', 'center', 'right']) {
        const t = slots && slots[pos];
        if (!t) continue;
        const label = fill(t);
        const w = await tw.width(label, fontSize);
        const { x, y } = anchorVisual(`${band}-${pos}`, f, w, fontSize * 0.7, margin);
        const [px, py] = f.toPdf(x, y);
        await tw.draw(page, label, { x: px, y: py, size: fontSize, color, rotate: f.angle });
      }
    }
  }
  return finish(doc);
}

function countOutline(items) {
  return items.reduce((s, it) => s + 1 + countOutline(it.children || []), 0);
}

/** Read document properties. */
export async function getMetadata(bytes) {
  const doc = await load(bytes, undefined, { allowRestricted: true });
  return {
    title: doc.getTitle() || '',
    author: doc.getAuthor() || '',
    subject: doc.getSubject() || '',
    keywords: doc.getKeywords() || '',
    creator: doc.getCreator() || '',
    producer: doc.getProducer() || '',
    created: doc.getCreationDate() || null,
    modified: doc.getModificationDate() || null,
    pages: doc.getPageCount(),
    bookmarks: countOutline(readOutline(doc)),
    fields: doc.getForm().getFields().length,
  };
}

/** Write document properties. */
export async function setMetadata(bytes, meta) {
  const doc = await load(bytes);
  doc.setTitle(meta.title || '');
  doc.setAuthor(meta.author || '');
  doc.setSubject(meta.subject || '');
  doc.setKeywords((meta.keywords || '').split(',').map((s) => s.trim()).filter(Boolean));
  doc.setCreator(meta.creator || 'Codexus PDF');
  return finish(doc);
}

/**
 * Field type detection by capability. Class names do not survive minification and
 * instanceof can fail when a bundler loads the library twice, so we duck type.
 */
function fieldType(f) {
  if (typeof f.getText === 'function' && typeof f.setText === 'function') return 'TextField';
  if (typeof f.isChecked === 'function' && typeof f.check === 'function') return 'CheckBox';
  if (typeof f.getOptions === 'function' && typeof f.select === 'function') {
    const sel = f.getSelected();
    if (!Array.isArray(sel)) return 'RadioGroup';
    return typeof f.isEditable === 'function' ? 'Dropdown' : 'OptionList';
  }
  return 'Other';
}

/** List the fillable form fields of a document. */
export async function getFormFields(bytes) {
  const doc = await load(bytes);
  return doc.getForm().getFields().map((f) => {
    const type = fieldType(f);
    const field = { name: f.getName(), type, readOnly: f.isReadOnly?.() || false };
    try {
      if (type === 'TextField') { field.value = f.getText() || ''; field.multiline = f.isMultiline?.() || false; }
      else if (type === 'CheckBox') field.value = f.isChecked();
      else if (type === 'Dropdown' || type === 'OptionList') {
        field.options = f.getOptions();
        field.value = (f.getSelected() || [])[0] || '';
      } else if (type === 'RadioGroup') {
        field.options = f.getOptions();
        field.value = f.getSelected() || '';
      }
    } catch { /* field types with no value */ }
    return field;
  });
}

/** Fill form fields by name and optionally flatten the form. */
export async function fillForm(bytes, values, { flatten = false } = {}) {
  const doc = await load(bytes);
  const form = doc.getForm();
  const tw = textWriter(doc);
  for (const [name, value] of Object.entries(values)) {
    let f;
    try { f = form.getField(name); } catch { continue; }
    const type = fieldType(f);
    if (type === 'TextField') {
      const text = String(value ?? '');
      f.setText(text);
      // Answers outside Latin script need a Unicode font for their appearance.
      if (text && !/^[\x20-\x7e\xa0-\xff\n\r\t]*$/.test(text)) f.updateAppearances(await tw.fontFor(text));
    } else if (type === 'CheckBox') (value ? f.check() : f.uncheck());
    else if ((type === 'Dropdown' || type === 'OptionList' || type === 'RadioGroup') && value) f.select(String(value));
  }
  if (flatten) form.flatten();
  return finish(doc);
}

/** Flatten every form field so the answers become part of the page. */
export async function flattenPdf(bytes) {
  const doc = await load(bytes);
  doc.getForm().flatten();
  return finish(doc);
}

/**
 * Add new form fields.
 * fields: [{ type: 'text' | 'checkbox' | 'dropdown', name, pageIndex, x, y, width, height, options?, multiline? }]
 * Coordinates are PDF points in page space.
 */
export async function addFormFields(bytes, fields) {
  const doc = await load(bytes);
  const form = doc.getForm();
  const pages = doc.getPages();
  const existing = new Set(form.getFields().map((f) => f.getName()));
  const unique = (base) => { let n = base; let k = 2; while (existing.has(n)) n = `${base}_${k++}`; existing.add(n); return n; };
  for (const f of fields) {
    const page = pages[f.pageIndex];
    if (!page) continue;
    const rect = {
      x: f.x, y: f.y, width: f.width, height: f.height,
      borderColor: rgb(0.55, 0.57, 0.65), borderWidth: 1, backgroundColor: rgb(0.96, 0.97, 1),
      rotate: degrees(page.getRotation().angle || 0),
    };
    if (f.type === 'checkbox') {
      form.createCheckBox(unique(f.name || 'checkbox')).addToPage(page, rect);
    } else if (f.type === 'dropdown') {
      const dd = form.createDropdown(unique(f.name || 'choice'));
      dd.addOptions(f.options && f.options.length ? f.options : ['Option 1', 'Option 2']);
      dd.addToPage(page, rect);
    } else {
      const tf = form.createTextField(unique(f.name || 'text'));
      if (f.multiline) tf.enableMultiline();
      tf.addToPage(page, rect);
    }
  }
  return finish(doc);
}

/** Random owner password so permissions cannot be changed by people who only know the open password. */
function randomPassword() {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Protect a document with AES 256 encryption, a password and permissions. */
export async function protectPdf(bytes, { userPassword, ownerPassword, allowPrinting = true, allowCopying = false, allowModifying = false }) {
  if (!userPassword) throw new Error('Please choose a password.');
  const doc = await load(bytes);
  doc.setProducer(PRODUCER);
  doc.encrypt({
    userPassword,
    ownerPassword: ownerPassword || randomPassword(),
    permissions: {
      printing: allowPrinting ? 'highResolution' : false,
      copying: allowCopying,
      modifying: allowModifying,
      annotating: allowModifying,
      fillingForms: true,
      contentAccessibility: true,
      documentAssembly: allowModifying,
    },
  });
  return doc.save({ useObjectStreams: false });
}

/**
 * Remove password protection. Everything else in the file (bookmarks, links, forms) is kept.
 * Files that only have owner restrictions need confirmOwner, which the interface asks for.
 */
export async function unlockPdf(bytes, password, { confirmOwner = false } = {}) {
  const kind = await protectionOf(bytes);
  if (kind === 'none') throw new Error('This PDF is not protected, so there is nothing to unlock.');
  let doc;
  if (kind === 'restricted' && !password) {
    if (!confirmOwner) {
      const e = new Error('This PDF opens without a password but its owner restricts changes. Confirm that you own it or have permission.');
      e.code = 'NEEDS_OWNER_CONFIRMATION';
      throw e;
    }
    doc = await PDFDocument.load(bytes, { password: '' });
  } else {
    try { doc = await PDFDocument.load(bytes, { password }); } catch {
      throw new Error('The password is not correct.');
    }
  }
  return finish(doc);
}

/** Lossless optimisation: rewrite with object streams. Nothing is removed. */
export async function optimizePdf(bytes) {
  return finish(await load(bytes));
}

/**
 * Remove hidden information: document properties, XMP metadata, JavaScript,
 * embedded files and automatic actions.
 */
export async function sanitizePdf(bytes) {
  const doc = await load(bytes);
  const cat = doc.catalog;
  for (const key of ['Metadata', 'OpenAction', 'AA', 'PieceInfo']) cat.delete(PDFName.of(key));
  const names = cat.lookup(PDFName.of('Names'));
  if (names instanceof PDFDict) { names.delete(PDFName.of('JavaScript')); names.delete(PDFName.of('EmbeddedFiles')); }
  for (const page of doc.getPages()) {
    page.node.delete(PDFName.of('AA'));
    page.node.delete(PDFName.of('PieceInfo'));
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      if (String(a.lookup(PDFName.of('Subtype'))) === '/FileAttachment') { annots.remove(i); continue; }
      const act = a.lookup(PDFName.of('A'));
      if (act instanceof PDFDict && ['/JavaScript', '/Launch'].includes(String(act.lookup(PDFName.of('S'))))) a.delete(PDFName.of('A'));
      a.delete(PDFName.of('AA'));
    }
  }
  const info = doc.getInfoDict();
  for (const key of info.keys()) info.delete(key);
  cleanup(doc);
  return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
}

/** Read bookmarks as a tree. */
export async function getBookmarks(bytes) {
  return readOutline(await load(bytes, undefined, { allowRestricted: true }));
}

/** Replace the bookmarks of a document. items: [{ title, pageIndex, children }] */
export async function setBookmarks(bytes, items) {
  const doc = await load(bytes);
  writeOutline(doc, items);
  if (items.length) doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return finish(doc);
}

/**
 * Build a PDF from rendered page images (used by strong compression).
 * pages: [{ jpeg: Uint8Array, width: points, height: points }]
 */
export async function pdfFromPageImages(pages) {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    const img = await doc.embedJpg(p.jpeg);
    const page = doc.addPage([p.width, p.height]);
    page.drawImage(img, { x: 0, y: 0, width: p.width, height: p.height });
  }
  return finish(doc);
}

/**
 * Replace selected pages with flat images of themselves, as displayed.
 * Used by true redaction so covered content is permanently removed.
 * images: Map pageIndex -> PNG bytes
 */
export async function replacePagesWithImages(bytes, images) {
  const doc = await load(bytes);
  for (const [index, png] of images) {
    const f = visualFrame(doc.getPage(index));
    const embedded = await doc.embedPng(png);
    doc.removePage(index);
    const fresh = doc.insertPage(index, [f.width, f.height]);
    fresh.drawImage(embedded, { x: 0, y: 0, width: f.width, height: f.height });
  }
  return finish(doc);
}

/**
 * Apply editor annotations to a document.
 * Every annotation carries pageIndex and geometry already converted to PDF points
 * in unrotated page space (x, y from bottom left).
 * types: text, rect, highlight, ink, image
 */
export async function applyAnnotations(bytes, annotations) {
  const doc = await load(bytes);
  const tw = textWriter(doc);
  const pages = doc.getPages();
  for (const a of annotations) {
    const page = pages[a.pageIndex];
    if (!page) continue;
    const rot = page.getRotation().angle || 0;
    if (a.type === 'text') {
      await tw.draw(page, String(a.text || ''), { x: a.x, y: a.y, size: a.size, color: a.color || '#111111', rotate: rot, family: a.font || 'helvetica', bold: !!a.bold });
    } else if (a.type === 'rect' || a.type === 'highlight') {
      const { r, g, b } = hexToRgb01(a.color || '#ffe066');
      const opts = { x: a.x, y: a.y, width: a.width, height: a.height };
      if (a.type === 'highlight') page.drawRectangle({ ...opts, color: rgb(r, g, b), opacity: 0.35 });
      else if (a.fill) page.drawRectangle({ ...opts, color: rgb(r, g, b) });
      else page.drawRectangle({ ...opts, borderColor: rgb(r, g, b), borderWidth: a.strokeWidth || 2 });
    } else if (a.type === 'ink') {
      const { r, g, b } = hexToRgb01(a.color || '#111111');
      for (let i = 1; i < a.points.length; i++) {
        page.drawLine({ start: a.points[i - 1], end: a.points[i], thickness: a.strokeWidth || 2, color: rgb(r, g, b), lineCap: 1 });
      }
    } else if (a.type === 'image') {
      const img = a.format === 'png' ? await doc.embedPng(a.bytes) : await doc.embedJpg(a.bytes);
      page.drawImage(img, { x: a.x, y: a.y, width: a.width, height: a.height, rotate: degrees(rot) });
    }
  }
  return finish(doc);
}

/**
 * Add an invisible, searchable text layer from OCR results.
 * words: [{ pageIndex, text, x, y, width, height }] in visual page coordinates
 * (points, origin bottom left of the page as displayed).
 */
export async function addTextLayer(bytes, words) {
  const doc = await load(bytes);
  const tw = textWriter(doc);
  const pages = doc.getPages();
  for (const w of words) {
    const page = pages[w.pageIndex];
    if (!page || !w.text) continue;
    const f = visualFrame(page);
    const size = Math.max(3, w.height * 0.85);
    const natural = await tw.width(w.text, size);
    const fit = natural > 0 ? (size * w.width) / natural : size;
    const [x, y] = f.toPdf(w.x, w.y + w.height * 0.2);
    await tw.draw(page, w.text, { x, y, size: Math.max(2, Math.min(size * 2, fit)), opacity: 0, rotate: f.angle });
  }
  return finish(doc);
}
