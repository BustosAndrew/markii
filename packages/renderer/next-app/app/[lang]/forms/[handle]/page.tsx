import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FormView } from "@markii/renderer/forms-view";
import { fill } from "@markii/renderer/i18n";
import { labelsOf } from "../../../../lib/language";
import { getForm, getStore, siteBase } from "../../../../lib/markii";
import { formAction, StorePage } from "../../../../lib/page";

type Props = {
  params: Promise<{ lang: string; handle: string }>;
  searchParams: Promise<{ status?: string; field?: string; from?: string }>;
};

/**
 * `/forms/{handle}` — a store form on a page of its own, as on Markii, and
 * where a post through `/api/forms/{handle}` lands with its outcome. Never
 * indexed: a form is not content.
 */

function safeFrom(raw: string | undefined): string | null {
  return raw && /^\/(?!\/)[^\s]{0,300}$/.test(raw) ? raw : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang, handle } = await params;
  const form = await getForm(lang, handle);
  return form ? { title: form.name, robots: { index: false } } : {};
}

export default async function FormRoute({ params, searchParams }: Props) {
  const { lang, handle } = await params;
  const store = await getStore(lang);
  const form = store ? await getForm(lang, handle) : null;
  if (!store || !form) notFound();

  const { status, field, from } = await searchParams;
  const base = siteBase(lang);
  const labels = labelsOf(store.store);
  const backTo = safeFrom(from);
  const label = form.fields.find((f) => f.name === field)?.label;
  const notice =
    status === "limited"
      ? labels.forms.tooMany
      : status === "invalid"
        ? label
          ? fill(labels.forms.checkField, { label })
          : labels.forms.checkForm
        : status === "refused" || status === "error"
          ? labels.forms.notSent
          : null;

  return (
    <StorePage store={store} lang={lang} path={`/forms/${form.handle}`}>
      <main className="sf-main">
        <p className="sf-crumb">
          <a href={`${base}/`}>{store.store.name}</a> / {form.name}
        </p>
        <header className="sf-hero">
          <h1 className="sf-title">{form.name}</h1>
        </header>
        {status === "sent" ? (
          <section className="sf-form-result" role="status">
            <p className="sf-lede">{form.successMessage.trim() || labels.forms.sent}</p>
            <p>
              <a href={`${base}${backTo ?? "/"}`}>{backTo ? labels.forms.back : labels.forms.backToStore}</a>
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
              action={formAction(lang, form.handle)}
              returnPath={backTo ?? undefined}
              chooseLabel={labels.forms.choose}
            />
          </>
        )}
      </main>
    </StorePage>
  );
}
