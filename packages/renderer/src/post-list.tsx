import type { RenderPost } from "./catalog";
import { labelsFor, type StoreLabels } from "./i18n";

/**
 * A list of blog posts as cards — the one drawing `/blog` and the `blogPosts`
 * block share, on Markii and in an export, so a post looks the same wherever
 * it is listed. Plain links, no script.
 *
 * Dates are shown in UTC: the page is rendered on a server that cannot know
 * the shopper's zone, and `<time dateTime>` carries the exact instant.
 */

/** `locale` is the storefront language's (`./i18n`), so a French page reads "3 décembre 2026". */
export function postDateLabel(iso: string, locale = "en"): string {
  return new Date(iso).toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

// Drafts and scheduled posts are only ever listed in the builder preview, for the merchant.
function When({ post, locale }: { post: RenderPost; locale?: string }) {
  if (post.status === "draft" || !post.publishedAt) return <>Draft — not published</>;
  if (post.status === "scheduled") return <>Scheduled for {postDateLabel(post.publishedAt, locale)}</>;
  return <time dateTime={post.publishedAt}>{postDateLabel(post.publishedAt, locale)}</time>;
}

export function PostList({
  posts,
  baseUrl,
  headingLevel = 2,
  showExcerpts = true,
  showImages = true,
  className,
  attrs,
  labels = labelsFor(undefined),
  locale,
}: {
  posts: RenderPost[];
  baseUrl: string;
  /** `h2` on `/blog`, under its `h1`; `h3` in a block, which usually sits under a section's `h2`. */
  headingLevel?: 2 | 3;
  showExcerpts?: boolean;
  showImages?: boolean;
  className?: string;
  /** Extra attributes for the list element — the preview's node marker. */
  attrs?: Record<string, string | undefined>;
  /** The storefront's language (`./i18n`); English when absent. */
  labels?: StoreLabels;
  locale?: string;
}) {
  const root = baseUrl.replace(/\/$/, "");
  const Title = headingLevel === 3 ? "h3" : "h2";
  return (
    <ol {...attrs} className={["sf-posts", className].filter(Boolean).join(" ")} aria-label={labels.blog.posts}>
      {posts.map((p) => (
        <li key={p.handle} className="sf-post-card">
          <a href={`${root}/blog/${p.handle}`}>
            {showImages && p.coverImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.coverImage} alt={p.coverAlt} loading="lazy" decoding="async" />
            ) : null}
            <Title>{p.title}</Title>
            <span className="sf-muted">
              <When post={p} locale={locale} />
              {p.author ? ` · ${p.author}` : null}
              {p.membersOnly ? ` · ${labels.members.membersOnly}` : null}
            </span>
            {showExcerpts && p.excerpt ? <p>{p.excerpt}</p> : null}
          </a>
        </li>
      ))}
    </ol>
  );
}
