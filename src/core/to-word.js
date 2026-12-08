/**
 * PDF to Word (.docx) conversion.
 * Rebuilds editable paragraphs from the text on each page, keeps headings, bold and italic
 * text, font sizes and page breaks, and can include the images found on each page.
 */
import { Document, Packer, Paragraph, TextRun, HeadingLevel, PageBreak, ImageRun, AlignmentType } from 'docx';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

function fontInfo(page, fontName, styles) {
  let name = '';
  try { const f = page.commonObjs.get(fontName); name = (f && (f.name || f.loadedName)) || ''; } catch { /* not loaded */ }
  const family = (styles[fontName] && styles[fontName].fontFamily) || '';
  const n = `${name} ${family}`.toLowerCase();
  return {
    bold: /bold|black|heavy|semibold|demi/.test(n),
    italic: /italic|oblique/.test(n),
    mono: /mono|courier/.test(n),
    serif: /serif|times|georgia|garamond|minion/.test(n) && !/sans/.test(n),
  };
}

/** Group text items into lines, and lines into paragraphs. */
async function pageParagraphs(page) {
  await page.getOperatorList(); // makes sure font details are available
  const content = await page.getTextContent();
  const viewport = page.getViewport({ scale: 1 });
  const items = [];
  for (const it of content.items) {
    if (!('str' in it) || !it.str) continue;
    const [, , , , e, f] = it.transform;
    const size = Math.hypot(it.transform[2], it.transform[3]) || Math.abs(it.transform[3]) || 10;
    const [vx, vy] = viewport.convertToViewportPoint(e, f);
    items.push({ str: it.str, x: vx, y: vy, w: it.width, size, ...fontInfo(page, it.fontName, content.styles), eol: it.hasEOL });
  }
  items.sort((a, b) => (Math.abs(a.y - b.y) < Math.max(2, a.size * 0.35) ? a.x - b.x : a.y - b.y));
  const lines = [];
  for (const it of items) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) < Math.max(2, it.size * 0.35)) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.x = line.items[0].x;
    line.size = Math.max(...line.items.map((i) => i.size));
    line.right = Math.max(...line.items.map((i) => i.x + i.w));
  }
  const paras = [];
  for (const line of lines) {
    const prev = paras[paras.length - 1];
    const lastLine = prev && prev.lines[prev.lines.length - 1];
    const gap = lastLine ? line.y - lastLine.y : Infinity;
    const sameStyle = lastLine && Math.abs(lastLine.size - line.size) < 1;
    if (prev && sameStyle && gap > 0 && gap < line.size * 1.8 && Math.abs(line.x - prev.lines[0].x) < line.size * 3) prev.lines.push(line);
    else paras.push({ lines: [line], size: line.size, x: line.x });
  }
  return { paras, width: viewport.width };
}

function runsFor(line, nextLine) {
  const runs = [];
  let lastEnd = null;
  for (const it of line.items) {
    let text = it.str;
    if (lastEnd !== null && it.x - lastEnd > it.size * 0.2 && !/^\s/.test(text) && runs.length) text = ` ${text}`;
    lastEnd = it.x + it.w;
    runs.push({ text, it });
  }
  if (nextLine) runs.push({ text: ' ', it: line.items[line.items.length - 1] });
  return runs;
}

async function pageImages(page, maxImages = 6) {
  const ops = await page.getOperatorList();
  const out = [];
  for (let i = 0; i < ops.fnArray.length && out.length < maxImages; i++) {
    if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
    const id = ops.argsArray[i][0];
    const img = await new Promise((resolve) => {
      try {
        const store = id.startsWith('g_') ? page.commonObjs : page.objs;
        store.get(id, resolve);
      } catch { resolve(null); }
    });
    if (!img || !img.width || img.width < 40 || img.height < 40) continue;
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0);
    else if (img.data) {
      const data = new ImageData(img.width, img.height);
      const src = img.data;
      if (src.length === img.width * img.height * 4) data.data.set(src);
      else if (src.length === img.width * img.height * 3) {
        for (let p = 0, q = 0; p < src.length; p += 3, q += 4) { data.data[q] = src[p]; data.data[q + 1] = src[p + 1]; data.data[q + 2] = src[p + 2]; data.data[q + 3] = 255; }
      } else continue;
      ctx.putImageData(data, 0, 0);
    } else continue;
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    out.push({ bytes: new Uint8Array(await blob.arrayBuffer()), width: img.width, height: img.height });
  }
  return out;
}

/**
 * Convert a PDF.js document into a .docx Blob.
 * options: { includeImages: boolean, onProgress }
 */
export async function pdfToDocx(pdfDoc, { includeImages = true, onProgress } = {}) {
  const pages = [];
  const sizeCount = new Map();
  for (let n = 1; n <= pdfDoc.numPages; n++) {
    const page = await pdfDoc.getPage(n);
    const data = await pageParagraphs(page);
    data.images = includeImages ? await pageImages(page) : [];
    for (const p of data.paras) {
      const chars = p.lines.reduce((s, l) => s + l.items.reduce((t, i) => t + i.str.length, 0), 0);
      const key = Math.round(p.size);
      sizeCount.set(key, (sizeCount.get(key) || 0) + chars);
    }
    pages.push(data);
    onProgress?.(n / pdfDoc.numPages * 0.8);
  }
  const body = [...sizeCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 11;
  const children = [];
  pages.forEach((pg, idx) => {
    for (const p of pg.paras) {
      const ratio = p.size / body;
      const heading = ratio >= 1.6 ? HeadingLevel.HEADING_1 : ratio >= 1.25 ? HeadingLevel.HEADING_2 : ratio >= 1.1 && p.lines.length === 1 ? HeadingLevel.HEADING_3 : undefined;
      const runs = [];
      p.lines.forEach((line, li) => {
        for (const r of runsFor(line, p.lines[li + 1])) {
          runs.push(new TextRun({
            text: r.text,
            bold: r.it.bold || undefined,
            italics: r.it.italic || undefined,
            size: heading ? undefined : Math.round(r.it.size * 2),
            font: r.it.mono ? 'Courier New' : r.it.serif ? 'Times New Roman' : 'Calibri',
          }));
        }
      });
      const center = Math.abs((p.x + (p.lines[0].right - p.x) / 2) - pg.width / 2) < 12 && p.x > pg.width * 0.15;
      children.push(new Paragraph({ children: runs, heading, alignment: center ? AlignmentType.CENTER : undefined, spacing: { after: 120 } }));
    }
    for (const img of pg.images) {
      const maxW = 600;
      const w = Math.min(maxW, img.width);
      const h = Math.round((w * img.height) / img.width);
      children.push(new Paragraph({ children: [new ImageRun({ type: 'png', data: img.bytes, transformation: { width: w, height: h } })] }));
    }
    if (idx < pages.length - 1) children.push(new Paragraph({ children: [new PageBreak()] }));
  });
  const doc = new Document({
    creator: 'Codexus PDF',
    styles: { default: { document: { run: { font: 'Calibri', size: Math.round(body * 2) } } } },
    sections: [{ children }],
  });
  const blob = await Packer.toBlob(doc);
  onProgress?.(1);
  return blob;
}
