// 원본 JPEG에서 EXIF DateTimeOriginal을 읽는다. 캔버스로 줄이면 EXIF가 지워지므로
// 반드시 resizePhoto 전에 부른다(api-contract 4장). 못 읽으면 null(화면은 "미확인").

const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_DATETIME = 0x0132;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;

function readAscii(view: DataView, offset: number, count: number) {
  let s = '';
  for (let i = 0; i < count; i += 1) {
    const c = view.getUint8(offset + i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function readIfd(view: DataView, tiff: number, ifd: number, le: boolean): Map<number, string | number> {
  const out = new Map<number, string | number>();
  const n = view.getUint16(tiff + ifd, le);
  for (let i = 0; i < n; i += 1) {
    const e = tiff + ifd + 2 + i * 12;
    const tag = view.getUint16(e, le);
    const type = view.getUint16(e + 2, le);
    const count = view.getUint32(e + 4, le);
    if (type === 2) {
      const at = count > 4 ? tiff + view.getUint32(e + 8, le) : e + 8;
      out.set(tag, readAscii(view, at, count));
    } else if (type === 4) {
      out.set(tag, view.getUint32(e + 8, le));
    }
  }
  return out;
}

/** "2026:12:19 08:31:05" (+ 선택 "+09:00") → ISO. 시간대가 없으면 KST로 본다(사내 기기 기준). */
function toIso(raw: string, offset?: string) {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(raw);
  if (!m) return null;
  const tz = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : '+09:00';
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${tz}`);
  if (Number.isNaN(d.getTime())) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${tz}`;
}

export async function readExifTakenAt(file: File): Promise<string | null> {
  try {
    if (!/jpe?g$/i.test(file.type) && !/\.jpe?g$/i.test(file.name)) return null;
    const buf = await file.slice(0, 256 * 1024).arrayBuffer();
    const view = new DataView(buf);
    if (view.getUint16(0) !== 0xffd8) return null;
    let p = 2;
    while (p + 4 < view.byteLength) {
      const marker = view.getUint16(p);
      const size = view.getUint16(p + 2);
      if (marker === 0xffe1 && readAscii(view, p + 4, 4) === 'Exif') {
        const tiff = p + 10;
        const le = view.getUint16(tiff) === 0x4949;
        const ifd0 = readIfd(view, tiff, view.getUint32(tiff + 4, le), le);
        const exifPtr = ifd0.get(TAG_EXIF_IFD);
        const exif = typeof exifPtr === 'number' ? readIfd(view, tiff, exifPtr, le) : new Map();
        const original = exif.get(TAG_DATETIME_ORIGINAL) ?? ifd0.get(TAG_DATETIME);
        const offset = exif.get(TAG_OFFSET_TIME_ORIGINAL);
        return typeof original === 'string' ? toIso(original, typeof offset === 'string' ? offset : undefined) : null;
      }
      if ((marker & 0xff00) !== 0xff00) break;
      p += 2 + size;
    }
    return null;
  } catch {
    return null;
  }
}

/** 원본 SHA-256 hex. 보안 컨텍스트가 아니면(http://192.168…) 간단한 해시로 대신한다(가짜 데이터 모드 전용). */
export async function sha256Hex(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 1) h = Math.imul(h ^ bytes[i], 16777619);
  return `fnv${(h >>> 0).toString(16)}${bytes.length.toString(16)}`;
}
