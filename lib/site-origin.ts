/** Where Markii's own site is, for pages built once for everybody. Local builds have no public address. */
export function siteOrigin(): string {
  const domain = process.env.ROOT_DOMAIN?.trim();
  return domain && domain !== "localhost" ? `https://${domain}` : "http://localhost:3000";
}
