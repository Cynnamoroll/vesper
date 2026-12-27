import { ImageResponse } from 'next/og';

export const alt = 'Vesper — Factory Droid, Native to Vercel eve & AI SDK Harnesses';
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          background: '#000000',
          color: '#ffffff',
          fontFamily: 'sans-serif',
          border: '1px solid rgba(255, 255, 255, 0.14)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '20px',
            letterSpacing: '0.14em',
            color: '#a1a1aa',
          }}
        >
          <span>VESPER · @VESPER/*</span>
          <span>VERCEL EVE 1.0 + FACTORY DROID</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div
            style={{
              fontSize: '64px',
              fontWeight: 700,
              lineHeight: 1.06,
              letterSpacing: '-0.03em',
              color: '#ffffff',
            }}
          >
            Factory Droid for Vercel eve &amp; AI SDK Harnesses.
          </div>
          <div
            style={{
              fontSize: '26px',
              lineHeight: 1.4,
              color: '#a1a1aa',
              maxWidth: '960px',
            }}
          >
            HarnessV2 adapter, durable workflows, SHA-256 VercelSandbox snapshots,
            multiplayer HITL approvals, and 100%-sampled Agent Runs OTel.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid rgba(255, 255, 255, 0.14)',
            paddingTop: '24px',
            fontSize: '20px',
            color: '#d4d4d8',
          }}
        >
          <span>github.com/Cynnamoroll/vesper</span>
          <span>cynthia.sh</span>
        </div>
      </div>
    ),
    { ...size },
  );
}
