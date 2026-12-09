/**
 * Takes the personal data out of a picture before it is stored: the GPS position of the place it was taken, the camera and its serial number,
 * the date, the name of the person and the program, thumbnails and notes (EXIF, XMP, IPTC, text chunks). The pixels are not touched (no
 * re-encoding, so no quality is lost); the colour profile is kept, and so is the rotation of a phone photo (the one EXIF tag that changes how
 * the picture looks), written again as a tiny EXIF block of its own.
 *
 *   JPEG   drops the APP1 (EXIF, XMP), APP13 (Photoshop / IPTC) and comment segments; keeps APP0, the ICC profile (APP2) and Adobe's APP14.
 *   PNG    drops eXIf, tEXt, zTXt, iTXt and tIME chunks.
 *   WebP   drops the EXIF and XMP chunks and clears their flags in VP8X (the rotation of a WebP is not kept).
 * Returns the cleaned bytes, or null when the file cannot be walked (the caller refuses it: a picture that cannot be cleaned is not stored).
 * The structure checks of lib/mediacheck.ts still pass on the result (scripts/stripmeta-unit.mjs runs them).
 */
import type { ImageKind } from './image';

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const u16 = (b: Uint8Array, i: number, le: boolean) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
const u32 = (b: Uint8Array, i: number, le: boolean) => (le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);

/** The rotation (2..8) written in a TIFF block, or 0 when there is none (or it is "normal"). */
export function orientationOf(tiff: Uint8Array): number {
  if (tiff.length < 14) return 0;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return 0;
  if (u16(tiff, 2, le) !== 42) return 0;
  const ifd = u32(tiff, 4, le);
  if (ifd + 2 > tiff.length) return 0;
  const n = u16(tiff, ifd, le);
  for (let i = 0; i < n && i < 200; i++) {
    const at = ifd + 2 + i * 12;
    if (at + 12 > tiff.length) return 0;
    if (u16(tiff, at, le) === 0x0112 && u16(tiff, at + 2, le) === 3) {
      const v = u16(tiff, at + 8, le);
      return v >= 2 && v <= 8 ? v : 0;
    }
  }
  return 0;
}

/** A TIFF block that holds the rotation and nothing else (26 bytes). */
const orientationTiff = (o: number): Uint8Array =>
  Uint8Array.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, o, 0, 0, 0, 0, 0, 0, 0]);

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let rotation = 0;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }                                  // fill byte
    if (m === 0xda) { out.push(b.subarray(i)); break; }                 // start of scan: the picture itself follows, as it is
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return null;
    const seg = b.subarray(i, i + 2 + len);
    const exif = m === 0xe1 && ascii(b, i + 4, i + 10) === 'Exif\0\0';
    if (exif) rotation = rotation || orientationOf(b.subarray(i + 10, i + 2 + len));
    if (m === 0xe1 || m === 0xed || m === 0xfe) { i += 2 + len; continue; }   // EXIF / XMP, Photoshop / IPTC, comment: gone
    out.push(seg);
    i += 2 + len;
    if (out.length > 64) return null;
  }
  if (i + 4 > b.length && !out.some((p) => p[1] === 0xda)) return null;
  if (rotation) {
    const tiff = orientationTiff(rotation), len = 2 + 6 + tiff.length;
    out.splice(1, 0, concat([Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff]), new TextEncoder().encode('Exif\0\0'), tiff]));
  }
  return concat(out);
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(b: Uint8Array): Uint8Array | null {
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = u32(b, i, false);
    if (len > 0x7fffffff || i + 12 + len > b.length) return null;
    if (!PNG_DROP.has(ascii(b, i + 4, i + 8))) out.push(b.subarray(i, i + 12 + len));
    i += 12 + len;
  }
  return i === b.length ? concat(out) : null;
}

function stripWebp(b: Uint8Array): Uint8Array | null {
  const out: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const size = u32(b, i + 4, true), padded = size + (size & 1);
    if (i + 8 + padded > b.length) return null;
    const type = ascii(b, i, i + 4);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = b.slice(i, i + 8 + padded);                         // a copy: VP8X is edited below
      if (type === 'VP8X' && size >= 10) chunk[8] &= ~(0x08 | 0x04);    // no EXIF, no XMP any more
      out.push(chunk);
    }
    i += 8 + padded;
  }
  if (i !== b.length) return null;
  const body = concat(out), head = new Uint8Array(12);
  head.set(b.subarray(0, 12));
  new DataView(head.buffer).setUint32(4, 4 + body.length, true);
  return concat([head, body]);
}

export function stripMetadata(bytes: Uint8Array, kind: ImageKind): Uint8Array | null {
  try {
    return kind.ext === 'jpg' ? stripJpeg(bytes) : kind.ext === 'png' ? stripPng(bytes) : stripWebp(bytes);
  } catch {
    return null;
  }
}
