'use client';

// Replaces the root layout when it fails, so it renders its own document and cannot rely on
// globals.css, the theme provider or UI components. Keep it dependency-free.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: 'system-ui, sans-serif',
          display: 'grid',
          placeItems: 'center',
          minHeight: '100dvh',
          margin: 0,
          textAlign: 'center',
        }}
      >
        <title>Something went wrong · AI Interviewer</title>
        <div>
          <h1 style={{ fontSize: '1.25rem' }}>Something went wrong</h1>
          <p style={{ color: '#666' }}>The app failed to load. Please try again.</p>
          <button type="button" onClick={() => retry()} style={{ padding: '0.5rem 1rem' }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
