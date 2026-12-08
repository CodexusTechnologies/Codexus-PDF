// Lets the Node test suite read the bundled fonts from disk.
import { readFile } from 'node:fs/promises';
import { setFontLoader } from '../src/core/fonts.js';

setFontLoader(async (file) => new Uint8Array(await readFile(new URL(`../public/fonts/${file}`, import.meta.url))));
