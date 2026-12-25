import { lazy, type ReactNode, Suspense } from 'react';
import { createBrowserRouter, Link, Navigate, RouterProvider, useLocation } from 'react-router';
import { Shell } from './components/Shell';
import { Empty, Spinner } from './components/ui';
import { useAuth } from './lib/auth';
import { Alerts } from './pages/Alerts';
import { Collection } from './pages/Collection';
import { Devices } from './pages/Devices';
import { Landing } from './pages/Landing';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { Settings } from './pages/Settings';
import { Signup } from './pages/Signup';
import { Users } from './pages/Users';

// Pages with charts load on demand, so sign-in and Overview stay light.
const Analytics = lazy(() => import('./pages/Analytics').then((m) => ({ default: m.Analytics })));
const Live = lazy(() => import('./pages/Live').then((m) => ({ default: m.Live })));
const Model = lazy(() => import('./pages/Model').then((m) => ({ default: m.Model })));
const page = (el: ReactNode) => <Suspense fallback={<Spinner />}>{el}</Suspense>;

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin)
    return (
      <div className="card">
        <Empty title="Admins only">Ask an admin if you need access to this page.</Empty>
      </div>
    );
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="auth-page">
      <Empty title="Page not found" action={<Link to="/" className="btn">Go home</Link>}>
        The address may be mistyped, or the page has moved.
      </Empty>
    </div>
  );
}

const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  { path: '/login', element: <Login /> },
  { path: '/signup', element: <Signup /> },
  {
    path: '/app',
    element: (
      <RequireAuth>
        <Shell />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Overview /> },
      { path: 'live', element: page(<Live />) },
      { path: 'analytics', element: page(<Analytics />) },
      { path: 'alerts', element: <Alerts /> },
      { path: 'collect', element: <Collection /> },
      { path: 'devices', element: <Devices /> },
      { path: 'model', element: page(<Model />) },
      { path: 'users', element: <RequireAdmin><Users /></RequireAdmin> },
      { path: 'settings', element: <Settings /> },
    ],
  },
  { path: '*', element: <NotFound /> },
]);

export function App() {
  return <RouterProvider router={router} />;
}
