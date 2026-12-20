import { Loader2 } from 'lucide-react';

export function RouteFallback() {
  return (
    <div className="route-fallback" role="status" aria-live="polite">
      <Loader2 size={22} className="spin" aria-hidden="true" />
      <span>Loading page…</span>
    </div>
  );
}
