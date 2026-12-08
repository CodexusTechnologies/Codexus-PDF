import { h, dropZone, fileChip, resultPanel, run, toast, askPassword } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { readFile } from '../core/platform.js';
import { openDocument, isPasswordError } from '../core/render.js';

/** Header shown at the top of every tool page. */
export function toolHeader(tool) {
  return h('header', { class: 'tool-head' },
    h('span', { class: `tool-badge tone-${tool.tone || 'red'}`, html: icon(tool.icon, 24) }),
    h('div', {}, h('h1', {}, tool.title), h('p', { class: 'muted' }, tool.description)));
}

/** Open a PDF for rendering, asking for the password when needed. */
export async function openForRender(bytes, name) {
  try {
    return await openDocument(bytes);
  } catch (err) {
    if (!isPasswordError(err)) throw err;
    for (let attempt = 0; attempt < 3; attempt++) {
      const pw = await askPassword(name);
      if (pw === null) return null;
      try { return await openDocument(bytes, pw); } catch (e) { if (!isPasswordError(e)) throw e; toast('That password is not correct.', 'error'); }
    }
    return null;
  }
}

/**
 * Standard flow for tools that take one PDF, show options and produce outputs.
 * spec: {
 *   tool, accept?, needsRender?: boolean,
 *   options(state): HTMLElement,       build the options panel; state has file, bytes, doc
 *   actionLabel: string,
 *   run(state, progress): Promise<outputs[]>   outputs = [{ name, data, mime, note }]
 *   summary?(state, outputs): string
 * }
 */
export function singleFileTool(container, spec) {
  container.append(toolHeader(spec.tool));
  const body = h('div', { class: 'tool-body' });
  container.append(body);

  const reset = () => {
    body.innerHTML = '';
    body.append(dropZone({
      accept: spec.accept || 'application/pdf,.pdf',
      title: spec.dropTitle,
      onFiles: async ([file]) => {
        const state = { file, bytes: await readFile(file) };
        if (spec.needsRender) {
          state.doc = await run('Opening document', () => openForRender(state.bytes, file.name));
          if (!state.doc) return;
        }
        showOptions(state);
      },
    }));
  };

  const showOptions = (state) => {
    body.innerHTML = '';
    const pages = state.doc ? `${state.doc.numPages} pages` : null;
    body.append(fileChip(state.file, pages, reset));
    const opts = spec.options ? spec.options(state) : null;
    if (opts) body.append(h('section', { class: 'panel' }, opts));
    const go = h('button', { class: 'btn btn-primary btn-large', type: 'button', html: `${icon(spec.tool.icon, 20)}<span>${spec.actionLabel}</span>` });
    go.addEventListener('click', async () => {
      const outputs = await run(spec.busyLabel || 'Working on it', (progress) => spec.run(state, progress));
      if (!outputs || !outputs.length) return;
      body.innerHTML = '';
      body.append(resultPanel(outputs, {
        zipName: `${spec.tool.id}.zip`,
        summary: spec.summary ? spec.summary(state, outputs) : null,
        onReset: reset,
      }));
    });
    body.append(h('div', { class: 'actions' }, go));
  };

  reset();
}
