// 현재 위치 → 주소. 브라우저 위치 권한은 사용자가 "현재 위치"를 눌렀을 때만 묻는다.
// 주소 변환은 서버(GET /api/geo/reverse)가 맡는다. 개발 중(가짜 데이터)에는 가짜 주소를 돌려준다.

export interface Place {
  label: string;
  lat: number;
  lng: number;
  accuracyM: number;
}

export type GeoErrorCode = 'unsupported' | 'denied' | 'unavailable' | 'timeout';

export class GeoError extends Error {
  constructor(public code: GeoErrorCode) {
    super(code);
  }
}

const USE_FIXTURES = import.meta.env.VITE_USE_FIXTURES
  ? import.meta.env.VITE_USE_FIXTURES === 'true'
  : import.meta.env.DEV;

function position(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new GeoError('unsupported'));
    navigator.geolocation.getCurrentPosition(resolve, (e) => {
      reject(new GeoError(e.code === e.PERMISSION_DENIED ? 'denied' : e.code === e.TIMEOUT ? 'timeout' : 'unavailable'));
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
}

async function reverse(lat: number, lng: number): Promise<string | null> {
  if (USE_FIXTURES) return '경기도 용인시 기흥구 (가짜 주소)';
  try {
    const res = await fetch(`/api/geo/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { label?: string };
    return data.label?.trim() || null;
  } catch {
    return null;
  }
}

/** 현재 위치를 주소로. 주소를 못 찾으면 좌표를 글자로 돌려준다. */
export async function currentPlace(): Promise<Place> {
  const pos = await position();
  const { latitude: lat, longitude: lng, accuracy } = pos.coords;
  const label = (await reverse(lat, lng)) ?? `위도 ${lat.toFixed(5)}, 경도 ${lng.toFixed(5)}`;
  return { label, lat, lng, accuracyM: Math.round(accuracy) };
}
