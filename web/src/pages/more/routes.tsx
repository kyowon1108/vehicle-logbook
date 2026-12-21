// 운전자 보조(SCR-D04 운행 중, D06 다녀온 기록, D07 개인차량 기록, D08 내 기록과 보완)의 경로.
// 이 파일은 운전자 보조 담당만 고친다. 화면 하나에 한 줄.
import type { AppRoute } from '../types';
import { FillPage } from './FillPage';
import { MyRecordsPage } from './MyRecordsPage';
import { MyTripPage } from './MyTripPage';
import { PersonalPage } from './PersonalPage';
import { PersonalRegisterPage } from './PersonalRegisterPage';
import { QuickTripPage } from './QuickTripPage';
import { TripNowPage } from './TripNowPage';

export const MORE_ROUTES: AppRoute[] = [
  { path: '/driver/trip', element: <TripNowPage /> },
  { path: '/driver/quick', element: <QuickTripPage /> },
  { path: '/driver/personal', element: <PersonalPage /> },
  { path: '/driver/personal/register', element: <PersonalRegisterPage /> },
  { path: '/my', element: <MyRecordsPage /> },
  { path: '/my/trips/:id', element: <MyTripPage /> },
  { path: '/my/trips/:id/fill', element: <FillPage /> },
];
