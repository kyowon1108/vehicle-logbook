// 모든 화면 경로. 묶음마다 routes.tsx에 한 줄씩 더하고 여기서 합친다.
import { ADMIN_ROUTES } from './admin/routes';
import { DRIVER_ROUTES } from './driver/routes';
import { MORE_ROUTES } from './more/routes';
import { RESERVE_ROUTES } from './reserve/routes';
import type { AppRoute } from './types';

export const ROUTES: AppRoute[] = [...DRIVER_ROUTES, ...MORE_ROUTES, ...RESERVE_ROUTES, ...ADMIN_ROUTES];
