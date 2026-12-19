/** @type {import('next').NextConfig} */
// FITPILOT_BUILD is stamped at build time and reported by /api/health, so a deploy can be told apart from the previous one.
const BUILD = process.env.FITPILOT_BUILD ?? "dev";
// Every response (pages, API, static files) says which build answered it, so the post-release check can tell
// a new deployment from an edge still serving the previous one.
const nextConfig = {
  env: { FITPILOT_BUILD: BUILD },
  // Never show a cached dynamic page after navigating back (e.g. the coach badge right after reading the messages).
  experimental: { staleTimes: { dynamic: 0 } },
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "x-fitpilot-build", value: BUILD }] }];
  },
};

export default nextConfig;

// Enables `wrangler pages dev` / `getRequestContext()` to work in local dev
// alongside `next dev`, per @cloudflare/next-on-pages setup.
if (process.env.NODE_ENV === "development") {
  const { setupDevPlatform } = await import("@cloudflare/next-on-pages/next-dev");
  await setupDevPlatform();
}
