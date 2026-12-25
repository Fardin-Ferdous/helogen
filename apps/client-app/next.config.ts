import type { NextConfig } from 'next';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// The project's one .env lives at the project root (two folders up); Next.js only reads its own folder.
// Development only: production gets real environment variables. Values already set are never overridden.
if (process.env.NODE_ENV !== 'production') {
  for (const f of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (existsSync(f)) { process.loadEnvFile(f); break; }
  }
}

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // No Next.js dev badge: the strict CSP blocks its styles, so it showed as a stray grey box on the left.
  devIndicators: false,
  productionBrowserSourceMaps: false,
  output: 'standalone',
  transpilePackages: ['@helogen/config', '@helogen/flags', '@helogen/security', '@helogen/design-tokens', '@helogen/ui', '@helogen/identity', '@helogen/accounts', '@helogen/money', '@helogen/kyc', '@helogen/insight', '@helogen/social', '@helogen/support', '@helogen/market', '@helogen/trading'],
  // The database driver stays a normal Node module (not bundled).
  serverExternalPackages: ['pg'],
  images: {
    // No remote image hosts until a phase needs one (limits SSRF and image-optimizer attack surface)
    remotePatterns: [],
    dangerouslyAllowSVG: false,
  },
  experimental: {
    // Requests pass through proxy.ts (security headers). Its default 10 MB limit silently cuts bigger bodies
    // short, which would break 10 MB ID uploads (+ form overhead). Each route still enforces its own limit
    // (uploads: 10 MB per file in /api/kyc/upload; JSON: 32 KB; server actions: 1 MB below).
    proxyClientMaxBodySize: '11mb',
    serverActions: {
      bodySizeLimit: '1mb',
      // Same-origin only. Add the production domain here when it is known.
      allowedOrigins: [],
    },
  },
};

export default config;
