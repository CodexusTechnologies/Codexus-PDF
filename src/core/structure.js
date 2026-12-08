/**
 * Keeps the structure of a document (bookmarks and interactive form fields)
 * when pages are copied into a new file by merge, split, extract and organize.
 */
import { PDFName, PDFDict, PDFArray, PDFRef, PDFHexString, PDFString, PDFObjectCopier } from '@cantoo/pdf-lib';

const N = (s) => PDFName.of(s);

function decodeText(obj) {
  if (obj instanceof PDFHexString || obj instanceof PDFString) return obj.decodeText();
  if (obj && typeof obj.decodeText === 'function') return obj.decodeText();
  return obj ? String(obj) : '';
}

function sameRef(a, b) {
  return a && b && a.objectNumber === b.objectNumber && a.generationNumber === b.generationNumber;
}

/** Search a name tree (used for named destinations). */
function nameTreeLookup(node, key, depth = 0) {
  if (!node || depth > 32) return undefined;
  const names = node.lookup(N('Names'));
  if (names instanceof PDFArray) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      if (decodeText(names.lookup(i)) === key) return names.lookup(i + 1);
    }
  }
  const kids = node.lookup(N('Kids'));
  if (kids instanceof PDFArray) {
    for (let i = 0; i < kids.size(); i++) {
      const found = nameTreeLookup(kids.lookup(i), key, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

function resolveDest(doc, dest) {
  if (!dest) return undefined;
  if (dest instanceof PDFDict) dest = dest.lookup(N('D'));
  if (dest instanceof PDFArray) return dest.get(0);
  const key = dest instanceof PDFName ? dest.asString().replace(/^\//, '') : decodeText(dest);
  const dests = doc.catalog.lookup(N('Dests'));
  if (dests instanceof PDFDict) {
    const d = dests.lookup(N(key));
    if (d) return resolveDest(doc, d);
  }
  const names = doc.catalog.lookup(N('Names'));
  const tree = names instanceof PDFDict ? names.lookup(N('Dests')) : undefined;
  const found = tree ? nameTreeLookup(tree, key) : undefined;
  return found ? resolveDest(doc, found) : undefined;
}

/** Read the bookmark tree: [{ title, pageIndex, children }] (pageIndex may be -1 when unknown). */
export function readOutline(doc) {
  const root = doc.catalog.lookup(N('Outlines'));
  if (!(root instanceof PDFDict)) return [];
  const pageRefs = doc.getPages().map((p) => p.ref);
  const seen = new Set();
  const walk = (node, depth) => {
    const items = [];
    while (node instanceof PDFDict && !seen.has(node) && depth < 32 && items.length < 10000) {
      seen.add(node);
      let dest = node.lookup(N('Dest'));
      if (!dest) {
        const action = node.lookup(N('A'));
        if (action instanceof PDFDict && String(action.lookup(N('S'))) === '/GoTo') dest = action.lookup(N('D'));
      }
      const pageRef = resolveDest(doc, dest);
      const pageIndex = pageRef instanceof PDFRef ? pageRefs.findIndex((r) => sameRef(r, pageRef)) : -1;
      items.push({ title: decodeText(node.lookup(N('Title'))), pageIndex, children: walk(node.lookup(N('First')), depth + 1) });
      node = node.lookup(N('Next'));
    }
    return items;
  };
  return walk(root.lookup(N('First')), 0);
}

/** Write a bookmark tree into a document, replacing any existing one. */
export function writeOutline(doc, items) {
  if (!items || !items.length) { doc.catalog.delete(N('Outlines')); return; }
  const ctx = doc.context;
  const pages = doc.getPages();
  const build = (list, parentRef) => {
    const refs = list.map(() => ctx.nextRef());
    let total = 0;
    list.forEach((item, i) => {
      const dict = ctx.obj({});
      dict.set(N('Title'), PDFHexString.fromText(item.title || 'Untitled'));
      dict.set(N('Parent'), parentRef);
      const page = pages[Math.min(Math.max(item.pageIndex, 0), pages.length - 1)];
      dict.set(N('Dest'), ctx.obj([page.ref, 'XYZ', null, null, null]));
      if (i > 0) dict.set(N('Prev'), refs[i - 1]);
      if (i < list.length - 1) dict.set(N('Next'), refs[i + 1]);
      if (item.children && item.children.length) {
        const sub = build(item.children, refs[i]);
        dict.set(N('First'), sub.first);
        dict.set(N('Last'), sub.last);
        dict.set(N('Count'), ctx.obj(-sub.count));
        total += sub.count;
      }
      ctx.assign(refs[i], dict);
      total += 1;
    });
    return { first: refs[0], last: refs[refs.length - 1], count: total };
  };
  const rootRef = ctx.nextRef();
  const top = build(items, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: top.count }));
  doc.catalog.set(N('Outlines'), rootRef);
}

/** Keep only bookmarks whose pages survive, remapping their page numbers. Children of removed items move up. */
export function remapOutline(items, map) {
  const out = [];
  for (const it of items) {
    const children = remapOutline(it.children || [], map);
    if (map.has(it.pageIndex)) out.push({ title: it.title, pageIndex: map.get(it.pageIndex), children });
    else out.push(...children);
  }
  return out;
}

/**
 * Copy pages from src into out and keep their form fields working.
 * usedNames is shared across calls so merged documents never clash.
 */
export async function copyPagesPreserving(out, src, indices, usedNames = new Set()) {
  const pages = await out.copyPages(src, indices);
  pages.forEach((p) => out.addPage(p));
  const ctx = out.context;
  const roots = [];
  for (const page of pages) {
    const annots = page.node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      let ref = annots.get(i);
      let dict = annots.lookup(i);
      if (!(dict instanceof PDFDict) || String(dict.lookup(N('Subtype'))) !== '/Widget') continue;
      let guard = 0;
      while (dict.get(N('Parent')) instanceof PDFRef && guard++ < 32) {
        ref = dict.get(N('Parent'));
        dict = ctx.lookup(ref);
      }
      if (ref instanceof PDFRef && !roots.some((r) => sameRef(r, ref))) roots.push(ref);
    }
  }
  if (!roots.length) return pages;
  const srcAcro = src.catalog.lookup(N('AcroForm'));
  let acro = out.catalog.lookup(N('AcroForm'));
  if (!(acro instanceof PDFDict)) {
    acro = ctx.obj({ Fields: [] });
    out.catalog.set(N('AcroForm'), ctx.register(acro));
  }
  let fields = acro.lookup(N('Fields'));
  if (!(fields instanceof PDFArray)) { fields = ctx.obj([]); acro.set(N('Fields'), fields); }
  if (srcAcro instanceof PDFDict) {
    const copier = PDFObjectCopier.for(src.context, ctx);
    for (const key of ['DA', 'DR', 'NeedAppearances']) {
      const v = srcAcro.get(N(key));
      if (v && !acro.get(N(key))) acro.set(N(key), copier.copy(v));
    }
  }
  for (const ref of roots) {
    const dict = ctx.lookup(ref);
    const name = decodeText(dict.lookup(N('T')));
    if (name) {
      let unique = name;
      let k = 2;
      while (usedNames.has(unique)) unique = `${name}_${k++}`;
      if (unique !== name) dict.set(N('T'), PDFHexString.fromText(unique));
      usedNames.add(unique);
    }
    fields.push(ref);
  }
  return pages;
}
