/** Reads the cell values of an .xlsx file (a ZIP of XML). Only what an analytics export needs: no styles, no formulas. */
import zlib from 'node:zlib';

const MAX_PART = 20 * 1024 * 1024; // one unpacked part; stops a small file from unpacking into gigabytes

function unzip(buf: Buffer, wanted: (name: string) => boolean): Map<string, string> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Not an Excel file');
  const out = new Map<string, string>();
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged file');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), local = buf.readUInt32LE(p + 42);
    const nameLen = buf.readUInt16LE(p + 28);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (!wanted(name)) continue;
    if (out.size >= 60) throw new Error('Too many sheets');
    const at = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(at, at + size);
    out.set(name, (method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART })).toString('utf8'));
  }
  return out;
}

const text = (s: string) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|quot|apos|amp));/gi, (_m, d, h, n) =>
  (n ? ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[n.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(h, 16)))));
const attr = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
const texts = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)</g)].map((m) => text(m[1])).join('');

export type Cell = string | number | null;
/** Sheet name to rows of cells. */
export function readXlsx(buf: Buffer): Map<string, Cell[][]> {
  const files = unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => texts(m[1]));
  const target = new Map<string, string>();
  for (const [, t] of (files.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)) {
    target.set(attr(t, 'Id') ?? '', (attr(t, 'Target') ?? '').replace(/^\/?(xl\/)?/, 'xl/'));
  }
  const out = new Map<string, Cell[][]>();
  for (const [, t] of (files.get('xl/workbook.xml') ?? '').matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    const xml = files.get(target.get(attr(t, 'r:id') ?? '') ?? '');
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const [, body] of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*[^/])?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row: Cell[] = [];
      for (const [, tag, inner] of body.matchAll(/<(?:\w+:)?c((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = /^([A-Z]{1,3})\d+$/.exec(attr(tag, 'r') ?? '');
        const col = ref ? [...ref[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : row.length;
        if (col > 200) continue;
        const type = attr(tag, 't');
        const v = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)</.exec(inner ?? '')?.[1];
        const val: Cell = type === 'inlineStr' ? texts(inner ?? '') : v === undefined ? null : type === 's' ? shared[Number(v)] ?? null : type === 'str' ? text(v) : Number.isFinite(Number(v)) ? Number(v) : text(v);
        while (row.length < col) row.push(null);
        row[col] = val;
      }
      rows.push(row);
    }
    out.set(text(attr(t, 'name') ?? ''), rows);
  }
  return out;
}
