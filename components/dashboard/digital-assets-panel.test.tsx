import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const uploadPresigned = vi.hoisted(() => vi.fn());
vi.mock("@vercel/blob/client", () => ({ uploadPresigned }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import type { DigitalAssetList } from "@/lib/api/delivery";
import { DigitalAssetsPanel } from "./digital-assets-panel";

/**
 * Uploading a file to sell (D62): the limits are on the screen before a file is
 * chosen, one over them is refused before it is sent, and a long upload shows
 * how far it is and can be stopped.
 */

const GB = 1024 ** 3;
const usage = (storageBytes: number) => ({ storageBytes, deliveryBytes: 0, quota: { storageBytes: 10 * GB, deliveryBytes: 50 * GB }, enforcement: { storage: "enforced", delivery: "reported" } });
const initial = { items: [], total: 0, page: 1, limit: 100, usage: usage(4 * GB) } as unknown as DigitalAssetList;
const saved = { id: 9, siteId: null, fileName: "course.zip", label: null, contentType: "application/zip", sizeBytes: 2 * GB, createdAt: "2026-12-24T12:00:00.000Z" };

let calls: string[];
let refusal: Record<string, unknown> | null;
beforeEach(() => {
  calls = [];
  refusal = null;
  uploadPresigned.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (path.endsWith("/finish")) return json({ ...saved, usage: usage(6 * GB) }, 201);
    if (refusal) return json({ error: refusal }, 409);
    if (path.startsWith("/api/actions/")) {
      return json({ ok: true, result: { id: 3, fileName: "course.zip", contentType: "application/zip", sizeBytes: 2 * GB, updatedAt: "2026-12-27T00:00:00.000Z", activeGrants: 4 } });
    }
    return json({ uploadId: "u1", pathname: "org/files/u1/course.zip", expiresAt: "2026-12-25T00:00:00.000Z" }, 201);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  render(<DigitalAssetsPanel initial={initial} sites={[]} selectedSiteId={null} canEdit />);
}
function choose(size: number) {
  const file = new File(["x"], "course.zip", { type: "application/zip" });
  Object.defineProperty(file, "size", { value: size });
  fireEvent.change(screen.getByLabelText("File"), { target: { files: [file] } });
}
const send = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Upload asset" })));

describe("uploading a file to sell", () => {
  it("states each limit before a file is chosen", () => {
    show();
    const limits = screen.getByText(/Any file type/).textContent;
    expect(limits).toContain("up to 5 GB each");
    expect(limits).toContain("Your plan stores 10 GB in all, with 6.00 GB left.");
    expect(screen.getByLabelText("File").getAttribute("aria-describedby")).toBe("digital-asset-limits");
  });

  it("refuses a file over the limit without sending it", async () => {
    show();
    choose(5 * GB + 1);
    expect(screen.getByText(/Files can be up to 5 GB each\. This one is/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Upload asset" }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls).toEqual([]);
  });

  it("shows progress, then the file and what is left", async () => {
    let done!: () => void;
    uploadPresigned.mockImplementation((_path, _file, opts) => {
      opts.onUploadProgress({ percentage: 42.7 });
      return new Promise<void>((resolve) => (done = resolve));
    });
    show();
    choose(2 * GB);
    await send();
    expect(screen.getByRole("progressbar", { name: "Upload progress" }).getAttribute("aria-valuenow")).toBe("42");
    expect(screen.getByText("42%")).toBeTruthy();
    expect(uploadPresigned).toHaveBeenCalledWith("org/files/u1/course.zip", expect.anything(), expect.objectContaining({ access: "private", multipart: true, handleUploadUrl: "/api/digital-assets/uploads/u1/permit" }));
    // Not a file to sell until storage has it all.
    expect(calls).toEqual(["POST /api/digital-assets/uploads"]);

    await act(async () => done());
    expect(screen.getByText("course.zip uploaded.")).toBeTruthy();
    expect(screen.getByText(/with 4\.00 GB left/)).toBeTruthy();
    expect(screen.queryByLabelText("Upload progress")).toBeNull();
  });

  it("stops when canceled, and gives the space back", async () => {
    uploadPresigned.mockImplementation((_path, _file, opts) => new Promise((_resolve, reject) => opts.abortSignal.addEventListener("abort", () => reject(new Error("aborted")))));
    show();
    choose(2 * GB);
    await send();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    expect(screen.getByText("Upload canceled.")).toBeTruthy();
    expect(calls).toEqual(["POST /api/digital-assets/uploads", "DELETE /api/digital-assets/uploads/u1"]);
  });

  it("says so when the connection drops, and gives the space back", async () => {
    uploadPresigned.mockRejectedValue(new Error("network"));
    show();
    choose(2 * GB);
    await send();
    expect(screen.getByText(/interrupted\. Check your connection/)).toBeTruthy();
    expect(calls.at(-1)).toBe("DELETE /api/digital-assets/uploads/u1");
  });

  it("says what to do when the plan is full", async () => {
    refusal = { code: "QUOTA_EXCEEDED", message: "This file would take your stored files past your plan's 10 GB storage allowance.", details: { resolution: "Delete files you no longer sell." } };
    show();
    choose(5 * GB);
    await send();
    expect(screen.getByText(/10 GB storage allowance\. Delete files you no longer sell\./)).toBeTruthy();
    expect(uploadPresigned).not.toHaveBeenCalled();
  });
});

describe("replacing a file (D146)", () => {
  const old = { ...saved, id: 3, fileName: "old.zip", sizeBytes: GB };
  const pick = (size: number) => {
    const file = new File(["x"], "course.zip", { type: "application/zip" });
    Object.defineProperty(file, "size", { value: size });
    fireEvent.change(screen.getByLabelText("New file"), { target: { files: [file] } });
  };
  const confirm = () => screen.getByRole("button", { name: "Upload and replace" }) as HTMLButtonElement;

  it("sends the new one, puts it in the old one's place, and says who gets it", async () => {
    uploadPresigned.mockResolvedValue(undefined);
    render(<DigitalAssetsPanel initial={{ ...initial, items: [old] } as unknown as DigitalAssetList} sites={[]} selectedSiteId={null} canEdit />);
    fireEvent.click(screen.getByRole("button", { name: "Replace old.zip" }));
    expect(confirm().disabled).toBe(true);
    pick(5 * GB + 1);
    expect(confirm().disabled).toBe(true);
    pick(2 * GB);
    await act(async () => void fireEvent.click(confirm()));
    expect(calls).toEqual(["POST /api/digital-assets/uploads", "POST /api/digital-assets/uploads/u1/finish", "POST /api/actions/delivery.replaceFile"]);
    expect(screen.getByText("old.zip replaced with course.zip. 4 past purchases now download the new file.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Replace / })).toHaveLength(1);
    // 6 GB with both stored, less the old one.
    expect(screen.getByText(/with 5\.00 GB left/)).toBeTruthy();
  });
});
