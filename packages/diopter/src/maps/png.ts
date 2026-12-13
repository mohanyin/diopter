/**
 * Minimal PNG writer for displacement and transmission maps (02-core §4.3).
 *
 * - RGBA8 (colour type 6) for the T map, grey + alpha (colour type 4, grey 0) for the displacement maps, which
 *   carry their value in alpha (FACT-14). Bit depth 8, no interlace, filter type 0 (None) on every row.
 * - The zlib stream holds only stored (uncompressed) deflate blocks of ≤ 65535 bytes, so the file carries
 *   exactly the bitmap's bytes: no canvas, no premultiplication.
 * - One IHDR, one IDAT, one IEND. CRC-32 per chunk (slicing-by-8), Adler-32 for zlib (4 bytes per step).
 * - Synchronous; allocates the output buffer and nothing sizeable besides. Works in Node and browsers.
 */
import type { Bitmap } from '../internal';

const MAX_STORED = 65535;

/** 8 × 256 CRC-32 tables (slicing-by-8), built on first use. */
let table: Int32Array | undefined;

/** CRC-32 (ISO-HDLC, as used by PNG and zlib) of `buf[start, end)`, as an unsigned 32-bit integer. */
export function crc32(buf: Uint8Array, start = 0, end: number = buf.length): number {
  let t = table;
  if (!t) {
    t = table = new Int32Array(2048);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    for (let n = 256; n < 2048; n++) t[n] = t[t[n - 256]! & 255]! ^ (t[n - 256]! >>> 8);
  }
  let c = -1;
  let i = start;
  for (; i + 8 <= end; i += 8) {
    c ^= buf[i]! | (buf[i + 1]! << 8) | (buf[i + 2]! << 16) | (buf[i + 3]! << 24);
    c =
      t[1792 + (c & 255)]! ^
      t[1536 + ((c >>> 8) & 255)]! ^
      t[1280 + ((c >>> 16) & 255)]! ^
      t[1024 + (c >>> 24)]! ^
      t[768 + buf[i + 4]!]! ^
      t[512 + buf[i + 5]!]! ^
      t[256 + buf[i + 6]!]! ^
      t[buf[i + 7]!]!;
  }
  for (; i < end; i++) c = t[(c ^ buf[i]!) & 255]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** Adler-32 of the raw stream: for each row, a 0 filter byte followed by the row's `stride` bytes. */
function adler32(data: Uint8Array, stride: number, height: number): number {
  let a = 1;
  let b = 0;
  for (let y = 0; y < height; y++) {
    b += a; // the filter byte
    for (let i = y * stride, end = i + stride; i < end; ) {
      // 3600 bytes between reductions keep b below 2³¹ (fast small integers).
      const e = Math.min(end, i + 3600);
      for (const e4 = e - ((e - i) & 3); i < e4; i += 4) {
        const p = data[i]!;
        const q = data[i + 1]!;
        const r = data[i + 2]!;
        const s = data[i + 3]!;
        b += 4 * (a + p) + 3 * q + 2 * r + s;
        a += p + q + r + s;
      }
      for (; i < e; i++) {
        a += data[i]!;
        b += a;
      }
      a %= 65521;
      b %= 65521;
    }
  }
  return ((b << 16) | a) >>> 0;
}

function check(name: string, bmp: Bitmap, bytesPerPixel: number): void {
  const { width, height, data } = bmp;
  const ok = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0;
  if (!ok || data.length < width * height * bytesPerPixel) {
    throw new RangeError(`${name}: invalid bitmap (${width}×${height}, ${data.length} bytes)`);
  }
}

/** Encodes an RGBA8 bitmap as an uncompressed PNG. Byte-exact: decoding it returns `bmp.data` unchanged. */
export function encodePng(bmp: Bitmap): Uint8Array {
  check('encodePng', bmp, 4);
  return writePng(bmp.width, bmp.height, bmp.data, 6, 4);
}

/** Encodes an alpha plane (1 byte per pixel) as a black grey + alpha PNG whose alpha is exactly `plane.data`. */
export function encodeAlphaPng(plane: Bitmap): Uint8Array {
  check('encodeAlphaPng', plane, 1);
  const n = plane.width * plane.height;
  const ga = new Uint8Array(2 * n);
  for (let k = 0; k < n; k++) ga[2 * k + 1] = plane.data[k]!;
  return writePng(plane.width, plane.height, ga, 4, 2);
}

/** Writes `data` (rows of width · `bpp` bytes, PNG colour type `colourType`) as a stored-deflate PNG. */
function writePng(
  width: number,
  height: number,
  data: Uint8Array,
  colourType: 4 | 6,
  bpp: 2 | 4,
): Uint8Array {
  const stride = width * bpp;
  const rawLen = height * (stride + 1);
  const blocks = Math.ceil(rawLen / MAX_STORED);
  const zlibLen = 2 + 5 * blocks + rawLen + 4;
  const out = new Uint8Array(8 + 25 + 12 + zlibLen + 12);
  const u32 = (o: number, v: number): void => {
    for (let k = 0; k < 4; k++) out[o + k] = v >>> (24 - 8 * k);
  };

  // Signature; IHDR: length 13, width, height, bit depth 8, colour type, compression, filter, interlace 0.
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  u32(16, width);
  u32(20, height);
  out[24] = 8;
  out[25] = colourType;
  u32(29, crc32(out, 12, 29));

  // IDAT: zlib header (deflate, 32 KiB window; 0x7801 % 31 === 0), stored blocks, Adler-32.
  const d = 33; // IDAT chunk start
  u32(d, zlibLen);
  out.set([0x49, 0x44, 0x41, 0x54, 0x78, 0x01], d + 4);
  const z = d + 10; // first block header; raw byte j sits at z + 5·(⌊j / 65535⌋ + 1) + j
  for (let k = 0; k < blocks; k++) {
    const len = Math.min(MAX_STORED, rawLen - k * MAX_STORED);
    out.set([k === blocks - 1 ? 1 : 0, len, len >>> 8, ~len, ~len >>> 8], z + k * (MAX_STORED + 5));
  }
  // Rows; filter bytes stay 0. A row can straddle a block boundary.
  for (let y = 0, j = 0; y < height; y++) {
    j++;
    for (let s = y * stride, end = s + stride; s < end; ) {
      const k = Math.floor(j / MAX_STORED);
      const n = Math.min(end - s, (k + 1) * MAX_STORED - j);
      out.set(data.subarray(s, s + n), z + 5 * (k + 1) + j);
      s += n;
      j += n;
    }
  }
  const end = z + 5 * blocks + rawLen;
  u32(end, adler32(data, stride, height));
  u32(end + 4, crc32(out, d + 4, end + 4));

  // IEND
  out.set([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], end + 12);
  return out;
}
