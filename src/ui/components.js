import { icon } from './icons.js';
import { formatBytes } from '../core/utils.js';
import { saveFile, saveZip } from '../core/platform.js';

/** Tiny element builder. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/* Toasts */
let toastHost;
export function toast(message, kind = 'info', ms = 3800) {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  toastHost.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
}

/* Busy overlay with progress */
let busyEl;
export const busy = {
  show(label = 'Working on it') {
    if (!busyEl) {
      busyEl = h('div', { class: 'busy' },
        h('div', { class: 'busy-card' },
          h('div', { class: 'spinner' }),
          h('div', { class: 'busy-label' }),
          h('div', { class: 'bar' }, h('div', { class: 'bar-fill' }))));
      document.body.append(busyEl);
    }
    busyEl.querySelector('.busy-label').textContent = label;
    busyEl.querySelector('.bar-fill').style.width = '0%';
    busyEl.querySelector('.bar').style.visibility = 'hidden';
    busyEl.classList.add('show');
  },
  progress(fraction) {
    if (!busyEl) return;
    busyEl.querySelector('.bar').style.visibility = 'visible';
    busyEl.querySelector('.bar-fill').style.width = `${Math.round(fraction * 100)}%`;
  },
  hide() { busyEl?.classList.remove('show'); },
};

/** Run an async job with the busy overlay and friendly error messages. */
export async function run(label, job) {
  busy.show(label);
  try {
    await new Promise((r) => setTimeout(r, 30));
    return await job((f) => busy.progress(f));
  } catch (err) {
    console.error(err);
    let msg = err && err.message ? err.message : 'Something went wrong.';
    if (/WinAnsi cannot encode/i.test(msg)) msg = 'Some characters are not supported by the built in fonts yet. Please use Latin characters for this text.';
    toast(msg, 'error', 6000);
    return undefined;
  } finally {
    busy.hide();
  }
}

/**
 * Drop zone for choosing files.
 * opts: { accept, multiple, title, hint, onFiles }
 */
export function dropZone({ accept = 'application/pdf,.pdf', multiple = false, title, hint, onFiles }) {
  const input = h('input', { type: 'file', accept, multiple: multiple || undefined, hidden: true });
  const zone = h('label', { class: 'drop', tabindex: '0' },
    h('div', { class: 'drop-icon', html: icon('upload', 30) }),
    h('div', { class: 'drop-title' }, title || (multiple ? 'Choose files or drop them here' : 'Choose a file or drop it here')),
    h('div', { class: 'drop-hint' }, hint || 'Files never leave your device'),
    h('span', { class: 'btn btn-primary' }, multiple ? 'Select files' : 'Select file'),
    input);
  const emit = (list) => {
    const files = Array.from(list || []);
    if (files.length) onFiles(multiple ? files : [files[0]]);
  };
  input.addEventListener('change', () => { emit(input.files); input.value = ''; });
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); }));
  zone.addEventListener('drop', (e) => emit(e.dataTransfer.files));
  zone.pick = () => input.click();
  return zone;
}

/** Form field helpers */
export function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'field-hint' }, hint) : null);
}
export function select(options, value) {
  const s = h('select', {});
  for (const [v, t] of options) s.append(h('option', { value: v, selected: v === value || undefined }, t));
  return s;
}
export function segmented(options, value, onChange) {
  const wrap = h('div', { class: 'seg', role: 'radiogroup' });
  for (const [v, t] of options) {
    const b = h('button', { type: 'button', class: v === value ? 'on' : '', role: 'radio', 'aria-checked': String(v === value) }, t);
    b.addEventListener('click', () => {
      wrap.querySelectorAll('button').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-checked', 'false'); });
      b.classList.add('on'); b.setAttribute('aria-checked', 'true');
      wrap.value = v; onChange?.(v);
    });
    wrap.append(b);
  }
  wrap.value = value;
  return wrap;
}
export function toggle(label, checked = false) {
  const input = h('input', { type: 'checkbox', checked: checked || undefined });
  const el = h('label', { class: 'toggle' }, input, h('span', { class: 'toggle-track' }, h('span', { class: 'toggle-dot' })), h('span', {}, label));
  el.input = input;
  return el;
}

/** Card that shows a chosen file. */
export function fileChip(file, extra, onRemove) {
  return h('div', { class: 'chip' },
    h('span', { class: 'chip-ic', html: icon('file', 18) }),
    h('span', { class: 'chip-name', title: file.name }, file.name),
    h('span', { class: 'chip-meta' }, [formatBytes(file.size), extra].filter(Boolean).join(' · ')),
    onRemove ? h('button', { class: 'icon-btn', type: 'button', title: 'Remove', html: icon('x', 16), onclick: onRemove }) : null);
}

/**
 * Show results with download buttons.
 * outputs: [{ name, data: Uint8Array | Blob, mime, note }]
 */
export function resultPanel(outputs, { zipName = 'codexus-pdf.zip', onReset, summary } = {}) {
  const panel = h('div', { class: 'result' },
    h('div', { class: 'result-head' },
      h('span', { class: 'result-ok', html: icon('check', 22) }),
      h('div', {}, h('div', { class: 'result-title' }, outputs.length > 1 ? `${outputs.length} files are ready` : 'Your file is ready'),
        summary ? h('div', { class: 'result-sub' }, summary) : null)));
  const list = h('div', { class: 'result-list' });
  for (const o of outputs) {
    const size = o.data.byteLength ?? o.data.size;
    list.append(h('div', { class: 'result-row' },
      h('span', { class: 'chip-ic', html: icon('file', 18) }),
      h('span', { class: 'chip-name' }, o.name),
      h('span', { class: 'chip-meta' }, [formatBytes(size), o.note].filter(Boolean).join(' · ')),
      h('button', { class: 'btn btn-small', type: 'button', html: `${icon('download', 16)}<span>Save</span>`, onclick: async () => {
        const m = await saveFile(o.data, o.name, o.mime || 'application/pdf'); if (m) toast(m, 'ok');
      } })));
  }
  panel.append(list);
  const actions = h('div', { class: 'result-actions' });
  if (outputs.length > 1) {
    actions.append(h('button', { class: 'btn btn-primary', type: 'button', html: `${icon('download', 18)}<span>Save all as ZIP</span>`, onclick: async () => {
      const m = await saveZip(outputs.map((o) => ({ name: o.name, data: o.data })), zipName); if (m) toast(m, 'ok');
    } }));
  } else if (outputs.length === 1) {
    actions.append(h('button', { class: 'btn btn-primary', type: 'button', html: `${icon('download', 18)}<span>Save file</span>`, onclick: async () => {
      const o = outputs[0]; const m = await saveFile(o.data, o.name, o.mime || 'application/pdf'); if (m) toast(m, 'ok');
    } }));
  }
  if (onReset) actions.append(h('button', { class: 'btn btn-ghost', type: 'button', onclick: onReset }, 'Start over'));
  panel.append(actions);
  return panel;
}

/** Simple modal dialog that resolves with a value or null. */
export function modal({ title, body, confirmText = 'Continue', cancelText = 'Cancel', onConfirm }) {
  return new Promise((resolve) => {
    const close = (v) => { overlay.classList.remove('show'); setTimeout(() => overlay.remove(), 200); resolve(v); };
    const confirmBtn = h('button', { class: 'btn btn-primary', type: 'submit' }, confirmText);
    const formEl = h('form', { class: 'modal', onsubmit: (e) => { e.preventDefault(); close(onConfirm ? onConfirm() : true); } },
      h('div', { class: 'modal-title' }, title), body,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close(null) }, cancelText), confirmBtn));
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(null); } }, formEl);
    document.body.append(overlay);
    requestAnimationFrame(() => { overlay.classList.add('show'); formEl.querySelector('input,textarea,select,button')?.focus(); });
  });
}

export function askPassword(fileName) {
  const input = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Password' });
  return modal({
    title: 'Password required',
    body: h('p', { class: 'muted' }, `"${fileName}" is protected. Enter its password to open it.`, input),
    confirmText: 'Open',
    onConfirm: () => input.value,
  });
}
