import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { Toaster } from 'sonner';
import 'streamdown/styles.css';
import { SiteHeader } from '@/components/SiteHeader';
import { VesperMark } from '@/components/VesperMark';
import './globals.css';

const geistSans = Geist({
  subsets: ['latin'],
  variable: '--font-geist-sans',
  display: 'swap',
});

const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

const siteOrigin = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : 'http://localhost:3000';

const SITE_TITLE = 'Vesper — Factory Droid, Native to Vercel eve & AI SDK Harnesses';
const SITE_DESCRIPTION =
  'Open-source TypeScript stack bridging Factory Droid with Vercel AI SDK HarnessV2, eve 1.0 durable workflows, VercelSandbox snapshots, and Agent Runs OpenTelemetry.';

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: 'Vesper',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: '/',
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <SiteHeader />

        <main>{children}</main>

        <footer className="site-footer">
          <div className="site-footer-inner">
            <span className="mono meta-inline">
              <VesperMark size={14} />
              <span>@vesper/* · Factory Droid for Vercel eve 1.0</span>
            </span>
            <div className="footer-links mono">
              <a
                href="https://github.com/Cynnamoroll/vesper"
                target="_blank"
                rel="noreferrer"
                data-testid="footer-github-link"
              >
                github.com/Cynnamoroll/vesper
              </a>
              <span aria-hidden="true">·</span>
              <a
                href="https://cynthia.sh"
                target="_blank"
                rel="noreferrer"
                data-testid="footer-site-link"
              >
                cynthia.sh
              </a>
            </div>
          </div>
        </footer>

        <Toaster
          theme="dark"
          position="bottom-right"
          toastOptions={{
            style: {
              background: '#0a0a0a',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              color: '#ededed',
              fontSize: '13px',
              borderRadius: '8px',
            },
          }}
        />
      </body>
    </html>
  );
}
