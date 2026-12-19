import { useId } from "react";

/** Local artwork for the sample product. All three finishes share the same lighting. */
export function Lamp({ color, finish }: { color: string; finish: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const paint = (name: string) => `url(#${id}-${name})`;
  return (
    <svg
      role="img"
      aria-label={`A ${finish.toLowerCase()} table lamp with a domed shade and brass pull chain`}
      viewBox="0 0 540 360"
      preserveAspectRatio="xMidYMid slice"
      className="block w-full motion-safe:transition-colors motion-safe:duration-500"
      style={{ color }}
    >
      <defs>
        <linearGradient id={`${id}-room`} x1="0" y1="0" x2="1" y2="0.75">
          <stop stopColor="#d2c6bc" />
          <stop offset=".35" stopColor="#f6eee2" />
          <stop offset="1" stopColor="#e7d9ca" />
        </linearGradient>
        <linearGradient id={`${id}-sun`} x1="0" x2=".94" y1="0" y2=".32">
          <stop stopColor="#654932" stopOpacity=".12" />
          <stop offset=".2" stopColor="#654932" stopOpacity=".12" />
          <stop offset=".25" stopColor="#fff9e9" stopOpacity=".48" />
          <stop offset=".61" stopColor="#fff9e9" stopOpacity=".48" />
          <stop offset=".66" stopColor="#825c40" stopOpacity=".11" />
          <stop offset=".8" stopColor="#825c40" stopOpacity=".11" />
          <stop offset=".86" stopColor="#fff9e9" stopOpacity=".4" />
        </linearGradient>
        <radialGradient id={`${id}-dome`} cx=".29" cy=".22" r=".8">
          <stop stopColor="white" stopOpacity=".52" />
          <stop offset=".33" stopColor="white" stopOpacity=".06" />
          <stop offset=".55" stopOpacity="0" />
          <stop offset=".93" stopOpacity=".64" />
          <stop offset="1" stopColor="white" stopOpacity=".18" />
        </radialGradient>
        <linearGradient id={`${id}-glaze`}>
          <stop stopOpacity=".4" />
          <stop offset=".15" stopColor="white" stopOpacity=".22" />
          <stop offset=".23" stopColor="white" stopOpacity=".44" />
          <stop offset=".33" stopColor="white" stopOpacity=".05" />
          <stop offset=".5" stopOpacity="0" />
          <stop offset=".83" stopOpacity=".65" />
          <stop offset="1" stopOpacity=".24" />
        </linearGradient>
        <linearGradient id={`${id}-shade`} x2="0" y2="1">
          <stop stopOpacity=".8" />
          <stop offset=".4" stopOpacity="0" />
          <stop offset=".85" stopOpacity="0" />
          <stop offset="1" stopOpacity=".46" />
        </linearGradient>
        <filter id={`${id}-soft`} x="-50%" y="-100%" width="200%" height="300%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <filter id={`${id}-grain`}>
          <feTurbulence type="fractalNoise" baseFrequency=".74" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <path id={`${id}-cap`} d="M128 170C128 -7 412 -7 412 170Q412 184 270 184T128 170Z" />
        <path id={`${id}-base`} d="M254 163C254 216 249 246 210 278Q176 308 222 316Q270 325 318 316Q364 308 330 278C291 246 286 216 286 163Z" />
      </defs>
      <path fill={paint("room")} d="M0 0H540V360H0Z" />
      <path fill={paint("sun")} d="M0 0H540V360H0Z" />
      <g fill="#46352c" filter={paint("soft")}>
        <ellipse cx="383" cy="299" rx="153" ry="17" opacity=".27" />
        <ellipse cx="272" cy="310" rx="79" ry="13" opacity=".8" />
      </g>
      <path d="M319 299C374 273 447 330 483 298S499 272 547 266" fill="none" stroke="#41382e" strokeWidth="3.5" />
      <use href={`#${id}-base`} fill="currentColor" />
      <use href={`#${id}-base`} fill={paint("glaze")} />
      <use href={`#${id}-base`} fill={paint("shade")} />
      <path d="M344 171V237" stroke="#77502a" strokeWidth="2" strokeDasharray="1 2" strokeLinecap="round" />
      <circle cx="344" cy="240" r="5" fill="#b58750" />
      <circle cx="342" cy="238" r="1.7" fill="#ffe9c3" />
      <use href={`#${id}-cap`} fill="currentColor" />
      <use href={`#${id}-cap`} fill={paint("dome")} />
      <path d="M161 104Q194 52 252 49L220 68Q175 94 160 136Z" fill="white" opacity=".45" filter={paint("soft")} />
      <path d="M166 106Q183 74 222 60Q194 74 169 112Z" fill="white" opacity=".68" />
      <path d="M129 171Q270 192 411 171" stroke="#fff0cf" strokeOpacity=".6" fill="none" />
      <path d="M0 0H540V360H0Z" opacity=".13" filter={paint("grain")} />
    </svg>
  );
}
