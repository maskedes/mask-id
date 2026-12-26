import type { NextConfig } from 'next';

// Use 127.0.0.1 rather than localhost: Node may resolve localhost to ::1,
// while the API listens on IPv4 0.0.0.0 by default.
const backend = process.env.AUTH_API_ORIGIN ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd().replace(/[\\/]apps[\\/]auth-web$/, ''),
  async rewrites() {
    return [
      { source: '/.well-known/:path*', destination: `${backend}/.well-known/:path*` },
      { source: '/oauth/:path*', destination: `${backend}/oauth/:path*` },
      { source: '/api/:path*', destination: `${backend}/api/:path*` },
      { source: '/fedcm/:path*', destination: `${backend}/fedcm/:path*` },
    ];
  },
};

export default nextConfig;
