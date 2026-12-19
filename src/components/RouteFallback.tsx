import { Loader2 } from 'lucide-react';

export function RouteFallback({ fullPage = false }: { fullPage?: boolean }) {
  return (
    <div
      className={`route-fallback${fullPage ? ' route-fallback-full' : ''}`}
      role="status"
      aria-live="polite"
    >
      <Loader2 size={22} className="spin" aria-hidden="true" />
      <span>Loading page…</span>
    </div>
  );
}
