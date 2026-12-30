import { describe, expect, it } from "vitest";
import { DraftCamera, loadForPage, withoutLazyPhotos } from "./screenshot";

/** What the browser that looks at a draft may load, and where it may go (D170). */

describe("the camera", () => {
  it("asks for every photo at once, and leaves the page's words alone", () => {
    expect(withoutLazyPhotos('<img src="a.jpg" loading="lazy" decoding="async" alt="x"/>')).toBe('<img src="a.jpg" alt="x"/>');
    const words = "<p>Set loading=&quot;lazy&quot; on it</p>";
    expect(withoutLazyPhotos(words)).toBe(words);
  });

  it("will not fetch an address inside Markii's own servers, or anything but a web address", async () => {
    for (const url of ["http://127.0.0.1:5432/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://10.0.0.1/a.jpg", "file:///etc/passwd"]) {
      await expect(loadForPage(url, "https://preview.test", 3_000), url).rejects.toThrow();
    }
  });

  it("refuses the cart and account pages, another site, and any shot after it is closed, without opening a browser", async () => {
    const camera = new DraftCamera(async () => "https://preview.test/t/key/shop");
    for (const path of ["/cart", "/account", "/account/reset", "https://elsewhere.test/", "//elsewhere.test/"]) {
      expect(await camera.shoot({ path, device: "desktop" }), path).toMatchObject({ ok: false, reason: "not_shown" });
    }
    await camera.close();
    expect(await camera.shoot({ path: "/", device: "phone" })).toMatchObject({ ok: false });
  });
});
