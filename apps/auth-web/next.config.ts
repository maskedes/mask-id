import type { NextConfig } from 'next';

// Use 127.0.0.1 rather than localhost: Node may resolve localhost to ::1,
// while the API listens on IPv4 0.0.0.0 by default.
const backend = process.env.AUTH_API_ORIGIN ?? 'http://127.0.0.1:4000';

const staticExport = process.env.NEXT_STATIC_EXPORT === 'true';

const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd().replace(/[\\/]apps[\\/]auth-web$/, ''),
  // Static export is used for the single-container Altare deployment, where
  // apps/auth-server/proxy.mjs serves `out/` and proxies API paths itself.
  ...(staticExport ? { output: 'export' as const, images: { unoptimized: true } } : {}),
  async rewrites() {
    if (staticExport) return [];
    return [
      { source: '/.well-known/:path*', destination: `${backend}/.well-known/:path*` },
      { source: '/oauth/:path*', destination: `${backend}/oauth/:path*` },
      { source: '/api/:path*', destination: `${backend}/api/:path*` },
      { source: '/fedcm/:path*', destination: `${backend}/fedcm/:path*` },
    ];
  },
};

export default nextConfig;
