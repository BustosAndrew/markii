"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { delistThemeListing, reviewThemeListing, type ReviewListingDetail } from "@/lib/api/marketplace";
import { publicErrorMessage } from "@/lib/api/public-copy";
import { ApiClientError } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/field";

export function ReviewListingActions({ listing }: { listing: ReviewListingDetail }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [delistOpen, setDelistOpen] = useState(false);

  async function review(decision: "approve" | "reject") {
    if (decision === "reject" && note.trim().length < 3) {
      setError("A rejection needs a note for the designer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await reviewThemeListing(listing.id, { decision, note: note.trim() || undefined });
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Review failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-error-text">{error}</p> : null}

      {listing.status === "pending" ? (
        <>
          <div>
            <Label htmlFor="review-note">Note for the designer</Label>
            <Textarea id="review-note" rows={3} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
            <p className="mt-1 text-xs text-muted">Required when rejecting. Shown on their listing.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void review("approve")}>
              Approve
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void review("reject")}>
              Reject
            </Button>
          </div>
        </>
      ) : null}

      {listing.status !== "delisted" ? (
        delistOpen ? (
          <div className="space-y-3 rounded-[var(--radius-control)] border border-border p-3">
            <p className="text-sm text-muted">
              Nobody can install it afterwards, including orgs that bought it. The reason is shown to the designer.
            </p>
            <div>
              <Label htmlFor="delist-reason">Reason</Label>
              <Textarea id="delist-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || reason.trim().length < 3}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await delistThemeListing(listing.id, reason.trim());
                    router.refresh();
                  } catch (err) {
                    setError(err instanceof ApiClientError ? err.message : publicErrorMessage(err, "Could not take it down."));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Take down
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setDelistOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => setDelistOpen(true)}>
            Take down
          </Button>
        )
      ) : (
        <p className="text-sm text-muted">This theme is already taken down.</p>
      )}
    </div>
  );
}
