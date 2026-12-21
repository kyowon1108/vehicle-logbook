import { useEffect, useState } from 'react';

/** 미디어 쿼리 값. 화면 폭이 바뀌면 다시 그린다 */
export function useMedia(query: string): boolean {
  const get = () => typeof window !== 'undefined' && window.matchMedia(query).matches;
  const [match, setMatch] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

/** 휴대폰 폭(640px 미만, ui-conventions 10장) */
export const useIsPhone = () => useMedia('(max-width: 639px)');
