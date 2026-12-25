import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { orgProfileSchema } from "@/lib/actions/definitions/org";
import { forbidden, handler, unauthorized } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { assertMfaSatisfied } from "@/lib/auth/mfa";
import { ensureFirstOrg } from "@/lib/auth/provisioning";
import { serializeOrg } from "@/lib/auth/serialize";
import { getInvitedUser, listMemberships, setActiveOrg } from "@/lib/auth/session";

/** `GET`/`PATCH /api/org` — org profile, billing email, currency (§16). `POST` creates a first one. */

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

/**
 * Delegates to `org.updateProfile` (§22 rule 1). `planId` is not a field: a
 * merchant changes their plan through billing (§17).
 */
export const PATCH = orgHandler(
  async (req, { session }) => {
    const input = orgProfileSchema.parse(await req.json());
    const outcome = await invokeAction<ReturnType<typeof serializeOrg>>("org.updateProfile", input, {
      actor: session.actor,
    });
    return NextResponse.json(outcome.result);
  },
  { permission: "org.write", orgWide: true },
);
