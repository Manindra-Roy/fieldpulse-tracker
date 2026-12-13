import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import BrandMark from './components/layout/BrandMark';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';

function AppShell() {
  const { user, loading, bootError, retryBoot, logout } = useAuth();

  if (loading) {
    return (
      <div className="flex h-dvh-screen flex-col items-center justify-center gap-3 bg-[#F6F8F6] px-6 text-center text-sm font-medium text-slate-500">
        <BrandMark size={44} />
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
          <span className="h-2 w-2 animate-ping rounded-full bg-[#16A34A]" />
          Loading JGM ONE Dashboard...
        </div>
      </div>
    );
  }

  if (!user && bootError) {
    return (
      <div className="flex h-dvh-screen flex-col items-center justify-center gap-3 bg-[#F6F8F6] p-6 text-center text-slate-800">
        <BrandMark size={44} />
        <h1 className="text-base font-bold text-slate-900">Connection Temporarily Unavailable</h1>
        <p className="max-w-md text-xs text-slate-500">{bootError}</p>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={retryBoot}
            className="rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#15803D]"
          >
            Retry Connection
          </button>
          <button
            type="button"
            onClick={logout}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return user ? <DashboardPage /> : <LoginPage />;
}

class DashboardErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected dashboard error' };
  }

  componentDidCatch(error) {
    console.error('[DashboardErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-dvh-screen flex-col items-center justify-center gap-3 bg-[#F6F8F6] p-6 text-center text-slate-800">
          <BrandMark size={44} />
          <h1 className="text-base font-bold text-slate-900">Something went wrong</h1>
          <p className="max-w-md text-xs text-slate-500">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-2 rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#15803D]"
          >
            Reload Dashboard
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <DashboardErrorBoundary>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </DashboardErrorBoundary>
  );
}
