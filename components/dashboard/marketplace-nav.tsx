"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function MarketplaceNav() {
  const pathname = usePathname();
  const items = [
    {
      href: "/dashboard/marketplace",
      label: "Browse",
      active: pathname === "/dashboard/marketplace" || (pathname.startsWith("/dashboard/marketplace/") && !pathname.startsWith("/dashboard/marketplace/listings")),
    },
    {
      href: "/dashboard/marketplace/listings",
      label: "Sell",
      active: pathname.startsWith("/dashboard/marketplace/listings"),
    },
  ];

  return (
    <nav aria-label="Theme marketplace" className="mb-6 flex flex-wrap gap-1 border-b border-border">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
            item.active ? "border-brand text-foreground" : "border-transparent text-muted hover:text-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
