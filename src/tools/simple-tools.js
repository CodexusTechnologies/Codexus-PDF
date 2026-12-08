import { h, field, select, segmented, toggle } from '../ui/components.js';
import { singleFileTool } from './base.js';
import * as ops from '../core/pdf-ops.js';
import { pagesToImages, extractText, rasterCompress } from '../core/render.js';
import { baseName, parseRanges, chunkPages, formatBytes } from '../core/utils.js';

const pdfOut = (name, data, note) => ({ name, data, mime: 'application/pdf', note });

/* Split */
export const split = {
  id: 'split', title: 'Split PDF', icon: 'split', tone: 'violet', group: 'Organize',
  description: 'Cut one PDF into several files by page ranges, fixed page counts or single pages.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Split PDF', busyLabel: 'Splitting',
      options(state) {
        state.mode = 'ranges';
        const ranges = h('input', { type: 'text', value: `1-${Math.ceil(state.doc.numPages / 2)}, ${Math.ceil(state.doc.numPages / 2) + 1}-end`, placeholder: 'e.g. 1-3, 4-6, 7-end' });
        const every = h('input', { type: 'number', min: '1', value: '1' });
        const rangeField = field('Page ranges', ranges, 'Each range becomes its own file. Use "end" for the last page.');
        const everyField = field('Pages per file', every);
        everyField.hidden = true;
        state.ranges = ranges; state.every = every;
        return h('div', { class: 'stack' },
          field('Split mode', segmented([['ranges', 'By ranges'], ['every', 'Every N pages']], 'ranges', (v) => {
            state.mode = v; rangeField.hidden = v !== 'ranges'; everyField.hidden = v !== 'every';
          })),
          rangeField, everyField);
      },
      async run(state) {
        const n = state.doc.numPages;
        const groups = state.mode === 'ranges' ? parseRanges(state.ranges.value, n) : chunkPages(n, Number(state.every.value));
        const files = await ops.splitPdf(state.bytes, groups);
        const b = baseName(state.file.name);
        return files.map((data, i) => {
          const g = groups[i];
          const label = g.length === 1 ? `page ${g[0] + 1}` : `pages ${g[0] + 1} to ${g[g.length - 1] + 1}`;
          return pdfOut(`${b} ${label}.pdf`, data, `${g.length} page${g.length > 1 ? 's' : ''}`);
        });
      },
    });
  },
};

/* Extract pages */
export const extract = {
  id: 'extract', title: 'Extract Pages', icon: 'copy', tone: 'violet', group: 'Organize',
  description: 'Pick exactly the pages you need and save them as a new PDF.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Extract pages', busyLabel: 'Extracting',
      options(state) {
        state.input = h('input', { type: 'text', value: '1', placeholder: 'e.g. 1, 3, 5-7' });
        return field('Pages to keep', state.input, `This document has ${state.doc.numPages} pages.`);
      },
      async run(state) {
        const idx = parseRanges(state.input.value, state.doc.numPages).flat();
        return [pdfOut(`${baseName(state.file.name)} extract.pdf`, await ops.extractPages(state.bytes, idx), `${idx.length} pages`)];
      },
    });
  },
};

/* Compress */
export const compress = {
  id: 'compress', title: 'Compress PDF', icon: 'compress', tone: 'green', group: 'Optimize',
  description: 'Make files smaller for email and upload, with a choice between perfect quality and maximum savings.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Compress PDF', busyLabel: 'Compressing',
      options(state) {
        state.level = 'balanced';
        return h('div', { class: 'stack' },
          field('Compression level', segmented([
            ['lossless', 'Lossless'], ['balanced', 'Balanced'], ['strong', 'Strong'],
          ], 'balanced', (v) => { state.level = v; })),
          h('p', { class: 'muted small' }, 'Lossless keeps every detail and selectable text. Balanced and Strong re render pages as optimized images for the biggest savings, which is ideal for scans and photos.'));
      },
      async run(state, progress) {
        let data;
        if (state.level === 'lossless') data = await ops.optimizePdf(state.bytes);
        else data = await rasterCompress(state.doc, state.level === 'strong' ? { dpi: 90, quality: 0.5, onProgress: progress } : { dpi: 130, quality: 0.7, onProgress: progress });
        if (data.length >= state.bytes.length) data = state.bytes;
        const saved = Math.max(0, 1 - data.length / state.bytes.length);
        return [pdfOut(`${baseName(state.file.name)} compressed.pdf`, data, saved > 0 ? `${Math.round(saved * 100)}% smaller` : 'already optimal')];
      },
      summary: (state, out) => `${formatBytes(state.bytes.length)} became ${formatBytes(out[0].data.length)}`,
    });
  },
};

/* PDF to images */
export const toImages = {
  id: 'pdf-to-image', title: 'PDF to Images', icon: 'toImage', tone: 'amber', group: 'Convert',
  description: 'Turn every page into a sharp PNG, JPG or WEBP image.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Convert to images', busyLabel: 'Rendering pages',
      options(state) {
        state.format = select([['png', 'PNG (best quality)'], ['jpeg', 'JPG (smaller)'], ['webp', 'WEBP (modern)']], 'png');
        state.dpi = select([['72', '72 DPI (screen)'], ['150', '150 DPI (standard)'], ['300', '300 DPI (print)']], '150');
        state.pages = h('input', { type: 'text', value: '1-end' });
        return h('div', { class: 'grid2' }, field('Format', state.format), field('Resolution', state.dpi), field('Pages', state.pages));
      },
      async run(state, progress) {
        const pages = parseRanges(state.pages.value, state.doc.numPages).flat().map((i) => i + 1);
        const fmt = state.format.value;
        const imgs = await pagesToImages(state.doc, { format: fmt, dpi: Number(state.dpi.value), pages, onProgress: progress });
        const ext = fmt === 'jpeg' ? 'jpg' : fmt;
        return imgs.map((im) => ({ name: `${baseName(state.file.name)} page ${im.page}.${ext}`, data: im.blob, mime: `image/${fmt}` }));
      },
    });
  },
};

/* PDF to text */
export const toText = {
  id: 'pdf-to-text', title: 'PDF to Text', icon: 'text', tone: 'amber', group: 'Convert',
  description: 'Pull all readable text out of a PDF into a clean text file.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Extract text', busyLabel: 'Reading text',
      options() { return null; },
      async run(state, progress) {
        const pages = await extractText(state.doc, progress);
        const txt = pages.map((t, i) => `Page ${i + 1}\n\n${t}`).join('\n\n\n');
        const words = txt.split(/\s+/).filter(Boolean).length;
        return [{ name: `${baseName(state.file.name)}.txt`, data: new Blob([txt], { type: 'text/plain' }), mime: 'text/plain', note: `${words.toLocaleString()} words` }];
      },
    });
  },
};

/* Watermark */
export const watermark = {
  id: 'watermark', title: 'Watermark', icon: 'watermark', tone: 'blue', group: 'Edit',
  description: 'Stamp text such as CONFIDENTIAL or DRAFT across every page.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Add watermark', busyLabel: 'Adding watermark',
      options(state) {
        state.text = h('input', { type: 'text', value: 'CONFIDENTIAL', maxlength: '80' });
        state.size = h('input', { type: 'range', min: '16', max: '140', value: '64' });
        state.opacity = h('input', { type: 'range', min: '5', max: '80', value: '18' });
        state.rotation = select([['45', 'Diagonal'], ['0', 'Horizontal'], ['90', 'Vertical']], '45');
        state.color = h('input', { type: 'color', value: '#d32f4f' });
        state.position = select([['middle-center', 'Center'], ['top-center', 'Top'], ['bottom-center', 'Bottom']], 'middle-center');
        state.tile = toggle('Repeat across the page');
        return h('div', { class: 'grid2' },
          field('Text', state.text), field('Color', state.color),
          field('Size', state.size), field('Opacity', state.opacity),
          field('Angle', state.rotation), field('Position', state.position), state.tile);
      },
      async run(state) {
        const data = await ops.addWatermark(state.bytes, {
          text: state.text.value || 'CONFIDENTIAL', fontSize: Number(state.size.value), opacity: Number(state.opacity.value) / 100,
          rotation: Number(state.rotation.value), color: state.color.value, position: state.position.value, tile: state.tile.input.checked,
        });
        return [pdfOut(`${baseName(state.file.name)} watermarked.pdf`, data)];
      },
    });
  },
};

/* Page numbers */
export const pageNumbers = {
  id: 'page-numbers', title: 'Page Numbers', icon: 'numbers', tone: 'blue', group: 'Edit',
  description: 'Number your pages with your own style, position and starting number.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Add page numbers', busyLabel: 'Numbering pages',
      options(state) {
        state.template = select([['{n}', '1'], ['Page {n}', 'Page 1'], ['Page {n} of {total}', 'Page 1 of 9'], ['{n} / {total}', '1 / 9'], ['({n})', '(1)']], 'Page {n} of {total}');
        state.position = select([
          ['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'],
          ['top-center', 'Top center'], ['top-right', 'Top right'], ['top-left', 'Top left']], 'bottom-center');
        state.start = h('input', { type: 'number', value: '1', min: '0' });
        state.size = h('input', { type: 'number', value: '11', min: '6', max: '48' });
        state.skip = toggle('Skip the cover page');
        return h('div', { class: 'grid2' }, field('Style', state.template), field('Position', state.position), field('Start at', state.start), field('Font size', state.size), state.skip);
      },
      async run(state) {
        const data = await ops.addPageNumbers(state.bytes, {
          template: state.template.value, position: state.position.value, startAt: Number(state.start.value) || 1,
          fontSize: Number(state.size.value) || 11, skipFirst: state.skip.input.checked,
        });
        return [pdfOut(`${baseName(state.file.name)} numbered.pdf`, data)];
      },
    });
  },
};

/* Rotate */
export const rotate = {
  id: 'rotate', title: 'Rotate PDF', icon: 'rotate', tone: 'violet', group: 'Organize',
  description: 'Turn all pages, or only the ones you choose, the right way up.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Rotate pages', busyLabel: 'Rotating',
      options(state) {
        state.angle = 90;
        state.pages = h('input', { type: 'text', value: '1-end' });
        return h('div', { class: 'stack' },
          field('Direction', segmented([[90, 'Right 90°'], [180, '180°'], [270, 'Left 90°']], 90, (v) => { state.angle = v; })),
          field('Pages', state.pages));
      },
      async run(state) {
        const idx = parseRanges(state.pages.value, state.doc.numPages).flat();
        return [pdfOut(`${baseName(state.file.name)} rotated.pdf`, await ops.rotatePdf(state.bytes, state.angle, idx))];
      },
    });
  },
};

/* Protect */
export const protect = {
  id: 'protect', title: 'Protect PDF', icon: 'lock', tone: 'slate', group: 'Security',
  description: 'Lock a PDF with a password and control printing, copying and editing.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Protect PDF', busyLabel: 'Encrypting',
      options(state) {
        state.pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Password to open' });
        state.pw2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Repeat password' });
        state.owner = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Optional' });
        state.print = toggle('Allow printing', true);
        state.copy = toggle('Allow copying text');
        state.modify = toggle('Allow editing');
        return h('div', { class: 'grid2' }, field('Password', state.pw), field('Confirm password', state.pw2),
          field('Permissions password', state.owner, 'Optional. Needed to change permissions later. If empty, a strong random one is used.'), h('div', { class: 'stack' }, state.print, state.copy, state.modify));
      },
      async run(state) {
        if (!state.pw.value) throw new Error('Please choose a password.');
        if (state.pw.value !== state.pw2.value) throw new Error('The two passwords do not match.');
        const data = await ops.protectPdf(state.bytes, {
          userPassword: state.pw.value, ownerPassword: state.owner.value,
          allowPrinting: state.print.input.checked, allowCopying: state.copy.input.checked, allowModifying: state.modify.input.checked,
        });
        return [pdfOut(`${baseName(state.file.name)} protected.pdf`, data, 'AES 256 protected')];
      },
    });
  },
};

/* Unlock */
export const unlock = {
  id: 'unlock', title: 'Unlock PDF', icon: 'unlock', tone: 'slate', group: 'Security',
  description: 'Remove the password from a PDF you are allowed to open.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Unlock PDF', busyLabel: 'Unlocking',
      options(state) {
        state.pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
        state.owner = toggle('I own this document or have permission to remove its restrictions');
        const pwField = field('Password', state.pw, 'Only unlock documents you own or have permission to change.');
        const wrap = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Checking the protection'));
        ops.protectionOf(state.bytes).then((kind) => {
          state.kind = kind;
          wrap.innerHTML = '';
          if (kind === 'none') wrap.append(h('p', { class: 'muted' }, 'This PDF is not protected. There is nothing to unlock.'));
          else if (kind === 'restricted') wrap.append(h('p', { class: 'muted' }, 'This PDF opens without a password, but its owner has restricted printing, copying or editing.'), state.owner, field('Owner password (if you have it)', state.pw));
          else wrap.append(pwField);
        });
        return wrap;
      },
      async run(state) {
        if (state.kind === 'restricted' && !state.pw.value && !state.owner.input.checked) throw new Error('Please confirm that you own this document or have permission to change it.');
        return [pdfOut(`${baseName(state.file.name)} unlocked.pdf`, await ops.unlockPdf(state.bytes, state.pw.value, { confirmOwner: state.owner.input.checked }))];
      },
    });
  },
};

/* Properties */
export const metadata = {
  id: 'properties', title: 'Properties', icon: 'info', tone: 'slate', group: 'Optimize',
  description: 'View and edit the title, author, subject and keywords stored inside a PDF.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Save properties', busyLabel: 'Saving',
      options(state) {
        const wrap = h('div', { class: 'grid2' }, h('p', { class: 'muted' }, 'Reading properties'));
        ops.getMetadata(state.bytes).then((m) => {
          wrap.innerHTML = '';
          state.inputs = {};
          for (const [k, label] of [['title', 'Title'], ['author', 'Author'], ['subject', 'Subject'], ['keywords', 'Keywords'], ['creator', 'Creator app']]) {
            state.inputs[k] = h('input', { type: 'text', value: m[k] || '' });
            wrap.append(field(label, state.inputs[k]));
          }
          const fmt = (d) => (d ? d.toLocaleString() : 'Unknown');
          wrap.append(h('div', { class: 'meta-box' },
            h('div', {}, h('b', {}, 'Pages '), String(m.pages)),
            h('div', {}, h('b', {}, 'Created '), fmt(m.created)),
            h('div', {}, h('b', {}, 'Modified '), fmt(m.modified)),
            h('div', {}, h('b', {}, 'Producer '), m.producer || 'Unknown'),
            h('div', {}, h('b', {}, 'Bookmarks '), String(m.bookmarks)),
            h('div', {}, h('b', {}, 'Form fields '), String(m.fields))));
        }).catch((e) => { wrap.innerHTML = ''; wrap.append(h('p', { class: 'error' }, e.message)); });
        return wrap;
      },
      async run(state) {
        const meta = Object.fromEntries(Object.entries(state.inputs || {}).map(([k, v]) => [k, v.value]));
        return [pdfOut(state.file.name, await ops.setMetadata(state.bytes, meta))];
      },
    });
  },
};
