/**
 * Certificate based digital signatures (PKCS#7, adbe.pkcs7.detached).
 * The signature is created on the device with the signer's own .p12 or .pfx certificate.
 * Any change to the document after signing is detected by every standard PDF reader.
 */
import { Buffer } from 'buffer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { SignPdf } from '@signpdf/signpdf';
import { P12Signer } from '@signpdf/signer-p12';
import forge from 'node-forge';

if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = Buffer;

/** Read the signer name and validity from a certificate file, checking the password. */
export function readCertificate(p12Bytes, passphrase) {
  let p12;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.binary.raw.encode(new Uint8Array(p12Bytes)));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, passphrase);
  } catch (err) {
    throw new Error(/mac|password|Invalid/i.test(String(err && err.message))
      ? 'The certificate password is not correct.'
      : 'This file is not a valid .p12 or .pfx certificate.');
  }
  const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [];
  if (!bags.length || !keyBags.length) throw new Error('The certificate file must contain a certificate and its private key.');
  const cert = bags[0].cert;
  const attr = (k) => (cert.subject.getField(k) || {}).value || '';
  return {
    name: attr('CN') || 'Unknown signer',
    organization: attr('O'),
    email: attr('E'),
    issuer: (cert.issuer.getField('CN') || {}).value || '',
    validFrom: cert.validity.notBefore,
    validTo: cert.validity.notAfter,
    selfSigned: cert.isIssuer(cert),
  };
}

/**
 * Sign a document.
 * options: { passphrase, reason, location, contactInfo, visible: { pageIndex, x, y, width, height } | null }
 * Coordinates are PDF points in page space.
 */
export async function signWithCertificate(bytes, p12Bytes, { passphrase = '', reason = '', location = '', contactInfo = '', visible = null } = {}) {
  const info = readCertificate(p12Bytes, passphrase);
  let doc;
  try {
    doc = await PDFDocument.load(bytes);
  } catch (err) {
    throw new Error(/encrypt/i.test(String(err && err.message)) ? 'Unlock this PDF before signing it.' : 'This PDF could not be opened for signing.');
  }
  const page = doc.getPages()[visible ? visible.pageIndex : 0];
  let rect = [0, 0, 0, 0];
  if (visible) {
    const { x, y, width, height } = visible;
    rect = [x, y, x + width, y + height];
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawRectangle({ x, y, width, height, borderColor: rgb(0.12, 0.16, 0.42), borderWidth: 1, color: rgb(0.97, 0.98, 1) });
    const safe = (s) => String(s).replace(/[^\x20-\x7e]/g, '?');
    const lines = [
      ['Digitally signed by', font, 7],
      [safe(info.name), bold, Math.min(12, height / 4)],
      [`Date: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`, font, 7],
      reason ? [`Reason: ${safe(reason)}`, font, 7] : null,
      location ? [`Location: ${safe(location)}`, font, 7] : null,
    ].filter(Boolean);
    let ty = y + height - 11;
    for (const [text, f, size] of lines) {
      const fitted = Math.min(size, (size * (width - 10)) / Math.max(1, f.widthOfTextAtSize(text, size)));
      page.drawText(text, { x: x + 5, y: ty, size: fitted, font: f, color: rgb(0.12, 0.16, 0.42) });
      ty -= fitted + 3;
    }
  }
  pdflibAddPlaceholder({
    pdfPage: page,
    reason: reason || 'Signed with Codexus PDF',
    contactInfo: contactInfo || info.email || '',
    name: info.name,
    location,
    widgetRect: rect,
    appName: 'Codexus PDF',
    signatureLength: 16384,
  });
  const prepared = await doc.save({ useObjectStreams: false });
  const signer = new P12Signer(Buffer.from(p12Bytes), { passphrase });
  const signed = await new SignPdf().sign(Buffer.from(prepared), signer);
  return { bytes: new Uint8Array(signed), signer: info };
}

/**
 * Create a new self signed digital ID (.p12) on the device, like "Create Digital ID" in desktop PDF suites.
 * Returns the .p12 bytes protected with the chosen password.
 */
export async function createDigitalId({ name, organization = '', email = '', country = '', password, years = 3 }) {
  if (!name) throw new Error('Please enter your name.');
  if (!password || password.length < 6) throw new Error('Please choose a password of at least 6 characters.');
  const keys = await new Promise((resolve, reject) => {
    forge.pki.rsa.generateKeyPair({ bits: 2048, workers: -1 }, (err, kp) => (err ? reject(err) : resolve(kp)));
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  const serial = new Uint8Array(16);
  globalThis.crypto.getRandomValues(serial);
  serial[0] &= 0x7f;
  cert.serialNumber = Array.from(serial, (b) => b.toString(16).padStart(2, '0')).join('');
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + Number(years || 3));
  const attrs = [{ name: 'commonName', value: name }];
  if (organization) attrs.push({ name: 'organizationName', value: organization });
  if (country && /^[A-Za-z]{2}$/.test(country)) attrs.push({ name: 'countryName', value: country.toUpperCase() });
  if (email) attrs.push({ name: 'emailAddress', value: email });
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'extKeyUsage', emailProtection: true, codeSigning: false },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: 'aes256', friendlyName: name });
  const der = forge.asn1.toDer(p12).getBytes();
  return Uint8Array.from(der, (c) => c.charCodeAt(0));
}
