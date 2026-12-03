/**
 * The storefront's language switcher (multi-language content): one link per
 * language the store offers, each to **the same page** in that language, each
 * named in its own language — a shopper looking for French reads "Français",
 * not "French". Plain links, no script. Draws nothing for a one-language store.
 */

export type LanguageLink = {
  code: string;
  /** "Français" — the language's own name. */
  nativeName: string;
  href: string;
  current: boolean;
};

export function LanguageSwitcher({ links, label }: { links: LanguageLink[]; label: string }) {
  if (links.length < 2) return null;
  return (
    <nav className="sf-languages" aria-label={label}>
      {links.map((l) => (
        <a key={l.code} href={l.href} hrefLang={l.code} lang={l.code} aria-current={l.current ? "page" : undefined}>
          {l.nativeName}
        </a>
      ))}
    </nav>
  );
}

/**
 * `<link rel="alternate" hreflang>` for every language of the page, and
 * `x-default` for the store's own — how search engines and agents find the
 * other versions. React hoists them into `<head>`.
 */
export function LanguageAlternates({ links, defaultHref }: { links: LanguageLink[]; defaultHref: string }) {
  if (links.length < 2) return null;
  return (
    <>
      {links.map((l) => (
        <link key={l.code} rel="alternate" hrefLang={l.code} href={l.href} />
      ))}
      <link rel="alternate" hrefLang="x-default" href={defaultHref} />
    </>
  );
}
