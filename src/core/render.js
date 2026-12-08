/**
 * Rendering and text extraction powered by PDF.js.
 * Uses the legacy build so it runs on older Android System WebView and ArkWeb engines too.
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfFromPageImages } from './pdf-ops.js';

const ASSET_BASE = new URL('./pdfjs/', document.baseURI).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${ASSET_BASE}pdf.worker.min.js`;

/** Open a document for rendering. Copies the bytes because PDF.js transfers them to the worker. */
export async function openDocument(bytes, password) {
  const task = pdfjs.getDocument({
    data: bytes.slice(0),
    password,
    cMapUrl: `${ASSET_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
    isEvalSupported: false,
  });
  return task.promise;
}

export function isPasswordError(err) {
  return err && (err.name === 'PasswordException' || /password/i.test(err.message || ''));
}

/** Render one page into a canvas. Returns the viewport used. */
export async function renderPage(doc, pageNumber, canvas, { scale = 1, rotation = 0, maxWidth } = {}) {
  const page = await doc.getPage(pageNumber);
  let viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
  if (maxWidth && viewport.width > maxWidth) {
    viewport = page.getViewport({ scale: (scale * maxWidth) / viewport.width, rotation: (page.rotate + rotation) % 360 });
  }
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return viewport;
}

/** Render a small thumbnail canvas for a page. */
export async function renderThumb(doc, pageNumber, width = 150, rotation = 0) {
  const canvas = document.createElement('canvas');
  await renderPage(doc, pageNumber, canvas, { scale: 1, rotation, maxWidth: width });
  return canvas;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Render every page to an image blob. format: 'png' | 'jpeg' | 'webp' */
export async function pagesToImages(doc, { format = 'png', dpi = 150, quality = 0.92, pages = null, onProgress } = {}) {
  const out = [];
  const list = pages || Array.from({ length: doc.numPages }, (_, i) => i + 1);
  for (let k = 0; k < list.length; k++) {
    const n = list[k];
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    out.push({ page: n, blob: await canvasToBlob(canvas, `image/${format}`, quality) });
    canvas.width = canvas.height = 0;
    onProgress?.((k + 1) / list.length);
  }
  return out;
}

/** Extract plain text, page by page. */
export async function extractText(doc, onProgress) {
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let text = '';
    let lastY = null;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = item.transform[5];
      if (lastY !== null && Math.abs(y - lastY) > 2) text += '\n';
      else if (text && !text.endsWith(' ') && item.str && !item.str.startsWith(' ')) text += ' ';
      text += item.str;
      if (item.hasEOL) text += '\n';
      lastY = y;
    }
    pages.push(text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim());
    onProgress?.(n / doc.numPages);
  }
  return pages;
}

/**
 * Strong compression: re-render pages as JPEG at a chosen resolution.
 * Text becomes part of the image, so this is offered as an explicit option.
 */
export async function rasterCompress(doc, { dpi = 110, quality = 0.6, onProgress } = {}) {
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: base.width, height: base.height });
    canvas.width = canvas.height = 0;
    onProgress?.(n / doc.numPages);
  }
  return pdfFromPageImages(pages);
}
