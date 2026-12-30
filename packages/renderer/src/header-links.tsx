import type { ReactNode } from "react";

/** A header link drawn as an icon, with its word kept for screen readers and AI shoppers. */
function IconLink({ href, label, children }: { href: string; label: string; children: ReactNode }) {
  return (
    <a className="sf-cart-link sf-cart-icon" href={href}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
      <span className="sf-sr">{label}</span>
    </a>
  );
}

type LinkProps = { href: string; label: string };

export const CartLink = (p: LinkProps) => (
  <IconLink {...p}>
    <path d="M5.2 8h13.6l1 11.2a1.7 1.7 0 0 1-1.7 1.8H5.9a1.7 1.7 0 0 1-1.7-1.8z" />
    <path d="M8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5" />
  </IconLink>
);

export const AccountLink = (p: LinkProps) => (
  <IconLink {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 21c.4-4 3.4-6.2 7.5-6.2s7.1 2.2 7.5 6.2" />
  </IconLink>
);
