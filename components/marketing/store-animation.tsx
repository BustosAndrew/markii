import { memo, type ReactNode, type Ref } from "react";
import { cues, duration } from "./story-timeline";

// Animate on one SVG timeline so pausing or seeking moves every part together.
// Each key is [seconds, transform]. Hold the end poses up to the loop boundary.
function Motion({ type, keys }: {
  type: "translate" | "rotate" | "scale";
  keys: [number, string | number][];
}) {
  const frames = [...keys];
  if (keys[0][0] > 0) frames.unshift([0, keys[0][1]]);
  if (keys.at(-1)![0] < duration) frames.push([duration, keys.at(-1)![1]]);
  return (
    <animateTransform
      attributeName="transform"
      type={type}
      dur={`${duration}s`}
      repeatCount="indefinite"
      keyTimes={frames.map(([t]) => t / duration).join(";")}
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

function Materials() {
  return (
    <defs>
      <linearGradient id="milo-ice" x2=".8" y2="1">
        <stop stopColor="white" /><stop offset="1" stopColor="#e0efff" />
      </linearGradient>
      <linearGradient id="milo-blue" x2=".8" y2=".6">
        <stop stopColor="#8fbaff" /><stop offset="1" stopColor="#466dd6" />
      </linearGradient>
      <linearGradient id="milo-side" x2="1" y2=".2">
        <stop stopColor="#aacbfa" /><stop offset="1" stopColor="#739dea" />
      </linearGradient>
      <linearGradient id="milo-front" x2=".5" y2="1">
        <stop stopColor="#d7e9ff" /><stop offset="1" stopColor="#a6caff" />
      </linearGradient>
      <linearGradient id="milo-glass" x2=".2" y2="1">
        <stop stopColor="#154692" /><stop offset=".7" stopColor="#437ed8" /><stop offset="1" stopColor="#8fc6ff" />
      </linearGradient>
      <linearGradient id="milo-pink" x2=".7" y2="1">
        <stop stopColor="#ff8195" /><stop offset=".55" stopColor="#fb406b" /><stop offset="1" stopColor="#c9184a" />
      </linearGradient>
      <linearGradient id="milo-gold">
        <stop stopColor="#f3922d" /><stop offset=".5" stopColor="#ffce55" /><stop offset="1" stopColor="#ffae31" />
      </linearGradient>
      <radialGradient id="milo-shadow">
        <stop stopColor="#7392e4" stopOpacity=".42" /><stop offset="1" stopColor="#7392e4" stopOpacity="0" />
      </radialGradient>
      <g id="milo-tick">
        <circle cy="3" r="17" fill="#168b94" />
        <circle r="17" fill="#20c7ac" />
        <path d="M-8 0l5.5 5.5L9-6" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <path id="milo-shine" d="M0-14Q1-1 12 0Q1 1 0 14Q-1 1-12 0Q-1-1 0-14" />
      <g id="milo-cherry"><Lamp /></g>
      <g id="milo-olive"><Lamp olive /></g>
    </defs>
  );
}

// The same lamp silhouette appears in the shop, on both shopping surfaces and in the receipt.
function Lamp({ olive = false }: { olive?: boolean }) {
  const paint = olive ? "#829541" : "#ed3159";
  const dark = olive ? "#455626" : "#ac103e";
  return (
    <>
      <ellipse cy="28" rx="19" ry="5" fill={dark} />
      <ellipse cy="25" rx="19" ry="5" fill={paint} />
      <path d="M0 24L7-17L-7-23" fill="none" stroke={dark} strokeWidth="5" strokeLinecap="round" />
      <circle cx="7" cy="-17" r="5" fill="#ffc04c" />
      <g transform="translate(-10 -20) rotate(35)">
        <rect x="-7" y="-13" width="14" height="12" rx="3" fill={dark} />
        <path d="M-18 15Q-12-7-6-7H6Q12-7 18 15Z" fill={paint} />
        <path d="M4-7Q10-7 18 15H9Z" fill={dark} />
        <ellipse cy="15" rx="18" ry="4.5" fill="#ffe39a" />
        <ellipse cy="15" rx="11" ry="3" fill="#fffbe8" />
      </g>
    </>
  );
}

function Shop() {
  return (
    <g transform="translate(52 120) scale(.91)">
      <ellipse cx="293" cy="178" rx="161" ry="64" fill="url(#milo-shadow)" />
      {/* Pavement and projecting step */}
      <path d="M160 166v12l109 63 170-98v-12Z" fill="url(#milo-side)" />
      <path d="M269 229v12l170-98v-12Z" fill="url(#milo-front)" />
      <path d="M160 166l109 63 170-98-109-63Z" fill="url(#milo-ice)" />
      <path d="M187 82v86l83 48v-86Z" fill="url(#milo-side)" />
      <path d="M270 130v86l135-78V52Z" fill="url(#milo-front)" />
      <path d="M187 84l83 48 135-78v13l-135 78-83-48Z" fill="#456fc0" opacity=".55" />
      <g transform="matrix(1 .577 0 1 227 147)">
        <path d="M-9-10v-4a9 9 0 0 1 18 0v4" stroke="#b8164a" strokeWidth="5" fill="none" />
        <path d="M-17-12h34l4 32h-42Z" fill="url(#milo-pink)" />
        <rect x="-13" y="-4" width="26" height="18" rx="6" fill="white" />
        <rect x="-8" y="1" width="16" height="8" rx="4" fill="#da2056" />
        <circle cx="-4" cy="5" r="1.7" fill="white" /><circle cx="4" cy="5" r="1.7" fill="white" />
      </g>
      <g transform="matrix(1 -.577 0 1 270 130)">
        <rect x="9" y="23" width="37" height="63" fill="#244f9b" />
        <rect x="13" y="26" width="29" height="60" fill="url(#milo-glass)" />
        <path d="M13 61l29-27v9L13 70Z" fill="#b0e5ff" opacity=".42" />
        <rect x="35" y="58" width="4" height="11" rx="2" fill="#ffdb73" />
        <rect x="53" y="24" width="74" height="53" fill="url(#milo-glass)" />
        <path d="M53 25v52h74" stroke="#eef6ff" strokeWidth="5" fill="none" />
        <path d="M57 24h12L54 49V31M91 24h18L73 74H57Z" fill="#c1eaff" opacity=".22" />
        <g transform="translate(76 57) scale(.49)">
          <Pop at={.93} until={duration - .2}><use href="#milo-cherry" /></Pop>
        </g>
        <use href="#milo-olive" transform="translate(109 57) scale(.49)" />
        <path d="M0 0h135v33H0Z" fill="#174486" opacity=".27" />
        <g>
          <Motion type="scale" keys={[[0, "1 .38"], [.85, "1 1.06"], [1.1, "1 1"], [duration - .35, "1 1"], [duration, "1 .38"]]} />
          {Array.from({ length: 9 }, (_, i) => (
            <g key={i} transform={`translate(${i * 15} 0)`}>
              <path d="M0 0H15L32 30H17Z" fill={i % 2 ? "url(#milo-ice)" : "url(#milo-pink)"} />
              <path d="M17 30h15v4a7.5 7.5 0 0 1-15 0Z" fill={i % 2 ? "#bcd7ff" : "#bd184a"} />
            </g>
          ))}
        </g>
      </g>
      {/* Beveled roof */}
      <path d="M180 77v11l90 52 142-82V47Z" fill="url(#milo-front)" />
      <path d="M180 77v11l90 52v-11Z" fill="url(#milo-side)" />
      <path d="M180 77l142-82 90 52-142 82Z" fill="url(#milo-ice)" />
      <path d="M197 77L322 5l73 42-125 72Z" fill="#cee5ff" />
      <path d="M197 77L322 5l73 42-7 4-66-38-118 68Z" fill="#a8ccf7" />
      {/* The laptop screen center (214, 56) in the shop's local coordinates. */}
      <g>
        <Motion type="translate" keys={[[.35, "178 -70"], [cues.live, "300 57"], [duration - .55, "300 57"], [duration, "178 -70"]]} />
        <Pop at={0} until={cues.live - .2}>
          <rect x="-25" y="-28" width="50" height="58" rx="9" fill="#82a8ec" />
          <rect x="-25" y="-31" width="50" height="58" rx="9" fill="white" stroke="#cbe3ff" strokeWidth="2" />
          <use href="#milo-cherry" transform="translate(3 -3) scale(.72)" />
        </Pop>
      </g>
      <g transform="translate(300 57)">
        <Pop at={cues.live} until={2.65}><g transform="scale(1.38)"><use href="#milo-tick" /></g></Pop>
      </g>
      <g transform="translate(239 38)" fill="#ffb632"><Pop at={.97} until={1.9}><use href="#milo-shine" /></Pop></g>
      <g transform="translate(357 17)" fill="#f74b79"><Pop at={1.3} until={2.1}><use href="#milo-shine" /></Pop></g>
      <g transform="translate(416 141)">
        <path d="M-9-14H9L6 1Q0 5-6 1Z" fill="url(#milo-blue)" />
        <ellipse cy="-14" rx="10" ry="4" fill="#3559aa" />
        <path d="M0-14Q-22-18-16-30Q-4-28 0-14M0-14Q-14-42 3-46Q14-38 0-14" fill="#18ba9e" />
        <path d="M0-14Q4-35 16-31Q21-23 0-14" fill="#0a9087" />
      </g>
    </g>
  );
}

function PurchaseBubble({ olive = false }: { olive?: boolean }) {
  const paid = olive ? cues.agentPaid : cues.humanPaid;
  const start = olive ? 5.25 : 2.55;
  const end = olive ? 9.4 : 5.25;
  return (
    <g transform={olive ? "translate(536 87)" : "translate(96 52)"}>
      <Pop at={start} until={end}>
        <path d="M-6 32l-14 24 38-24" fill="#aac9f8" />
        <rect x="-43" y="-37" width="86" height="80" rx="19" fill="#aac9f8" />
        <rect x="-43" y="-42" width="86" height="80" rx="19" fill="#eff6ff" stroke="#d7eaff" strokeWidth="2" />
        {olive && (
          <g>
            <Motion type="scale" keys={[[6.22, 1], [cues.match, 0], [9.65, 0], [10, 1]]} />
            {[-1, 0, 1].map(i => (
              <circle key={i} cx={i * 18} r="5" fill="#3265c8">
                <animate attributeName="cy" values="0;-10;0;0" dur=".75s" begin={`${(i + 1) * .12}s`} repeatCount="indefinite" />
              </circle>
            ))}
          </g>
        )}
        <Pop at={olive ? cues.match : start} until={end}>
          <use href={olive ? "#milo-olive" : "#milo-cherry"} transform="translate(4 -3) scale(.96)" />
        </Pop>
        <g transform="translate(37 29)">
          <Pop at={paid} until={end}><use href="#milo-tick" /></Pop>
        </g>
      </Pop>
    </g>
  );
}

function Shopper() {
  return (
    <g transform="translate(98 320)">
      <ellipse cy="-1" rx="85" ry="28" fill="url(#milo-shadow)" />
      <g>
        <Motion type="translate" keys={[[2.5, "0 0"], [3.1, "7 -4"], [4.9, "7 -4"], [5.55, "0 0"]]} />
        {/* Sneakers and trousers */}
        <path d="M5-26Q15-30 24-25L40-18Q47-10 37-7L6-8Z" fill="#1e4790" />
        <path d="M-25-6L-9-8 10 2Q19 10 6 13L-23 10Z" fill="#173770" />
        <path d="M-26-89L21-95 27-27Q20-18 4-22L-2-60-7-4Q-14 3-28-3L-30-68Z" fill="#3059a6" />
        <path d="M-2-60L12-74 6-58 15-21 4-22Z" fill="#173e85" />
        <path d="M-25-80L-29-4Q-24-1-18-2L-11-77Z" fill="#4778db" />
        {/* The far arm hangs at her side until she orders, then lifts a shopping bag.
            Her elbow stays open enough for the bag to hang clear of the arm. */}
        <g transform="translate(17 -122)">
          <g>
            <Motion type="rotate" keys={[[cues.humanPaid, 4], [4.5, -36], [4.95, -36], [5.5, -24], [duration - .4, -24], [duration, 4]]} />
            <g transform="translate(14 37)">
              <g>
                <Motion type="rotate" keys={[[cues.humanPaid, 116], [4.5, 72], [duration - .4, 72], [duration, 116]]} />
                <path d="M0 0L22-11" stroke="#ec925d" strokeWidth="12" strokeLinecap="round" />
                <g transform="translate(22 -11)">
                  <Pop at={cues.humanPaid} until={duration - .6}>
                    <g>
                      {/* Counters the arm so the bag stays upright, then swings. */}
                      <Motion type="rotate" keys={[[cues.humanPaid, -120], [4.5, -26], [4.72, -43], [4.95, -36], [5.5, -54], [5.8, -48]]} />
                      <path d="M-11 22Q-11-12 7 1Q13 6 11 19" fill="none" stroke="#9c2345" strokeWidth="4" />
                      <path d="M-21 14l13 6 3 46-21-10Z" fill="#a71947" />
                      <path d="M-8 20l30-10 6 43-33 13Z" fill="url(#milo-pink)" />
                      <path d="M-21 14L9 5l13 5-30 10Z" fill="#ff9ca3" />
                      <path d="M-1 23Q-3-7 11 3Q18 7 15 16" fill="none" stroke="#ce204c" strokeWidth="3" />
                      <path d="M2 36l5 5 12-16" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" />
                    </g>
                  </Pop>
                </g>
                <circle cx="21" cy="-11" r="8" fill="#ffba8a" />
              </g>
            </g>
            <path d="M0 0L14 37" stroke="#ec925d" strokeWidth="12" strokeLinecap="round" />
            <path d="M0 0L10 25" stroke="#e99120" strokeWidth="19" strokeLinecap="round" />
          </g>
        </g>
        {/* Golden jacket */}
        <path d="M-30-79Q-35-126-20-138Q-1-151 18-135Q31-125 24-85Q-2-66-30-79Z" fill="url(#milo-gold)" />
        <path d="M7-133L17-83" stroke="#fff2be" strokeWidth="3" />
        <path d="M-24-125Q-41-113-39-90L-23-72" fill="none" stroke="#f9ae77" strokeWidth="13" strokeLinecap="round" />
        <path d="M-21-126Q-39-115-38-96" stroke="#ffcd4b" strokeWidth="20" strokeLinecap="round" fill="none" />
        <circle cx="-23" cy="-72" r="8" fill="#ffb780" />
        <rect x="-8" y="-154" width="18" height="23" rx="8" fill="#e78a5e" />
        <g transform="translate(0 -158)">
          <g>
            <Motion type="rotate" keys={[[2.45, 0], [2.99, -12], [4, -12], [4.24, 7], [4.6, 0]]} />
            <circle cx="-7" cy="-8" r="30" fill="#163566" />
            <circle cx="-28" cy="-30" r="16" fill="#214687" />
            <path d="M-16-14Q-10-39 19-27Q27-23 25-10L30-4 25 0Q24 22 6 20L-14 11Z" fill="#ffb984" />
            <path d="M-27-9Q-31-36 2-39Q26-42 26-22Q21-17 9-25Q3-12-10-10L-10 5Q-24 3-27-9" fill="#1b3d7f" />
            <circle cx="-12" cy="0" r="7" fill="#ffa275" />
            <circle cx="-12" cy="5" r="3" fill="white" />
            <ellipse cx="16" cy="-7" rx="2.9" ry="4.2" fill="#142d59" />
            <path d="M12 5Q16 11 22 5" fill="none" stroke="#b0464a" strokeWidth="2.5" strokeLinecap="round" />
          </g>
        </g>
      </g>
    </g>
  );
}

function Assistant() {
  return (
    <g transform="translate(537 312) scale(1.13)">
      <ellipse cy="8" rx="86" ry="28" fill="url(#milo-shadow)" />
      <path d="M-54-4v10a54 20 0 0 0 108 0V-4" fill="url(#milo-side)" />
      <ellipse cy="-4" rx="54" ry="20" fill="#e8f4ff" />
      <ellipse cy="-4" rx="43" ry="15" fill="#83b7fb" />
      <ellipse cy="-4" rx="30" ry="11" fill="#3673d2">
        <animate attributeName="rx" values="30;21;30" dur="2s" repeatCount="indefinite" />
      </ellipse>
      <g>
        <animateTransform attributeName="transform" type="translate" values="0 0;0 -9;0 0" dur="2s" repeatCount="indefinite" />
        <ellipse cx="-38" cy="-38" rx="10" ry="18" transform="rotate(28 -38 -38)" fill="url(#milo-front)" />
        <path d="M-29-54Q-27-11 0-11T31-54Z" fill="url(#milo-front)" />
        <path d="M-29-54Q-27-14-8-14T16-54Z" fill="url(#milo-ice)" />
        <circle cx="-10" cy="-34" r="5" fill="#fe4673" />
        <g transform="translate(37 -54)">
          <g>
            <Motion type="rotate" keys={[[5, -15], [5.4, -117], [5.65, -86], [5.95, -117], [6.5, -15]]} />
            <ellipse cy="15" rx="10" ry="18" fill="url(#milo-side)" />
            <ellipse cx="-3" cy="13" rx="9" ry="16" fill="url(#milo-ice)" />
          </g>
        </g>
        <g transform="translate(0 -81)">
          <g>
            <Motion type="rotate" keys={[[5.25, 0], [5.67, -9], [6.55, 0], [7.7, 0], [7.91, -7], [8.2, 0]]} />
            <path d="M-3-29V-49" stroke="#5a87d3" strokeWidth="5" />
            <circle cx="-3" cy="-50" r="7" fill="url(#milo-pink)" />
            <rect x="-51" y="-11" width="15" height="28" rx="7" fill="#4678d0" />
            <rect x="-46" y="-33" width="95" height="68" rx="27" fill="url(#milo-front)" />
            <rect x="-46" y="-33" width="84" height="64" rx="25" fill="url(#milo-ice)" />
            <rect x="-43" y="-21" width="72" height="46" rx="18" fill="#092d70" />
            <path d="M-41 3q0-22 18-22H9q11 0 15 9Q-8-14-41 3" fill="#255ba8" />
            <ellipse cx="44" cy="2" rx="10" ry="16" fill="#457adc" />
            <ellipse cx="48" cy="1" rx="8" ry="14" fill="#9ec5ff" />
            <g>
              <Motion type="translate" keys={[[5, "-4 0"], [5.5, "4 -5"], [7.95, "4 -5"], [8.5, "-4 0"]]} />
              <g fill="#61f5ff">
                <Motion type="scale" keys={[[1, "1 1"], [1.09, "1 .08"], [1.21, "1 1"], [6, "1 1"], [6.1, "1 .08"], [6.22, "1 1"], [10, "1 1"], [10.1, "1 .08"], [10.2, "1 1"]]} />
                <rect x="-26" y="-8" width="9" height="17" rx="4.5" />
                <rect x="0" y="-8" width="9" height="17" rx="4.5" />
              </g>
            </g>
          </g>
        </g>
      </g>
      <g transform="translate(-58 -118)" fill="#ffc041">
        <animateTransform attributeName="transform" type="scale" additive="sum" values=".55;1;.55" dur="1.5s" repeatCount="indefinite" />
        <use href="#milo-shine" />
        <use href="#milo-shine" transform="translate(16 -17) scale(.55)" fill="#5485de" />
      </g>
    </g>
  );
}

function MerchantLaptop() {
  return (
    <g transform="translate(-9 -162) scale(.8)">
      <ellipse cx="309" cy="345" rx="139" ry="57" fill="url(#milo-shadow)" />
      {/* Keyboard, trackpad and hinge */}
      <path d="M201 352v8l70 41q5 3 12 0l139-80v-9Z" fill="url(#milo-side)" />
      <path d="M277 396v7l145-82v-9Z" fill="#5985ce" />
      <g transform="matrix(1 -.577 1 .577 201 352)">
        <rect width="149" height="72" rx="5" fill="url(#milo-ice)" />
        <rect x="9" y="6" width="132" height="39" rx="3" fill="#739deb" />
        <path d="M20 6v39m11 0V6m11 0v39m11 0V6m11 0v39m11 0V6m11 0v39m11 0V6m11 0v39m11 0V6m11 0v39M9 16h132M9 26h132M9 36h132" stroke="#d9eaff" strokeWidth="2" />
        <rect x="53" y="49" width="49" height="18" rx="3" fill="#b2d2fb" />
      </g>
      <g transform="matrix(1 -.577 0 1 207 270)">
        <rect x="-7" y="-7" width="143" height="88" rx="6" fill="#8eb4ef" />
        <path d="M-6-5l6 6 143 7-8-14Q133-9 125-9H1Z" fill="#bad7ff" />
        <rect width="143" height="88" rx="6" fill="#325dae" />
        <rect x="5" y="5" width="133" height="77" rx="3" fill="white" />
        <path d="M5 9q0-4 4-4h125q4 0 4 4v12H5Z" fill="#e0efff" />
        <circle cx="15" cy="13" r="3" fill="#f55079" />
        <circle cx="25" cy="13" r="3" fill="#ffbd40" />
        <circle cx="35" cy="13" r="3" fill="#38c6af" />
        {[cues.firstOrder, cues.secondOrder].map((at, i) => (
          <g transform={`translate(0 ${37 + i * 29})`} key={at}>
            <rect x="13" y="-9" width="19" height="19" rx="4" fill="#e2efff" />
            <rect x="39" y="-6" width="49" height="6" rx="3" fill="#9abef6" />
            <rect x="39" y="4" width="29" height="4" rx="2" fill="#d4e5fc" />
            <circle cx="119" r="8" fill="#dceafa" />
            <g transform="translate(73 0)">
              <Pop at={at} until={duration - .38 + i * .13}>
                <rect x="-60" y="-9" width="19" height="19" rx="4" fill={i ? "#869841" : "#ef3464"} />
                <rect x="-34" y="-6" width="49" height="6" rx="3" fill="#3c6cc4" />
                <use href="#milo-tick" transform="translate(46 0) scale(.65)" />
              </Pop>
            </g>
          </g>
        ))}
      </g>
      <g transform="translate(393 281)">
        <Pop at={cues.firstOrder} until={duration - .3}>
          <ellipse cy="1" rx="37" ry="13" fill="url(#milo-shadow)" />
        </Pop>
        {[0, 1, 2, 3].map(i => (
          <g key={i} transform={`translate(0 ${-i * 9})`}>
            <Pop at={(i < 2 ? cues.firstOrder : cues.secondOrder) + (i % 2) * .2} until={duration - .3 - i * .06}>
              <path d="M-22-9V0a22 10 0 0 0 44 0v-9Z" fill="url(#milo-gold)" />
              <ellipse cy="-9" rx="22" ry="10" fill="#ffdc75" />
              <ellipse cy="-9" rx="15" ry="6" fill="#ffbd3d" />
            </Pop>
          </g>
        ))}
        <g transform="translate(28 -60)" fill="#ffb120"><Pop at={10.3} until={duration - .55}><use href="#milo-shine" /></Pop></g>
      </g>
    </g>
  );
}

function Routes() {
  return (
    <>
      {["M98 313l56 30q14 8 28 0l138-80", "M537 310l-64 33q-14 8-28 0l-125-73"].map((path, i) => {
        const paid = i ? cues.agentPaid : cues.humanPaid;
        const arrives = i ? cues.secondOrder : cues.firstOrder;
        return (
          <g key={path}>
            <g fill="none" strokeLinecap="round">
              <path d={path} stroke="#ffe2a0" strokeWidth="8" />
              <path d={path} stroke="#ffb538" strokeWidth="5" strokeDasharray="10 12">
                <animate attributeName="stroke-dashoffset" values="0;-44" dur="1s" repeatCount="indefinite" />
              </path>
            </g>
            <g>
              <animateMotion path={path} dur={`${duration}s`} repeatCount="indefinite"
                keyPoints="0;0;1;1" keyTimes={`0;${paid / duration};${arrives / duration};1`} calcMode="linear" />
              <Pop at={paid} until={arrives - .2}>
                <circle cy="2" r="15" fill="#efa635" />
                <circle r="15" fill="#ffdb64" />
                <text y="7" fontSize="20" fontWeight="bold" textAnchor="middle" fill="#aa5911">$</text>
              </Pop>
            </g>
          </g>
        );
      })}
    </>
  );
}

export const StoreAnimation = memo(function StoreAnimation({ ref }: { ref: Ref<SVGSVGElement> }) {
  return (
    <svg ref={ref} viewBox="0 -32 640 442" className="block w-full" aria-hidden="true">
      <Materials />
      <Routes />
      <MerchantLaptop />
      <Shop />
      <Shopper />
      <Assistant />
      <PurchaseBubble />
      <PurchaseBubble olive />
    </svg>
  );
});
