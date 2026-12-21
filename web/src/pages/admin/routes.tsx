// 관리자 화면 경로 (17-final-scope.md §2.1 & §6).
import { Navigate, useLocation } from 'react-router-dom';
import type { AppRoute } from '../types';
import { DispatchPage } from './DispatchPage';
import { ExportPage } from './ExportPage';
import { StatsPage } from './StatsPage';
import { TripDetailPage } from './TripDetailPage';
import { TripListPage } from './TripListPage';
import { VehiclesPage } from './VehiclesPage';

function RedirectWithParams({
  to,
  extraParam,
  preserve = [],
}: {
  to: string;
  extraParam: [string, string];
  preserve?: string[];
}) {
  const { search } = useLocation();
  const cur = new URLSearchParams(search);
  const next = new URLSearchParams();
  next.set(extraParam[0], extraParam[1]);
  for (const key of preserve) {
    const val = cur.get(key);
    if (val) next.set(key, val);
  }
  const mock = cur.get('mock');
  if (mock) next.set('mock', mock);
  return <Navigate to={`${to}?${next.toString()}`} replace />;
}

export const ADMIN_ROUTES: AppRoute[] = [
  { path: '/admin', element: <DispatchPage /> },
  { path: '/admin/trips', element: <TripListPage /> },
  { path: '/admin/trips/:id', element: <TripDetailPage /> },
  {
    path: '/admin/ledger',
    element: <RedirectWithParams to="/admin/trips" extraParam={['view', 'vehicle']} preserve={['month', 'vehicleId']} />,
  },
  { path: '/admin/export', element: <ExportPage /> },
  { path: '/admin/vehicles', element: <VehiclesPage /> },
  { path: '/admin/maintenance', element: <RedirectWithParams to="/admin/vehicles" extraParam={['tab', 'maintenance']} /> },
  { path: '/admin/reservations', element: <RedirectWithParams to="/admin" extraParam={['tab', 'list']} /> },
  { path: '/admin/stats', element: <StatsPage /> },
  { path: '/admin/settings', element: <RedirectWithParams to="/admin" extraParam={['settings', '1']} /> },
];
