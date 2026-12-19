import { lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AccountProvider } from './context/AccountContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';

const AccountPage = lazy(() =>
  import('./pages/AccountPage').then((module) => ({
    default: module.AccountPage,
  })),
);
const ProjectsPage = lazy(() =>
  import('./pages/ProjectsPage').then((module) => ({
    default: module.ProjectsPage,
  })),
);
const ResourcesPage = lazy(() =>
  import('./pages/ResourcesPage').then((module) => ({
    default: module.ResourcesPage,
  })),
);
const TopListPage = lazy(() =>
  import('./pages/TopListPage').then((module) => ({
    default: module.TopListPage,
  })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((module) => ({
    default: module.NotFoundPage,
  })),
);
const LegalPage = lazy(() =>
  import('./pages/LegalPage').then((module) => ({
    default: module.LegalPage,
  })),
);

function OwnersRedirect() {
  const location = useLocation();
  const target = location.pathname.replace(/^\/owners/, '/account');
  return (
    <Navigate
      to={`${target}${location.search}${location.hash}`}
      replace
    />
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <AccountProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<ProjectsPage />} />
              <Route path="/resources" element={<ResourcesPage />} />
              <Route path="/toplist" element={<TopListPage />} />
              <Route path="/privacy" element={<LegalPage kind="privacy" />} />
              <Route path="/terms" element={<LegalPage kind="terms" />} />
              <Route path="/account" element={<AccountPage />} />
              <Route path="/account/confirm" element={<AccountPage />} />
              <Route path="/account/reset" element={<AccountPage />} />
              <Route path="/owners" element={<OwnersRedirect />} />
              <Route path="/owners/*" element={<OwnersRedirect />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </AccountProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
