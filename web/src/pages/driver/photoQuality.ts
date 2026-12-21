// D1·D2: 계기판 사진을 찍자마자 기기(캔버스)에서 밝기·선명도를 간단히 재어 너무 어둡거나 흐리면 바로 다시 찍기를 권한다.
// AI 판독을 기다리지 않으며, 저장을 막지 않고 권고만 보여 준다.

export type PhotoQuality = 'ok' | 'dark' | 'blur' | 'dark_blur';

const MAX_SAMPLE_DIM = 320;
/** 전체 평균 밝기가 낮고 밝은 글자(상위 5% 밝기)도 없을 때만 어두움으로 판정(어두운 배경 + 밝은 디지털 계기판 오탐 방지) */
const DARK_MEAN_MAX = 26;
const DARK_P95_MAX = 88;
const PITCH_BLACK_MEAN = 14;
/** 중앙 영역 2차 미분(라플라시안) 분산 기준 */
const BLUR_LAPLACIAN_VAR_MIN = 36;

async function loadImageSource(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    return {
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      cleanup: () => bmp.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export async function checkPhotoQuality(file: File): Promise<PhotoQuality> {
  if (typeof document === 'undefined') return 'ok';
  let cleanup = () => {};
  try {
    const loaded = await loadImageSource(file);
    cleanup = loaded.cleanup;
    const { source, width: srcW, height: srcH } = loaded;
    if (srcW < 32 || srcH < 32) return 'ok';

    const scale = Math.min(1, MAX_SAMPLE_DIM / Math.max(srcW, srcH));
    const w = Math.max(16, Math.round(srcW * scale));
    const h = Math.max(16, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 'ok';
    ctx.drawImage(source, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    const total = w * h;
    const gray = new Float32Array(total);
    const hist = new Uint32Array(256);
    let sumY = 0;

    for (let i = 0, p = 0; i < total; i += 1, p += 4) {
      const y = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
      gray[i] = y;
      sumY += y;
      const bin = Math.max(0, Math.min(255, Math.round(y)));
      hist[bin] += 1;
    }

    const meanY = sumY / total;
    const target95 = total * 0.95;
    let acc = 0;
    let p95Y = 255;
    for (let b = 0; b < 256; b += 1) {
      acc += hist[b];
      if (acc >= target95) {
        p95Y = b;
        break;
      }
    }

    const isDark = meanY < PITCH_BLACK_MEAN || (meanY < DARK_MEAN_MAX && p95Y < DARK_P95_MAX);

    // 계기판 숫자가 놓이는 중앙 80% 영역의 라플라시안 분산으로 흐림 측정
    let isBlur = false;
    if (w >= 64 && h >= 64) {
      const x0 = Math.max(1, Math.floor(w * 0.1));
      const x1 = Math.min(w - 1, Math.ceil(w * 0.9));
      const y0 = Math.max(1, Math.floor(h * 0.1));
      const y1 = Math.min(h - 1, Math.ceil(h * 0.9));
      let count = 0;
      let sumLap = 0;
      let sumLap2 = 0;
      for (let y = y0; y < y1; y += 1) {
        const row = y * w;
        for (let x = x0; x < x1; x += 1) {
          const idx = row + x;
          const lap = 4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - w] - gray[idx + w];
          sumLap += lap;
          sumLap2 += lap * lap;
          count += 1;
        }
      }
      if (count > 0) {
        const m = sumLap / count;
        const variance = sumLap2 / count - m * m;
        isBlur = variance < BLUR_LAPLACIAN_VAR_MIN;
      }
    }

    if (isDark && isBlur) return 'dark_blur';
    if (isDark) return 'dark';
    if (isBlur) return 'blur';
    return 'ok';
  } catch {
    return 'ok';
  } finally {
    cleanup();
  }
}
