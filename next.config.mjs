/** @type {import('next').NextConfig} */
// FITPILOT_BUILD is stamped at build time and reported by /api/health, so a deploy can be told apart from the previous one.
const nextConfig = { env: { FITPILOT_BUILD: process.env.FITPILOT_BUILD ?? "dev" } };

export default nextConfig;

// Enables `wrangler pages dev` / `getRequestContext()` to work in local dev
// alongside `next dev`, per @cloudflare/next-on-pages setup.
if (process.env.NODE_ENV === "development") {
  const { setupDevPlatform } = await import("@cloudflare/next-on-pages/next-dev");
  await setupDevPlatform();
}
