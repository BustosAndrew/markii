import { memo, type ReactNode, type Ref } from "react";

/**
 * The second illustrated story: a customer buys a candle, and it is packed, shipped and delivered.
 * Drawn to match the home hero (`store-animation.tsx`) and, like it, run on a single
 * SVG clock, so pausing or choosing a step moves every part together.
 *
 * The van belongs to the merchant's carrier. Markii ships nothing, so nothing on it is ours.
 */
export const deliveryDuration = 14.6;
const t = {
  /** The customer taps "Buy now"; everything after it is a result of that. */
  bought: 1.6,
  ordered: 2.8,
  /** The candle has dropped out of sight and the flaps start to fold. */
  dropped: 5.55,
  closed: 6.15,
  taped: 6.6,
  loaded: 8.6,
  arrived: 10.3,
  delivered: 11.2,
};

/** When each step starts, and the moment that shows it best standing still. */
export const deliverySteps = [
  { start: 0, still: 1.3 },
  { start: 4.4, still: 6.9 },
  { start: 7.7, still: 9.5 },
  { start: 10.7, still: 12.8 },
];

function Motion({ type, keys }: { type: "translate" | "rotate" | "scale"; keys: [number, string | number][] }) {
  const frames = [...keys];
  if (keys[0][0] > 0) frames.unshift([0, keys[0][1]]);
  if (keys.at(-1)![0] < deliveryDuration) frames.push([deliveryDuration, keys.at(-1)![1]]);
  return (
    <animateTransform
      attributeName="transform"
      type={type}
      dur={`${deliveryDuration}s`}
      repeatCount="indefinite"
      keyTimes={frames.map(([at]) => at / deliveryDuration).join(";")}
      values={frames.map(([, value]) => value).join(";")}
      calcMode="spline"
      keySplines={frames.slice(1).map(() => "0.35 0 0.22 1").join(";")}
    />
  );
}

function Pop({ at, until, children }: { at: number; until: number; children: ReactNode }) {
  return (
    <g transform="scale(0)">
      <Motion type="scale" keys={[[at, 0], [at + 0.24, 1.1], [at + 0.4, 1], [until, 1], [until + 0.2, 0]]} />
      {children}
    </g>
  );
}

/** Switches a drawing on and off with no transition, for swapping two that look the same. */
function Show({ from = 0, until = deliveryDuration, children }: { from?: number; until?: number; children: ReactNode }) {
  return (
    <g opacity={from > 0 ? 0 : 1}>
      <animate attributeName="opacity" dur={`${deliveryDuration}s`} repeatCount="indefinite" calcMode="discrete"
        values={from > 0 ? "0;1;0" : "1;0"} keyTimes={(from > 0 ? [0, from, until] : [0, until]).map((at) => Math.min(at / deliveryDuration, 1)).join(";")} />
      {children}
    </g>
  );
}

const SLOPE = 0.577;

/** An isometric block. `x y` is its nearest ground corner; `w` runs up to the right, `d` up to the left. */
function Block({ x, y, w, d, h, top = "url(#ship-ice)", left = "url(#ship-side)", right = "url(#ship-front)" }: {
  x: number; y: number; w: number; d: number; h: number; top?: string; left?: string; right?: string;
}) {
  const r = w * SLOPE;
  const l = d * SLOPE;
  return (
    <g strokeLinejoin="round">
      <path d={`M${x} ${y}l${-d} ${-l}v${-h}l${d} ${l}Z`} fill={left} />
      <path d={`M${x} ${y}l${w} ${-r}v${-h}l${-w} ${r}Z`} fill={right} />
      <path d={`M${x} ${y - h}l${w} ${-r}l${-d} ${-l}l${-w} ${r}Z`} fill={top} />
    </g>
  );
}

/** Tape runs along the seam where the last two flaps meet, then folds down over the left side. */
const TAPE_TOP = ["M-22-22.7l8 4.6 0 0-8-4.6Z", "M-22-22.7l8 4.6 36-20.8-8-4.6Z"];
const TAPE_END = ["M-22-22.7l8 4.6v0l-8-4.6Z", "M-22-22.7l8 4.6v10l-8-4.6Z"];

function Reshape({ from, to, shapes }: { from: number; to: number; shapes: string[] }) {
  const step = (to - from) / (shapes.length - 1);
  const times = [0, ...shapes.map((_, i) => from + i * step), deliveryDuration];
  return (
    <animate attributeName="d" dur={`${deliveryDuration}s`} repeatCount="indefinite"
      values={[shapes[0], ...shapes, shapes.at(-1)].join(";")} keyTimes={times.map((at) => at / deliveryDuration).join(";")} />
  );
}

/** A carton flap hinged on the edge from `x y` along `run`: lying open, upright, then shut over half the top. */
function Flap({ x, y, run, open, shut, from, fill }: {
  x: number; y: number; run: [number, number]; open: [number, number]; shut: [number, number]; from: number; fill: string;
}) {
  const shapes = [open, [0, -19], shut].map(([dx, dy]) => `M${x} ${y}l${dx} ${dy} ${run[0]} ${run[1]} ${-dx} ${-dy}Z`);
  return <path d={shapes[0]} fill={fill}><Reshape from={from} to={from + 0.4} shapes={shapes} /></path>;
}

function Materials() {
  return (
    <defs>
      <linearGradient id="ship-ice" x2=".8" y2="1"><stop stopColor="white" /><stop offset="1" stopColor="#e0efff" /></linearGradient>
      <linearGradient id="ship-side" x2="1" y2=".2"><stop stopColor="#aacbfa" /><stop offset="1" stopColor="#739dea" /></linearGradient>
      <linearGradient id="ship-front" x2=".5" y2="1"><stop stopColor="#d7e9ff" /><stop offset="1" stopColor="#a6caff" /></linearGradient>
      <linearGradient id="ship-blue" x2=".8" y2=".6"><stop stopColor="#8fbaff" /><stop offset="1" stopColor="#466dd6" /></linearGradient>
      <linearGradient id="ship-glass" x2=".2" y2="1"><stop stopColor="#154692" /><stop offset=".7" stopColor="#437ed8" /><stop offset="1" stopColor="#8fc6ff" /></linearGradient>
      <linearGradient id="ship-pink" x2=".7" y2="1"><stop stopColor="#ff8195" /><stop offset=".55" stopColor="#fb406b" /><stop offset="1" stopColor="#c9184a" /></linearGradient>
      <linearGradient id="ship-shirt" x2="1" y2=".25"><stop stopColor="#2accb0" /><stop offset=".5" stopColor="#18ba9e" /><stop offset="1" stopColor="#0fa58d" /></linearGradient>
      {/* Everything except the carton below its rim, so the candle disappears into it. */}
      <clipPath id="ship-rim"><path d="M-200-200H200V-30.8H36L0-10-36-30.8H-52V60H-200Z" /></clipPath>
      <linearGradient id="ship-amber"><stop stopColor="#d9771d" /><stop offset=".45" stopColor="#ffb84d" /><stop offset="1" stopColor="#c8620f" /></linearGradient>
      <radialGradient id="ship-shadow"><stop stopColor="#7392e4" stopOpacity=".42" /><stop offset="1" stopColor="#7392e4" stopOpacity="0" /></radialGradient>
      <g id="ship-tick">
        <circle cy="3" r="17" fill="#168b94" /><circle r="17" fill="#20c7ac" />
        <path d="M-8 0l5.5 5.5L9-6" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <path id="ship-shine" d="M0-14Q1-1 12 0Q1 1 0 14Q-1 1-12 0Q-1-1 0-14" />
      <g id="ship-candle">
        <path d="M-13-22V-3a13 5.5 0 0 0 26 0v-19Z" fill="url(#ship-amber)" />
        <path d="M-13-15v11a13 5.5 0 0 0 26 0v-11a13 5.5 0 0 1-26 0Z" fill="white" />
        <path d="M-5-3h10" stroke="#fb406b" strokeWidth="2.5" strokeLinecap="round" />
        <ellipse cy="-22" rx="13" ry="5.5" fill="#ffd68a" /><ellipse cy="-21.5" rx="9.5" ry="3.8" fill="#fff4d6" />
        <path d="M0-22v-5" stroke="#6b4320" strokeWidth="1.8" />
        <path d="M0-41Q8-32 4-27.5Q0-24-4-27.5Q-8-32 0-41" fill="#ffb632" /><path d="M0-35Q4-30 0-27Q-4-30 0-35" fill="#fff1b8" />
      </g>
      <g id="ship-parcel">
        <Block x={0} y={20} w={36} d={36} h={30} top="#ffd9a0" left="#cf8a44" right="#eeb06a" />
        <path d={TAPE_TOP.at(-1)} fill="#fff1d6" /><path d={TAPE_END.at(-1)} fill="#e6c79c" />
        <g transform="matrix(1 -.577 0 1 0 -10)"><rect x="9" y="8" width="18" height="13" rx="2" fill="white" /><path d="M12 12h12M12 16.5h7" stroke="#7a9fe0" strokeWidth="2" /></g>
      </g>
    </defs>
  );
}

function Road() {
  return (
    <g>
      <path d="M250 425L632 204.6 582 175.7 200 396Z" fill="#dbe8fb" />
      <path d="M250 425L632 204.6v7L250 432 200 403v-7Z" fill="#a9c6f3" />
      <path d="M225 410.5L607 190" stroke="white" strokeWidth="5" strokeDasharray="20 16" />
    </g>
  );
}

/** Where the merchant packs: shelves of stock behind a workbench. */
function Studio() {
  return (
    <g>
      <ellipse cx="190" cy="290" rx="180" ry="72" fill="url(#ship-shadow)" />
      <Block x={190} y={352} w={154} d={154} h={12} />
      <Block x={88} y={278} w={112} d={18} h={92} />
      <g transform="matrix(1 -.577 0 1 88 186)">
        {[8, 49].map((y) => (
          <g key={y}>
            <rect x="7" y={y} width="98" height="35" fill="#4a7bd6" /><rect x="7" y={y} width="98" height="9" fill="#2f5cb3" />
          </g>
        ))}
      </g>
      {[[114, 209], [142, 193], [170, 177], [114, 250]].map(([x, y]) => (
        <use key={`${x}-${y}`} href="#ship-candle" transform={`translate(${x} ${y}) scale(.68)`} />
      ))}
      <Block x={214} y={322} w={92} d={66} h={8} top="#5d8be0" left="#3a63b8" right="#466dd6" />
      <Block x={214} y={314} w={92} d={66} h={34} left="url(#ship-side)" right="url(#ship-front)" />
      <g transform="translate(276 243)">
        <path d="M-9-14H9L6 1Q0 5-6 1Z" fill="url(#ship-blue)" /><ellipse cy="-14" rx="10" ry="4" fill="#3559aa" />
        <path d="M0-14Q-22-18-16-30Q-4-28 0-14M0-14Q-14-42 3-46Q14-38 0-14" fill="#18ba9e" /><path d="M0-14Q4-35 16-31Q21-23 0-14" fill="#0a9087" />
      </g>
    </g>
  );
}

/** A candle leaves the shelf and drops into the carton, which folds shut and is taped. */
function Packing() {
  return (
    <g transform="translate(212 250)">
      <Show until={t.closed}>
        <Pop at={t.ordered + 0.5} until={14}>
          <Block x={0} y={20} w={36} d={36} h={30} top="#9a5f28" left="#cf8a44" right="#eeb06a" />
          <Flap x={0} y={-51.6} run={[36, 20.8]} open={[13, -3]} shut={[-18, 10.4]} from={t.dropped} fill="#f7c589" />
          <Flap x={-36} y={-30.8} run={[36, -20.8]} open={[-13, -3]} shut={[18, 10.4]} from={t.dropped + 0.2} fill="#f7c589" />
        </Pop>
      </Show>
      <g clipPath="url(#ship-rim)">
        <Show until={t.dropped + 0.1}>
          <g>
            <Motion type="translate" keys={[[4.7, "-70 0"], [5.2, "0 0"]]} />
            <g>
              <Motion type="translate" keys={[[4.5, "0 -16"], [4.9, "0 -92"], [5.1, "0 -92"], [t.dropped, "0 40"]]} />
              <g><Motion type="scale" keys={[[4.7, 0.68], [5.2, 0.95]]} /><use href="#ship-candle" /></g>
            </g>
          </g>
        </Show>
      </g>
      <Show until={t.closed}>
        <Pop at={t.ordered + 0.5} until={14}>
          <Flap x={-36} y={-30.8} run={[36, 20.8]} open={[-14, 5]} shut={[18, -10.4]} from={t.dropped} fill="#ffdcae" />
          <Flap x={0} y={-10} run={[36, -20.8]} open={[14, 5]} shut={[-18, -10.4]} from={t.dropped + 0.2} fill="#ffe3bb" />
        </Pop>
      </Show>
      <Show from={t.closed} until={t.taped}>
        <Block x={0} y={20} w={36} d={36} h={30} top="#ffd9a0" left="#cf8a44" right="#eeb06a" />
        <path d={TAPE_TOP[0]} fill="#fff1d6"><Reshape from={t.closed} to={t.taped - 0.05} shapes={TAPE_TOP} /></path>
        <path d={TAPE_END[1]} fill="#e6c79c" />
      </Show>
    </g>
  );
}

function Van() {
  return (
    <g opacity="0">
      <animate attributeName="opacity" dur={`${deliveryDuration}s`} repeatCount="indefinite"
        values="0;0;1;1;0;0" keyTimes={[0, 6.1, 6.5, t.delivered + 0.2, 12.3, deliveryDuration].map((s) => s / deliveryDuration).join(";")} />
      <g>
        <Motion type="translate" keys={[[6.1, "130 486"], [7.5, "250 417"], [t.loaded + 0.1, "250 417"], [t.arrived, "398 331.6"], [t.delivered, "398 331.6"], [12.7, "508 268"]]} />
        <path d="M4 6L124-63 82-88-42-18Z" fill="#7392e4" opacity=".3" />
        <Block x={80} y={-54} w={38} d={40} h={42} top="#6d9bf0" left="#3a63b8" right="url(#ship-blue)" />
        <g transform="matrix(1 -.577 0 1 80 -54)"><path d="M11-37h20q3 0 3 3v14H11Z" fill="url(#ship-glass)" /></g>
        <Block x={0} y={-8} w={78} d={40} h={62} />
        <g transform="matrix(1 -.577 0 1 0 -8)">
          <path d="M0-22h78v9H0Z" fill="#ffb632" /><path d="M0-13h118v7H0Z" fill="#4a73cf" />
          <path d="M31-52h16v13H31Zm0 4h16" fill="none" stroke="#7fa8ec" strokeWidth="3" strokeLinejoin="round" />
          {[19, 97].map((x) => <g key={x}><circle cx={x} cy="-1" r="11" fill="#173770" /><circle cx={x} cy="-1" r="4.5" fill="#cfe2ff" /></g>)}
        </g>
        <g transform="matrix(1 .577 0 1 -40 -31)">
          <rect x="4" y="-57" width="32" height="46" rx="2" fill="#5f8de0" /><path d="M20-57v46" stroke="#bcd5fb" strokeWidth="2" />
          <rect x="4" y="-7" width="7" height="5" rx="1.5" fill="#fb406b" /><rect x="29" y="-7" width="7" height="5" rx="1.5" fill="#fb406b" />
        </g>
      </g>
    </g>
  );
}

function House() {
  return (
    <g>
      <ellipse cx="468" cy="178" rx="168" ry="62" fill="url(#ship-shadow)" />
      <Block x={470} y={234} w={146} d={156} h={11} top="#d8f3e6" left="#7fc9ad" right="#a9e0c8" />
      <Block x={494} y={194} w={100} d={74} h={64} left="#e8f2ff" right="white" top="white" />
      {/* The front path: as wide as the door, and ending exactly where the lawn does. */}
      <path d="M441 163.4L476 183.6 438.6 205.2 403.6 185Z" fill="#f3f7ff" /><path d="M441 163.4L476 183.6 470 187.1 435 166.9Z" fill="#c9daf5" />
      <path d="M494 130L420 87.3 457 47Z" fill="#e8f2ff" />
      <path d="M457 43L555-13.7 602 64 502 135Z" fill="url(#ship-pink)" />
      <path d="M457 43l-44 44v8l44-42 45 90v-8Z" fill="#a71947" />
      <g transform="matrix(1 .577 0 1 420 151.3)">
        <rect x="24" y="-47" width="29" height="47" rx="3" fill="#244f9b" /><rect x="27" y="-44" width="23" height="44" rx="2" fill="url(#ship-blue)" />
        <circle cx="45" cy="-20" r="2.6" fill="#ffdb73" />
      </g>
      <g transform="matrix(1 -.577 0 1 494 194)">
        {[16, 58].map((x) => <g key={x}><rect x={x} y="-46" width="28" height="26" rx="2" fill="url(#ship-glass)" /><path d={`M${x + 14}-46v26M${x}-33h28`} stroke="white" strokeWidth="3" /></g>)}
      </g>
      <g transform="translate(588 168)"><ellipse cy="2" rx="17" ry="7" fill="#7fc9ad" /><circle cy="-14" r="17" fill="#18ba9e" /><circle cx="-6" cy="-19" r="8" fill="#4bd9bf" /></g>
    </g>
  );
}

function Customer() {
  return (
    <g transform="translate(377 150) scale(.66)">
      <g>
        <Motion type="scale" keys={[[t.delivered, 1], [t.delivered + 0.25, 0.8], [t.delivered + 0.5, 1], [t.delivered + 0.75, 0.88], [t.delivered + 1, 1]]} />
        <ellipse cx="4" cy="2" rx="38" ry="13" fill="#2f8f78" opacity=".28" />
      </g>
      <g>
        <Motion type="translate" keys={[[t.delivered, "0 0"], [t.delivered + 0.25, "0 -15"], [t.delivered + 0.5, "0 0"], [t.delivered + 0.75, "0 -9"], [t.delivered + 1, "0 0"]]} />
        <path d="M-17-62l3 55M12-62L9-7" stroke="#3059a6" strokeWidth="17" strokeLinecap="round" />
        <path d="M-23-1h15M2-1h17" stroke="white" strokeWidth="9" strokeLinecap="round" />
        {[-1, 1].map((side) => (
          <g key={side} transform={`translate(${side * 21} -113)`}>
            <g>
              <Motion type="rotate" keys={[
                ...(side < 0 ? [[0.2, 8], [0.55, 75], [2.4, 75], [2.8, 8]] as [number, number][] : []),
                [t.delivered - 0.1, side * -8], [t.delivered + 0.25, side * -142], [13.6, side * -142], [14.1, side * -8],
              ]} />
              <path d="M0 0v42" stroke="#8a5233" strokeWidth="11" strokeLinecap="round" /><path d="M0 0v24" stroke={side < 0 ? "#1fc3a7" : "#0d9c85"} strokeWidth="17" strokeLinecap="round" />
              {side < 0 && (
                <g transform="translate(0 44) rotate(-75)">
                  <Pop at={0.3} until={2.4}><rect x="-9" y="-17" width="18" height="31" rx="4" fill="#26192b" /><rect x="-6.5" y="-14" width="13" height="25" rx="2" fill="#8fc6ff" /></Pop>
                </g>
              )}
            </g>
          </g>
        ))}
        <path d="M-26-62V-108Q-26-124-9-125H9Q26-124 26-108V-62Q0-52-26-62" fill="url(#ship-shirt)" />
        <rect x="-8" y="-137" width="16" height="18" rx="7" fill="#75442a" />
        <circle cy="-156" r="25" fill="#965a38" /><path d="M-26-155Q-32-187 0-187T26-155Q21-168 9-171Q-10-166-19-170Z" fill="#26192b" />
        <ellipse cx="-8.5" cy="-154" rx="2.9" ry="4.2" fill="#26192b" /><ellipse cx="8.5" cy="-154" rx="2.9" ry="4.2" fill="#26192b" />
        <path d="M-7-144q7 7.5 14 0" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" />
      </g>
    </g>
  );
}

/** The parcel's whole trip: bench, van, doorstep. It is inside the van between the two hops. */
function Parcel() {
  return (
    <>
      <g>
        <Motion type="translate" keys={[[t.loaded - 0.85, "212 250"], [t.loaded - 0.4, "262 268"], [t.loaded, "230 372"]]} />
        <Show from={t.taped} until={t.loaded + 0.1}>
          <g><Motion type="scale" keys={[[t.loaded - 0.12, 1], [t.loaded + 0.08, 0]]} /><use href="#ship-parcel" /></g>
        </Show>
      </g>
      <g>
        <Motion type="translate" keys={[[t.arrived, "378 286"], [t.arrived + 0.45, "424 152"], [t.delivered, "430 176"]]} />
        <Pop at={t.arrived} until={deliveryDuration - 0.4}><g transform="scale(.82)"><use href="#ship-parcel" /></g></Pop>
      </g>
    </>
  );
}

/** What the customer sees on the phone. The tap turns the button, then the whole order flies to the shop. */
function OrderCard() {
  return (
    <g>
      <Motion type="translate" keys={[[0.6, "332 82"], [0.95, "226 32"], [t.bought + 0.6, "226 32"], [t.ordered, "262 138"]]} />
      <g transform="scale(0)">
        <Motion type="scale" keys={[[0.6, 0], [0.95, 1], [t.bought + 0.6, 1], [t.ordered, 0.3], [t.ordered + 0.1, 0]]} />
        <rect x="-94" y="-46" width="188" height="102" rx="17" fill="#aac9f8" />
        <rect x="-94" y="-51" width="188" height="102" rx="17" fill="white" stroke="#d7eaff" strokeWidth="2" />
        <rect x="-83" y="-40" width="44" height="44" rx="12" fill="#e7f0ff" /><use href="#ship-candle" transform="translate(-61 -1) scale(.85)" />
        <text x="-29" y="-20" fontSize="18" fontWeight="700" fill="#16161d">Soy candle</text>
        <text x="-29" y="-1" fontSize="15" fontWeight="600" fill="#5a6072">$24.00</text>
        <g>
          <Motion type="scale" keys={[[t.bought - 0.15, 1], [t.bought, 0.92], [t.bought + 0.15, 1]]} />
          <Show until={t.bought}>
            <rect x="-83" y="13" width="166" height="29" rx="9" fill="#c9184a" />
            <text y="33" fontSize="15" fontWeight="700" textAnchor="middle" fill="white">Buy now</text>
          </Show>
          <Show from={t.bought}>
            <rect x="-83" y="13" width="166" height="29" rx="9" fill="#127c6d" />
            <text y="33" fontSize="15" fontWeight="700" textAnchor="middle" fill="white">Paid</text>
          </Show>
        </g>
        {/* The tap itself. */}
        <circle cx="52" cy="28" fill="none" stroke="white" strokeWidth="3" opacity="0">
          <animate attributeName="r" dur={`${deliveryDuration}s`} repeatCount="indefinite" values="4;4;20;20" keyTimes={[0, t.bought - 0.1, t.bought + 0.3, deliveryDuration].map((at) => at / deliveryDuration).join(";")} />
          <animate attributeName="opacity" dur={`${deliveryDuration}s`} repeatCount="indefinite" values="0;0;1;0;0" keyTimes={[0, t.bought - 0.12, t.bought - 0.1, t.bought + 0.3, deliveryDuration].map((at) => at / deliveryDuration).join(";")} />
        </circle>
      </g>
    </g>
  );
}

function Messages() {
  return (
    <>
      <OrderCard />
      {/* The same order, now the shop's. */}
      <g transform="translate(262 138)">
        <Pop at={t.ordered} until={4.5}>
          <path d="M-22 42l-6 26 32-24Z" fill="#aac9f8" />
          <rect x="-56" y="-43" width="112" height="92" rx="19" fill="#aac9f8" /><rect x="-56" y="-48" width="112" height="92" rx="19" fill="white" stroke="#d7eaff" strokeWidth="2" />
          <rect x="-25" y="-40" width="50" height="54" rx="12" fill="#dfeaff" /><use href="#ship-candle" transform="translate(0 8)" />
          <text y="33" fontSize="17" fontWeight="700" textAnchor="middle" fill="#16161d">New order</text>
          <g transform="translate(50 -40)"><Pop at={t.ordered + 0.4} until={4.5}><use href="#ship-tick" /></Pop></g>
        </Pop>
      </g>
      {/* The shipping email Markii sends the customer. It flies over from the shop and has no tail: a tail made it look like the customer was speaking. */}
      <g>
        <Motion type="translate" keys={[[t.loaded + 0.35, "196 118"], [t.loaded + 0.85, "242 24"]]} />
        <Pop at={t.loaded + 0.2} until={t.delivered - 0.4}>
          <rect x="-94" y="-29" width="188" height="68" rx="17" fill="#aac9f8" />
          <rect x="-94" y="-34" width="188" height="68" rx="17" fill="white" stroke="#d7eaff" strokeWidth="2" />
          <rect x="-83" y="-22" width="44" height="44" rx="12" fill="url(#ship-pink)" />
          <rect x="-74" y="-10" width="26" height="20" rx="3.5" fill="white" /><path d="M-73-8l12 9.5 12-9.5" fill="none" stroke="#e02f5c" strokeWidth="2.6" strokeLinejoin="round" />
          <text x="-29" y="-3" fontSize="20" fontWeight="700" fill="#16161d">Shipped!</text>
          <text x="-29" y="17" fontSize="15" fontWeight="600" fill="#3567c4">Track package</text>
        </Pop>
      </g>
      <g transform="translate(464 152)"><Pop at={t.delivered + 0.2} until={deliveryDuration - 0.5}><use href="#ship-tick" /></Pop></g>
      <g transform="translate(333 16)" fill="#ffb632"><Pop at={t.delivered + 0.3} until={13.6}><use href="#ship-shine" /></Pop></g>
      <g transform="translate(419 9)" fill="#f74b79"><Pop at={t.delivered + 0.5} until={13.7}><use href="#ship-shine" /></Pop></g>
    </>
  );
}

export const DeliveryAnimation = memo(function DeliveryAnimation({ ref }: { ref: Ref<SVGSVGElement> }) {
  return (
    <svg ref={ref} viewBox="10 -24 630 464" className="block w-full" aria-hidden="true">
      <Materials />
      <Road />
      <House />
      <Customer />
      <Studio />
      <Packing />
      <Van />
      <Parcel />
      <Messages />
    </svg>
  );
});
