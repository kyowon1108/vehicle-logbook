// 예약(직원 화면): 목록, 새 예약, 예약 상세
import type { AppRoute } from '../types';
import { ReserveDetailPage } from './ReserveDetailPage';
import { ReserveListPage } from './ReserveListPage';
import { ReserveNewPage } from './ReserveNewPage';

export const RESERVE_ROUTES: AppRoute[] = [
  { path: '/reserve', element: <ReserveListPage /> },
  { path: '/reserve/new', element: <ReserveNewPage /> },
  { path: '/reserve/:id', element: <ReserveDetailPage /> },
];
