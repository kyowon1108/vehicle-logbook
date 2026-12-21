import { useState } from 'react';

export type MascotName = 'home' | 'camera' | 'check' | 'done' | 'empty' | 'maintenance';

/**
 * 마스코트(ui-conventions 9.2). 한 화면에 한 번, 정해진 자리에만. 장식이라 alt="".
 * 크기(9.2): hero 홈 맨 위 clamp(96px,16dvh,140px)/160, md 빈 화면·완료 88/112, sm 사진 안내·AI 읽는 중 72/96.
 * 못 불러오면 자리째 숨긴다.
 */
export function Mascot({ name, size = 'md', className = '' }: { name: MascotName; size?: 'sm' | 'md' | 'hero'; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === name) return null;
  return (
    <div className={`mascot mascot-${size} ${className}`.trim()}>
      <img src={`/mascot/${name}.png`} alt="" onError={() => setFailed(name)} />
    </div>
  );
}
