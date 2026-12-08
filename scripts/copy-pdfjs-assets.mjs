// Copies the PDF.js character maps and standard fonts into public/pdfjs so they work offline.
import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function copyPdfjsAssets(publicDir = 'public') {
  const root = join('node_modules', 'pdfjs-dist');
  const target = join(publicDir, 'pdfjs');
  mkdirSync(target, { recursive: true });
  // A .js extension (rather than .mjs) gets a JavaScript MIME type from every
  // web server and from the Android, iOS and HarmonyOS WebViews.
  copyFileSync(join(root, 'legacy', 'build', 'pdf.worker.min.mjs'), join(target, 'pdf.worker.min.js'));
  if (existsSync(join(target, 'cmaps'))) return;
  cpSync(join(root, 'cmaps'), join(target, 'cmaps'), { recursive: true });
  cpSync(join(root, 'standard_fonts'), join(target, 'standard_fonts'), { recursive: true });
}

if (import.meta.url === `file://${process.argv[1]}`) copyPdfjsAssets();
