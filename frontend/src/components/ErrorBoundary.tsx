import { Component, ErrorInfo, ReactNode } from "react";

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Last-resort render boundary. Without this, an uncaught render error in any
 * route blanks the entire SPA (the "black screen" symptom).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the stack in the browser console for support; do not render it.
    console.error("Unhandled UI error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex min-h-screen items-center justify-center bg-surface p-6">
        <div className="card w-full max-w-lg p-6 text-center">
          <h1 className="text-base font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm text-ink-muted">
            The page hit an unexpected error. Reload to try again; if it keeps happening, contact an
            administrator and include the browser console details.
          </p>
          <button
            type="button"
            className="btn-primary mt-5"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
