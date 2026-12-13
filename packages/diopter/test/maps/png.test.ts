import { inflateSync, crc32 as nodeCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Bitmap } from '../../src/internal';
import { crc32, encodeAlphaPng, encodePng } from '../../src/maps/png';
import { decodePng } from '../util/png-decode';

/** Deterministic pseudo-random RGBA bitmap (xorshift32), so every byte value and alpha appears. */
function noise(width: number, height: number, seed = 0x9e3779b9): Bitmap {
  const data = new Uint8Array(width * height * 4);
  let s = seed >>> 0 || 1;
  for (let k = 0; k < data.length; k++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    data[k] = s & 0xff;
  }
  return { width, height, data };
}

interface Chunk {
  type: string;
  body: Uint8Array;
  crc: number;
  /** CRC computed over type + body. */
  actualCrc: number;
}

function chunks(png: Uint8Array): Chunk[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const list: Chunk[] = [];
  let pos = 8;
  while (pos < png.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    list.push({
      type,
      body: png.subarray(pos + 8, pos + 8 + len),
      crc: view.getUint32(pos + 8 + len),
      actualCrc: nodeCrc32(png.subarray(pos + 4, pos + 8 + len)),
    });
    pos += 12 + len;
  }
  expect(pos).toBe(png.length);
  return list;
}

/** Walks the stored deflate blocks of a zlib stream; returns their lengths and BFINAL flags. */
function storedBlocks(zlib: Uint8Array): { len: number; final: boolean }[] {
  expect(zlib[0]).toBe(0x78);
  expect(((zlib[0]! << 8) | zlib[1]!) % 31).toBe(0);
  const out: { len: number; final: boolean }[] = [];
  let pos = 2;
  for (;;) {
    const header = zlib[pos]!;
    expect(header & 0b110).toBe(0); // BTYPE = 00
    const len = zlib[pos + 1]! | (zlib[pos + 2]! << 8);
    const nlen = zlib[pos + 3]! | (zlib[pos + 4]! << 8);
    expect(nlen).toBe(~len & 0xffff);
    out.push({ len, final: (header & 1) === 1 });
    pos += 5 + len;
    if (header & 1) break;
  }
  expect(pos + 4).toBe(zlib.length); // only the Adler-32 trailer is left
  return out;
}

describe('encodePng', () => {
  const sizes: [number, number][] = [
    [1, 1],
    [3, 2],
    [100, 37],
    [640, 640],
    [5461, 3], // raw stream exactly 65535 bytes: one full block
    [16384, 1], // raw stream 65537 bytes: a full block plus 2 bytes
    [16385, 3], // each row (65541 bytes) is longer than a stored block
  ];

  for (const [w, h] of sizes) {
    it(`round-trips ${w}×${h} byte-exactly`, () => {
      const bmp = noise(w, h, w * 31 + h);
      const png = encodePng(bmp);
      const decoded = decodePng(png);
      expect(decoded.width).toBe(w);
      expect(decoded.height).toBe(h);
      expect(Buffer.from(decoded.data).equals(Buffer.from(bmp.data))).toBe(true);

      const list = chunks(png);
      expect(list.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
      for (const c of list) expect(c.crc).toBe(c.actualCrc);
      const ihdr = list[0]!.body;
      expect([...ihdr.subarray(8)]).toEqual([8, 6, 0, 0, 0]);

      const zlib = list[1]!.body;
      const raw = inflateSync(zlib); // also checks Adler-32
      expect(raw.length).toBe(h * (w * 4 + 1));
      for (let y = 0; y < h; y++) expect(raw[y * (w * 4 + 1)]).toBe(0); // filter type 0 everywhere

      const blocks = storedBlocks(zlib);
      expect(blocks.reduce((s, b) => s + b.len, 0)).toBe(raw.length);
      expect(blocks.every((b) => b.len <= 65535)).toBe(true);
      expect(blocks.filter((b) => b.final).length).toBe(1);
      expect(blocks.length).toBe(Math.ceil(raw.length / 65535));
    });
  }

  it('encodes an alpha plane as black grey + alpha, alpha byte-exact (FACT-14)', () => {
    for (const [w, h] of [
      [1, 1],
      [3, 2],
      [16385, 3], // odd stride (2·w), rows straddling stored blocks
    ] as [number, number][]) {
      const rgba = noise(w, h, w * h);
      const plane = { width: w, height: h, data: rgba.data.subarray(0, w * h) };
      const png = encodeAlphaPng(plane);
      const list = chunks(png);
      expect(list.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
      for (const c of list) expect(c.crc).toBe(c.actualCrc);
      expect(list[0]!.body[9]).toBe(4); // colour type: grey + alpha
      expect(inflateSync(list[1]!.body).length).toBe(h * (w * 2 + 1)); // also checks Adler-32
      const back = decodePng(png);
      for (let k = 0; k < w * h; k++) {
        if (back.data[4 * k] !== 0 || back.data[4 * k + 3] !== plane.data[k]) {
          throw new Error(`pixel ${k}: ${back.data.subarray(4 * k, 4 * k + 4)} vs alpha ${plane.data[k]}`);
        }
      }
    }
    expect(() => encodeAlphaPng({ width: 2, height: 2, data: new Uint8Array(3) })).toThrow(RangeError);
  });

  it('produces the exact bytes for a 1×1 pixel', () => {
    const png = encodePng({ width: 1, height: 1, data: new Uint8Array([0x12, 0x34, 0x56, 0x78]) });
    const hex = Buffer.from(png).toString('hex');
    // Checked field by field so a failure points at the broken one.
    expect(hex.length).toBe(2 * (8 + 25 + 12 + 16 + 12));
    expect(hex.slice(0, 16)).toBe('89504e470d0a1a0a'); // signature
    expect(hex.slice(16, 66)).toBe('0000000d49484452000000010000000108060000001f15c489'); // IHDR + CRC
    const idat = hex.slice(66);
    expect(idat.slice(0, 16)).toBe('0000001049444154'); // length 16, 'IDAT'
    expect(idat.slice(16, 20)).toBe('7801'); // zlib header
    expect(idat.slice(20, 30)).toBe('010500faff'); // final stored block, LEN 5, NLEN
    expect(idat.slice(30, 40)).toBe('0012345678'); // filter 0 + RGBA
    // Adler-32 of [0, 0x12, 0x34, 0x56, 0x78]
    let a = 1;
    let b = 0;
    for (const v of [0, 0x12, 0x34, 0x56, 0x78]) {
      a = (a + v) % 65521;
      b = (b + a) % 65521;
    }
    expect(idat.slice(40, 48)).toBe((((b << 16) | a) >>> 0).toString(16).padStart(8, '0'));
    expect(hex.slice(-24)).toBe('0000000049454e44ae426082');
  });

  it('handles a bitmap view that is not 4-byte aligned', () => {
    const bmp = noise(301, 7);
    const backing = new Uint8Array(bmp.data.length + 1);
    backing.set(bmp.data, 1);
    const unaligned: Bitmap = { width: 301, height: 7, data: backing.subarray(1) };
    expect(Buffer.from(encodePng(unaligned)).equals(Buffer.from(encodePng(bmp)))).toBe(true);
    expect(Buffer.from(decodePng(encodePng(unaligned)).data).equals(Buffer.from(bmp.data))).toBe(true);
  });

  it('is deterministic', () => {
    const bmp = noise(57, 91);
    expect(Buffer.from(encodePng(bmp)).equals(Buffer.from(encodePng(bmp)))).toBe(true);
  });

  it('rejects empty or short bitmaps', () => {
    expect(() => encodePng({ width: 0, height: 1, data: new Uint8Array(0) })).toThrow(RangeError);
    expect(() => encodePng({ width: 2, height: 2, data: new Uint8Array(15) })).toThrow(RangeError);
  });

  it('crc32 matches node:zlib at every alignment', () => {
    const buf = noise(97, 1).data;
    for (let start = 0; start < 9; start++) {
      for (const end of [start, start + 1, start + 7, start + 8, start + 9, buf.length]) {
        expect(crc32(buf, start, end)).toBe(nodeCrc32(buf.subarray(start, end)));
      }
    }
  });

  it('encodes 640² quickly (benchmark, printed)', () => {
    const bmp = noise(640, 640);
    for (let k = 0; k < 5; k++) encodePng(bmp); // warm up the JIT
    const times: number[] = [];
    for (let k = 0; k < 15; k++) {
      const t0 = performance.now();
      encodePng(bmp);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[times.length >> 1]!;
    console.log(
      `[bench] encodePng 640×640 (${((640 * 640 * 4) / 1e6).toFixed(2)} MB): median ${median.toFixed(2)} ms, min ${times[0]!.toFixed(2)} ms`,
    );
    expect(median).toBeLessThan(200);
  });
});
