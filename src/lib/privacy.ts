/** "ravid@example.co.il" → "r•••@e•••.co.il". Used so a normal screenshot never shows the address. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return "•••";
  const user = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.indexOf(".");
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${user[0]}•••@${host[0] ?? ""}•••${tld}`;
}
