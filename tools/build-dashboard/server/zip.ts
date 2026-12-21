import { inflateRawSync } from "node:zlib";

/**
 * Just enough of the zip format to pull small files out of a large remote archive with HTTP range requests: the end of
 * central directory record, the central directory, then one local header and its data per wanted entry. Artifact
 * zips from actions/upload-artifact are plain (non-ZIP64) archives with stored or deflated entries.
 */
export type RangeReader = (start: number, end: number) => Promise<Uint8Array>;

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const TAIL = 65_557; // EOCD (22) + the longest possible comment (65,535)

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export async function listEntries(read: RangeReader, size: number): Promise<ZipEntry[]> {
  const start = Math.max(0, size - TAIL);
  const tail = await read(start, size - 1);
  const t = view(tail);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (t.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a zip file (no end of central directory)");
  const count = t.getUint16(eocd + 10, true);
  const cdSize = t.getUint32(eocd + 12, true);
  const cdOffset = t.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error("ZIP64 archives aren't supported");
  const cd = cdOffset >= start ? tail.subarray(cdOffset - start, cdOffset - start + cdSize) : await read(cdOffset, cdOffset + cdSize - 1);
  const c = view(cd);
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (c.getUint32(p, true) !== CENTRAL) throw new Error("Corrupt central directory");
    const nameLen = c.getUint16(p + 28, true);
    const extraLen = c.getUint16(p + 30, true);
    const commentLen = c.getUint16(p + 32, true);
    entries.push({
      method: c.getUint16(p + 10, true),
      compressedSize: c.getUint32(p + 20, true),
      size: c.getUint32(p + 24, true),
      localOffset: c.getUint32(p + 42, true),
      name: new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nameLen)),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Entries larger than this (compressed or not) aren't read: build records are a few hundred bytes. */
export const MAX_ENTRY_BYTES = 64 * 1024;

export async function readEntry(read: RangeReader, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.compressedSize > MAX_ENTRY_BYTES || entry.size > MAX_ENTRY_BYTES) throw new Error(`${entry.name} is too large to read`);
  // The local header's name/extra lengths can differ from the central copy, so read the header first.
  const head = await read(entry.localOffset, entry.localOffset + 29);
  const h = view(head);
  if (h.getUint32(0, true) !== LOCAL) throw new Error("Corrupt local header");
  const dataStart = entry.localOffset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  if (entry.compressedSize === 0) return new Uint8Array();
  const data = await read(dataStart, dataStart + entry.compressedSize - 1);
  if (entry.method === 0) return data;
  if (entry.method === 8) return new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }));
  throw new Error(`Unsupported zip compression method ${entry.method}`);
}
