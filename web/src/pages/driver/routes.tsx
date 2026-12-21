// 운전자 핵심(D5 로그인, SCR-D01 홈, D02 차 고르기, D03 출발 계기판, D05 도착 기록, D09 정리하기)의 경로.
// 이 파일은 운전자 핵심 담당만 고친다. 화면 하나에 한 줄.
import type { AppRoute } from '../types';
import { EndPage } from './EndPage';
import { HomePage } from './HomePage';
import { LoginPage } from './LoginPage';
import { SelectPage } from './SelectPage';
import { StartPage } from './StartPage';
import { TidyPage } from './TidyPage';

export const DRIVER_ROUTES: AppRoute[] = [
  { path: '/login', element: <LoginPage /> },
  { path: '/', element: <HomePage /> },
  { path: '/driver', element: <SelectPage /> },
  { path: '/driver/start', element: <StartPage /> },
  { path: '/driver/end', element: <EndPage /> },
  { path: '/driver/tidy', element: <TidyPage /> },
];
