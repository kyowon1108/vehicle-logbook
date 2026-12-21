import type { ReactNode } from 'react';

/** 화면 경로 한 줄. 묶음마다 routes.tsx에 모으고 pages/routes.tsx가 합친다 */
export interface AppRoute {
  path: string;
  element: ReactNode;
}
