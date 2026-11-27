import type { NextConfig } from "next";

// The browser only ever talks to this (Vercel) origin. /api/* and /health are
// proxied to the NestJS backend on Render, so the auth cookie is first-party
// and no CORS is needed.
const API_URL = (process.env.API_URL ?? "http://localhost:4000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API_URL}/api/:path*` },
      { source: "/health", destination: `${API_URL}/health` },
    ];
  },
};

export default nextConfig;
