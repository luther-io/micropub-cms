export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface MediaExif {
  make?: string;
  model?: string;
  lens?: string;
  focalLengthMm?: number;
  aperture?: number;
  shutterSpeed?: string;
  iso?: number;
  /** Capture-local wall-clock time (`YYYY-MM-DDTHH:MM:SS`), never coerced to UTC. */
  capturedAt?: string;
  /** EXIF timezone offset (`±HH:MM`) when present in the file. */
  tzOffset?: string;
}

export interface ParsedExifResult {
  orientation?: ExifOrientation;
  exif: MediaExif;
  /** Transient lookup input only. Never part of the stored camera EXIF. */
  gps?: GpsCoordinates;
}

export interface GpsCoordinates {
  lat: number;
  lon: number;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  const limit = Math.min(end, bytes.length);
  for (let i = start; i < limit; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function writeU32LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function isTiffHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  const order = ascii(bytes, 0, 2);
  if (order === "II") return bytes[2] === 0x2a && bytes[3] === 0x00;
  if (order === "MM") return bytes[2] === 0x00 && bytes[3] === 0x2a;
  return false;
}

function unwrapExifPayload(payload: Uint8Array): Uint8Array | null {
  if (payload.length >= 14 && ascii(payload, 0, 6) === "Exif\0\0") {
    const tiff = payload.subarray(6);
    return isTiffHeader(tiff) ? tiff : null;
  }
  if (isTiffHeader(payload)) return payload;
  // ISO-BMFF (AVIF/HEIF) Exif items prefix a 4-byte BE offset to the TIFF header.
  if (payload.length >= 12) {
    const tiffOffset = 4 + readU32BE(payload, 0);
    if (tiffOffset >= 4 && tiffOffset + 8 <= payload.length) {
      const tiff = payload.subarray(tiffOffset);
      if (isTiffHeader(tiff)) return tiff;
    }
  }
  return null;
}

function findJpegTiff(bytes: Uint8Array): Uint8Array | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset]!;
    offset++;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (offset + 2 > bytes.length) return null;
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) return null;
    if (marker === 0xe1) {
      const tiff = unwrapExifPayload(bytes.subarray(offset + 2, offset + segLen));
      if (tiff) return tiff;
    }
    offset += segLen;
  }
  return null;
}

function findPngTiff(bytes: Uint8Array): Uint8Array | null {
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len = readU32BE(bytes, offset);
    const type = ascii(bytes, offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > bytes.length) return null;
    if (type === "eXIf") {
      return unwrapExifPayload(bytes.subarray(dataStart, dataEnd));
    }
    if (type === "IEND") return null;
    offset = dataEnd + 4;
  }
  return null;
}

function findWebpTiff(bytes: Uint8Array): Uint8Array | null {
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = ascii(bytes, offset, offset + 4);
    const len = readU32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > bytes.length) return null;
    if (fourCC === "EXIF") {
      return unwrapExifPayload(bytes.subarray(dataStart, dataEnd));
    }
    offset = dataEnd + (len % 2);
  }
  return null;
}

function findAvifTiff(bytes: Uint8Array): Uint8Array | null {
  // Scan ISO-BMFF boxes or embedded Exif header signature with strict TIFF header validation.
  for (let i = 0; i + 14 <= bytes.length; i++) {
    if (
      bytes[i] === 0x45 &&
      bytes[i + 1] === 0x78 &&
      bytes[i + 2] === 0x69 &&
      bytes[i + 3] === 0x66 &&
      bytes[i + 4] === 0x00 &&
      bytes[i + 5] === 0x00
    ) {
      const candidate = bytes.subarray(i + 6);
      if (isTiffHeader(candidate)) return candidate;
    }
  }
  return null;
}

function locateTiffPayload(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return findJpegTiff(bytes);
  if (PNG_SIG.every((b, idx) => bytes[idx] === b)) return findPngTiff(bytes);
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return findWebpTiff(bytes);
  if (ascii(bytes, 4, 8) === "ftyp") return findAvifTiff(bytes);
  return null;
}

const TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  7: 1, // UNDEFINED
  9: 4, // SLONG
  10: 8, // SRATIONAL
};

interface TiffReader {
  tiff: Uint8Array;
  u16(offset: number): number;
  u32(offset: number): number;
  i32(offset: number): number;
}

function createTiffReader(tiff: Uint8Array): TiffReader | null {
  if (!isTiffHeader(tiff)) return null;
  const little = ascii(tiff, 0, 2) === "II";
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  return {
    tiff,
    u16: (offset) => view.getUint16(offset, little),
    u32: (offset) => view.getUint32(offset, little),
    i32: (offset) => view.getInt32(offset, little),
  };
}

interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOffset: number;
  byteLength: number;
}

function readIfdEntries(reader: TiffReader, ifdOffset: number): Map<number, IfdEntry> {
  const entries = new Map<number, IfdEntry>();
  const { tiff } = reader;
  if (ifdOffset < 8 || ifdOffset + 2 > tiff.length) return entries;
  const count = Math.min(reader.u16(ifdOffset), 512);
  let cursor = ifdOffset + 2;
  for (let i = 0; i < count; i++) {
    if (cursor + 12 > tiff.length) break;
    const tag = reader.u16(cursor);
    const type = reader.u16(cursor + 2);
    const numValues = reader.u32(cursor + 4);
    const unitSize = TYPE_SIZES[type];
    if (unitSize && numValues <= 65_536) {
      const byteLength = numValues * unitSize;
      const valueOffset = byteLength <= 4 ? cursor + 8 : reader.u32(cursor + 8);
      if (valueOffset >= 0 && valueOffset + byteLength <= tiff.length) {
        entries.set(tag, { tag, type, count: numValues, valueOffset, byteLength });
      }
    }
    cursor += 12;
  }
  return entries;
}

function readAsciiTag(reader: TiffReader, entry: IfdEntry | undefined): string | undefined {
  if (!entry || entry.type !== 2 || entry.byteLength === 0) return undefined;
  const slice = reader.tiff.subarray(entry.valueOffset, entry.valueOffset + entry.byteLength);
  let end = slice.indexOf(0);
  if (end < 0) end = slice.length;
  const decoded = new TextDecoder("utf-8").decode(slice.subarray(0, end)).trim();
  let cleaned = "";
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    cleaned += code >= 0x20 && code !== 0x7f ? decoded[i] : " ";
  }
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

function readUintTag(reader: TiffReader, entry: IfdEntry | undefined): number | undefined {
  if (!entry || entry.count < 1) return undefined;
  if (entry.type === 3) return reader.u16(entry.valueOffset);
  if (entry.type === 4) return reader.u32(entry.valueOffset);
  if (entry.type === 1) return reader.tiff[entry.valueOffset];
  return undefined;
}

function readRationalPair(
  reader: TiffReader,
  entry: IfdEntry | undefined,
): { num: number; den: number; value: number } | undefined {
  if (!entry || entry.count < 1) return undefined;
  if (entry.type === 5) {
    const num = reader.u32(entry.valueOffset);
    const den = reader.u32(entry.valueOffset + 4);
    if (den === 0) return undefined;
    const value = num / den;
    return Number.isFinite(value) ? { num, den, value } : undefined;
  }
  if (entry.type === 10) {
    const num = reader.i32(entry.valueOffset);
    const den = reader.i32(entry.valueOffset + 4);
    if (den === 0) return undefined;
    const value = num / den;
    return Number.isFinite(value) ? { num, den, value } : undefined;
  }
  return undefined;
}

function roundClean(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function formatExposureTime(num: number, den: number, seconds: number): string | undefined {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return undefined;
  if (seconds >= 1) {
    return String(roundClean(seconds, 1));
  }
  if (num > 0 && den > 0) {
    const d = gcd(num, den);
    const sNum = num / d;
    const sDen = den / d;
    if (sNum === 1 && sDen >= 2 && sDen <= 64_000) {
      return `1/${sDen}`;
    }
  }
  const recip = Math.round(1 / seconds);
  if (recip >= 2 && Math.abs(1 / recip - seconds) / seconds < 0.03) {
    return `1/${recip}`;
  }
  return `${roundClean(seconds, 4)}`;
}

function parseExifWallClock(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const match = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    year < 1900 ||
    year > 2200 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return undefined;
  }
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}`;
}

function parseExifOffset(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "Z") return "+00:00";
  if (/^[+-](?:[01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return trimmed;
  return undefined;
}

function readGps(reader: TiffReader, pointer?: IfdEntry): GpsCoordinates | undefined {
  if (pointer?.type !== 4 || pointer.count !== 1) return;
  const tags = readIfdEntries(reader, reader.u32(pointer.valueOffset));

  function coordinate(tag: 2 | 4) {
    const ref = readAsciiTag(reader, tags.get(tag - 1));
    const entry = tags.get(tag);
    if (entry?.type !== 5 || entry.count !== 3) return;
    const [positive, negative, max] =
      tag === 2 ? (["N", "S", 90] as const) : (["E", "W", 180] as const);
    if (ref !== positive && ref !== negative) return;
    const rational = (offset: number) => reader.u32(offset) / reader.u32(offset + 4);
    const degrees = rational(entry.valueOffset);
    const minutes = rational(entry.valueOffset + 8);
    const seconds = rational(entry.valueOffset + 16);
    const value = degrees + minutes / 60 + seconds / 3600;
    if (!Number.isFinite(value) || minutes >= 60 || seconds >= 60 || value > max) return;
    return ref === negative ? -value : value;
  }

  const lat = coordinate(2);
  const lon = coordinate(4);
  if (lat !== undefined && lon !== undefined) return { lat, lon };
}

/** Extract post-orientation hint, camera details, and capture-local time from image bytes. */
export function extractExifFromBytes(bytes: Uint8Array, includeGps = false): ParsedExifResult {
  const tiff = locateTiffPayload(bytes);
  if (!tiff) return { exif: {} };
  const reader = createTiffReader(tiff);
  if (!reader) return { exif: {} };

  const ifd0Offset = reader.u32(4);
  const ifd0 = readIfdEntries(reader, ifd0Offset);

  const rawOrientation = readUintTag(reader, ifd0.get(0x0112));
  const orientation =
    rawOrientation !== undefined && rawOrientation >= 1 && rawOrientation <= 8
      ? (rawOrientation as ExifOrientation)
      : undefined;

  const exif: MediaExif = {};
  const make = readAsciiTag(reader, ifd0.get(0x010f));
  const model = readAsciiTag(reader, ifd0.get(0x0110));
  if (make) exif.make = make;
  if (model) exif.model = model;

  const subIfdOffset = readUintTag(reader, ifd0.get(0x8769));
  if (subIfdOffset !== undefined) {
    const sub = readIfdEntries(reader, subIfdOffset);

    const lens = readAsciiTag(reader, sub.get(0xa434)) ?? readAsciiTag(reader, sub.get(0xa433));
    if (lens) exif.lens = lens;

    const focal = readRationalPair(reader, sub.get(0x920a));
    if (focal && focal.value > 0 && focal.value < 10_000) {
      exif.focalLengthMm = roundClean(focal.value, 1);
    }

    const fNumber = readRationalPair(reader, sub.get(0x829d));
    if (fNumber && fNumber.value > 0 && fNumber.value < 256) {
      exif.aperture = roundClean(fNumber.value, 2);
    } else {
      const apexAperture = readRationalPair(reader, sub.get(0x9202));
      if (apexAperture && apexAperture.value > -4 && apexAperture.value < 20) {
        exif.aperture = roundClean(2 ** (apexAperture.value / 2), 2);
      }
    }

    const exposure = readRationalPair(reader, sub.get(0x829a));
    if (exposure && exposure.value > 0) {
      const formatted = formatExposureTime(exposure.num, exposure.den, exposure.value);
      if (formatted) exif.shutterSpeed = formatted;
    } else {
      const apexShutter = readRationalPair(reader, sub.get(0x9201));
      if (apexShutter && apexShutter.value > -20 && apexShutter.value < 20) {
        const seconds = 1 / 2 ** apexShutter.value;
        const formatted = formatExposureTime(0, 0, seconds);
        if (formatted) exif.shutterSpeed = formatted;
      }
    }

    const rawIso = readUintTag(reader, sub.get(0x8827));
    const fallbackIso =
      readUintTag(reader, sub.get(0x8832)) ?? readUintTag(reader, sub.get(0x8833));
    const iso =
      rawIso !== undefined && rawIso > 0 && rawIso < 65_535
        ? rawIso
        : fallbackIso !== undefined && fallbackIso > 0
          ? fallbackIso
          : undefined;
    if (iso !== undefined && iso <= 10_000_000) {
      exif.iso = iso;
    }

    const originalDate = parseExifWallClock(readAsciiTag(reader, sub.get(0x9003)));
    const digitizedDate = originalDate
      ? undefined
      : parseExifWallClock(readAsciiTag(reader, sub.get(0x9004)));
    const capturedAt = originalDate ?? digitizedDate;
    if (capturedAt) {
      exif.capturedAt = capturedAt;
      const offsetTag = originalDate ? sub.get(0x9011) : sub.get(0x9012);
      const tzOffset = parseExifOffset(readAsciiTag(reader, offsetTag));
      if (tzOffset) {
        exif.tzOffset = tzOffset;
      }
    }
  }

  const result: ParsedExifResult = orientation ? { orientation, exif } : { exif };
  if (includeGps) result.gps = readGps(reader, ifd0.get(0x8825));
  return result;
}

/** Remove any `EXIF` or `XMP ` RIFF chunks from a WebP buffer and clear `VP8X` metadata bits. */
export function stripWebpMetadataChunks(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 12) !== "WEBP") {
    return bytes;
  }

  const kept: Uint8Array[] = [];
  let removedAny = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourCC = ascii(bytes, offset, offset + 4);
    const len = readU32LE(bytes, offset + 4);
    const padded = len + (len % 2);
    const chunkEnd = offset + 8 + padded;
    if (chunkEnd > bytes.length) {
      // Malformed RIFF tail: avoid corrupting an unexpected stream.
      return bytes;
    }
    if (fourCC === "EXIF" || fourCC === "XMP ") {
      removedAny = true;
    } else if (fourCC === "VP8X" && len >= 4) {
      const copy = bytes.slice(offset, chunkEnd);
      // Clear EXIF (0x08) and XMP (0x04) presence flags in VP8X flags byte.
      if ((copy[8]! & 0x0c) !== 0) {
        copy[8] = copy[8]! & ~0x0c;
        removedAny = true;
      }
      kept.push(copy);
    } else {
      kept.push(bytes.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
  }

  if (!removedAny) return bytes;

  let bodyBytes = 4; // "WEBP"
  for (const chunk of kept) bodyBytes += chunk.length;
  const out = new Uint8Array(8 + bodyBytes);
  out.set(bytes.subarray(0, 4), 0); // "RIFF"
  writeU32LE(out, 4, bodyBytes);
  out.set(bytes.subarray(8, 12), 8); // "WEBP"
  let writePos = 12;
  for (const chunk of kept) {
    out.set(chunk, writePos);
    writePos += chunk.length;
  }
  return out;
}

/** Check whether an image buffer still carries an embedded EXIF or WebP XMP metadata block. */
export function hasEmbeddedExifOrXmp(bytes: Uint8Array): boolean {
  if (locateTiffPayload(bytes) !== null) return true;
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const fourCC = ascii(bytes, offset, offset + 4);
      const len = readU32LE(bytes, offset + 4);
      if (fourCC === "EXIF" || fourCC === "XMP ") return true;
      const next = offset + 8 + len + (len % 2);
      if (next > bytes.length) break;
      offset = next;
    }
  }
  return false;
}
