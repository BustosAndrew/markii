/**
 * Which store a hostname opens, answered by `proxy.ts` itself (D158). The daily
 * connection check asks each custom domain for it, so one request proves the DNS,
 * the certificate, the hosting registration and the routing together. The slug is
 * public already: it is the store's own Markii address. Safe in the proxy bundle.
 */
export const STORE_CHECK_PATH = "/.well-known/markii-store";
export const STORE_CHECK_HEADER = "x-markii-store";
