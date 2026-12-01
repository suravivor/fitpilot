// Test stub: no Cloudflare request context in unit tests.
export function getRequestContext(): never {
  throw new Error("no request context in tests");
}
