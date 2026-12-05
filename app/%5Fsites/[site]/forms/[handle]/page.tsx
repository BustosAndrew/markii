import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StoreFooter, StoreTop } from "@/components/storefront/store-chrome";
import { ThemeRoot } from "@/components/storefront/theme-root";
import { formByHandle } from "@/lib/forms/submit";
import { contentLanguage, loadSite, storefrontHalted, type SiteData } from "@/lib/storefront";
import type { SiteForm } from "@/lib/db";
import { applyForm } from "@/lib/i18n/content";
import { translationsFor } from "@/lib/i18n/queries";
import { redirectOrNotFound } from "@/lib/storefront/redirects";
import { FormView } from "@markii/renderer/forms-view";
import { fill } from "@markii/renderer/i18n";

type Props = {
  params: Promise<{ site: string; handle: string }>;
  searchParams: Promise<{ status?: string; field?: string; from?: string }>;
};

/**
 * `/forms/{handle}` — a store's form on a page of its own, and where a plain
 * form post lands afterwards (`?status=` from `/api/forms/{handle}`). Every
 * state is said in words: sent, too many, a field to fix, or refused without
 * saying why. Server-rendered, no island. Never indexed — a form is not content.
 */

/** The form in the page's language (D55) — names, types and what a choice submits stay the original's. */
async function shownForm(data: SiteData, handle: string): Promise<(SiteForm & { optionLabels?: Record<string, string[]> }) | null> {
  const form = await formByHandle(data.site.id, handle);
  const language = contentLanguage(data);
  if (!form || !language) return form;
  return applyForm(form, (await translationsFor(data.site.id, language, "form")).get(form.id));
}

function safeFrom(raw: string | undefined): string | null {
  return raw && /^\/(?!\/)[^\s]{0,300}$/.test(raw) ? raw : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site: siteSlug, handle } = await params;
  const data = await loadSite(siteSlug);
  if (!data) return {};
  const form = await shownForm(data, handle);
  return form ? { title: `${form.name} — ${data.site.name}`, robots: { index: false } } : {};
}

export default async function FormPage({ params, searchParams }: Props) {
  const { site: siteSlug, handle } = await params;
  const data = await loadSite(siteSlug);
  if (!data || storefrontHalted(data)) notFound();
  const form = await shownForm(data, handle);
  if (!form) return redirectOrNotFound(data, `/forms/${handle}`);

  const { status, field, from } = await searchParams;
  const base = data.baseUrl.replace(/\/$/, "");
  const back = safeFrom(from);
  const label = form.fields.find((f) => f.name === field)?.label;
  const notice =
    status === "limited"
      ? data.labels.forms.tooMany
      : status === "invalid"
        ? label
          ? fill(data.labels.forms.checkField, { label })
          : data.labels.forms.checkForm
        : status === "refused"
          ? data.labels.forms.notSent
          : null;

  return (
    <ThemeRoot themeId={data.site.themeId ?? "studio"} theme={data.theme} preview={data.preview} lang={data.lang}>
      <StoreTop data={data} />
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${base}/`}>{data.site.name}</a> / {form.name}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{form.name}</h1>
        </header>
        {status === "sent" ? (
          <section className="sf-form-result" role="status">
            <p className="sf-lede">{form.successMessage.trim() || data.labels.forms.sent}</p>
            <p>
              <a href={`${base}${back ?? "/"}`}>{back ? data.labels.forms.back : data.labels.forms.backToStore}</a>
            </p>
          </section>
        ) : (
          <>
            {notice ? (
              <p className="sf-form-notice" role="alert">
                {notice}
              </p>
            ) : null}
            <FormView
              form={{
                handle: form.handle,
                name: form.name,
                fields: form.fields,
                submitLabel: form.submitLabel,
                ...(form.optionLabels ? { optionLabels: form.optionLabels } : {}),
              }}
              action={`${base}/api/forms/${form.handle}`}
              returnPath={back ?? undefined}
              chooseLabel={data.labels.forms.choose}
            />
          </>
        )}
      </main>
      <StoreFooter data={data} />
    </ThemeRoot>
  );
}
