import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Site } from "@/lib/api/types";
import { photosNotCopiedWarning } from "@/lib/import-warnings";

const api = vi.hoisted(() => ({ importFromUrl: vi.fn(), importFromCsv: vi.fn(), commitImport: vi.fn() }));
vi.mock("@/lib/api/import", () => api);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { ImportDialog } from "./import-dialog";

afterEach(cleanup);

/** A merchant decides whether to close the old store from this screen, so it must name what is still there. */
it("shows progress while photos copy, then names the ones left on the old store", async () => {
  const items = ["Lamp", "Shelf"].map((name, i) => ({
    tempId: `imp_${i}`, name, priceCents: 100, currency: "USD", stock: 0, images: ["https://old.test/a.png"],
  }));
  api.importFromUrl.mockResolvedValue({ source: "shopify", imported: items, categories: [], failed: [], warnings: [] });
  let finish!: (result: unknown) => void;
  api.commitImport.mockReturnValue(new Promise((resolve) => (finish = resolve)));

  const onClose = vi.fn();
  render(<ImportDialog open onClose={onClose} sites={[{ id: 1, name: "Shop" } as Site]} />);
  fireEvent.change(screen.getByLabelText("Storefront URL"), { target: { value: "https://old.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Scrape URL" }));
  fireEvent.click(await screen.findByRole("button", { name: "Commit import" }));

  expect(screen.getByRole("status").textContent).toMatch(/Imported 0 of 2\. Copying photos to Markii/);
  act(() => api.commitImport.mock.calls[0][1].onProgress(1));
  expect(screen.getByRole("status").textContent).toMatch(/Imported 1 of 2/);
  fireEvent.click(screen.getByRole("button", { name: "Close import dialog" }));
  expect(onClose).not.toHaveBeenCalled();

  const notCopied = [{ tempId: "imp_1", productId: 2, productName: "Shelf", url: "https://old.test/a.png", reason: "it is larger than 5 MB" }];
  await act(async () =>
    finish({
      createdProducts: items, createdCategories: [], failed: [], extraVariants: [],
      photos: { copied: 1, notCopied }, warnings: [photosNotCopiedWarning(notCopied)],
    }),
  );
  expect(screen.getByText(/1 photo was copied to Markii\./)).toBeTruthy();
  expect(screen.getByText(/could not be copied.*Shelf/)).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("");
});
