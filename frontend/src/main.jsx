import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import SignupPage from './pages/SignupPage.jsx';
import ManagePage from './pages/ManagePage.jsx';
import ProofPage from './pages/ProofPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import { Spinner, ThemedPage } from './components/ui.jsx';

import './index.css';

// Admin (i njegov QR skener) se učitava tek na /login i /admin, izvan javnog paketa.
const LoginPage = lazy(() => import('./admin').then((m) => ({ default: m.LoginPage })));
const AdminApp = lazy(() => import('./admin').then((m) => ({ default: m.AdminApp })));

const loading = (
  <ThemedPage center>
    <Spinner />
  </ThemedPage>
);

// Rute prema docs/API.md, 8. poglavlje.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Suspense fallback={loading}>
        <Routes>
          <Route path="/" element={<Navigate to="/szfoi" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="/:orgSlug" element={<SignupPage />} />
          <Route path="/:orgSlug/prijava/:manageToken" element={<ManagePage />} />
          <Route path="/:orgSlug/p/:qrToken" element={<ProofPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </React.StrictMode>
);
