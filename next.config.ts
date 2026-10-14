import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // proxy.ts clona y bufferiza el cuerpo (10 MB por defecto): subimos a 11 MB para comprobantes de 10 MB + multipart.
    proxyClientMaxBodySize: '11mb',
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
