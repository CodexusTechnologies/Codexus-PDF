/**
 * Codexus PDF shared helpers.
 * Pure functions only, so they can be unit tested in Node.
 */

/**
 * Parse a page range string such as "1-3, 5, 8-10" into zero based indices.
 * Supports "end" or "last" as the final page, and reversed ranges like "5-2".
 * @param {string} input
 * @param {number} pageCount
 * @returns {number[][]} list of groups, each group is a list of zero based page indices
 */
export function parseRanges(input, pageCount) {
  if (!input || !input.trim()) throw new Error('Please enter at least one page range.');
  const groups = [];
  for (const raw of input.split(/[,;]+/)) {
    const part = raw.trim().toLowerCase();
    if (!part) continue;
    const m = part.match(/^(\d+|end|last)\s*(?:[-–:]\s*(\d+|end|last))?$/);
    if (!m) throw new Error(`"${raw.trim()}" is not a valid page range.`);
    const toNum = (v) => (v === 'end' || v === 'last' ? pageCount : parseInt(v, 10));
    const a = toNum(m[1]);
    const b = m[2] !== undefined ? toNum(m[2]) : a;
    for (const n of [a, b]) {
      if (n < 1 || n > pageCount) throw new Error(`Page ${n} does not exist. This document has ${pageCount} pages.`);
    }
    const group = [];
    const step = a <= b ? 1 : -1;
    for (let i = a; step > 0 ? i <= b : i >= b; i += step) group.push(i - 1);
    groups.push(group);
  }
  if (!groups.length) throw new Error('Please enter at least one page range.');
  return groups;
}

/** Split a page count into chunks of a fixed size. */
export function chunkPages(pageCount, size) {
  const n = Math.max(1, Math.floor(size));
  const groups = [];
  for (let i = 0; i < pageCount; i += n) {
    groups.push(Array.from({ length: Math.min(n, pageCount - i) }, (_, k) => i + k));
  }
  return groups;
}

/** Human readable file size. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

/** Strip the extension of a file name. */
export function baseName(name = 'document.pdf') {
  return name.replace(/\.[^.]+$/, '') || 'document';
}

/** Make a safe file name from user text. */
export function safeName(name) {
  return String(name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'document';
}

/** Convert "#rrggbb" to {r,g,b} in the 0..1 range used by pdf-lib. */
export function hexToRgb01(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

/** Format a page number label from a template like "Page {n} of {total}". */
export function formatPageLabel(template, n, total) {
  return template.replace(/\{n\}/g, String(n)).replace(/\{total\}/g, String(total));
}

/** Compute the anchor point for text placed in one of nine positions on a page. */
export function anchorPosition(position, pageW, pageH, textW, textH, margin) {
  const [v, h] = position.split('-'); // e.g. "bottom-center"
  let x;
  if (h === 'left') x = margin;
  else if (h === 'right') x = pageW - margin - textW;
  else x = (pageW - textW) / 2;
  let y;
  if (v === 'top') y = pageH - margin - textH;
  else if (v === 'bottom') y = margin;
  else y = (pageH - textH) / 2;
  return { x, y };
}
