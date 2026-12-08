/**
 * Text recognition (OCR) that runs entirely on the device.
 * English, Sinhala and Tamil language data are bundled with the app, so it also works offline.
 */
import { createWorker } from 'tesseract.js';

export const OCR_LANGUAGES = [
  ['eng', 'English'],
  ['sin', 'Sinhala'],
  ['tam', 'Tamil'],
];

function base() {
  return new URL('./ocr/', document.baseURI).href;
}

/** Does this page already contain real text? Used to skip pages that need no OCR. */
export async function pageHasText(pdfPage) {
  const content = await pdfPage.getTextContent();
  const chars = content.items.reduce((s, it) => s + (it.str ? it.str.trim().length : 0), 0);
  return chars > 20;
}

/**
 * Recognise text on pages of a PDF.js document.
 * Returns words in visual page coordinates (points, origin at the bottom left of the page as displayed),
 * ready for addTextLayer, and the plain text of each page.
 */
export async function recognizeDocument(pdfDoc, { langs = ['eng'], dpi = 220, pages = null, skipTextPages = true, onProgress } = {}) {
  const list = pages || Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1);
  const worker = await createWorker(langs.join('+'), 1, {
    workerPath: `${base()}worker.min.js`,
    corePath: base(),
    langPath: `${base()}lang`,
    gzip: true,
    cacheMethod: 'none',
    workerBlobURL: false,
  });
  const words = [];
  const texts = [];
  let skipped = 0;
  try {
    for (let k = 0; k < list.length; k++) {
      const n = list[k];
      const page = await pdfDoc.getPage(n);
      if (skipTextPages && (await pageHasText(page))) {
        skipped++;
        texts.push({ page: n, text: '', skipped: true });
        onProgress?.((k + 1) / list.length);
        continue;
      }
      const scale = dpi / 72;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true });
      for (const block of data.blocks || []) {
        for (const para of block.paragraphs || []) {
          for (const line of para.lines || []) {
            for (const w of line.words || []) {
              const text = (w.text || '').trim();
              if (!text || w.confidence < 30) continue;
              const { x0, y0, x1, y1 } = w.bbox;
              words.push({
                pageIndex: n - 1,
                text,
                x: x0 / scale,
                y: (canvas.height - y1) / scale,
                width: (x1 - x0) / scale,
                height: (y1 - y0) / scale,
              });
            }
          }
        }
      }
      texts.push({ page: n, text: (data.text || '').trim() });
      canvas.width = canvas.height = 0;
      onProgress?.((k + 1) / list.length);
    }
  } finally {
    await worker.terminate();
  }
  return { words, texts, skipped };
}
