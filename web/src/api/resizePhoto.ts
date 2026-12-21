// 사진을 긴 변 1,600px JPEG로 줄인다(사내 LLM 안내 권장값, docs/local-llm.md).
// 줄일 수 없으면(HEIC 등 브라우저가 못 여는 형식) 원본을 그대로 돌려준다.
const MAX_SIDE = 1600;

/** 90° 단위 회전. 0·90·180·270 */
export type Rotation = 0 | 90 | 180 | 270;

/** 비트맵을 돌리고 줄여 캔버스에 그린다. 회전은 실제 픽셀에 적용된다(AI가 받는 사진도 돌아감) */
function drawRotated(bitmap: ImageBitmap, rotation: Rotation, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const swap = rotation === 90 || rotation === 270;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  }
  return canvas;
}

/**
 * 사진을 돌리고(rotation) 긴 변 1,600px JPEG로 줄인다. EXIF 방향은 먼저 반영한다(from-image).
 * 브라우저가 못 여는 형식(HEIC 등)은 원본을 그대로 돌려준다.
 */
export async function resizePhoto(file: File, rotation: Rotation = 0): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && rotation === 0 && file.type === 'image/jpeg') {
    bitmap.close();
    return file;
  }
  const canvas = drawRotated(bitmap, rotation, MAX_SIDE);
  bitmap.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
  if (!blob) return file;
  const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified });
}

/** 미리 보기용: 돌린 사진의 object URL(긴 변 1,200px). 못 열면 원본 URL */
export async function rotatedPreviewUrl(file: File, rotation: Rotation): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const canvas = drawRotated(bitmap, rotation, 1200);
    bitmap.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (blob) return URL.createObjectURL(blob);
  } catch {
    /* 원본으로 */
  }
  return URL.createObjectURL(file);
}

/** 가짜 데이터 모드에서 관리자 화면에 보일 작은 사진(data URL). 실패하면 null. */
export async function thumbDataUrl(file: Blob, maxSide = 480): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return null;
  }
}
