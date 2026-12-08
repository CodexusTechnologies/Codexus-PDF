import { h, dropZone, resultPanel, run, fileChip } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { toolHeader, openForRender } from './base.js';
import * as ops from '../core/pdf-ops.js';
import { renderThumb } from '../core/render.js';
import { readFile } from '../core/platform.js';
import { baseName } from '../core/utils.js';

export const organize = {
  id: 'organize', title: 'Organize Pages', icon: 'organize', tone: 'violet', group: 'Organize',
  description: 'See every page at once. Drag to reorder, rotate, duplicate, delete or insert blank pages.',
  render(el) {
    el.append(toolHeader(this));
    const body = h('div', { class: 'tool-body' });
    el.append(body);

    const start = () => {
      body.innerHTML = '';
      body.append(dropZone({ onFiles: async ([file]) => {
        const bytes = await readFile(file);
        const doc = await run('Opening document', () => openForRender(bytes, file.name));
        if (doc) board(file, bytes, doc);
      } }));
    };

    const board = async (file, bytes, doc) => {
      body.innerHTML = '';
      // plan item: { source, rotate, blank, key }
      let key = 0;
      const plan = Array.from({ length: doc.numPages }, (_, i) => ({ source: i, rotate: 0, key: key++ }));
      const thumbs = new Map();
      const selected = new Set();
      const grid = h('div', { class: 'page-grid' });
      const status = h('span', { class: 'muted' });

      const thumbFor = async (item) => {
        if (item.blank) return h('div', { class: 'blank-page' }, 'Blank');
        if (item.insert) {
          const key = `ins${item.insertId}:${item.page}`;
          if (!thumbs.has(key)) thumbs.set(key, await renderThumb(item.doc, item.page + 1, 140));
          const src = thumbs.get(key);
          const c = document.createElement('canvas');
          c.width = src.width; c.height = src.height; c.style.width = src.style.width; c.style.height = src.style.height;
          c.getContext('2d').drawImage(src, 0, 0);
          return c;
        }
        const id = `${item.source}`;
        if (!thumbs.has(id)) thumbs.set(id, await renderThumb(doc, item.source + 1, 140));
        const src = thumbs.get(id);
        const c = document.createElement('canvas');
        c.width = src.width; c.height = src.height; c.style.width = src.style.width; c.style.height = src.style.height;
        c.getContext('2d').drawImage(src, 0, 0);
        return c;
      };

      let dragIndex = null;
      const draw = async () => {
        grid.innerHTML = '';
        status.textContent = `${plan.length} pages${selected.size ? ` · ${selected.size} selected` : ''}`;
        for (let i = 0; i < plan.length; i++) {
          const item = plan[i];
          const holder = h('div', { class: 'page-thumb', style: { transform: `rotate(${item.rotate}deg)` } });
          const card = h('div', { class: `page-card${selected.has(item.key) ? ' sel' : ''}`, draggable: 'true' },
            holder,
            h('div', { class: 'page-tools' },
              h('button', { class: 'icon-btn', type: 'button', title: 'Rotate left', html: icon('rotateLeft', 15), onclick: (e) => { e.stopPropagation(); item.rotate = (item.rotate + 270) % 360; draw(); } }),
              h('button', { class: 'icon-btn', type: 'button', title: 'Rotate right', html: icon('rotate', 15), onclick: (e) => { e.stopPropagation(); item.rotate = (item.rotate + 90) % 360; draw(); } }),
              h('button', { class: 'icon-btn', type: 'button', title: 'Duplicate', html: icon('copy', 15), onclick: (e) => { e.stopPropagation(); plan.splice(i + 1, 0, { ...item, key: key++ }); draw(); } }),
              h('button', { class: 'icon-btn danger', type: 'button', title: 'Delete', html: icon('trash', 15), onclick: (e) => { e.stopPropagation(); plan.splice(i, 1); selected.delete(item.key); draw(); } })),
            h('span', { class: 'page-num' }, String(i + 1)));
          card.addEventListener('click', () => { selected.has(item.key) ? selected.delete(item.key) : selected.add(item.key); draw(); });
          card.addEventListener('dragstart', () => { dragIndex = i; card.classList.add('dragging'); });
          card.addEventListener('dragend', () => card.classList.remove('dragging'));
          card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop-target'); });
          card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
          card.addEventListener('drop', (e) => {
            e.preventDefault();
            if (dragIndex === null || dragIndex === i) return;
            const [m] = plan.splice(dragIndex, 1); plan.splice(i, 0, m); dragIndex = null; draw();
          });
          grid.append(card);
          thumbFor(item).then((c) => holder.append(c));
        }
      };

      const bulk = (fn) => () => { plan.forEach((p, i) => { if (selected.has(p.key)) fn(p, i); }); draw(); };
      const toolbar = h('div', { class: 'toolbar' },
        h('button', { class: 'btn btn-small', type: 'button', html: `${icon('rotate', 16)}<span>Rotate selected</span>`, onclick: bulk((p) => { p.rotate = (p.rotate + 90) % 360; }) }),
        h('button', { class: 'btn btn-small', type: 'button', html: `${icon('trash', 16)}<span>Delete selected</span>`, onclick: () => { for (let i = plan.length - 1; i >= 0; i--) if (selected.has(plan[i].key)) plan.splice(i, 1); selected.clear(); draw(); } }),
        h('button', { class: 'btn btn-small', type: 'button', html: `${icon('plus', 16)}<span>Blank page</span>`, onclick: () => { plan.push({ blank: true, rotate: 0, key: key++ }); draw(); } }),
        h('button', { class: 'btn btn-small', type: 'button', html: `${icon('file', 16)}<span>Insert PDF</span>`, onclick: () => insertInput.click() }),
        h('button', { class: 'btn btn-small', type: 'button', onclick: () => { plan.reverse(); draw(); } }, 'Reverse order'),
        h('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => { selected.clear(); draw(); } }, 'Clear selection'));

      const insertInput = h('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true });
      let insertCounter = 0;
      insertInput.addEventListener('change', async () => {
        const f = insertInput.files[0]; insertInput.value = '';
        if (!f) return;
        const insBytes = await readFile(f);
        const insDoc = await run('Opening document', () => openForRender(insBytes, f.name));
        if (!insDoc) return;
        const id = insertCounter++;
        // Insert after the last selected page, or at the end.
        let at = plan.length;
        plan.forEach((p, i) => { if (selected.has(p.key)) at = i + 1; });
        const items = Array.from({ length: insDoc.numPages }, (_, i) => ({ insert: insBytes, insertId: id, doc: insDoc, page: i, rotate: 0, key: key++ }));
        plan.splice(at, 0, ...items);
        draw();
      });
      const save = h('button', { class: 'btn btn-primary btn-large', type: 'button', html: `${icon('check', 20)}<span>Apply changes</span>` });
      save.addEventListener('click', async () => {
        if (!plan.length) return;
        const data = await run('Rebuilding document', () => ops.organizePdf(bytes, plan.map(({ doc: _d, ...rest }) => rest)));
        if (!data) return;
        body.innerHTML = '';
        body.append(resultPanel([{ name: `${baseName(file.name)} organized.pdf`, data, note: `${plan.length} pages` }], { onReset: start }));
      });

      body.append(fileChip(file, `${doc.numPages} pages`, start), insertInput, toolbar, grid, h('div', { class: 'actions sticky' }, status, save));
      draw();
    };

    start();
  },
};
