import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { getInvitation } from "@/lib/api/server";
import { requireNoSession } from "@/lib/auth/already-signed-in";

export const dynamic = "force-dynamic";

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string | string[] }>;
}) {
  const { invite } = await searchParams;
  const id = typeof invite === "string" ? invite : null;
  if (await requireNoSession()) redirect(id ? `/invite/${encodeURIComponent(id)}` : "/dashboard");
  // One that has closed since is not a reason to refuse the form.
  const invitation = id ? await getInvitation(id).catch(() => null) : null;
  return <AuthForm mode="sign-up" invitation={invitation} />;
}
