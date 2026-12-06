import React, { Component, ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initStorage } from './utils/storage/storage';
import { migrateCustomProviderKeys, migrateRemovedProviders, migrateRetiredGeminiModels } from './utils/translation/translator';
import { initFonts } from './utils/ui/fonts';

if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (event) => {
      // Suppress cross-origin "Script error." or empty uncaught error notifications from browser extensions/iframes
      if (!event.error && (!event.message || event.message === 'Script error.')) {
        event.preventDefault();
      }
    },
    true
  );

  window.addEventListener('unhandledrejection', (event) => {
    event.preventDefault();
  });
}

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center">
          <div className="max-w-md space-y-4">
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              حدث خطأ غير متوقع / Something went wrong
            </h1>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-full bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 transition cursor-pointer"
            >
              إعادة تحميل التطبيق / Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Load saved data (IndexedDB) and decrypt API keys before the first render, so every
// synchronous getter sees the stored values. Give up after 3 s and continue with localStorage.
const storageReady = Promise.race([
  initStorage(),
  new Promise<void>((resolve) => setTimeout(resolve, 3000)),
]).then(() => {
  initFonts();
  migrateCustomProviderKeys();
  migrateRetiredGeminiModels();
  migrateRemovedProviders();
});

storageReady.finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  );
});
