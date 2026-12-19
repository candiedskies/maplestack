import { Link } from 'react-router-dom';
import { ArrowLeft, BookOpen, Trophy } from 'lucide-react';
import { PixelLeaf } from '../components/Logo';
import { usePageMeta } from '../lib/seo';

export function NotFoundPage() {
  usePageMeta({
    title: 'Page not found — MapleStack',
    description: 'The page you asked for does not exist on MapleStack.',
    noindex: true,
  });

  return (
    <div className="page not-found-page">
      <section className="section not-found-section">
        <div className="container">
          <div className="empty-state not-found-card">
            <PixelLeaf cell={7} variant="forest" />
            <span className="eyebrow">404 · Not found</span>
            <h1>This page is not on the map.</h1>
            <p>
              The link may be old, or the address may have a typo. Try one of
              these pages instead.
            </p>
            <div className="not-found-actions">
              <Link to="/" className="btn btn-primary">
                <ArrowLeft size={16} aria-hidden="true" />
                Browse projects
              </Link>
              <Link to="/resources" className="btn btn-ghost">
                <BookOpen size={16} aria-hidden="true" />
                Resources
              </Link>
              <Link to="/toplist" className="btn btn-ghost">
                <Trophy size={16} aria-hidden="true" />
                Top list
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
