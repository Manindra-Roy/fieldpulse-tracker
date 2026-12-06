import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import BrandMark from './components/layout/BrandMark';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';

function AppShell() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[#F6F8F6] text-sm font-medium text-slate-500">
        <BrandMark size={44} />
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
          <span className="h-2 w-2 animate-ping rounded-full bg-[#16A34A]" />
          Loading JGM FieldForce Dashboard...
        </div>
      </div>
    );
  }

  return user ? <DashboardPage /> : <LoginPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
