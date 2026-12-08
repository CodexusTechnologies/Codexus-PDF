/**
 * Codexus PDF document engine.
 * Every operation runs locally on the device. Inputs and outputs are Uint8Array PDF bytes.
 * This module has no browser dependencies so it is covered by the Node test suite.
 */
import {
  PDFDocument,
  StandardFonts,
  rgb,
  degrees,
  PageSizes,
} from '@cantoo/pdf-lib';
import { hexToRgb01, formatPageLabel, anchorPosition } from './utils.js';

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

const PRODUCER = 'Codexus PDF by Codexus Technologies';

async function load(bytes, password) {
  const opts = { ignoreEncryption: false, updateMetadata: false };
  if (password) opts.password = password;
  try {
    return await PDFDocument.load(bytes, opts);
  } catch (err) {
    if (/encrypt/i.test(String(err && err.message))) {
      const e = new Error('This PDF is password protected. Use the Unlock tool first.');
      e.code = 'ENCRYPTED';
      throw e;
    }
    throw err;
  }
}

async function finish(doc, { stampProducer = true } = {}) {
  if (stampProducer) {
    doc.setProducer(PRODUCER);
    doc.setModificationDate(new Date());
  }
  return doc.save({ useObjectStreams: true });
}

/** Number of pages in a document. */
export async function pageCount(bytes) {
  return (await load(bytes)).getPageCount();
}

/** Merge several PDFs, in order, into one document. */
export async function mergePdfs(list) {
  if (!list.length) throw new Error('Add at least one PDF to merge.');
  const out = await PDFDocument.create();
  for (const bytes of list) {
    const src = await load(bytes);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return finish(out);
}

/** Build a new document from selected zero based page indices. */
export async function extractPages(bytes, indices) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, indices);
  pages.forEach((p) => out.addPage(p));
  return finish(out);
}

/** Split into several documents, one per group of page indices. */
export async function splitPdf(bytes, groups) {
  const src = await load(bytes);
  const results = [];
  for (const group of groups) {
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, group);
    pages.forEach((p) => out.addPage(p));
    results.push(await finish(out));
  }
  return results;
}

/**
 * Rebuild a document from an ordered plan.
 * plan: [{ source: index | null, rotate: degrees to add, blank?: boolean }]
 */
export async function organizePdf(bytes, plan) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const firstSize = src.getPageCount() ? src.getPage(0).getSize() : { width: 595.28, height: 841.89 };
  for (const item of plan) {
    if (item.blank) {
      const p = out.addPage([firstSize.width, firstSize.height]);
      if (item.rotate) p.setRotation(degrees(item.rotate % 360));
      continue;
    }
    const [page] = await out.copyPages(src, [item.source]);
    const current = page.getRotation().angle || 0;
    page.setRotation(degrees((((current + (item.rotate || 0)) % 360) + 360) % 360));
    out.addPage(page);
  }
  return finish(out);
}

/** Rotate every page (or a subset) by a multiple of 90 degrees. */
export async function rotatePdf(bytes, angle, indices = null) {
  const doc = await load(bytes);
  doc.getPages().forEach((p, i) => {
    if (indices && !indices.includes(i)) return;
    const cur = p.getRotation().angle || 0;
    p.setRotation(degrees((((cur + angle) % 360) + 360) % 360));
  });
  return finish(doc);
}

const PAGE_PRESETS = { a4: PageSizes.A4, letter: PageSizes.Letter, legal: PageSizes.Legal, a3: PageSizes.A3 };

/**
 * Create a PDF from images.
 * images: [{ bytes: Uint8Array, type: 'png' | 'jpg', width, height }]
 * options: { pageSize: 'fit' | 'a4' | 'letter' | 'legal' | 'a3', orientation: 'auto' | 'portrait' | 'landscape', margin: points }
 */
export async function imagesToPdf(images, { pageSize = 'a4', orientation = 'auto', margin = 24 } = {}) {
  if (!images.length) throw new Error('Add at least one image.');
  const doc = await PDFDocument.create();
  for (const img of images) {
    const embedded = img.type === 'png' ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
    const iw = embedded.width;
    const ih = embedded.height;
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
    const maxW = pw - margin * 2;
    const maxH = ph - margin * 2;
    const scale = Math.min(maxW / iw, maxH / ih);
    const w = iw * scale;
    const h = ih * scale;
    page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return finish(doc);
}

/** Stamp a text watermark on every page. */
export async function addWatermark(bytes, {
  text = 'CONFIDENTIAL',
  fontSize = 64,
  color = '#d32f4f',
  opacity = 0.18,
  rotation = 45,
  position = 'middle-center',
  tile = false,
} = {}) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const { r, g, b } = hexToRgb01(color);
  const textW = font.widthOfTextAtSize(text, fontSize);
  const textH = font.heightAtSize(fontSize);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const draw = (cx, cy) => {
      const rad = (rotation * Math.PI) / 180;
      // Rotate around the visual centre of the text.
      const x = cx - (Math.cos(rad) * textW) / 2 + (Math.sin(rad) * textH) / 2;
      const y = cy - (Math.sin(rad) * textW) / 2 - (Math.cos(rad) * textH) / 2;
      page.drawText(text, { x, y, size: fontSize, font, color: rgb(r, g, b), opacity, rotate: degrees(rotation) });
    };
    if (tile) {
      const stepX = textW * 0.9 + 80;
      const stepY = textH * 4 + 60;
      for (let y = 0; y < height + stepY; y += stepY) {
        for (let x = 0; x < width + stepX; x += stepX) draw(x, y);
      }
    } else {
      const margin = 36;
      const { x, y } = anchorPosition(position, width, height, 0, 0, margin + fontSize);
      draw(position.endsWith('center') ? width / 2 : x, position.startsWith('middle') ? height / 2 : y);
    }
  }
  return finish(doc);
}

/** Add page numbers using a template such as "Page {n} of {total}". */
export async function addPageNumbers(bytes, {
  template = '{n}',
  position = 'bottom-center',
  fontSize = 11,
  color = '#333333',
  startAt = 1,
  margin = 28,
  skipFirst = false,
} = {}) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { r, g, b } = hexToRgb01(color);
  const pages = doc.getPages();
  const counted = skipFirst ? pages.length - 1 : pages.length;
  pages.forEach((page, i) => {
    if (skipFirst && i === 0) return;
    const n = (skipFirst ? i - 1 : i) + startAt;
    const label = formatPageLabel(template, n, counted + startAt - 1);
    const { width, height } = page.getSize();
    const tw = font.widthOfTextAtSize(label, fontSize);
    const th = font.heightAtSize(fontSize);
    const { x, y } = anchorPosition(position, width, height, tw, th, margin);
    page.drawText(label, { x, y, size: fontSize, font, color: rgb(r, g, b) });
  });
  return finish(doc);
}

/** Read document properties. */
export async function getMetadata(bytes) {
  const doc = await load(bytes);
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

/** List the fillable form fields of a document. */
export async function getFormFields(bytes) {
  const doc = await load(bytes);
  const form = doc.getForm();
  return form.getFields().map((f) => {
    const type = fieldType(f);
    const field = { name: f.getName(), type, readOnly: f.isReadOnly?.() || false };
    try {
      if (type === 'TextField') field.value = f.getText() || '';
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
  for (const [name, value] of Object.entries(values)) {
    let f;
    try { f = form.getField(name); } catch { continue; }
    const type = fieldType(f);
    if (type === 'TextField') f.setText(String(value ?? ''));
    else if (type === 'CheckBox') (value ? f.check() : f.uncheck());
    else if ((type === 'Dropdown' || type === 'OptionList' || type === 'RadioGroup') && value) f.select(String(value));
  }
  if (flatten) form.flatten();
  return finish(doc);
}

/** Protect a document with a password and permissions. */
export async function protectPdf(bytes, { userPassword, ownerPassword, allowPrinting = true, allowCopying = false, allowModifying = false }) {
  if (!userPassword) throw new Error('Please choose a password.');
  const doc = await load(bytes);
  doc.setProducer(PRODUCER);
  doc.encrypt({
    userPassword,
    ownerPassword: ownerPassword || userPassword,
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

/** Remove the password from a document when the correct password is supplied. */
export async function unlockPdf(bytes, password) {
  let src;
  try {
    src = await PDFDocument.load(bytes, { password, ignoreEncryption: false });
  } catch (err) {
    throw new Error('The password is not correct, or this file cannot be opened.');
  }
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, src.getPageIndices());
  pages.forEach((p) => out.addPage(p));
  out.setTitle(src.getTitle() || '');
  out.setAuthor(src.getAuthor() || '');
  return finish(out);
}

/** Lossless optimisation: rewrite with object streams and drop unused objects. */
export async function optimizePdf(bytes) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, src.getPageIndices());
  pages.forEach((p) => out.addPage(p));
  out.setTitle(src.getTitle() || '');
  out.setAuthor(src.getAuthor() || '');
  return finish(out);
}

/**
 * Build a PDF from rendered page images (used by strong compression and flattening).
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
 * Apply editor annotations to a document.
 * Every annotation carries pageIndex and geometry already converted to PDF points
 * in unrotated page space (x, y from bottom left).
 * types: text, rect, highlight, ink, image
 */
export async function applyAnnotations(bytes, annotations) {
  const doc = await load(bytes);
  const fonts = {};
  const getFont = async (key) => {
    const map = { helvetica: StandardFonts.Helvetica, 'helvetica-bold': StandardFonts.HelveticaBold, times: StandardFonts.TimesRoman, courier: StandardFonts.Courier };
    if (!fonts[key]) fonts[key] = await doc.embedFont(map[key] || StandardFonts.Helvetica);
    return fonts[key];
  };
  const pages = doc.getPages();
  for (const a of annotations) {
    const page = pages[a.pageIndex];
    if (!page) continue;
    const rot = page.getRotation().angle || 0;
    if (a.type === 'text') {
      const font = await getFont(a.font || 'helvetica');
      const { r, g, b } = hexToRgb01(a.color || '#111111');
      // The editor sends one annotation per line with its own baseline point.
      page.drawText(String(a.text || ''), {
        x: a.x,
        y: a.y,
        size: a.size,
        font,
        color: rgb(r, g, b),
        rotate: degrees(rot),
      });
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
