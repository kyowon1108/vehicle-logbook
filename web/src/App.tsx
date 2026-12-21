import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MSG } from './messages';
import { ROUTES } from './pages/routes';

export function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pathname.startsWith('/admin') ? MSG.V2A_BRAND : MSG.V2C_LABEL.appTitle;
  }, [pathname]);

  return (
    <Routes>
      {ROUTES.map((r) => (
        <Route key={r.path} path={r.path} element={r.element} />
      ))}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
