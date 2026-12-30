import { dashboardOrigin } from "@/lib/builder/preview";
import { requestNonce } from "@/lib/storefront/nonce";
import { bridgeScript } from "./preview-bridge-script";

/**
 * The builder's live-preview bridge (D51, M2) — a script a storefront page
 * carries only in the preview. (The merchant's own custom scripts, M6, are the
 * other non-island script, and never run in the preview.) It takes the
 * request's CSP nonce like every script we render. `ThemeRoot` renders it when `data.preview` is true; published pages
 * never include it (a test asserts there is no `data-mk-node` or bridge in
 * live HTML).
 *
 * What it does and says is in `preview-bridge-script.ts`: it reports where the
 * merchant is and what they click, drag or type on the page, draws the
 * selection, and keeps the scroll position across the reloads that follow
 * every edit. All of it goes through `postMessage` to the dashboard's origin
 * and nowhere else. The one value interpolated into the fixed script is that
 * origin, JSON-encoded, and the messages it accepts are checked against it.
 */
const STYLE =
  "[data-mk-empty]{min-height:4rem;border:1px dashed var(--sf-border);display:flex;align-items:center;justify-content:center}" +
  "[data-mk-empty]::after{content:'Choose ' attr(data-mk-empty);color:var(--sf-muted);font-size:.875rem}";

export async function PreviewBridge() {
  const nonce = await requestNonce();
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: STYLE }} />
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: bridgeScript(dashboardOrigin()) }} />
    </>
  );
}
