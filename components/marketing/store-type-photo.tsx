import Image from "next/image";
// Local crops under the Unsplash License (https://unsplash.com/license).
import apparel from "./apparel.webp"; // images.unsplash.com/photo-1523381210434-271e8be1f52b
import landscape from "./landscape.webp"; // images.unsplash.com/photo-1470770841072-f978cf4d019e
import cooking from "./cooking.webp"; // images.unsplash.com/photo-1556910103-1c02745aae4d
import type { StoreTypeId } from "./store-types";

const photos = { physical: apparel, downloads: landscape, memberships: cooking };

/** Decorative unless `alt` is given: beside a heading that already names the kind of store, it adds nothing to hear. */
export function StoreTypePhoto({ type, alt = "", priority = false, className = "h-full w-full" }: {
  type: StoreTypeId;
  alt?: string;
  priority?: boolean;
  className?: string;
}) {
  return (
    <Image
      src={photos[type]}
      alt={alt}
      unoptimized
      width={1080}
      height={720}
      loading={priority ? "eager" : "lazy"}
      className={`block object-cover ${className}`}
    />
  );
}
