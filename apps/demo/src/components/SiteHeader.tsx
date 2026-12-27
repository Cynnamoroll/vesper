'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { VesperMark } from './VesperMark';

export function SiteHeader() {
  const pathname = usePathname() ?? '/';
  const isDemo = pathname === '/demo' || pathname.startsWith('/demo/');
  const isDocs = pathname === '/docs' || pathname.startsWith('/docs/');

  return (
    <header className="site-header" data-testid="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand-link">
          <VesperMark size={18} />
          <span>Vesper</span>
        </Link>

        <nav className="nav-links" aria-label="Primary navigation">
          <Link href="/#architecture">Architecture</Link>
          <Link href="/#how-it-works">How It Works</Link>
          <Link
            href="/docs"
            data-testid="nav-docs"
            className={isDocs ? 'active' : undefined}
            aria-current={isDocs ? 'page' : undefined}
          >
            Docs
          </Link>
          <Link
            href="/demo"
            data-testid="nav-workbench"
            className={isDemo ? 'active' : undefined}
            aria-current={isDemo ? 'page' : undefined}
          >
            Workbench
          </Link>
          <Link href="/#packages">Packages</Link>
          <Link href="/#self-host">Self-Host</Link>
        </nav>

        <div className="header-actions">
          <a
            href="https://github.com/Cynnamoroll/vesper"
            target="_blank"
            rel="noreferrer"
            className="btn btn-ghost btn-nav"
            data-testid="header-github-link"
          >
            GitHub
          </a>
          {isDemo ? (
            <Link
              href="/"
              className="btn btn-ghost btn-nav"
              data-testid="header-overview-link"
            >
              Overview
            </Link>
          ) : (
            <Link
              href="/demo"
              className="btn btn-primary btn-nav"
              data-testid="header-open-workbench"
            >
              Open Workbench
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
