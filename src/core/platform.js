/**
 * Platform bridge. One API for saving and sharing files on
 * Windows, macOS, Linux (Electron), Android and iOS (Capacitor),
 * HarmonyOS (ArkWeb bridge) and any modern browser.
 */
import { zipSync } from 'fflate';

export const platform = (() => {
  if (typeof window === 'undefined') return 'node';
  if (window.codexusDesktop) return 'desktop';
  if (window.codexusHarmony) return 'harmony';
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
    return window.Capacitor.getPlatform(); // 'android' | 'ios'
  }
  return 'web';
})();

export const isMobileNative = platform === 'android' || platform === 'ios' || platform === 'harmony';

function toUint8(data) {
  if (data instanceof Uint8Array) return Promise.resolve(data);
  if (data instanceof Blob) return data.arrayBuffer().then((b) => new Uint8Array(b));
  return Promise.resolve(new Uint8Array(data));
}

function toBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function browserDownload(bytes, filename, mime) {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Save a file using the best method for the current platform.
 * Returns a short message describing where it went.
 */
export async function saveFile(data, filename, mime = 'application/pdf') {
  const bytes = await toUint8(data);
  if (platform === 'desktop') {
    const result = await window.codexusDesktop.saveFile(filename, bytes);
    return result ? `Saved to ${result}` : null;
  }
  if (platform === 'harmony') {
    window.codexusHarmony.saveFile(filename, mime, toBase64(bytes));
    return 'Choose where to save the file';
  }
  if (platform === 'android' || platform === 'ios') {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const written = await Filesystem.writeFile({ path: filename, data: toBase64(bytes), directory: Directory.Cache });
    await Share.share({ title: filename, files: [written.uri], dialogTitle: 'Save or share' });
    return 'Ready to save or share';
  }
  browserDownload(bytes, filename, mime);
  return 'Downloaded';
}

/** Bundle several files into one ZIP and save it. files: [{ name, data }] */
export async function saveZip(files, zipName) {
  const entries = {};
  for (const f of files) {
    let name = f.name;
    let i = 2;
    while (entries[name]) name = f.name.replace(/(\.[^.]+)?$/, ` (${i++})$1`);
    entries[name] = [await toUint8(f.data), { level: 0 }];
  }
  return saveFile(zipSync(entries), zipName, 'application/zip');
}

/** Read a File into a Uint8Array. */
export async function readFile(file) {
  return new Uint8Array(await file.arrayBuffer());
}
