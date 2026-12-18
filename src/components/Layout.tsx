import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { User } from 'lucide-react';
import { useAccount } from '../context/AccountContext';
import { REPO_SNAPSHOT_AT } from '../data/projects';
import { formatDate } from '../lib/format';
import { LogoMark } from './Logo';
import { ThemeToggle } from './ThemeToggle';

const NAV_ITEMS = [
  { to: '/', label: 'Projects' },
  { to: '/resources', label: 'Resources' },
  { to: '/toplist', label: 'Top list' },
  { to: '/account', label: 'Account' },
];

function Header() {
  const { user } = useAccount();

  return (
    <header className="site-header">
      <div className="header-inner">
        <Link to="/" className="brand" aria-label="MapleStack home">
          <LogoMark />
          <span className="brand-text">
            Maple<span className="brand-accent">Stack</span>
          </span>
        </Link>

        <nav className="main-nav" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `nav-link${isActive ? ' active' : ''}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="header-actions">
          <ThemeToggle />
          <Link to="/account" className="btn btn-primary btn-sm header-cta">
            <User size={15} strokeWidth={2.4} aria-hidden="true" />
            {user ? 'My account' : 'Sign in'}
          </Link>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand-col">
            <Link to="/" className="brand footer-brand" aria-label="MapleStack home">
              <LogoMark size={36} />
              <span className="brand-text">
                Maple<span className="brand-accent">Stack</span>
              </span>
            </Link>
            <p className="footer-tagline">
              A cozy index of open MapleStory projects, tools and servers.
              We link to source and docs — never game files.
            </p>
          </div>

          <div className="footer-col">
            <h4>Explore</h4>
            <Link to="/">Projects</Link>
            <Link to="/resources">Resources</Link>
            <Link to="/toplist">Top list</Link>
            <Link to="/account">Account</Link>
          </div>

          <div className="footer-col">
            <h4>Good to know</h4>
            <span>GitHub snapshot · {formatDate(REPO_SNAPSHOT_AT)}</span>
            <span>Votes are stored on the server</span>
            <span>No ads. No third-party tracking.</span>
          </div>
        </div>

        <div className="footer-bottom">
          <p>
            MapleStory and its assets belong to Nexon. MapleStack is an
            independent fan project and is not affiliated with or endorsed by
            Nexon. No game files, clients, WZ archives or extracted assets are
            hosted here.
          </p>
          <span>Built for the builders.</span>
        </div>
      </div>
    </footer>
  );
}

export function Layout() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);

  return (
    <div className="app-shell">
      <Header />
      <main>
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
