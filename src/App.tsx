import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AccountProvider } from './context/AccountContext';
import { Layout } from './components/Layout';
import { ProjectsPage } from './pages/ProjectsPage';
import { ResourcesPage } from './pages/ResourcesPage';
import { TopListPage } from './pages/TopListPage';
import { OwnersPage } from './pages/OwnersPage';

export default function App() {
  return (
    <BrowserRouter>
      <AccountProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<ProjectsPage />} />
            <Route path="/resources" element={<ResourcesPage />} />
            <Route path="/toplist" element={<TopListPage />} />
            <Route path="/owners" element={<OwnersPage />} />
            <Route path="/owners/confirm" element={<OwnersPage />} />
            <Route path="/owners/reset" element={<OwnersPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AccountProvider>
    </BrowserRouter>
  );
}
