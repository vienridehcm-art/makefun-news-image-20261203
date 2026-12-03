// makefun-news-image-20261203 — entry program (Node 22, standard library only).
//
// The entry image is entry.png beside this file. The program validates it
// (PNG signature, at most 1 MiB, at most 1024x1024 pixels) and copies it to
// $MAKEFUN_OUTPUT_DIR/entry.png (or /output/entry.png when the variable is
// unset). It refuses with exit code 1 instead of copying a bad file, and it
// is deterministic: every run copies the same bytes.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { copyFileSync, mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 1048576;
const MAX_WIDTH = 1024;
const MAX_HEIGHT = 1024;

// Lazily built CRC-32 table (declared up here: the top-level validation call
// below runs during module evaluation, before any `let` further down would).
let crc32Table: Uint32Array | null = null;

const source = fileURLToPath(new URL('./entry.png', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const target = join(outDir, 'entry.png');

const bytes = readFileSync(source);
const problems = validatePng(bytes);
if (problems.length > 0) {
  for (const problem of problems) console.error(`main.ts: ${problem}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
copyFileSync(source, target);
const width = bytes.readUInt32BE(16);
const height = bytes.readUInt32BE(20);
console.log(`main.ts: copied entry.png (${bytes.length} bytes, ${width}x${height}) to ${target}`);

/** Each way `bytes` fails the gate's PNG limits, one line each; none when it is a valid PNG within them. */
function validatePng(bytes: Buffer): string[] {
  const problems: string[] = [];
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || !pngSignature.every((v, i) => bytes[i] === v)) {
    problems.push('entry.png is not a PNG (bad signature)');
    return problems;
  }
  if (bytes.length > MAX_BYTES) problems.push(`entry.png is ${bytes.length} bytes (max ${MAX_BYTES})`);
  // Walk EVERY chunk, verifying each CRC32, and require the file to end
  // exactly at IEND: a truncated file, a flipped byte mid-file, or trailing
  // junk after IEND is all refused here, not just at the gate.
  let at = 8;
  let first = true;
  let seenIdat = false;
  let seenIend = false;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('ascii', at + 4, at + 8);
    const dataStart = at + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      problems.push(`entry.png chunk ${type} at offset ${at} runs past the end of the file`);
      return problems;
    }
    const storedCrc = bytes.readUInt32BE(dataEnd);
    const actualCrc = crc32(bytes.subarray(at + 4, dataEnd));
    if (storedCrc !== actualCrc) {
      problems.push(`entry.png chunk ${type} at offset ${at} has a bad CRC32 (stored ${storedCrc}, computed ${actualCrc})`);
      return problems;
    }
    if (first) {
      if (type !== 'IHDR' || length !== 13) {
        problems.push('entry.png does not start with a 13-byte IHDR chunk');
        return problems;
      }
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      if (width < 1 || height < 1) problems.push(`entry.png is ${width}x${height} pixels (min 1x1)`);
      if (width > MAX_WIDTH || height > MAX_HEIGHT) problems.push(`entry.png is ${width}x${height} pixels (max ${MAX_WIDTH}x${MAX_HEIGHT})`);
      first = false;
    }
    if (type === 'IDAT') seenIdat = true;
    at = dataEnd + 4;
    if (type === 'IEND') {
      seenIend = true;
      break;
    }
  }
  if (!seenIend) problems.push('entry.png has no IEND chunk');
  else if (at !== bytes.length) problems.push(`entry.png has ${bytes.length - at} trailing bytes after IEND`);
  if (seenIend && !seenIdat) problems.push('entry.png has no IDAT chunk (no image data)');
  return problems;
}

/** CRC-32 (IEEE 802.3, polynomial 0xEDB88320) over `data`, as PNG chunks store it. */
function crc32(data: Buffer): number {
  let table = crc32Table;
  if (table === null) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    crc32Table = table;
  }
  let crc = 0xffffffff;
  for (const byte of data) crc = table[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
