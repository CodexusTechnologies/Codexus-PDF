import { h, dropZone, run, toast, modal, segmented } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { openForRender } from './base.js';
import { applyAnnotations, addFormFields, replacePagesWithImages } from '../core/pdf-ops.js';
import { renderPage, renderThumb, openDocument } from '../core/render.js';
import { readFile, saveFile } from '../core/platform.js';
import { baseName } from '../core/utils.js';

const TOOLS = [
  ['select', 'pointer', 'Select and move'],
  ['text', 'text', 'Add text'],
  ['highlight', 'highlight', 'Highlight'],
  ['rect', 'square', 'Rectangle'],
  ['ink', 'pen', 'Draw'],
  ['signature', 'sign', 'Signature'],
  ['image', 'image', 'Image'],
  ['redact', 'redact', 'Redact (permanently remove)'],
  ['field', 'field', 'Form field'],
];

const FIELD_TYPES = [['text', 'Text box'], ['multiline', 'Paragraph box'], ['checkbox', 'Check box'], ['dropdown', 'Drop down list']];

/* Signature creator: draw with finger, mouse or pen, or type a name. Returns PNG bytes and size. */
async function createSignature() {
  let mode = 'draw';
  const pad = h('canvas', { class: 'sig-pad', width: '600', height: '220' });
  const ctx = pad.getContext('2d');
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#13235b';
  let drawing = false; let has = false;
  const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height)]; };
  pad.addEventListener('pointerdown', (e) => { drawing = true; has = true; pad.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); });
  pad.addEventListener('pointermove', (e) => { if (!drawing) return; ctx.lineTo(...pos(e)); ctx.stroke(); });
  pad.addEventListener('pointerup', () => { drawing = false; });
  const typed = h('input', { type: 'text', placeholder: 'Type your name', class: 'sig-typed' });
  const typedWrap = h('div', { hidden: true }, typed);
  const color = h('input', { type: 'color', value: '#13235b' });
  color.addEventListener('input', () => { ctx.strokeStyle = color.value; typed.style.color = color.value; });
  const clear = h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => { ctx.clearRect(0, 0, pad.width, pad.height); has = false; } }, 'Clear');
  const body = h('div', { class: 'stack' },
    segmented([['draw', 'Draw'], ['type', 'Type']], 'draw', (v) => { mode = v; pad.hidden = v !== 'draw'; clear.hidden = v !== 'draw'; typedWrap.hidden = v !== 'type'; }),
    pad, typedWrap, h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Ink color'), color, clear));
  const ok = await modal({ title: 'Create your signature', body, confirmText: 'Use signature' });
  if (!ok) return null;
  let out;
  if (mode === 'type') {
    if (!typed.value.trim()) return null;
    out = document.createElement('canvas');
    const c = out.getContext('2d');
    const font = '72px "Segoe Script", "Brush Script MT", "Snell Roundhand", "Apple Chancery", cursive';
    c.font = font;
    const w = Math.ceil(c.measureText(typed.value).width) + 40;
    out.width = w; out.height = 120;
    c.font = font; c.fillStyle = color.value; c.textBaseline = 'middle';
    c.fillText(typed.value, 20, 62);
  } else {
    if (!has) return null;
    out = trimCanvas(pad);
  }
  const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob), width: out.width, height: out.height, format: 'png' };
}

function trimCanvas(src) {
  const { width, height } = src;
  const data = src.getContext('2d').getImageData(0, 0, width, height).data;
  let minX = width; let minY = height; let maxX = 0; let maxY = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 10) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
  }
  const pad = 8;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad); maxX = Math.min(width, maxX + pad); maxY = Math.min(height, maxY + pad);
  const out = document.createElement('canvas');
  out.width = Math.max(1, maxX - minX); out.height = Math.max(1, maxY - minY);
  out.getContext('2d').drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

async function pickImage() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg' });
    input.addEventListener('change', async () => {
      const f = input.files[0]; if (!f) return resolve(null);
      const bytes = await readFile(f);
      const url = URL.createObjectURL(f);
      const img = new Image();
      img.onload = () => resolve({ bytes, url, width: img.naturalWidth, height: img.naturalHeight, format: f.type === 'image/png' ? 'png' : 'jpg' });
      img.src = url;
    });
    input.click();
  });
}

const MODES = {
  edit: { title: 'Edit and annotate', text: 'Add text, highlights, shapes, drawings, images and signatures to any PDF. Search the document with Ctrl or Cmd and F.' },
  signature: { title: 'Sign a PDF', text: 'Draw or type your signature and place it anywhere. Nothing is uploaded.' },
  redact: { title: 'Redact a PDF', text: 'Draw boxes over names, numbers or anything private. On saving, the covered content is removed for good, not just hidden.' },
  field: { title: 'Prepare a form', text: 'Draw text boxes, check boxes and drop down lists to turn any PDF into a fillable form.' },
};

function createEditor(container, { startWith } = {}) {
  const body = h('div', { class: 'editor-wrap' });
  container.append(body);

  const start = () => {
    body.innerHTML = '';
    body.append(h('div', { class: 'editor-empty' },
      h('h1', {}, MODES[startWith || 'edit'].title),
      h('p', { class: 'muted' }, MODES[startWith || 'edit'].text),
      dropZone({ onFiles: async ([file]) => {
        const bytes = await readFile(file);
        const doc = await run('Opening document', () => openForRender(bytes, file.name));
        if (doc) open(file, bytes, doc);
      } })));
  };

  const open = async (file, bytes, doc) => {
    body.innerHTML = '';
    const state = { tool: startWith || 'select', color: '#d32f4f', size: 16, scale: 1, annotations: [], history: [], selected: null, pending: null, fieldType: 'text' };
    const pages = []; // { n, vp1, el, canvas, layer, rendered }

    /* Toolbar */
    const toolBtns = {};
    const toolGroup = h('div', { class: 'ed-tools' });
    for (const [id, ic, label] of TOOLS) {
      const b = h('button', { class: 'ed-btn', type: 'button', title: label, 'aria-label': label, html: icon(ic, 20) });
      b.addEventListener('click', () => setTool(id));
      toolBtns[id] = b; toolGroup.append(b);
    }
    const color = h('input', { type: 'color', value: state.color, title: 'Color' });
    color.addEventListener('input', () => { state.color = color.value; if (state.selected) restyle(state.selected, { color: color.value }); });
    const size = h('select', { title: 'Size' }, ...[10, 12, 14, 16, 20, 24, 32, 48].map((s) => h('option', { value: s, selected: s === 16 || undefined }, `${s}`)));
    size.addEventListener('change', () => { state.size = Number(size.value); if (state.selected) restyle(state.selected, { size: state.size }); });
    const zoomLabel = h('span', { class: 'zoom-label' }, '100%');
    const fieldType = h('select', { title: 'Field type', class: 'field-type', hidden: true }, ...FIELD_TYPES.map(([v, t]) => h('option', { value: v }, t)));
    fieldType.addEventListener('change', () => { state.fieldType = fieldType.value; });
    const searchBtn = h('button', { class: 'ed-btn', type: 'button', title: 'Search (Ctrl or Cmd and F)', html: icon('search', 20), onclick: () => toggleSearch() });
    const undoBtn = h('button', { class: 'ed-btn', type: 'button', title: 'Undo', html: icon('undo', 20), onclick: () => undo() });
    const delBtn = h('button', { class: 'ed-btn', type: 'button', title: 'Delete selected', html: icon('trash', 20), onclick: () => removeSelected() });
    const saveBtn = h('button', { class: 'btn btn-primary', type: 'button', html: `${icon('download', 18)}<span>Save PDF</span>` });
    saveBtn.addEventListener('click', () => save());
    const toolbar = h('div', { class: 'ed-toolbar' },
      h('button', { class: 'ed-btn', type: 'button', title: 'Close', html: icon('x', 20), onclick: start }),
      h('span', { class: 'ed-file', title: file.name }, file.name),
      saveBtn,
      toolGroup,
      h('div', { class: 'ed-group' }, fieldType, color, size, undoBtn, delBtn, searchBtn),
      h('div', { class: 'ed-group' },
        h('button', { class: 'ed-btn', type: 'button', title: 'Zoom out', html: icon('zoomOut', 20), onclick: () => zoom(state.scale / 1.2) }),
        zoomLabel,
        h('button', { class: 'ed-btn', type: 'button', title: 'Zoom in', html: icon('zoomIn', 20), onclick: () => zoom(state.scale * 1.2) })));

    const thumbs = h('aside', { class: 'ed-thumbs' });
    const viewer = h('div', { class: 'ed-viewer' });
    const findInput = h('input', { type: 'search', placeholder: 'Search in document', 'aria-label': 'Search in document' });
    const findCount = h('span', { class: 'muted small find-count' });
    const findBar = h('div', { class: 'find-bar', hidden: true },
      h('span', { html: icon('search', 18), class: 'muted' }), findInput, findCount,
      h('button', { class: 'icon-btn', type: 'button', title: 'Previous', html: icon('chevronLeft', 18), style: { transform: 'rotate(90deg)' }, onclick: () => step(-1) }),
      h('button', { class: 'icon-btn', type: 'button', title: 'Next', html: icon('chevronLeft', 18), style: { transform: 'rotate(-90deg)' }, onclick: () => step(1) }),
      h('button', { class: 'icon-btn', type: 'button', title: 'Close search', html: icon('x', 18), onclick: () => toggleSearch(false) }));
    body.append(toolbar, findBar, h('div', { class: 'ed-main' }, thumbs, viewer));

    /* Pages */
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      const canvas = h('canvas', { class: 'ed-canvas' });
      const layer = h('div', { class: 'ed-layer' });
      const hits = h('div', { class: 'ed-hits' });
      const el = h('div', { class: 'ed-page', 'data-n': n }, canvas, hits, layer);
      viewer.append(el);
      const p = { n, vp1, el, canvas, layer, hits, rendered: 0 };
      pages.push(p);
      bindLayer(p);
      const t = h('button', { class: 'ed-thumb', type: 'button', onclick: () => el.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, h('span', {}, String(n)));
      thumbs.append(t);
      renderThumb(doc, n, 110).then((c) => t.prepend(c));
    }

    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) renderVisible(pages[Number(e.target.dataset.n) - 1]);
    }, { root: viewer, rootMargin: '600px 0px' });
    pages.forEach((p) => io.observe(p.el));

    function layoutPage(p) {
      p.el.style.width = `${p.vp1.width * state.scale}px`;
      p.el.style.height = `${p.vp1.height * state.scale}px`;
      p.layer.querySelectorAll('.ann').forEach((node) => positionNode(node, node._ann));
      p.hits.querySelectorAll('.hit').forEach((node) => placeHit(node));
    }
    async function renderVisible(p) {
      if (p.rendered === state.scale) return;
      p.rendered = state.scale;
      await renderPage(doc, p.n, p.canvas, { scale: state.scale });
    }
    function zoom(s) {
      state.scale = Math.min(4, Math.max(0.3, s));
      zoomLabel.textContent = `${Math.round(state.scale * 100)}%`;
      pages.forEach((p) => { layoutPage(p); p.rendered = 0; });
      const r = viewer.getBoundingClientRect();
      pages.forEach((p) => { const b = p.el.getBoundingClientRect(); if (b.bottom > r.top - 600 && b.top < r.bottom + 600) renderVisible(p); });
    }
    // Fit width on open.
    const fit = Math.min(1.5, (viewer.clientWidth - 48) / pages[0].vp1.width);
    zoom(fit > 0.3 ? fit : 1);

    /* Annotation nodes. Geometry is stored in unscaled viewport units. */
    function positionNode(node, a) {
      const s = state.scale;
      if (a.type === 'ink') {
        node.setAttribute('viewBox', `0 0 ${a.pageW} ${a.pageH}`);
        Object.assign(node.style, { left: 0, top: 0, width: `${a.pageW * s}px`, height: `${a.pageH * s}px` });
        return;
      }
      Object.assign(node.style, { left: `${a.x * s}px`, top: `${a.y * s}px` });
      if (a.type === 'text') node.style.fontSize = `${a.size * s}px`;
      else Object.assign(node.style, { width: `${a.w * s}px`, height: `${a.h * s}px` });
    }
    function restyle(a, changes) {
      Object.assign(a, changes);
      const node = a.node;
      if (a.type === 'text') node.style.color = a.color;
      if (a.type === 'highlight') node.style.background = a.color;
      if (a.type === 'rect') node.style.borderColor = a.color;
      if (a.type === 'ink') node.querySelector('polyline').setAttribute('stroke', a.color);
      positionNode(node, a);
    }
    function makeNode(a) {
      let node;
      if (a.type === 'text') {
        node = h('div', { class: 'ann ann-text', contenteditable: 'true', spellcheck: 'false' });
        node.textContent = a.text || '';
        node.style.color = a.color;
        node.addEventListener('input', () => { a.text = node.innerText; });
        node.addEventListener('blur', () => { if (!node.innerText.trim()) removeAnn(a, false); });
      } else if (a.type === 'highlight') {
        node = h('div', { class: 'ann ann-hl', style: { background: a.color } });
      } else if (a.type === 'rect') {
        node = h('div', { class: 'ann ann-rect', style: { borderColor: a.color } });
      } else if (a.type === 'redact') {
        node = h('div', { class: 'ann ann-redact', title: 'Redaction' });
      } else if (a.type === 'field') {
        node = h('div', { class: 'ann ann-field' }, h('span', {}, (FIELD_TYPES.find(([v]) => v === a.fieldType) || [0, 'Field'])[1]));
      } else if (a.type === 'image') {
        node = h('div', { class: 'ann ann-img' }, h('img', { src: a.url, alt: '', draggable: 'false' }), h('span', { class: 'ann-handle' }));
      } else if (a.type === 'ink') {
        node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        node.setAttribute('class', 'ann ann-ink');
        const pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', a.color); pl.setAttribute('stroke-width', a.width);
        pl.setAttribute('stroke-linecap', 'round'); pl.setAttribute('stroke-linejoin', 'round');
        pl.setAttribute('points', a.points.map((pt) => pt.join(',')).join(' '));
        node.append(pl);
      }
      if (['rect', 'highlight', 'redact', 'field'].includes(a.type)) node.append(h('span', { class: 'ann-handle' }));
      node._ann = a; a.node = node;
      positionNode(node, a);
      return node;
    }
    function addAnn(a, record = true) {
      state.annotations.push(a);
      pages[a.page].layer.append(makeNode(a));
      if (record) state.history.push({ type: 'add', a });
      return a;
    }
    function removeAnn(a, record = true) {
      const i = state.annotations.indexOf(a);
      if (i < 0) return;
      state.annotations.splice(i, 1);
      a.node.remove();
      if (state.selected === a) state.selected = null;
      if (record) state.history.push({ type: 'remove', a });
    }
    function select(a) {
      document.querySelectorAll('.ann.sel').forEach((n) => n.classList.remove('sel'));
      state.selected = a;
      if (a) a.node.classList.add('sel');
    }
    function removeSelected() { if (state.selected) removeAnn(state.selected); }
    function undo() {
      const last = state.history.pop();
      if (!last) return;
      if (last.type === 'add') removeAnn(last.a, false);
      else if (last.type === 'remove') addAnn(last.a, false);
      else if (last.type === 'move') { Object.assign(last.a, last.prev); positionNode(last.a.node, last.a); }
    }

    function setTool(id) {
      state.tool = id;
      Object.entries(toolBtns).forEach(([k, b]) => b.classList.toggle('on', k === id));
      viewer.dataset.tool = id;
      fieldType.hidden = id !== 'field';
      if (id === 'signature' || id === 'image') {
        (id === 'signature' ? createSignature() : pickImage()).then((img) => {
          if (!img) { setTool('select'); return; }
          state.pending = img;
          toast('Tap the page where you want to place it', 'info');
        });
      } else state.pending = null;
    }

    function bindLayer(p) {
      const layer = p.layer;
      const local = (e) => { const r = layer.getBoundingClientRect(); return [(e.clientX - r.left) / state.scale, (e.clientY - r.top) / state.scale]; };
      let drag = null;
      layer.addEventListener('pointerdown', (e) => {
        const [x, y] = local(e);
        const target = e.target.closest('.ann');
        if (target && (state.tool === 'select' || target.classList.contains('ann-text'))) {
          const a = target._ann;
          select(a);
          if (target.classList.contains('ann-text') && state.tool !== 'select') return;
          const resizing = e.target.classList.contains('ann-handle');
          drag = { mode: resizing ? 'resize' : 'move', a, x0: x, y0: y, prev: { x: a.x, y: a.y, w: a.w, h: a.h, points: a.points } };
          layer.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
        if (state.tool === 'select') { select(null); return; }
        e.preventDefault();
        const base = { page: p.n - 1, color: state.color };
        if (state.tool === 'text') {
          const a = addAnn({ ...base, type: 'text', x, y: y - state.size * 0.6, size: state.size, text: '' });
          select(a);
          a.node.focus();
          setTimeout(() => { if (document.activeElement !== a.node) a.node.focus(); }, 0);
          setTool('select');
        } else if ((state.tool === 'signature' || state.tool === 'image') && state.pending) {
          const img = state.pending;
          const w = Math.min(img.width, state.tool === 'signature' ? 180 : 240);
          const hh = (w * img.height) / img.width;
          const a = addAnn({ ...base, type: 'image', x: x - w / 2, y: y - hh / 2, w, h: hh, bytes: img.bytes, url: img.url, format: img.format });
          select(a);
          state.pending = null;
          setTool('select');
        } else if (['highlight', 'rect', 'redact', 'field'].includes(state.tool)) {
          const extra = state.tool === 'field' ? { fieldType: state.fieldType } : {};
          const a = addAnn({ ...base, ...extra, type: state.tool, x, y, w: 1, h: 1, color: state.tool === 'highlight' && state.color === '#d32f4f' ? '#ffd43b' : state.color });
          drag = { mode: 'create', a, x0: x, y0: y };
          layer.setPointerCapture(e.pointerId);
        } else if (state.tool === 'ink') {
          const a = addAnn({ ...base, type: 'ink', points: [[x, y]], width: Math.max(1.5, state.size / 6), pageW: p.vp1.width, pageH: p.vp1.height });
          drag = { mode: 'ink', a };
          layer.setPointerCapture(e.pointerId);
        }
      });
      layer.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const [x, y] = local(e);
        const a = drag.a;
        if (drag.mode === 'create') {
          a.x = Math.min(x, drag.x0); a.y = Math.min(y, drag.y0); a.w = Math.abs(x - drag.x0); a.h = Math.abs(y - drag.y0);
        } else if (drag.mode === 'move') {
          const dx = x - drag.x0; const dy = y - drag.y0;
          if (a.type === 'ink') a.points = drag.prev.points.map(([px, py]) => [px + dx, py + dy]);
          else { a.x = drag.prev.x + dx; a.y = drag.prev.y + dy; }
        } else if (drag.mode === 'resize') {
          const ratio = drag.prev.h / drag.prev.w;
          a.w = Math.max(8, drag.prev.w + (x - drag.x0));
          a.h = a.type === 'image' ? a.w * ratio : Math.max(6, drag.prev.h + (y - drag.y0));
        } else if (drag.mode === 'ink') {
          a.points.push([x, y]);
        }
        if (a.type === 'ink') a.node.querySelector('polyline').setAttribute('points', a.points.map((pt) => pt.join(',')).join(' '));
        positionNode(a.node, a);
      });
      const end = () => {
        if (!drag) return;
        if (drag.mode === 'create' && drag.a.type === 'field' && (drag.a.w < 8 || drag.a.h < 8)) {
          // A simple tap places a field with a sensible default size.
          const d = drag.a.fieldType === 'checkbox' ? [14, 14] : drag.a.fieldType === 'multiline' ? [220, 60] : [180, 22];
          drag.a.w = d[0]; drag.a.h = d[1]; positionNode(drag.a.node, drag.a);
        } else if (drag.mode === 'create' && (drag.a.w < 3 || drag.a.h < 3)) removeAnn(drag.a, false), state.history.pop();
        if (drag.mode === 'move' || drag.mode === 'resize') state.history.push({ type: 'move', a: drag.a, prev: drag.prev });
        drag = null;
      };
      layer.addEventListener('pointerup', end);
      layer.addEventListener('pointercancel', end);
    }

    const onKey = (e) => {
      if (!document.body.contains(viewer)) { document.removeEventListener('keydown', onKey); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleSearch(true); return; }
      if (document.activeElement && (document.activeElement.isContentEditable || document.activeElement === findInput)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) { e.preventDefault(); removeSelected(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    };
    document.addEventListener('keydown', onKey);

    /* Search */
    const textCache = new Map();
    let matches = [];
    let current = -1;
    function placeHit(node) {
      const r = node._rect;
      Object.assign(node.style, { left: `${r[0] * state.scale}px`, top: `${r[1] * state.scale}px`, width: `${(r[2] - r[0]) * state.scale}px`, height: `${(r[3] - r[1]) * state.scale}px` });
    }
    async function pageText(p) {
      if (!textCache.has(p.n)) textCache.set(p.n, (await (await doc.getPage(p.n)).getTextContent()).items.filter((it) => it.str));
      return textCache.get(p.n);
    }
    let searchTimer;
    async function find(q) {
      pages.forEach((p) => { p.hits.innerHTML = ''; });
      matches = []; current = -1;
      q = q.trim().toLowerCase();
      if (q.length < 2) { findCount.textContent = ''; return; }
      for (const p of pages) {
        for (const it of await pageText(p)) {
          const str = it.str.toLowerCase();
          let idx = str.indexOf(q);
          while (idx >= 0) {
            const [, b, c, d, e, f] = it.transform;
            const fh = Math.hypot(c, d) || 10;
            const len = it.str.length || 1;
            let rect;
            if (Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3) {
              const x0 = e + (idx / len) * it.width; const x1 = e + ((idx + q.length) / len) * it.width;
              rect = p.vp1.convertToViewportRectangle([x0, f - fh * 0.22, x1, f + fh * 0.88]);
            } else {
              rect = p.vp1.convertToViewportRectangle([e, f - fh * 0.22, e + it.width, f + fh * 0.88]);
            }
            const r = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
            const node = h('div', { class: 'hit' });
            node._rect = r;
            placeHit(node);
            p.hits.append(node);
            matches.push({ p, node });
            idx = str.indexOf(q, idx + q.length);
          }
        }
      }
      findCount.textContent = matches.length ? `${matches.length} results` : 'No results';
      if (matches.length) step(1);
    }
    function step(dir) {
      if (!matches.length) return;
      if (current >= 0) matches[current].node.classList.remove('current');
      current = (current + dir + matches.length) % matches.length;
      const m = matches[current];
      m.node.classList.add('current');
      findCount.textContent = `${current + 1} of ${matches.length}`;
      m.node.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    function toggleSearch(force) {
      const show = force === undefined ? findBar.hidden : force;
      findBar.hidden = !show;
      if (show) { findInput.focus(); findInput.select(); } else { pages.forEach((p) => { p.hits.innerHTML = ''; }); matches = []; findCount.textContent = ''; }
    }
    findInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => find(findInput.value), 250); });
    findInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') toggleSearch(false); });

    /* Convert to PDF space and save. */
    async function save() {
      const list = [];
      const fields = [];
      const redactPages = new Set();
      const rectOf = (a) => {
        const vp = pages[a.page].vp1;
        const [x1, y1] = vp.convertToPdfPoint(a.x, a.y); const [x2, y2] = vp.convertToPdfPoint(a.x + a.w, a.y + a.h);
        return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
      };
      for (const a of state.annotations) {
        const vp = pages[a.page].vp1;
        const P = (x, y) => vp.convertToPdfPoint(x, y);
        if (a.type === 'text') {
          const lines = (a.text || '').split('\n');
          lines.forEach((line, i) => {
            if (!line.trim()) return;
            const [x, y] = P(a.x, a.y + a.size * 0.95 + i * a.size * 1.2);
            list.push({ type: 'text', pageIndex: a.page, x, y, size: a.size, color: a.color, text: line });
          });
        } else if (a.type === 'rect' || a.type === 'highlight') {
          list.push({ type: a.type, pageIndex: a.page, ...rectOf(a), color: a.color, strokeWidth: 2 });
        } else if (a.type === 'redact') {
          list.push({ type: 'rect', fill: true, pageIndex: a.page, ...rectOf(a), color: '#000000' });
          redactPages.add(a.page);
        } else if (a.type === 'field') {
          const t = a.fieldType === 'multiline' ? 'text' : a.fieldType;
          fields.push({ type: t, multiline: a.fieldType === 'multiline', name: `${t}_${a.page + 1}`, pageIndex: a.page, ...rectOf(a) });
        } else if (a.type === 'ink') {
          list.push({ type: 'ink', pageIndex: a.page, color: a.color, strokeWidth: a.width, points: a.points.map(([x, y]) => { const [px, py] = P(x, y); return { x: px, y: py }; }) });
        } else if (a.type === 'image') {
          const [x, y] = P(a.x, a.y + a.h);
          list.push({ type: 'image', pageIndex: a.page, x, y, width: a.w, height: a.h, bytes: a.bytes, format: a.format });
        }
      }
      if (!list.length && !fields.length) { toast('Add something to the page first', 'info'); return; }
      if (redactPages.size) {
        const ok = await modal({
          title: 'Apply redactions',
          body: h('p', { class: 'muted' }, `${redactPages.size} page${redactPages.size > 1 ? 's' : ''} will be rebuilt so the covered content is permanently removed. Text on ${redactPages.size > 1 ? 'those pages' : 'that page'} will no longer be selectable. Your original file is not changed.`),
          confirmText: 'Redact and save',
        });
        if (!ok) return;
      }
      const data = await run(redactPages.size ? 'Redacting and saving' : 'Saving your PDF', async (progress) => {
        let out = list.length ? await applyAnnotations(bytes, list) : bytes;
        if (fields.length) out = await addFormFields(out, fields);
        if (redactPages.size) {
          const rendered = await openDocument(out);
          const images = new Map();
          let k = 0;
          for (const index of redactPages) {
            const page = await rendered.getPage(index + 1);
            const viewport = page.getViewport({ scale: 200 / 72 });
            const c = document.createElement('canvas');
            c.width = Math.ceil(viewport.width); c.height = Math.ceil(viewport.height);
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport, canvas: c }).promise;
            const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
            images.set(index, new Uint8Array(await blob.arrayBuffer()));
            c.width = c.height = 0;
            progress(++k / redactPages.size);
          }
          rendered.destroy();
          out = await replacePagesWithImages(out, images);
        }
        return out;
      });
      if (!data) return;
      const suffix = redactPages.size ? 'redacted' : fields.length && !list.length ? 'form' : 'edited';
      const msg = await saveFile(data, `${baseName(file.name)} ${suffix}.pdf`);
      if (msg) toast(msg, 'ok');
    }

    setTool(state.tool);
  };

  const pending = window.__codexusPendingFile;
  if (pending) {
    window.__codexusPendingFile = null;
    readFile(pending).then(async (bytes) => {
      const doc = await run('Opening document', () => openForRender(bytes, pending.name));
      if (doc) open(pending, bytes, doc); else start();
    });
  } else start();
}

export const editor = {
  id: 'edit', title: 'Edit and Annotate', icon: 'edit', tone: 'red', group: 'Edit', wide: true,
  description: 'Type text, highlight, draw, add shapes, images and signatures directly on the page.',
  render(el) { createEditor(el); },
};

export const redact = {
  id: 'redact', title: 'Redact', icon: 'redact', tone: 'slate', group: 'Security', wide: true,
  description: 'Permanently remove names, numbers and other private content, not just cover it up.',
  render(el) { createEditor(el, { startWith: 'redact' }); },
};

export const prepareForm = {
  id: 'prepare-form', title: 'Prepare Form', icon: 'field', tone: 'blue', group: 'Edit', wide: true,
  description: 'Turn any PDF into a fillable form with text boxes, check boxes and drop down lists.',
  render(el) { createEditor(el, { startWith: 'field' }); },
};

export const sign = {
  id: 'sign', title: 'Sign PDF', icon: 'sign', tone: 'red', group: 'Edit', wide: true,
  description: 'Draw or type a signature and place it on any page in seconds.',
  render(el) { createEditor(el, { startWith: 'signature' }); },
};
