// Copies runtime assets from node_modules into public/ so they work offline on every platform:
// PDF.js worker, character maps and standard fonts, and the OCR engine with its language data.
import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function copyPdfjsAssets(publicDir = 'public') {
  const root = join('node_modules', 'pdfjs-dist');
  const target = join(publicDir, 'pdfjs');
  mkdirSync(target, { recursive: true });
  // A .js extension (rather than .mjs) gets a JavaScript MIME type from every
  // web server and from the Android, iOS and HarmonyOS WebViews.
  copyFileSync(join(root, 'legacy', 'build', 'pdf.worker.min.mjs'), join(target, 'pdf.worker.min.js'));
  if (!existsSync(join(target, 'cmaps'))) {
    cpSync(join(root, 'cmaps'), join(target, 'cmaps'), { recursive: true });
    cpSync(join(root, 'standard_fonts'), join(target, 'standard_fonts'), { recursive: true });
  }

  const ocr = join(publicDir, 'ocr');
  mkdirSync(join(ocr, 'lang'), { recursive: true });
  copyFileSync(join('node_modules', 'tesseract.js', 'dist', 'worker.min.js'), join(ocr, 'worker.min.js'));
  for (const v of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
    copyFileSync(join('node_modules', 'tesseract.js-core', `${v}.wasm.js`), join(ocr, `${v}.wasm.js`));
  }
  for (const lang of ['eng', 'sin', 'tam']) {
    copyFileSync(join('node_modules', '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`), join(ocr, 'lang', `${lang}.traineddata.gz`));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) copyPdfjsAssets();
