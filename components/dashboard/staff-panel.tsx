"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  canManageStaff,
  deleteStaff,
  grantableRoles,
  inviteStaff,
  reachesAllStores,
  resendInvitation,
  ROLE_LABEL,
  storesWithinReach,
  transferOwnership,
  updateStaff,
  type InvitedMember,
  type ScopedToken,
  type StaffMember,
  type StaffRole,
} from "@/lib/api/org";
import { ApiClientError } from "@/lib/api/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError, Input, Label, Select } from "@/components/ui/field";
import { LocalDate } from "@/components/ui/local-date";

export function StaffPanel({
  staff,
  seatLimit,
  currentUserId,
  callerRole,
  callerStoreIds,
  sites,
  tokens,
}: {
  staff: StaffMember[];
  seatLimit: number | null;
  currentUserId: string | null;
  callerRole: StaffRole;
  callerStoreIds: number[] | "all";
  sites: { id: number; name: string }[];
  /** The organization's API tokens, to say which ones a person leaving had made. */
  tokens: ScopedToken[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StaffMember | null>(null);
  const [revokeTokens, setRevokeTokens] = useState(false);
  const theirTokens = removing?.userId ? tokens.filter((t) => t.createdByUserId === removing.userId && !t.expired) : [];
  const revocable = theirTokens.filter((t) => storesWithinReach(t.storeIds, callerStoreIds));
  const [promoting, setPromoting] = useState<StaffMember | null>(null);
  const [email, setEmail] = useState("");
  const [invited, setInvited] = useState<InvitedMember | null>(null);
  const canChange = canManageStaff(callerRole);
  const roles = grantableRoles(callerRole);
  const [role, setRole] = useState<StaffRole>(roles[0] ?? "viewer");
  const allStores = reachesAllStores(callerStoreIds);
  const [scope, setScope] = useState<string>(allStores ? "all" : "own");

  const seatsFull = seatLimit !== null && staff.length >= seatLimit;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    setInvited(null);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-foreground">Staff</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            Roles are enforced on every call the same way for people, agents, and API tokens.
          </p>
        </div>
        <span className="text-sm text-muted">
          {staff.length}
          {seatLimit !== null ? ` / ${seatLimit}` : ""} seat{staff.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-muted">
            <tr className="border-b border-border">
              <th className="py-2 pr-4 font-medium">Member</th>
              <th className="py-2 pr-4 font-medium">Role</th>
              <th className="py-2 pr-4 font-medium">Stores</th>
              <th className="py-2 pr-4 font-medium">Status</th>
              <th className="py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {staff.map((m) => {
              const isOwner = m.role === "owner";
              const isSelf = currentUserId !== null && m.userId === currentUserId;
              const canManage = canChange && !isOwner && !isSelf && storesWithinReach(m.storeIds, callerStoreIds);
              return (
                <tr key={m.id} className="border-b border-border last:border-0">
                  <td className="py-3 pr-4">
                    <div className="font-medium text-foreground">{m.name || m.email}</div>
                    {m.name ? <div className="text-xs text-muted">{m.email}</div> : null}
                  </td>
                  <td className="py-3 pr-4">
                    {/*
                      The owner is not editable here and neither is your own row —
                      the API refuses both, so offering a control that cannot
                      work would just be a rejection waiting to happen.
                    */}
                    {canManage && roles.includes(m.role) ? (
                      <Select
                        aria-label={`Role for ${m.email}`}
                        className="w-44"
                        value={m.role}
                        disabled={busy !== null}
                        onChange={(e) =>
                          void run(`role-${m.id}`, () =>
                            updateStaff(m.id, { role: e.target.value as StaffRole }),
                          )
                        }
                      >
                        {roles.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <span className="text-foreground">{ROLE_LABEL[m.role]}</span>
                    )}
                  </td>
                  <td className="py-3 pr-4 text-muted">
                    {m.storeIds === "all"
                      ? "All stores"
                      : `${m.storeIds.length} store${m.storeIds.length === 1 ? "" : "s"}`}
                  </td>
                  <td className="py-3 pr-4">
                    <Badge
                      variant={
                        m.status === "active"
                          ? "success"
                          : m.status === "invited"
                            ? "neutral"
                            : "warning"
                      }
                    >
                      {m.status}
                    </Badge>
                  </td>
                  <td className="py-3 text-right">
                    {canManage ? (
                      <div className="flex justify-end gap-2">
                        {m.status === "invited" ? (
                          <Button
                            variant="secondary"
                            disabled={busy !== null}
                            onClick={() =>
                              void run(`resend-${m.id}`, async () => setInvited(await resendInvitation(m.id)))
                            }
                          >
                            {busy === `resend-${m.id}` ? "Sending…" : "Send again"}
                          </Button>
                        ) : null}
                        {callerRole === "owner" && m.status === "active" ? (
                          <Button variant="secondary" disabled={busy !== null} onClick={() => setPromoting(m)}>
                            {busy === `owner-${m.id}` ? "Changing…" : "Make owner"}
                          </Button>
                        ) : null}
                        <Button variant="secondary" disabled={busy !== null} onClick={() => { setRevokeTokens(false); setRemoving(m); }}>
                          {m.status === "invited" ? "Cancel" : "Remove"}
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted">{isOwner ? "Owner" : isSelf ? "You" : canChange ? "Beyond your stores" : null}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canChange ? (
        <form
          className="mt-5 flex flex-wrap items-end gap-2 border-t border-border pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            const value = email.trim();
            if (!value) return;
            void run("invite", async () => {
              const member = await inviteStaff({
                email: value,
                role,
                ...(scope === "all"
                  ? { storeIds: "all" as const }
                  : scope === "own"
                    ? {}
                    : { storeIds: [Number(scope)] }),
              });
              setEmail("");
              setInvited(member);
            });
          }}
        >
          <div>
            <Label htmlFor="invite-email">Invite by email</Label>
            <Input
              id="invite-email"
              type="email"
              value={email}
              placeholder="colleague@example.com"
              disabled={busy !== null || seatsFull}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-64"
            />
          </div>
          <div>
            <Label htmlFor="invite-role">Role</Label>
            <Select
              id="invite-role"
              className="mt-1.5 w-48"
              value={role}
              disabled={busy !== null || seatsFull}
              onChange={(e) => setRole(e.target.value as StaffRole)}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </div>
          {allStores || sites.length > 1 ? (
            <div>
              <Label htmlFor="invite-scope">Stores</Label>
              <Select
                id="invite-scope"
                className="mt-1.5 w-48"
                value={scope}
                disabled={busy !== null || seatsFull}
                onChange={(e) => setScope(e.target.value)}
              >
                {allStores ? <option value="all">All stores</option> : <option value="own">Your stores</option>}
                {sites.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <Button type="submit" disabled={busy !== null || seatsFull || !email.trim() || roles.length === 0}>
            {busy === "invite" ? "Inviting…" : "Send invite"}
          </Button>
        </form>
      ) : (
        <p className="mt-5 border-t border-border pt-5 text-sm text-muted">
          Only an owner or administrator can invite people or change their access.
        </p>
      )}

      {/*
        Said before the attempt, not after the refusal: the API enforces the seat
        limit, and finding out by being rejected is a worse way to learn it.
      */}
      {canChange && seatsFull ? (
        <p className="mt-3 text-sm text-warning-text">
          Your plan allows {seatLimit} staff seat{seatLimit === 1 ? "" : "s"}. Remove someone or
          change plan to invite another.
        </p>
      ) : null}

      {error ? <FieldError>{error}</FieldError> : null}

      <div role="status" className="mt-3 text-sm leading-6 empty:hidden">
        {invited?.invitationEmail.sent ? (
          <p className="text-success-text">Invitation sent to {invited.email}.</p>
        ) : invited ? (
          <div className="rounded-[var(--radius-control)] border border-warning-border bg-warning-bg px-4 py-3 text-warning-text">
            <p>
              {invited.email} is invited, but the email could not be sent. Send them this link yourself. It only
              works for that address.
            </p>
            <p className="mt-1 font-mono text-xs break-all">{invited.inviteUrl}</p>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={promoting !== null}
        danger
        busy={busy?.startsWith("owner-") ?? false}
        title={`Make ${promoting?.email ?? ""} the owner?`}
        description="They become the owner at once and can use every store. You become an administrator, and only they can hand it back."
        confirmLabel="Make owner"
        onClose={() => setPromoting(null)}
        onConfirm={() => {
          const target = promoting;
          setPromoting(null);
          if (target) void run(`owner-${target.id}`, () => transferOwnership(target.id));
        }}
      >
        <p className="text-sm leading-6 text-muted">
          The owner is the only person who can close the account or make someone else the owner. The billing email, your
          plan&apos;s card and your Stripe account stay as they are, so change those too if the store is changing hands. We
          email you both.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={removing !== null}
        danger
        busy={busy?.startsWith("remove-") ?? false}
        title={`${removing?.status === "invited" ? "Cancel the invitation for" : "Remove"} ${removing?.email ?? ""}?`}
        description={
          removing?.status === "invited"
            ? "The link in their email stops working. You can invite them again later."
            : "They lose access to this organization immediately. Anything they already did stays on the record — removing someone does not rewrite history."
        }
        confirmLabel={removing?.status === "invited" ? "Cancel invitation" : "Remove member"}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          setRemoving(null);
          if (target) void run(`remove-${target.id}`, () => deleteStaff(target.id, { revokeTokens }));
        }}
      >
        {theirTokens.length > 0 ? (
          <div className="mt-3 text-sm leading-6 text-muted">
            <p>
              They made {theirTokens.length === 1 ? "this API token, which keeps" : `these ${theirTokens.length} API tokens, which keep`}{" "}
              working after they leave. If they may have kept a copy, revoke {theirTokens.length === 1 ? "it" : "them"}.
            </p>
            <ul className="mt-2 max-h-40 overflow-y-auto">
              {theirTokens.map((t) => (
                <li key={t.id}>
                  <span className="font-medium text-foreground">{t.label}</span>{" "}
                  <span className="text-xs">
                    <span className="font-mono">{t.prefix}…</span> ·{" "}
                    {t.lastUsedAt ? (
                      <>
                        last used <LocalDate value={t.lastUsedAt} short />
                      </>
                    ) : (
                      "never used"
                    )}
                    {revocable.includes(t) ? null : " · beyond your stores"}
                  </span>
                </li>
              ))}
            </ul>
            {revocable.length > 0 ? (
              <label className="mt-2 flex items-start gap-2 text-foreground">
                <input
                  type="checkbox"
                  className="mt-1.5"
                  checked={revokeTokens}
                  onChange={(e) => setRevokeTokens(e.target.checked)}
                />
                <span>
                  Revoke {revocable.length === 1 ? "this token" : `${revocable.length === theirTokens.length ? "these" : "the"} ${revocable.length} tokens${revocable.length === theirTokens.length ? "" : " within your stores"}`} too. Anything using {revocable.length === 1 ? "it" : "them"} stops at once.
                </span>
              </label>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
