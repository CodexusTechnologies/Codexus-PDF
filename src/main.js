import './styles/app.css';
import { h } from './ui/components.js';
import { icon } from './ui/icons.js';
import { platform } from './core/platform.js';
import { editor, sign, redact, prepareForm } from './tools/editor.js';
import * as pro from './tools/pro-tools.js';
import { compare } from './tools/compare.js';
import { merge, imagesToPdf } from './tools/multi-tools.js';
import { organize } from './tools/organize.js';
import { forms } from './tools/forms.js';
import * as simple from './tools/simple-tools.js';

const TOOLS = [
  editor, sign, prepareForm, forms, pro.headerFooter, simple.watermark, simple.pageNumbers,
  merge, simple.split, organize, simple.extract, simple.rotate, pro.crop, pro.bookmarks,
  pro.toWord, pro.ocr, imagesToPdf, simple.toImages, simple.toText,
  simple.compress, compare, pro.flatten, simple.metadata,
  simple.protect, simple.unlock, pro.digitalSign, redact, pro.sanitize,
];
const GROUPS = ['Edit', 'Organize', 'Convert', 'Optimize', 'Security'];
const byId = Object.fromEntries(TOOLS.map((t) => [t.id, t]));

const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';

/* Theme */
const THEME_KEY = 'codexus-theme';
function getTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}
function applyTheme(t) {
  const theme = t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  return theme;
}
applyTheme(getTheme());

/* Shell */
const app = document.getElementById('app');
document.documentElement.dataset.platform = platform;

const nav = h('nav', { class: 'nav', 'aria-label': 'Tools' });
const navLink = (id, label, ic) => h('a', { href: `#/${id}`, class: 'nav-link', 'data-id': id, html: `${icon(ic, 19)}<span>${label}</span>` });
nav.append(navLink('', 'Home', 'home'));
for (const g of GROUPS) {
  nav.append(h('div', { class: 'nav-group' }, g));
  TOOLS.filter((t) => t.group === g).forEach((t) => nav.append(navLink(t.id, t.title, t.icon)));
}

const themeBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Switch theme', 'aria-label': 'Switch theme' });
const paintThemeBtn = () => { themeBtn.innerHTML = icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 18); };
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(THEME_KEY, next); } catch { /* storage may be unavailable */ }
  applyTheme(next); paintThemeBtn();
});
paintThemeBtn();

const sidebar = h('aside', { class: 'sidebar' },
  h('a', { class: 'brand', href: '#/' },
    h('img', { src: './icons/icon-128.png', alt: '', width: '36', height: '36' }),
    h('div', {}, h('div', { class: 'brand-name' }, 'Codexus PDF'), h('div', { class: 'brand-sub' }, 'by Codexus Technologies'))),
  nav,
  h('div', { class: 'sidebar-foot' },
    h('span', { class: 'privacy', html: `${icon('shield', 16)}<span>Private by design</span>` }),
    themeBtn));

const menuBtn = h('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Open menu', html: icon('menu', 22) });
const topbar = h('div', { class: 'topbar' }, menuBtn,
  h('a', { class: 'brand brand-top', href: '#/' }, h('img', { src: './icons/icon-128.png', alt: '', width: '28', height: '28' }), h('span', { class: 'brand-name' }, 'Codexus PDF')));
const scrim = h('div', { class: 'scrim' });
const main = h('main', { class: 'main', id: 'main', tabindex: '-1' });
app.append(sidebar, scrim, h('div', { class: 'content' }, topbar, main));

const closeMenu = () => document.body.classList.remove('menu-open');
menuBtn.addEventListener('click', () => document.body.classList.toggle('menu-open'));
scrim.addEventListener('click', closeMenu);

/* Home */
function renderHome(el) {
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search tools, for example merge, sign or compress', 'aria-label': 'Search tools' });
  const sections = h('div', {});
  const draw = (q = '') => {
    sections.innerHTML = '';
    const query = q.trim().toLowerCase();
    for (const g of GROUPS) {
      const tools = TOOLS.filter((t) => t.group === g && (!query || `${t.title} ${t.description} ${g}`.toLowerCase().includes(query)));
      if (!tools.length) continue;
      sections.append(h('h2', { class: 'section-title' }, g),
        h('div', { class: 'cards' }, ...tools.map((t) => h('a', { class: 'card', href: `#/${t.id}` },
          h('span', { class: `tool-badge tone-${t.tone}`, html: icon(t.icon, 22) }),
          h('div', { class: 'card-title' }, t.title),
          h('div', { class: 'card-desc' }, t.description)))));
    }
    if (!sections.children.length) sections.append(h('p', { class: 'muted' }, 'No tool matches your search.'));
  };
  search.addEventListener('input', () => draw(search.value));
  el.append(
    h('section', { class: 'hero' },
      h('div', { class: 'hero-text' },
        h('h1', {}, 'Every PDF task. ', h('span', { class: 'grad' }, 'One brilliant app.')),
        h('p', {}, `${TOOLS.length} professional tools to edit, sign, convert, recognize, compare, organize and protect PDF documents on any device. Your files are processed on your own device and never uploaded.`),
        h('div', { class: 'hero-actions' },
          h('a', { class: 'btn btn-primary btn-large', href: '#/edit', html: `${icon('edit', 20)}<span>Open a PDF</span>` }),
          h('a', { class: 'btn btn-large', href: '#/merge', html: `${icon('merge', 20)}<span>Merge files</span>` }))),
      h('div', { class: 'hero-art' }, h('img', { src: './icons/icon-512.png', alt: 'Codexus PDF', width: '220', height: '220' }))),
    h('div', { class: 'pillars' },
      h('div', { class: 'pillar', html: `${icon('shield', 22)}<div><b>Private</b><span>Nothing leaves your device</span></div>` }),
      h('div', { class: 'pillar', html: `${icon('bolt', 22)}<div><b>Fast</b><span>Instant local processing</span></div>` }),
      h('div', { class: 'pillar', html: `${icon('devices', 22)}<div><b>Everywhere</b><span>Windows, macOS, Android, iOS, HarmonyOS</span></div>` })),
    search, sections,
    h('footer', { class: 'foot' }, `Codexus PDF ${VERSION} · © ${new Date().getFullYear()} Codexus Technologies`));
  draw();
}

/* Router */
function route() {
  const id = location.hash.replace(/^#\/?/, '').split('?')[0];
  const tool = byId[id];
  main.innerHTML = '';
  main.className = `main${tool && tool.wide ? ' wide' : ''}`;
  document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.id === (tool ? id : '')));
  document.title = tool ? `${tool.title} · Codexus PDF` : 'Codexus PDF';
  if (tool) tool.render(main); else renderHome(main);
  closeMenu();
  main.scrollTop = 0;
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();

/* Desktop integration: open files passed by the operating system (double click, Open With). */
if (window.codexusDesktop && window.codexusDesktop.onOpenFile) {
  window.codexusDesktop.onOpenFile(({ name, data }) => {
    window.__codexusPendingFile = new File([data], name, { type: 'application/pdf' });
    if (location.hash === '#/edit') route(); else location.hash = '#/edit';
  });
}

/* Offline support for the web edition. Native shells already bundle everything. */
if (platform === 'web' && 'serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
