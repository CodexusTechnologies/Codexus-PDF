/**
 * Unicode text support for Codexus PDF.
 * Text is split into script runs and each run uses a bundled font that covers it,
 * with full OpenType shaping (Sinhala and Tamil conjuncts render correctly).
 */
import fontkit from '@cantoo/fontkit';
import { StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';

const FILES = {
  'sans': 'DejaVuSans.ttf',
  'sans-bold': 'DejaVuSans-Bold.ttf',
  'sinhala': 'NotoSansSinhala-Regular.ttf',
  'sinhala-bold': 'NotoSansSinhala-Bold.ttf',
  'tamil': 'NotoSansTamil-Regular.ttf',
  'tamil-bold': 'NotoSansTamil-Bold.ttf',
};

const STANDARD = {
  helvetica: StandardFonts.Helvetica,
  'helvetica-bold': StandardFonts.HelveticaBold,
  times: StandardFonts.TimesRoman,
  'times-bold': StandardFonts.TimesRomanBold,
  courier: StandardFonts.Courier,
  'courier-bold': StandardFonts.CourierBold,
};

const cache = new Map();
let loader = async (file) => {
  const url = new URL(`./fonts/${file}`, typeof document !== 'undefined' ? document.baseURI : 'http://localhost/');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Font ${file} could not be loaded.`);
  return new Uint8Array(await res.arrayBuffer());
};

/** Replace how font files are read (used by Node tests). */
export function setFontLoader(fn) { loader = fn; cache.clear(); }

async function fontBytes(key) {
  if (!cache.has(key)) cache.set(key, loader(FILES[key]));
  return cache.get(key);
}

/** Characters the 14 standard PDF fonts can encode (WinAnsi). */
const WIN_ANSI_EXTRA = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);
export function isWinAnsi(text) {
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c === 10 || c === 13 || c === 9) continue;
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) continue;
    if (WIN_ANSI_EXTRA.has(ch)) continue;
    return false;
  }
  return true;
}

function scriptOf(ch) {
  const c = ch.codePointAt(0);
  if (c >= 0x0d80 && c <= 0x0dff) return 'sinhala';
  if (c >= 0x0b80 && c <= 0x0bff) return 'tamil';
  if (c === 0x200c || c === 0x200d) return null; // joiners stay with the current run
  return 'sans';
}

/** Split text into runs of the same script. */
export function scriptRuns(text) {
  const runs = [];
  for (const ch of text) {
    let s = scriptOf(ch);
    const last = runs[runs.length - 1];
    if (s === null) s = last ? last.script : 'sans';
    // Spaces and punctuation join the run they sit in, so words are not broken up.
    if (last && (last.script === s || (/[\s.,:;!?'"()-]/.test(ch) && last.script !== 'sans'))) last.text += ch;
    else runs.push({ script: s, text: ch });
  }
  return runs;
}

/**
 * A text writer bound to one document. It embeds fonts on demand and caches them.
 * family: 'helvetica' | 'times' | 'courier' (used when the text is plain Latin), bold: boolean
 */
export function textWriter(doc) {
  doc.registerFontkit(fontkit);
  const embedded = new Map();
  const get = async (key) => {
    if (!embedded.has(key)) {
      embedded.set(key, STANDARD[key]
        ? doc.embedFont(STANDARD[key])
        : fontBytes(key).then((b) => doc.embedFont(b, { subset: true })));
    }
    return embedded.get(key);
  };

  async function layout(text, { family = 'helvetica', bold = false } = {}) {
    if (isWinAnsi(text)) {
      const key = `${family}${bold ? '-bold' : ''}`;
      return [{ text, font: await get(STANDARD[key] ? key : 'helvetica') }];
    }
    const out = [];
    for (const run of scriptRuns(text)) out.push({ text: run.text, font: await get(`${run.script}${bold ? '-bold' : ''}`) });
    return out;
  }

  return {
    /** The best single font for a piece of text (used for form field appearances). */
    async fontFor(text, bold = false) {
      const runs = scriptRuns(text);
      const main = runs.find((r) => r.script !== 'sans') || runs[0] || { script: 'sans' };
      return get(`${main.script}${bold ? '-bold' : ''}`);
    },
    /** Width of a single line of text in points. */
    async width(text, size, opts) {
      const runs = await layout(text, opts);
      return runs.reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);
    },
    /**
     * Draw one line. Rotation is in degrees, counter clockwise, around the start point.
     */
    async draw(page, text, { x, y, size, color = '#000000', opacity = 1, rotate = 0, family, bold }) {
      const runs = await layout(text, { family, bold });
      const rad = (rotate * Math.PI) / 180;
      let cx = x;
      let cy = y;
      const c = typeof color === 'string' ? hex(color) : color;
      for (const r of runs) {
        page.drawText(r.text, { x: cx, y: cy, size, font: r.font, color: rgb(c.r, c.g, c.b), opacity, rotate: degrees(rotate) });
        const w = r.font.widthOfTextAtSize(r.text, size);
        cx += Math.cos(rad) * w;
        cy += Math.sin(rad) * w;
      }
    },
  };
}

function hex(h) {
  const s = h.replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((x) => x + x).join('') : s, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}
