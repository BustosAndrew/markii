/**
 * The hand-drawn stroke under one phrase of a headline (see DESIGN.md). It sits just below the
 * baseline and behind the letters, so a descender crosses it instead of colliding with it.
 */
export function BrushUnderline({ children, end = "." }: { children: string; end?: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="relative isolate inline-block">
        {children}
        <svg aria-hidden="true" viewBox="0 0 300 12" preserveAspectRatio="none" className="absolute inset-x-0 -bottom-[0.02em] -z-10 h-[0.17em] w-full fill-brand">
          <path d="M3 4.5C80 1.5 190 0 297 1.5Q301 3 297 5C200 5.5 95 8 6 12Q-1 11.5 3 4.5Z" />
        </svg>
      </span>
      {end}
    </span>
  );
}
