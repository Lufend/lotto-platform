import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security-headers";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // CSP, X-Frame-Options, Referrer-Policy, Permissions-Policy y nosniff en todas las rutas (lib/security-headers.ts).
  async headers() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    return [{ source: "/:path*", headers: securityHeaders({ supabaseUrl, dev: process.env.NODE_ENV === "development" }) }];
  },
  experimental: {
    // Subidas de imágenes del panel por Server Action: hasta 4 MB + margen del multipart.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
