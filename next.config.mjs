/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "upload.wikimedia.org" },
      { protocol: "https", hostname: "commons.wikimedia.org" },
      // Commons now serves scaled thumbnails from its own host.
      { protocol: "https", hostname: "thumb.wikimedia.org" },
    ],
  },
  outputFileTracingIncludes: {
    "/magna-carta": ["./MAGNA_CARTA.md"],
    "/worlds/draw": ["./docs/DRAW_A_MAP.md"],
    "/api/mcp": ["./docs/DRAW_A_MAP.md", "./docs/FLY_PAST.md"],
  },

  // Old addresses still land somewhere real. /crew was a permanent redirect to
  // /contribute?mode=crew, which browsers may remember: that address now answers
  // with /wayfarers (app/contribute/page.tsx), so nothing may redirect back to
  // either of them.
  async redirects() {
    return [
      { source: "/connect", destination: "/contribute?mode=agent-setup", permanent: true },
      { source: "/crew", destination: "/wayfarers", permanent: true },
    ];
  },

  // ---------------------------------------------------------------------------
  // Security headers — applied to every response.
  //
  // Content-Security-Policy notes:
  //   • 'unsafe-inline' in script-src is required by the layout-mode script
  //     injected via dangerouslySetInnerHTML in layout.tsx. A nonce-based
  //     approach is the P2 follow-up.
  //   • blob: in worker-src is required by MapLibre GL, which instantiates a
  //     web worker from a blob URL.
  //   • The img-src list mirrors next.config images.remotePatterns.
  //   • Map tiles of every body come through /api/map-tiles: MapLibre fetches
  //     them, so a tile host listed in img-src alone would still be refused.
  // ---------------------------------------------------------------------------
  async headers() {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://upload.wikimedia.org https://thumb.wikimedia.org https://commons.wikimedia.org",
      "font-src 'self'",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "child-src 'self' blob:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; ");

    return [
      {
        source: "/desk/projects/:topicId/preview",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      // The card in a chat (lib/mcp/chatScene.ts) runs under the chat's own origin,
      // and a browser takes scripts and fonts from elsewhere only when told it may.
      // These files are public and the same for everyone.
      { source: "/chat-scene/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
      {
        source: "/chat-scene/parts/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), interest-cohort=()" },
        ],
      },
    ];
  },
};

export default nextConfig;

