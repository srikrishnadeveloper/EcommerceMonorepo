import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

// Last-resort crash containment: without a boundary any render error unmounts
// the whole admin panel to a white screen mid-operation — worst case during a
// payment verification or bulk edit. Keeps the failure visible and recoverable.
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Admin crash caught by boundary:', error, info.componentStack);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleDashboard = () => {
    window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-950 px-4">
        <div className="max-w-md w-full text-center bg-gray-900 border border-gray-800 rounded-2xl shadow-lg p-8">
          <h1 className="text-xl font-semibold text-gray-100 mb-2">Something went wrong</h1>
          <p className="text-sm text-gray-400 mb-2">
            The admin panel hit an unexpected error. No data was lost — operations in flight
            may need to be re-checked after reloading.
          </p>
          <p className="text-xs text-gray-600 mb-6 font-mono break-all">{this.state.message}</p>
          <div className="flex gap-3 justify-center">
            <button
              onClick={this.handleReload}
              className="px-5 py-2.5 bg-amber-600 text-white rounded-lg font-medium hover:bg-amber-700 transition-colors"
            >
              Reload panel
            </button>
            <button
              onClick={this.handleDashboard}
              className="px-5 py-2.5 border border-gray-700 text-gray-300 rounded-lg font-medium hover:bg-gray-800 transition-colors"
            >
              Go to dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }
}
