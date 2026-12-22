import Image, { type StaticImageData } from "next/image";

/**
 * A real dashboard screen, photographed from a store filled with example data.
 * On a phone it is cropped to its left side, because a whole desktop screen would be unreadable.
 */
export function Screenshot({ src, width, height, alt, caption, priority = false, className }: {
  src: StaticImageData;
  width: number;
  height: number;
  alt: string;
  caption: string;
  priority?: boolean;
  className?: string;
}) {
  return (
    <figure className={className}>
      <div className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-md">
        <Image
          src={src}
          width={width}
          height={height}
          alt={alt}
          unoptimized
          loading={priority ? "eager" : "lazy"}
          className="block h-auto w-full max-w-none max-md:w-[46rem]"
        />
      </div>
      <figcaption className="mt-3 text-sm text-foreground/70">{caption}</figcaption>
    </figure>
  );
}
