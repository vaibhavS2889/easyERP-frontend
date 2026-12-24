import { Component, type ReactNode } from 'react';

/** Shows a message instead of a blank page when a page crashes, and lets the user go on. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error) { console.error('Page error:', error); }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Moving to another page clears the error.
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" role="alert" style={{ maxWidth: 640 }}>
        <h2>Something went wrong on this page</h2>
        <p className="muted">The rest of easyERP still works. Go back, or reload the page. If it keeps happening, send a screenshot of this message.</p>
        <p className="small mono muted">{this.state.error.message}</p>
        <div className="row gap">
          <button type="button" className="btn" onClick={() => history.back()}>Go back</button>
          <button type="button" className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
