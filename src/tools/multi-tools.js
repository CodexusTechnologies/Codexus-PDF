import { h, dropZone, resultPanel, run, field, select, toast, toggle } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { toolHeader } from './base.js';
import * as ops from '../core/pdf-ops.js';
import { openDocument, renderThumb } from '../core/render.js';
import { readFile } from '../core/platform.js';
import { formatBytes, baseName } from '../core/utils.js';

/** Make a list's children reorderable with drag and drop (mouse) plus move buttons (touch). */
function sortable(list, items, renderItem, onChange) {
  let dragIndex = null;
  const draw = () => {
    list.innerHTML = '';
    items.forEach((item, i) => {
      const row = renderItem(item, i);
      row.draggable = true;
      row.addEventListener('dragstart', (e) => { dragIndex = i; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
      row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drop-target'); });
      row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
      row.addEventListener('drop', (e) => {
        e.preventDefault(); row.classList.remove('drop-target');
        if (dragIndex === null || dragIndex === i) return;
        const [moved] = items.splice(dragIndex, 1);
        items.splice(i, 0, moved); dragIndex = null; draw(); onChange?.();
      });
      list.append(row);
    });
  };
  const move = (i, d) => {
    const j = i + d; if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]]; draw(); onChange?.();
  };
  const remove = (i) => { items.splice(i, 1); draw(); onChange?.(); };
  draw();
  return { draw, move, remove };
}

/* Merge */
export const merge = {
  id: 'merge', title: 'Merge PDF', icon: 'merge', tone: 'violet', group: 'Organize',
  description: 'Combine several PDFs into one document in the order you choose.',
  render(el) {
    el.append(toolHeader(this));
    const body = h('div', { class: 'tool-body' });
    el.append(body);
    const items = [];
    const list = h('div', { class: 'sort-list' });
    const count = h('span', { class: 'muted' });
    const go = h('button', { class: 'btn btn-primary btn-large', type: 'button', html: `${icon('merge', 20)}<span>Merge PDFs</span>` });
    const zone = dropZone({ multiple: true, title: 'Add PDFs to merge', onFiles: (files) => add(files) });
    const bmFiles = toggle('Add a bookmark for each file', true);
    let sorter;
    const refresh = () => {
      count.textContent = items.length ? `${items.length} files · ${items.reduce((s, x) => s + x.pages, 0)} pages in total` : '';
      go.disabled = items.length < 2;
      zone.classList.toggle('compact', items.length > 0);
    };
    const add = async (files) => {
      await run('Reading files', async () => {
        for (const file of files) {
          const bytes = await readFile(file);
          let pages = 0; let thumb = null;
          try {
            const doc = await openDocument(bytes);
            pages = doc.numPages;
            thumb = await renderThumb(doc, 1, 64);
            doc.destroy();
          } catch { toast(`${file.name} could not be read. Unlock it first if it has a password.`, 'error'); continue; }
          items.push({ file, bytes, pages, thumb });
        }
      });
      sorter.draw(); refresh();
    };
    sorter = sortable(list, items, (it, i) => h('div', { class: 'sort-row' },
      h('span', { class: 'grip', html: icon('grip', 18) }),
      h('span', { class: 'sort-thumb' }, it.thumb || ''),
      h('div', { class: 'sort-info' }, h('div', { class: 'chip-name' }, it.file.name), h('div', { class: 'chip-meta' }, `${it.pages} pages · ${formatBytes(it.file.size)}`)),
      h('div', { class: 'sort-btns' },
        h('button', { class: 'icon-btn', type: 'button', title: 'Move up', html: icon('chevronLeft', 16), style: { transform: 'rotate(90deg)' }, onclick: () => sorter.move(i, -1) }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Move down', html: icon('chevronRight', 16), style: { transform: 'rotate(90deg)' }, onclick: () => sorter.move(i, 1) }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Remove', html: icon('x', 16), onclick: () => sorter.remove(i) }))), refresh);
    go.addEventListener('click', async () => {
      const data = await run('Merging', () => ops.mergePdfs(items.map((x) => x.bytes), { names: items.map((x) => x.file.name), bookmarkFiles: bmFiles.input.checked }));
      if (!data) return;
      body.innerHTML = '';
      body.append(resultPanel([{ name: `${baseName(items[0].file.name)} merged.pdf`, data, mime: 'application/pdf', note: `${items.reduce((s, x) => s + x.pages, 0)} pages` }], {
        onReset: () => { items.length = 0; body.innerHTML = ''; body.append(zone, list, h('div', { class: 'actions' }, bmFiles, count, go)); sorter.draw(); refresh(); },
      }));
    });
    body.append(zone, list, h('div', { class: 'actions' }, bmFiles, count, go));
    refresh();
  },
};

/** Read the EXIF orientation of a JPEG (1 means upright). */
export function jpegOrientation(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) {
      const t = off + 10;
      const little = v.getUint16(t) === 0x4949;
      const ifd = t + v.getUint32(t + 4, little);
      const n = v.getUint16(ifd, little);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 10 > v.byteLength) break;
        if (v.getUint16(e, little) === 0x0112) return v.getUint16(e + 8, little);
      }
      return 1;
    }
    if ((marker & 0xff00) !== 0xff00) break;
    off += 2 + len;
  }
  return 1;
}

/** Decode any browser supported image into PNG or JPG bytes for embedding, upright as the camera intended. */
async function normalizeImage(file) {
  const bytes = await readFile(file);
  const type = file.type || (/\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '');
  if (type === 'image/png') return { bytes, type: 'png' };
  if (type === 'image/jpeg' && jpegOrientation(bytes) === 1) return { bytes, type: 'jpg' };
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    // Browsers apply the EXIF orientation when drawing, so photos come out upright.
    const asJpeg = type === 'image/jpeg';
    const blob = await new Promise((r) => c.toBlob(r, asJpeg ? 'image/jpeg' : 'image/png', 0.92));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type: asJpeg ? 'jpg' : 'png' };
  } finally { URL.revokeObjectURL(url); }
}

/* Images to PDF */
export const imagesToPdf = {
  id: 'image-to-pdf', title: 'Images to PDF', icon: 'image', tone: 'amber', group: 'Convert',
  description: 'Turn photos, scans and screenshots into a single tidy PDF.',
  render(el) {
    el.append(toolHeader(this));
    const body = h('div', { class: 'tool-body' });
    el.append(body);
    const items = [];
    const grid = h('div', { class: 'img-grid' });
    const size = select([['a4', 'A4'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['a3', 'A3'], ['fit', 'Same as image']], 'a4');
    const orient = select([['auto', 'Automatic'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], 'auto');
    const margin = select([['0', 'None'], ['18', 'Small'], ['36', 'Large']], '18');
    const go = h('button', { class: 'btn btn-primary btn-large', type: 'button', html: `${icon('image', 20)}<span>Create PDF</span>`, disabled: true });
    const zone = dropZone({ accept: 'image/*', multiple: true, title: 'Add images', hint: 'JPG, PNG, WEBP, GIF, BMP and more', onFiles: (f) => add(f) });
    let sorter;
    const add = async (files) => {
      for (const file of files) items.push({ file, url: URL.createObjectURL(file) });
      sorter.draw(); go.disabled = !items.length; zone.classList.toggle('compact', items.length > 0);
    };
    sorter = sortable(grid, items, (it, i) => h('div', { class: 'img-card' },
      h('img', { src: it.url, alt: it.file.name }),
      h('span', { class: 'img-num' }, String(i + 1)),
      h('button', { class: 'icon-btn img-x', type: 'button', title: 'Remove', html: icon('x', 14), onclick: () => { sorter.remove(i); go.disabled = !items.length; } })));
    go.addEventListener('click', async () => {
      const data = await run('Creating PDF', async (progress) => {
        const imgs = [];
        for (let k = 0; k < items.length; k++) { imgs.push(await normalizeImage(items[k].file)); progress((k + 1) / items.length / 2); }
        return ops.imagesToPdf(imgs, { pageSize: size.value, orientation: orient.value, margin: Number(margin.value) });
      });
      if (!data) return;
      body.innerHTML = '';
      body.append(resultPanel([{ name: 'images.pdf', data, mime: 'application/pdf', note: `${items.length} pages` }], {
        onReset: () => { items.length = 0; body.innerHTML = ''; mount(); },
      }));
    });
    const mount = () => {
      body.append(zone, grid, h('section', { class: 'panel' }, h('div', { class: 'grid3' }, field('Page size', size), field('Orientation', orient), field('Margin', margin))), h('div', { class: 'actions' }, go));
      sorter.draw(); go.disabled = !items.length; zone.classList.toggle('compact', items.length > 0);
    };
    mount();
  },
};
