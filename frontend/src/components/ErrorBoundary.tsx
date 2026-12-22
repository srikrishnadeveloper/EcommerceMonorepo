import { Component, ErrorInfo, ReactNode } from 'react';
import { reportClientError } from '../utils/errorTelemetry';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

// Last-resort crash containment: without a boundary any render error unmounts
// the whole app to a white screen. This keeps the failure visible, recoverable,
// and loggable instead.
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App crash caught by boundary:', error, info.componentStack);
    reportClientError({
      message: error?.message || 'render crash',
      stack: error?.stack || '',
      componentStack: info?.componentStack || '',
    });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleHome = () => {
    window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-md w-full text-center bg-white rounded-2xl shadow-lg p-8">
          <div className="text-5xl mb-4">🥜</div>
          <h1 className="text-xl font-semibold text-gray-900 mb-2">Something went wrong</h1>
          <p className="text-sm text-gray-600 mb-6">
            The page hit an unexpected error. Your cart and orders are safe — try reloading.
          </p>
          <div className="flex gap-3 justify-center">
            <button
              onClick={this.handleReload}
              className="px-5 py-2.5 bg-amber-600 text-white rounded-lg font-medium hover:bg-amber-700 transition-colors"
            >
              Reload page
            </button>
            <button
              onClick={this.handleHome}
              className="px-5 py-2.5 border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition-colors"
            >
              Go home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
