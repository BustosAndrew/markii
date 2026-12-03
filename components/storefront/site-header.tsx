import { labelsFor, type StoreLabels } from "@markii/renderer/i18n";
import { LanguageSwitcher, type LanguageLink } from "@markii/renderer/language-switcher";

type NavItem = { name: string; href: string };

export function SiteHeader({
  siteName,
  homeHref,
  nav,
  cartHref,
  accountHref,
  searchAction,
  searchQuery,
  collectionsHref,
  labels = labelsFor(undefined).nav,
  languageLinks = [],
}: {
  siteName: string;
  homeHref: string;
  nav: NavItem[];
  cartHref?: string;
  accountHref?: string;
  /**
   * Where the search form submits — the store's `/search` page. Absent on
   * pages that have no catalogue to search from (the cart, the account area).
   * A plain `GET` form and nothing else: storefronts are server-rendered
   * minimal HTML, and a search box does not earn an island.
   */
  searchAction?: string;
  /** The current query, so the box on a results page shows what was searched. */
  searchQuery?: string;
  /** The collections index, shown beside the categories only when the store has published any. */
  collectionsHref?: string;
  /** The storefront's language (`@markii/renderer/i18n`). */
  labels?: StoreLabels["nav"];
  /** This page in each language the store offers; a switcher shows when there are two or more. */
  languageLinks?: LanguageLink[];
}) {
  return (
    <header className="sf-header">
      <div className="sf-header-inner">
        <a className="sf-brand" href={homeHref}>
          {siteName}
        </a>
        {nav.length > 0 || collectionsHref ? (
          <nav className="sf-nav" aria-label={labels.categories}>
            {nav.map((item) => (
              <a key={item.href} href={item.href}>
                {item.name}
              </a>
            ))}
            {collectionsHref ? <a href={collectionsHref}>{labels.collections}</a> : null}
          </nav>
        ) : null}
        {searchAction || accountHref || cartHref || languageLinks.length > 1 ? (
          <div className="sf-header-actions">
            {searchAction ? (
              <form className="sf-search" role="search" action={searchAction} method="get">
                <input
                  type="search"
                  name="q"
                  defaultValue={searchQuery ?? ""}
                  placeholder={labels.searchProducts}
                  aria-label={labels.searchProducts}
                  maxLength={200}
                />
                <button type="submit">{labels.search}</button>
              </form>
            ) : null}
            {accountHref ? (
              <a className="sf-cart-link" href={accountHref}>
                {labels.account}
              </a>
            ) : null}
            {cartHref ? (
              <a className="sf-cart-link" href={cartHref}>
                {labels.cart}
              </a>
            ) : null}
            <LanguageSwitcher links={languageLinks} label={labels.languages} />
          </div>
        ) : null}
      </div>
    </header>
  );
}
