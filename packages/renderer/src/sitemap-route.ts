/**
 * Where `/sitemap.xml` is answered.
 *
 * Next takes any route whose own path ends in `/sitemap.xml` for a fixed file. Under
 * a `[param]` it is then built once, for no store, and on Vercel every real address
 * misses it. So the route has another name and the proxy sends the public
 * address to it. `lib/special-routes.test.ts` in Markii's repository holds this.
 */
const SITEMAP_ROUTE = "/store-map.xml";

/** The route that answers a public path, language prefix already taken off. */
export const routeFor = (path: string): string => (path === "/sitemap.xml" ? SITEMAP_ROUTE : path);
