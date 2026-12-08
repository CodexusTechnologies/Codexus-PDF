import { diffWords } from 'diff';
import { h, dropZone, run, toast, fileChip } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { toolHeader, openForRender } from './base.js';
import { readFile } from '../core/platform.js';
import { extractText } from '../core/render.js';

async function renderAt(doc, n, width) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport, canvas: c }).promise;
  return c;
}

/** Highlight pixels that differ between two renders. Returns the changed share of the page. */
function visualDiff(a, b) {
  const w = Math.min(a.width, b.width);
  const hgt = Math.min(a.height, b.height);
  const da = a.getContext('2d').getImageData(0, 0, w, hgt);
  const db = b.getContext('2d').getImageData(0, 0, w, hgt).data;
  const out = b.getContext('2d').getImageData(0, 0, w, hgt);
  let changed = 0;
  for (let i = 0; i < da.data.length; i += 4) {
    const d = Math.abs(da.data[i] - db[i]) + Math.abs(da.data[i + 1] - db[i + 1]) + Math.abs(da.data[i + 2] - db[i + 2]);
    if (d > 60) {
      changed++;
      out.data[i] = 230; out.data[i + 1] = 40; out.data[i + 2] = 70; out.data[i + 3] = 255;
    } else {
      // Fade unchanged content so differences stand out.
      out.data[i] = 255 - (255 - out.data[i]) * 0.35;
      out.data[i + 1] = 255 - (255 - out.data[i + 1]) * 0.35;
      out.data[i + 2] = 255 - (255 - out.data[i + 2]) * 0.35;
    }
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  c.getContext('2d').putImageData(out, 0, 0);
  return { canvas: c, share: changed / (w * hgt) };
}

export const compare = {
  id: 'compare', title: 'Compare PDFs', icon: 'compare', tone: 'amber', group: 'Optimize',
  description: 'See every change between two versions of a document, word by word and pixel by pixel.',
  render(el) {
    el.append(toolHeader(this));
    const body = h('div', { class: 'tool-body' });
    el.append(body);
    const files = { a: null, b: null };
    const slot = (key, label) => {
      const wrap = h('div', { class: 'cmp-slot' });
      const draw = () => {
        wrap.innerHTML = '';
        wrap.append(h('div', { class: 'field-label' }, label));
        if (files[key]) wrap.append(fileChip(files[key].file, `${files[key].doc.numPages} pages`, () => { files[key] = null; draw(); refresh(); }));
        else wrap.append(dropZone({ title: `Choose the ${label.toLowerCase()}`, onFiles: async ([file]) => {
          const bytes = await readFile(file);
          const doc = await run('Opening document', () => openForRender(bytes, file.name));
          if (doc) { files[key] = { file, bytes, doc }; draw(); refresh(); }
        } }));
      };
      draw();
      return wrap;
    };
    const go = h('button', { class: 'btn btn-primary btn-large', type: 'button', html: `${icon('compare', 20)}<span>Compare</span>`, disabled: true });
    const refresh = () => { go.disabled = !(files.a && files.b); };
    const report = h('div', { class: 'stack' });
    go.addEventListener('click', async () => {
      const result = await run('Comparing documents', async (progress) => {
        const [ta, tb] = [await extractText(files.a.doc), await extractText(files.b.doc)];
        const pages = Math.max(files.a.doc.numPages, files.b.doc.numPages);
        const rows = [];
        for (let n = 1; n <= pages; n++) {
          const row = { n };
          const inA = n <= files.a.doc.numPages; const inB = n <= files.b.doc.numPages;
          if (inA && inB) {
            const [ca, cb] = [await renderAt(files.a.doc, n, 420), await renderAt(files.b.doc, n, 420)];
            row.before = ca;
            const vd = visualDiff(ca, cb);
            row.after = vd.canvas; row.share = vd.share;
            // Line breaks and spacing often move when text reflows, so only real word changes count.
            const norm = (t) => (t || '').replace(/\s+/g, ' ').trim();
            row.text = diffWords(norm(ta[n - 1]), norm(tb[n - 1]));
          } else {
            row.only = inA ? 'removed' : 'added';
            row.after = await renderAt(inA ? files.a.doc : files.b.doc, n, 420);
          }
          rows.push(row);
          progress(n / pages);
        }
        return rows;
      });
      if (!result) return;
      report.innerHTML = '';
      const changedPages = result.filter((r) => r.only || r.share > 0.0005 || r.text.some((p) => p.added || p.removed));
      let added = 0; let removed = 0;
      result.forEach((r) => (r.text || []).forEach((p) => { const words = p.value.trim().split(/\s+/).filter(Boolean).length; if (p.added) added += words; if (p.removed) removed += words; }));
      report.append(h('div', { class: 'cmp-summary' },
        h('div', {}, h('b', {}, String(changedPages.length)), h('span', {}, ' of ', String(result.length), ' pages changed')),
        h('div', { class: 'add' }, h('b', {}, String(added)), h('span', {}, ' words added')),
        h('div', { class: 'del' }, h('b', {}, String(removed)), h('span', {}, ' words removed'))));
      if (!changedPages.length) report.append(h('p', { class: 'muted' }, 'The two documents look identical.'));
      for (const r of changedPages) {
        const textView = h('div', { class: 'cmp-text' });
        if (r.text) {
          for (const part of r.text) {
            if (!part.added && !part.removed) {
              const v = part.value;
              textView.append(v.length > 160 ? `${v.slice(0, 70)} … ${v.slice(-70)}` : v);
            } else textView.append(h(part.added ? 'ins' : 'del', {}, part.value));
          }
        } else textView.append(h('p', {}, r.only === 'added' ? 'This page only exists in the new version.' : 'This page was removed in the new version.'));
        report.append(h('section', { class: 'panel cmp-page' },
          h('div', { class: 'cmp-head' }, h('b', {}, `Page ${r.n}`), r.share !== undefined ? h('span', { class: 'muted small' }, `${(r.share * 100).toFixed(1)}% of the page changed visually`) : null),
          h('div', { class: 'cmp-images' },
            r.before ? h('figure', {}, r.before, h('figcaption', {}, 'Original')) : null,
            h('figure', {}, r.after, h('figcaption', {}, r.only ? 'Page' : 'Changes highlighted'))),
          textView));
      }
      report.scrollIntoView({ behavior: 'smooth' });
      toast(changedPages.length ? `${changedPages.length} pages with changes` : 'No differences found', 'ok');
    });
    body.append(h('div', { class: 'grid2' }, slot('a', 'Original version'), slot('b', 'New version')), h('div', { class: 'actions' }, go), report);
  },
};
