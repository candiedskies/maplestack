import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AccountProvider } from './context/AccountContext';
import { Layout } from './components/Layout';
import { AccountPage } from './pages/AccountPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ResourcesPage } from './pages/ResourcesPage';
import { TopListPage } from './pages/TopListPage';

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
      <AccountProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<ProjectsPage />} />
            <Route path="/resources" element={<ResourcesPage />} />
            <Route path="/toplist" element={<TopListPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/account/confirm" element={<AccountPage />} />
            <Route path="/account/reset" element={<AccountPage />} />
            <Route path="/owners" element={<OwnersRedirect />} />
            <Route path="/owners/*" element={<OwnersRedirect />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AccountProvider>
    </BrowserRouter>
  );
}
