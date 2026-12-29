import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Nearly every screen is per-user (auth cookies, private stories), so we
  // render dynamically and skip Cache Components for now. Revisit in Phase 7
  // for public pages (landing, explore) if static shells become worthwhile.
  cacheComponents: false,
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // Autosave sends the whole script. The editor's own limit is just under this
      // (MAX_SCRIPT_BYTES); Vercel accepts up to 4.5 MB.
      bodySizeLimit: "4mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Scenarios and Explore were removed; old links and bookmarks lead to the stories.
  async redirects() {
    return ["/scenarios", "/explore"].flatMap((source) => [
      { source, destination: "/stories", permanent: false },
      { source: `${source}/:path*`, destination: "/stories", permanent: false },
    ]);
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
