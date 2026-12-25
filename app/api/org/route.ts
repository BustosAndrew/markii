import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { forbidden, handler, unauthorized } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { assertMfaSatisfied } from "@/lib/auth/mfa";
import { ensureFirstOrg } from "@/lib/auth/provisioning";
import { serializeOrg } from "@/lib/auth/serialize";
import { getInvitedUser, listMemberships, setActiveOrg } from "@/lib/auth/session";
import { db, organizations } from "@/lib/db";

/** `GET`/`PATCH /api/org` — org profile, billing email, currency (§16). `POST` creates a first one. */

const orgUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  billingEmail: z.email().max(255).optional(),
  /** ISO 4217. Uppercased on write so the minor-unit exponent lookup is stable (D31). */
  currency: z.string().length(3).regex(/^[A-Za-z]{3}$/).optional(),
  country: z.string().length(2).regex(/^[A-Za-z]{2}$/).optional(),
});

export const GET = orgHandler(
  async (_req, { session }) => NextResponse.json(serializeOrg(session.org)),
  { permission: "org.read" },
);

/**
 * `POST /api/org` — a first organization, for someone signed in who has none:
 * invited but would rather have their own, or removed from their only team.
 *
 * Not `orgHandler`: there is no organization to be in yet. **Never a second
 * one**, because each comes with a free month (D45).
 */
export const POST = handler(async () => {
  const user = await getInvitedUser();
  if (!user) throw unauthorized();
  await assertMfaSatisfied();
  if (!user.email || !user.emailConfirmed) throw forbidden("Confirm your email address first, using the link we sent you.");
  if ((await listMemberships(user.id)).length > 0) throw forbidden("You already belong to an organization.");

  const { org, created } = await ensureFirstOrg(user.id, user.email, user.name);
  // A membership that exists but is disabled: signing up again is not a way around it, nor back in.
  if (!created) throw forbidden("Your access to your organization has been turned off. Ask its owner to restore it.");
  await setActiveOrg(org.id);
  return NextResponse.json(serializeOrg(org), { status: 201 });
});

export const PATCH = orgHandler(
  async (req, { orgId }) => {
    const input = orgUpdateSchema.parse(await req.json());

    const [row] = await db
      .update(organizations)
      .set({
        ...input,
        ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
        ...(input.country ? { country: input.country.toUpperCase() } : {}),
        updatedAt: new Date(),
      })
      // Scoped to the session's org. `planId` is deliberately absent from the
      // schema: a merchant does not change their own plan by PATCHing it —
      // that goes through billing (§17).
      .where(eq(organizations.id, orgId))
      .returning();

    return NextResponse.json(serializeOrg(row));
  },
  { permission: "org.write", orgWide: true },
);
