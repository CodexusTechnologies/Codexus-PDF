import { h, field, select, segmented, toggle, toast, run, resultPanel, dropZone, fileChip, modal } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { singleFileTool, toolHeader, openForRender } from './base.js';
import * as ops from '../core/pdf-ops.js';
import { renderPage } from '../core/render.js';
import { readFile, saveFile } from '../core/platform.js';
import { baseName, parseRanges } from '../core/utils.js';

const pdfOut = (name, data, note) => ({ name, data, mime: 'application/pdf', note });

/* OCR */
export const ocr = {
  id: 'ocr', title: 'Recognize Text (OCR)', icon: 'scan', tone: 'green', group: 'Convert',
  description: 'Turn scanned pages and photos into searchable, selectable PDF text in English, Sinhala or Tamil.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Recognize text', busyLabel: 'Recognizing text. This can take a little while',
      options(state) {
        const OCR_LANGUAGES = [['eng', 'English'], ['sin', 'Sinhala'], ['tam', 'Tamil']];
        state.langs = OCR_LANGUAGES.map(([code, label]) => { const t = toggle(label, code === 'eng'); t.code = code; return t; });
        state.quality = select([['150', 'Fast'], ['220', 'Balanced'], ['300', 'Most accurate']], '220');
        state.skip = toggle('Skip pages that already contain text', true);
        state.pages = h('input', { type: 'text', value: '1-end' });
        return h('div', { class: 'stack' },
          field('Document languages', h('div', { class: 'row wrap' }, ...state.langs)),
          h('div', { class: 'grid2' }, field('Accuracy', state.quality), field('Pages', state.pages)),
          state.skip,
          h('p', { class: 'muted small' }, 'The original look of every page is kept. An invisible text layer is added so you can search, select and copy the text.'));
      },
      async run(state, progress) {
        const langs = state.langs.filter((t) => t.input.checked).map((t) => t.code);
        if (!langs.length) throw new Error('Choose at least one language.');
        const { recognizeDocument } = await import('../core/ocr.js');
        const pages = parseRanges(state.pages.value, state.doc.numPages).flat().map((i) => i + 1);
        const res = await recognizeDocument(state.doc, { langs, dpi: Number(state.quality.value), pages, skipTextPages: state.skip.input.checked, onProgress: (f) => progress(f * 0.9) });
        if (!res.words.length) {
          if (res.skipped === pages.length) throw new Error('Every selected page already contains text, so no recognition was needed.');
          throw new Error('No text could be recognized. Try the Most accurate setting or check the languages.');
        }
        const data = await ops.addTextLayer(state.bytes, res.words);
        const text = res.texts.filter((t) => !t.skipped).map((t) => `Page ${t.page}\n\n${t.text}`).join('\n\n\n');
        state.wordCount = res.words.length;
        return [
          pdfOut(`${baseName(state.file.name)} searchable.pdf`, data, `${res.words.length.toLocaleString()} words recognized`),
          { name: `${baseName(state.file.name)} recognized text.txt`, data: new Blob([text], { type: 'text/plain' }), mime: 'text/plain' },
        ];
      },
      summary: (state) => `${state.wordCount.toLocaleString()} words are now searchable`,
    });
  },
};

/* PDF to Word */
export const toWord = {
  id: 'pdf-to-word', title: 'PDF to Word', icon: 'word', tone: 'blue', group: 'Convert',
  description: 'Convert a PDF into an editable Word document with headings, formatting and images.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Convert to Word', busyLabel: 'Converting to Word',
      options(state) {
        state.images = toggle('Include images', true);
        return h('div', { class: 'stack' }, state.images,
          h('p', { class: 'muted small' }, 'Text, headings, bold and italic styles, font sizes and page breaks are rebuilt as editable Word content. Very complex layouts such as multi column magazines or detailed tables may need some touching up. For scanned documents, run Recognize Text first.'));
      },
      async run(state, progress) {
        const { pdfToDocx } = await import('../core/to-word.js');
        const blob = await pdfToDocx(state.doc, { includeImages: state.images.input.checked, onProgress: progress });
        return [{ name: `${baseName(state.file.name)}.docx`, data: blob, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }];
      },
    });
  },
};

/* Header, footer and Bates numbering */
export const headerFooter = {
  id: 'header-footer', title: 'Header, Footer and Bates', icon: 'header', tone: 'blue', group: 'Edit',
  description: 'Add headers, footers, dates, file names and legal Bates numbers to every page.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Apply to all pages', busyLabel: 'Adding headers and footers',
      options(state) {
        const slot = (ph) => h('input', { type: 'text', placeholder: ph });
        state.slots = { header: { left: slot('Left'), center: slot('Center'), right: slot('Right') }, footer: { left: slot('Left'), center: slot('Center'), right: slot('Right') } };
        state.slots.header.right.value = '{date}';
        state.slots.footer.center.value = 'Page {n} of {total}';
        state.size = h('input', { type: 'number', value: '10', min: '6', max: '36' });
        state.color = h('input', { type: 'color', value: '#333333' });
        state.margin = h('input', { type: 'number', value: '28', min: '6', max: '144' });
        state.start = h('input', { type: 'number', value: '1', min: '0' });
        state.skip = toggle('Skip the first page');
        state.bates = toggle('Bates numbering');
        state.prefix = h('input', { type: 'text', value: 'CDX' });
        state.batesStart = h('input', { type: 'number', value: '1', min: '0' });
        state.digits = h('input', { type: 'number', value: '6', min: '1', max: '12' });
        const batesBox = h('div', { class: 'grid3', hidden: true }, field('Prefix', state.prefix), field('Start number', state.batesStart), field('Digits', state.digits));
        state.bates.input.addEventListener('change', () => {
          batesBox.hidden = !state.bates.input.checked;
          if (state.bates.input.checked && !state.slots.footer.right.value) state.slots.footer.right.value = '{bates}';
        });
        const insert = (token) => {
          const target = document.activeElement && document.activeElement.closest && document.activeElement.closest('.hf-grid') ? document.activeElement : state.slots.footer.center;
          target.value += token; target.focus();
        };
        const chip = (t, label) => h('button', { type: 'button', class: 'token', onmousedown: (e) => e.preventDefault(), onclick: () => insert(t) }, label);
        return h('div', { class: 'stack' },
          h('div', { class: 'hf-grid' },
            h('span', { class: 'field-label' }, 'Header'), state.slots.header.left, state.slots.header.center, state.slots.header.right,
            h('span', { class: 'field-label' }, 'Footer'), state.slots.footer.left, state.slots.footer.center, state.slots.footer.right),
          h('div', { class: 'row wrap' }, h('span', { class: 'muted small' }, 'Insert:'), chip('{n}', 'Page number'), chip('{total}', 'Page count'), chip('{date}', 'Date'), chip('{file}', 'File name'), chip('{bates}', 'Bates number')),
          h('div', { class: 'grid3' }, field('Font size', state.size), field('Color', state.color), field('Margin (points)', state.margin)),
          h('div', { class: 'grid3' }, field('First page number', state.start), state.skip),
          state.bates, batesBox);
      },
      async run(state) {
        const read = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.value]));
        const data = await ops.addHeaderFooter(state.bytes, {
          header: read(state.slots.header), footer: read(state.slots.footer),
          fontSize: Number(state.size.value) || 10, color: state.color.value, margin: Number(state.margin.value) || 28,
          startAt: Number(state.start.value) || 1, skipFirst: state.skip.input.checked, fileName: state.file.name,
          bates: state.bates.input.checked ? { prefix: state.prefix.value, start: state.batesStart.value, digits: state.digits.value } : null,
        });
        return [pdfOut(`${baseName(state.file.name)} with headers.pdf`, data)];
      },
    });
  },
};

/** Find the content box of a rendered page (non white pixels), as fractions of the page. */
function contentBounds(canvas) {
  const { width, height } = canvas;
  const d = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  let minX = width; let minY = height; let maxX = -1; let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
  }
  if (maxX < 0) return null;
  return { left: minX / width, top: minY / height, right: 1 - (maxX + 1) / width, bottom: 1 - (maxY + 1) / height };
}

/* Crop */
export const crop = {
  id: 'crop', title: 'Crop Pages', icon: 'crop', tone: 'violet', group: 'Organize',
  description: 'Trim page edges by exact margins, or remove white borders automatically.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Crop pages', busyLabel: 'Cropping',
      options(state) {
        state.mode = 'auto';
        const mm = (v) => h('input', { type: 'number', value: String(v), min: '0', step: '1' });
        state.m = { top: mm(10), right: mm(10), bottom: mm(10), left: mm(10) };
        state.pad = mm(5);
        state.pages = h('input', { type: 'text', value: '1-end' });
        const preview = h('div', { class: 'crop-preview' });
        const canvas = h('canvas', {});
        const box = h('div', { class: 'crop-box' });
        preview.append(canvas, box);
        let vp = null;
        renderPage(state.doc, 1, canvas, { scale: 1, maxWidth: 260 }).then((v) => { vp = v; draw(); });
        const manual = h('div', { class: 'grid2', hidden: true },
          field('Top (mm)', state.m.top), field('Bottom (mm)', state.m.bottom), field('Left (mm)', state.m.left), field('Right (mm)', state.m.right));
        const auto = h('div', {}, field('Keep a border of (mm)', state.pad));
        const draw = () => {
          if (!vp) return;
          const k = vp.scale * (72 / 25.4);
          if (state.mode === 'manual') {
            Object.assign(box.style, { left: `${state.m.left.value * k}px`, right: `${state.m.right.value * k}px`, top: `${state.m.top.value * k}px`, bottom: `${state.m.bottom.value * k}px`, display: 'block' });
          } else {
            const b = contentBounds(canvas);
            const p = state.pad.value * k;
            if (!b) { box.style.display = 'none'; return; }
            const W = canvas.clientWidth; const H = canvas.clientHeight;
            Object.assign(box.style, { left: `${Math.max(0, b.left * W - p)}px`, right: `${Math.max(0, b.right * W - p)}px`, top: `${Math.max(0, b.top * H - p)}px`, bottom: `${Math.max(0, b.bottom * H - p)}px`, display: 'block' });
          }
        };
        [...Object.values(state.m), state.pad].forEach((i) => i.addEventListener('input', draw));
        return h('div', { class: 'crop-layout' }, preview, h('div', { class: 'stack' },
          field('Mode', segmented([['auto', 'Remove white borders'], ['manual', 'Exact margins']], 'auto', (v) => { state.mode = v; manual.hidden = v !== 'manual'; auto.hidden = v !== 'auto'; draw(); })),
          auto, manual, field('Pages', state.pages),
          h('p', { class: 'muted small' }, 'Cropping hides the trimmed area in every PDF reader. Use Redact to permanently remove sensitive content.')));
      },
      async run(state, progress) {
        const idx = parseRanges(state.pages.value, state.doc.numPages).flat();
        const MM = 72 / 25.4;
        if (state.mode === 'manual') {
          const m = Object.fromEntries(Object.entries(state.m).map(([k, v]) => [k, (Number(v.value) || 0) * MM]));
          return [pdfOut(`${baseName(state.file.name)} cropped.pdf`, await ops.cropPdf(state.bytes, m, idx))];
        }
        // Automatic: measure each page and crop it individually.
        let bytes = state.bytes;
        const pad = (Number(state.pad.value) || 0) * MM;
        for (let k = 0; k < idx.length; k++) {
          const i = idx[k];
          const c = document.createElement('canvas');
          const vp = await renderPage(state.doc, i + 1, c, { scale: 0.75 });
          const b = contentBounds(c);
          if (b) {
            const W = vp.width / 0.75; const H = vp.height / 0.75;
            bytes = await ops.cropPdf(bytes, {
              left: Math.max(0, b.left * W - pad), right: Math.max(0, b.right * W - pad),
              top: Math.max(0, b.top * H - pad), bottom: Math.max(0, b.bottom * H - pad),
            }, [i]);
          }
          progress((k + 1) / idx.length);
        }
        return [pdfOut(`${baseName(state.file.name)} cropped.pdf`, bytes)];
      },
    });
  },
};

/* Flatten */
export const flatten = {
  id: 'flatten', title: 'Flatten PDF', icon: 'layers', tone: 'slate', group: 'Optimize',
  description: 'Lock form answers into the page so they look the same everywhere and cannot be changed.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Flatten', busyLabel: 'Flattening',
      options: () => h('p', { class: 'muted' }, 'All form fields become ordinary page content. Use this before sending a completed form.'),
      async run(state) { return [pdfOut(`${baseName(state.file.name)} flattened.pdf`, await ops.flattenPdf(state.bytes))]; },
    });
  },
};

/* Remove hidden information */
export const sanitize = {
  id: 'sanitize', title: 'Remove Hidden Data', icon: 'eraser', tone: 'slate', group: 'Security',
  description: 'Strip author names, metadata, scripts, attachments and automatic actions before sharing.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Remove hidden data', busyLabel: 'Cleaning',
      options: () => h('ul', { class: 'checklist' },
        ...['Document properties such as author, title and software', 'XMP metadata', 'JavaScript and automatic actions', 'Embedded files and file attachments'].map((t) => h('li', { html: `${icon('check', 16)}<span>${t}</span>` }))),
      async run(state) { return [pdfOut(`${baseName(state.file.name)} clean.pdf`, await ops.sanitizePdf(state.bytes))]; },
    });
  },
};

/* Bookmarks */
export const bookmarks = {
  id: 'bookmarks', title: 'Bookmarks', icon: 'bookmark', tone: 'violet', group: 'Organize',
  description: 'Create, rename, nest and reorder the bookmarks readers use to jump through a document.',
  render(el) {
    singleFileTool(el, {
      tool: this, needsRender: true, actionLabel: 'Save bookmarks', busyLabel: 'Saving bookmarks',
      options(state) {
        state.items = [];
        const list = h('div', { class: 'bm-list' });
        const n = state.doc.numPages;
        const flatten = (items, level = 0) => items.flatMap((it) => [{ title: it.title, page: Math.max(1, it.pageIndex + 1), level }, ...flatten(it.children || [], level + 1)]);
        const draw = () => {
          list.innerHTML = '';
          if (!state.items.length) list.append(h('p', { class: 'muted' }, 'This document has no bookmarks yet. Add the first one below.'));
          state.items.forEach((it, i) => {
            const title = h('input', { type: 'text', value: it.title, oninput: (e) => { it.title = e.target.value; } });
            const page = h('input', { type: 'number', min: '1', max: String(n), value: String(it.page), class: 'bm-page', oninput: (e) => { it.page = Math.min(n, Math.max(1, Number(e.target.value) || 1)); } });
            list.append(h('div', { class: 'bm-row', style: { paddingLeft: `${it.level * 28}px` } },
              title, h('span', { class: 'muted small' }, 'Page'), page,
              h('button', { class: 'icon-btn', type: 'button', title: 'Move out', html: icon('chevronLeft', 16), onclick: () => { it.level = Math.max(0, it.level - 1); draw(); } }),
              h('button', { class: 'icon-btn', type: 'button', title: 'Move in', html: icon('chevronRight', 16), onclick: () => { const prev = state.items[i - 1]; if (prev && it.level <= prev.level) { it.level++; draw(); } } }),
              h('button', { class: 'icon-btn', type: 'button', title: 'Move up', html: icon('chevronLeft', 16), style: { transform: 'rotate(90deg)' }, onclick: () => { if (i > 0) { [state.items[i - 1], state.items[i]] = [state.items[i], state.items[i - 1]]; draw(); } } }),
              h('button', { class: 'icon-btn danger', type: 'button', title: 'Delete', html: icon('trash', 16), onclick: () => { state.items.splice(i, 1); draw(); } })));
          });
        };
        ops.getBookmarks(state.bytes).then((tree) => { state.items = flatten(tree); draw(); }).catch((e) => toast(e.message, 'error'));
        const add = h('button', { class: 'btn btn-small', type: 'button', html: `${icon('plus', 16)}<span>Add bookmark</span>`, onclick: () => { state.items.push({ title: `Section ${state.items.length + 1}`, page: 1, level: 0 }); draw(); } });
        const fromPages = h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => { state.items = Array.from({ length: n }, (_, i) => ({ title: `Page ${i + 1}`, page: i + 1, level: 0 })); draw(); } }, 'One per page');
        draw();
        return h('div', { class: 'stack' }, list, h('div', { class: 'row' }, add, fromPages));
      },
      async run(state) {
        // Convert the flat list with levels back into a tree.
        const root = []; const stack = [{ level: -1, children: root }];
        for (const it of state.items) {
          const node = { title: it.title || 'Untitled', pageIndex: it.page - 1, children: [] };
          while (stack[stack.length - 1].level >= it.level) stack.pop();
          stack[stack.length - 1].children.push(node);
          stack.push({ level: it.level, children: node.children });
        }
        return [pdfOut(state.file.name.replace(/\.pdf$/i, '') + ' bookmarked.pdf', await ops.setBookmarks(state.bytes, root), `${state.items.length} bookmarks`)];
      },
    });
  },
};

/* Certificate digital signature */
export const digitalSign = {
  id: 'digital-signature', title: 'Digital Signature', icon: 'certificate', tone: 'red', group: 'Security',
  description: 'Sign with a certificate (.p12 or .pfx) so anyone can verify who signed and that nothing changed since.',
  render(el) {
    el.append(toolHeader(this));
    const body = h('div', { class: 'tool-body' });
    el.append(body);
    const state = {};
    const start = () => {
      body.innerHTML = '';
      body.append(dropZone({ title: 'Choose the PDF to sign', onFiles: async ([file]) => {
        state.file = file; state.bytes = await readFile(file);
        state.doc = await run('Opening document', () => openForRender(state.bytes, file.name));
        if (state.doc) options();
      } }));
    };
    const options = () => {
      body.innerHTML = '';
      const certInput = h('input', { type: 'file', accept: '.p12,.pfx,application/x-pkcs12', hidden: true });
      const certLabel = h('span', { class: 'muted' }, 'No certificate chosen');
      certInput.addEventListener('change', async () => { const f = certInput.files[0]; if (!f) return; state.cert = await readFile(f); certLabel.textContent = f.name; });
      const pw = h('input', { type: 'password', placeholder: 'Certificate password', autocomplete: 'off' });
      const reason = h('input', { type: 'text', placeholder: 'For example: I approve this document' });
      const location = h('input', { type: 'text', placeholder: 'For example: Colombo, Sri Lanka' });
      const visible = toggle('Show a visible signature block on the page', true);
      const pos = select([['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['top-right', 'Top right'], ['top-left', 'Top left']], 'bottom-right');
      const pageSel = select([['last', 'Last page'], ['first', 'First page']], 'last');
      const createId = h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => newDigitalId((bytes, name, password) => { state.cert = bytes; certLabel.textContent = name; pw.value = password; }) }, 'Create a new digital ID');
      const go = h('button', { class: 'btn btn-primary btn-large', type: 'button', html: `${icon('certificate', 20)}<span>Sign document</span>` });
      go.addEventListener('click', async () => {
        if (!state.cert) { toast('Choose your certificate file first, or create a new digital ID.', 'error'); return; }
        const { signWithCertificate } = await import('../core/digital-sign.js');
        const res = await run('Signing', async () => {
          let vis = null;
          if (visible.input.checked) {
            const idx = pageSel.value === 'last' ? state.doc.numPages - 1 : 0;
            const pg = await state.doc.getPage(idx + 1);
            const [x0, y0, x1, y1] = pg.view;
            const w = 200; const hh = 64; const m = 36;
            const [v, hz] = pos.value.split('-');
            vis = { pageIndex: idx, width: w, height: hh, x: hz === 'left' ? x0 + m : x1 - m - w, y: v === 'top' ? y1 - m - hh : y0 + m };
          }
          return signWithCertificate(state.bytes, state.cert, { passphrase: pw.value, reason: reason.value, location: location.value, visible: vis });
        });
        if (!res) return;
        body.innerHTML = '';
        body.append(resultPanel([pdfOut(`${baseName(state.file.name)} signed.pdf`, res.bytes, `signed by ${res.signer.name}`)], {
          summary: res.signer.selfSigned
            ? 'Signed with a self issued digital ID. Readers will show who signed and confirm that nothing changed. For automatic trust in every reader, use a certificate from a trusted certificate authority.'
            : `Signed by ${res.signer.name}${res.signer.issuer ? `, certificate issued by ${res.signer.issuer}` : ''}.`,
          onReset: start,
        }));
      });
      body.append(
        fileChip(state.file, `${state.doc.numPages} pages`, start),
        h('section', { class: 'panel stack' },
          field('Certificate', h('div', { class: 'row wrap' }, h('button', { class: 'btn btn-small', type: 'button', onclick: () => certInput.click() }, 'Choose .p12 or .pfx'), certLabel, createId, certInput)),
          h('div', { class: 'grid2' }, field('Certificate password', pw), field('Reason', reason), field('Location', location)),
          visible, h('div', { class: 'grid2' }, field('Page', pageSel), field('Position', pos)),
          h('p', { class: 'muted small' }, 'Sign as the very last step. Any later change, even by another app, will show the signature as broken.')),
        h('div', { class: 'actions' }, go));
    };
    start();
  },
};

/** Dialog to create a self issued digital ID. */
async function newDigitalId(onCreated) {
  const name = h('input', { type: 'text', placeholder: 'Full name' });
  const org = h('input', { type: 'text', placeholder: 'Organization (optional)' });
  const email = h('input', { type: 'text', placeholder: 'Email (optional)' });
  const country = h('input', { type: 'text', placeholder: 'Country code, for example LK', maxlength: '2' });
  const pw = h('input', { type: 'password', placeholder: 'Password (at least 6 characters)' });
  const ok = await modal({ title: 'Create a digital ID', body: h('div', { class: 'stack' }, h('p', { class: 'muted small' }, 'A digital ID is a certificate and private key in one password protected file. Keep it safe and use it for all your signatures.'), name, org, email, country, pw), confirmText: 'Create' });
  if (!ok) return;
  const { createDigitalId } = await import('../core/digital-sign.js');
  const bytes = await run('Creating your digital ID', () => createDigitalId({ name: name.value.trim(), organization: org.value.trim(), email: email.value.trim(), country: country.value.trim(), password: pw.value }));
  if (!bytes) return;
  const fileName = `${name.value.trim() || 'Digital ID'}.p12`;
  onCreated(bytes, fileName, pw.value);
  const m = await saveFile(bytes, fileName, 'application/x-pkcs12');
  toast(m ? 'Digital ID created. Keep a copy of the file somewhere safe.' : 'Digital ID created', 'ok', 6000);
}
