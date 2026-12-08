import { h, field, toggle } from '../ui/components.js';
import { singleFileTool } from './base.js';
import * as ops from '../core/pdf-ops.js';
import { baseName } from '../core/utils.js';

export const forms = {
  id: 'fill-forms', title: 'Fill Forms', icon: 'form', tone: 'blue', group: 'Edit',
  description: 'Complete interactive PDF forms, then keep them editable or lock the answers in place.',
  render(el) {
    singleFileTool(el, {
      tool: this, actionLabel: 'Save filled form', busyLabel: 'Filling form',
      options(state) {
        const wrap = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Looking for form fields'));
        state.controls = {};
        state.flatten = toggle('Lock answers so they cannot be changed (flatten)');
        ops.getFormFields(state.bytes).then((fields) => {
          wrap.innerHTML = '';
          if (!fields.length) {
            wrap.append(h('p', { class: 'muted' }, 'This PDF has no fillable fields. Use the Edit and Annotate tool to type anywhere on the page instead.'));
            return;
          }
          const grid = h('div', { class: 'grid2' });
          for (const f of fields) {
            let c;
            if (f.type === 'TextField') c = h('input', { type: 'text', value: f.value || '', disabled: f.readOnly || undefined });
            else if (f.type === 'CheckBox') { const t = toggle('Checked', f.value); c = t; c.getValue = () => t.input.checked; }
            else if (f.options) {
              c = h('select', {}, h('option', { value: '' }, 'Choose'), ...f.options.map((o) => h('option', { value: o, selected: o === f.value || undefined }, o)));
            } else continue;
            state.controls[f.name] = c;
            grid.append(field(f.name.replace(/[_.]+/g, ' '), c));
          }
          wrap.append(h('p', { class: 'muted small' }, `${Object.keys(state.controls).length} fields found`), grid, state.flatten);
        }).catch((e) => { wrap.innerHTML = ''; wrap.append(h('p', { class: 'error' }, e.message)); });
        return wrap;
      },
      async run(state) {
        const values = {};
        for (const [name, c] of Object.entries(state.controls)) values[name] = c.getValue ? c.getValue() : c.value;
        const data = await ops.fillForm(state.bytes, values, { flatten: state.flatten.input.checked });
        return [{ name: `${baseName(state.file.name)} filled.pdf`, data, mime: 'application/pdf' }];
      },
    });
  },
};
