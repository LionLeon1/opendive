import React from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 24,
            background: '#0f172a',
            color: '#f8fafc',
            border: '1px solid #ef4444',
            borderRadius: 12,
            margin: 16,
            fontFamily: 'Segoe UI, system-ui, sans-serif',
          }}
        >
          <h3 style={{ color: '#f87171', marginBottom: 8 }}>Error al renderizar OpenDive</h3>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              fontSize: 12,
              color: '#cbd5e1',
              background: '#020617',
              padding: 12,
              borderRadius: 8,
            }}
          >
            {this.state.error.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}
