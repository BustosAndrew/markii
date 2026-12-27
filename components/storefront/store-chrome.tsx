import { StoreHeadCode } from "@/components/storefront/head-code";
import { SiteHeader } from "@/components/storefront/site-header";
import { BuilderRegion, type RenderContext } from "@markii/renderer/render";
import { LanguageAlternates } from "@markii/renderer/language-switcher";
import { cssProblems } from "@markii/renderer/sanitize";
import { storeView } from "@markii/renderer/views";
import { contentLanguage, regionsFor, type SiteData } from "@/lib/storefront";
import { membersByHandle, productsOf } from "@/lib/storefront/catalogue";
import { renderFormByHandle } from "@/lib/forms/submit";
import { postsOfSite } from "@/lib/blog/queries";

/**
 * What surrounds every storefront page (M4): the announcement bar and the
 * header above it, the footer below. Each is the merchant's **published
 * region** when they have one — edited once in the builder, shown on every page
 * — and otherwise exactly what the storefront has always rendered: the fixed
 * header, and no announcement bar or footer at all (`docs/BUILDER.md` §14).
 *
 * Every page renders these rather than `SiteHeader` directly, so no page can
 * show a header the merchant replaced.
 */

/** The render context every builder document on a page shares — store data, links, catalogue. */
export function builderContext(data: SiteData, extra: Partial<RenderContext> = {}): RenderContext {
  const { baseUrl, cats, colls, preview, site } = data;
  return {
    baseUrl,
    productsOf: productsOf(data),
    categories: cats,
    collections: colls,
    membersOf: membersByHandle(data),
    // Looked up only when a page holds a form block.
    formOf: (handle) => renderFormByHandle(site.id, handle, contentLanguage(data)),
    // Likewise only when a page holds a latest-posts block.
    postsOf: postsOfSite(site.id, contentLanguage(data)),
    preview,
    values: { store: storeView(site, { baseUrl, productCount: data.productCount, collections: colls }) },
    labels: data.labels,
    locale: data.locale,
    languageLinks: data.languageLinks,
    ...extra,
  };
}

export async function StoreTop({
  data,
  searchQuery,
  minimal = false,
}: {
  data: SiteData;
  searchQuery?: string;
  /**
   * The cart and account pages. The fixed header drops its search box and
   * collections link; a designed header is used as designed, except that no
   * custom HTML renders in it (M6) — shoppers type passwords and card details here.
   * Nor do the merchant's custom scripts.
   */
  minimal?: boolean;
}) {
  const regions = await regionsFor(data);
  const { site, cats, colls, baseUrl } = data;
  const topCategories = cats.filter((c) => c.enabled && c.parentId == null);
  return (
    <>
      {/* M6 custom scripts: never where shoppers type secrets, never in the preview (`headHtml` is "" there). */}
      {!minimal && data.headHtml ? <StoreHeadCode html={data.headHtml} /> : null}
      {/* Every language of this page, for search engines and agents. Never in the preview, which is noindex. */}
      {data.preview ? null : (
        <LanguageAlternates links={data.languageLinks} defaultHref={data.languageLinks.find((l) => l.code === data.defaultLanguage)?.href ?? data.rootUrl} />
      )}
      {regions.announcement ? (
        <BuilderRegion
          region="announcement"
          tree={regions.announcement.tree}
          ctx={builderContext(data, { documentId: regions.announcement.id, sensitive: minimal })}
        />
      ) : null}
      {regions.header ? (
        <BuilderRegion
          region="header"
          tree={regions.header.tree}
          ctx={builderContext(data, { documentId: regions.header.id, searchQuery, sensitive: minimal })}
        />
      ) : (
        <SiteHeader
          siteName={site.name}
          homeHref={`${baseUrl}/`}
          cartHref={`${baseUrl}/cart`}
          accountHref={`${baseUrl}/account`}
          searchAction={minimal ? undefined : `${baseUrl}/search`}
          searchQuery={searchQuery}
          collectionsHref={!minimal && colls.length > 0 ? `${baseUrl}/collections` : undefined}
          nav={topCategories.map((c) => ({ name: c.name, href: `${baseUrl}/c/${c.slug}` }))}
          labels={data.labels.nav}
          languageLinks={data.languageLinks}
        />
      )}
    </>
  );
}

/**
 * The footer region, then the merchant's theme CSS (M6) — last on the page, so
 * it wins over the theme and every block's own styles, as a theme stylesheet
 * should. **Neither on the cart or account pages** (`minimal`): CSS alone can
 * read what a shopper types — an attribute selector per character, each
 * fetching a URL — so the merchant's styles stop where passwords start.
 */
export async function StoreFooter({ data, minimal = false }: { data: SiteData; minimal?: boolean }) {
  const regions = await regionsFor(data);
  return (
    <>
      {regions.footer ? (
        <BuilderRegion region="footer" tree={regions.footer.tree} ctx={builderContext(data, { documentId: regions.footer.id, sensitive: minimal })} />
      ) : null}
      {data.customCss && !minimal && cssProblems(data.customCss).length === 0 ? (
        // Checked on save and again here: it cannot contain "<", so it cannot leave this element.
        <style data-mk-custom-css="" dangerouslySetInnerHTML={{ __html: data.customCss }} />
      ) : null}
    </>
  );
}
