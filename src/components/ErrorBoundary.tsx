import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, ArrowLeft } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page render failed.', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="error-fallback" role="alert">
        <div className="error-fallback-card">
          <span className="eyebrow">Something went wrong</span>
          <h1>This page could not load.</h1>
          <p>
            Reload the page to try again. If the problem stays, go back to the
            home page.
          </p>
          <div className="error-fallback-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              <RefreshCw size={16} aria-hidden="true" />
              Reload page
            </button>
            <a href="/" className="btn btn-ghost">
              <ArrowLeft size={16} aria-hidden="true" />
              Back to home
            </a>
          </div>
        </div>
      </div>
    );
  }
}
