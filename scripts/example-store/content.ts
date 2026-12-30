/**
 * What Milo Studio, Markii's example store, sells and says.
 *
 * Every page is ordinary builder blocks, so the store can be opened and edited
 * in the dashboard like any other. `{{img:name}}` stands for a picture's address
 * and `{{variant:slug:Finish}}` for a finish's id; `build.ts` fills both in.
 */
import type { NodeInput } from "../../packages/renderer/src/tree";

export const FINISHES = ["Cherry", "Olive", "Ink"] as const;

type Lamp = {
  slug: string;
  name: string;
  sku: string;
  /** Cherry, Olive, Ink. One price when it comes in one finish. */
  prices: [number, number, number] | [number];
  weightGrams: number;
  images: string[];
  category: "Lamps" | "Parts";
  description: string;
  related: string[];
};

const finishes = (shot: string) => ["cherry", "olive", "ink"].map((f) => `${shot}-${f}`);

export const PRODUCTS: Lamp[] = [
  {
    slug: "milo",
    name: "Milo table lamp",
    sku: "MILO-T",
    prices: [8900, 8900, 9500],
    weightGrams: 1900,
    images: [...finishes("table"), "table-night"],
    category: "Lamps",
    description:
      "The desk lamp the rest of the family is built from. The shade turns on a solid brass joint and stays where you leave it, and the base is heavy enough that you can move it with one hand.",
    related: ["milo-floor", "milo-wall", "warm-bulb", "dimmer"],
  },
  {
    slug: "milo-floor",
    name: "Milo floor lamp",
    sku: "MILO-F",
    prices: [24000, 24000, 24000],
    weightGrams: 6800,
    images: [...finishes("floor"), "room-reading"],
    category: "Lamps",
    description:
      "The same shade and joint on a tall steel stem, for the chair you actually read in. Stand it behind your shoulder and tip the shade down.",
    related: ["milo", "milo-wall", "warm-bulb", "dimmer"],
  },
  {
    slug: "milo-wall",
    name: "Milo wall lamp",
    sku: "MILO-W",
    prices: [12000, 12000, 12000],
    weightGrams: 1100,
    images: [...finishes("wall"), "wall-night", "room-bedside"],
    category: "Lamps",
    description:
      "A short arm, a pull cord and nothing on the nightstand. The arm folds flat to the wall and swings out over the bed when you want it.",
    related: ["milo", "milo-pendant", "warm-bulb", "milo-go"],
  },
  {
    slug: "milo-pendant",
    name: "Milo pendant",
    sku: "MILO-P",
    prices: [14000, 14000, 14000],
    weightGrams: 1300,
    images: [...finishes("pendant"), "room-dining"],
    category: "Lamps",
    description:
      "The shade on its own, hung from a fabric cord. Low over a table it keeps the light on the food and out of your eyes. Hang two if the table seats six.",
    related: ["milo", "milo-floor", "warm-bulb", "dimmer"],
  },
  {
    slug: "milo-go",
    name: "Milo Go",
    sku: "MILO-G",
    prices: [11000, 11000, 11000],
    weightGrams: 780,
    images: [...finishes("go"), "go-night"],
    category: "Lamps",
    description:
      "A small dome on a brass stem, with a battery in the base. Take it out to the garden table, or keep it on the shelf that has never been near a socket. Ten hours on a charge at half brightness.",
    related: ["milo", "milo-wall", "milo-floor", "milo-pendant"],
  },
  {
    slug: "warm-bulb",
    name: "Warm bulb",
    sku: "MILO-BULB",
    prices: [1800],
    weightGrams: 60,
    images: ["bulb"],
    category: "Parts",
    description: "The bulb we put in every Milo. 2700 K, 800 lumens, 8 watts, E26 base. It dims to a glow without flickering or buzzing.",
    related: ["dimmer", "milo", "milo-floor", "milo-pendant"],
  },
  {
    slug: "dimmer",
    name: "Cord dimmer",
    sku: "MILO-DIM",
    prices: [2400],
    weightGrams: 120,
    images: ["dimmer"],
    category: "Parts",
    description: "A brass dial that sits in the cord, where your hand already is. Plug the lamp into it and turn. Works with any Milo that has a plug.",
    related: ["warm-bulb", "milo", "milo-floor", "milo-wall"],
  },
];

export const COLLECTIONS = [
  {
    handle: "lamps",
    title: "Lamps",
    description: "Four lamps built around one shade, and a small one you can carry. Each comes in cherry, olive and ink.",
    products: ["milo", "milo-floor", "milo-wall", "milo-pendant", "milo-go"],
  },
  {
    handle: "parts",
    title: "Bulbs and dimmers",
    description: "The two things worth having in a drawer.",
    products: ["warm-bulb", "dimmer"],
  },
];

export const POSTS = [
  {
    handle: "which-bulb",
    title: "Which bulb to put in it",
    excerpt: "Two numbers on the box decide whether a room feels like a kitchen or a waiting room.",
    cover: "bulb",
    coverAlt: "A glowing warm filament bulb",
    body: `Most people choose a bulb by its watts. Watts tell you what it costs to run. Two other numbers tell you what it will look like.

## Kelvin is the color

Lower is warmer. Candlelight is around 1900 K, an old incandescent bulb is about 2700 K, and office lighting is often 4000 K and up. In the evening, 2700 K is the one you want. If a bulb says "soft white" it is usually 2700 K, but check the number.

## Lumens are the brightness

For a desk or a reading chair, look for about 800 lumens. That is what a 60 watt incandescent used to give, and an LED does it with 8 or 9 watts. Beside a bed, 450 is plenty.

## Get one that dims

A dimmable LED costs a little more and is worth it. A lamp you can turn down is a lamp you keep on after dinner.`,
  },
  {
    handle: "where-to-point-it",
    title: "Where to point a reading lamp",
    excerpt: "Behind the shoulder, below the eye, and never straight at the page.",
    cover: "room-reading",
    coverAlt: "A leather lounge chair with a cherry red floor lamp lighting it from behind",
    body: `A bright lamp in the wrong place is harder to read by than a dim one in the right place. It comes down to three things.

## Put it behind your shoulder

Light should come from behind you and to one side. If you write with your right hand, put the lamp on your left, so your hand never shades the line you are on.

## Keep the bulb out of sight

Sit down, then look at the shade. If you can see the bulb, tip the shade until you can't. Your eyes adjust to the brightest thing in view, and you want that to be the page.

## Leave another light on

One bright pool in a black room is tiring, because your eyes readjust each time you look up. Point a second lamp at a wall and turn it low.`,
  },
  {
    handle: "one-red-wall",
    title: "The case for one red wall",
    excerpt: "Dark colors do not make a room smaller. Lighting it from the ceiling does.",
    cover: "room-dining",
    coverAlt: "Two enamel pendants hung over a round oak table in front of a deep red wall",
    body: `We painted the dining corner red on a Friday and expected to repaint it by Monday. It is still red.

## Strong color wants low light

A deep wall under a bright ceiling light looks flat and heavy. Light it from a pendant hung low and the color falls away toward the corners, so the wall seems to move back.

## Hang the lamp lower than you think

About 30 inches from the tabletop to the bottom of the shade. You should be able to see the person across from you and not the bulb.

## Start with the corner you use at night

If a room is mostly for evenings, choose its color in the evening. Paint a big card, prop it up after dark, and turn on the lamp you will really use.`,
  },
];

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

type Extra = Pick<NodeInput, "styles" | "bindings" | "visibleWhen" | "intent">;

const block = (type: string, cls: string | null, props: Record<string, unknown>, children?: NodeInput[], extra: Extra = {}): NodeInput => ({
  type,
  props,
  ...(cls ? { customClass: cls } : {}),
  ...(children ? { children } : {}),
  ...extra,
});

/** Edge to edge, with its spacing in the stylesheet. */
const bleed: Extra = { styles: { base: { paddingY: "0", paddingX: "0", width: "full" } } };

/** A label names the section to a screen reader when its heading is not directly inside it. */
const section = (cls: string, intent: string, children: NodeInput[], label?: string): NodeInput =>
  block("section", cls, label ? { label } : {}, children, { ...bleed, intent });
const heading = (text: string, level: number, cls: string | null = null) => block("heading", cls, { text, level });
const text = (markdown: string, cls: string | null = null, extra: Extra = {}) => block("text", cls, { markdown }, undefined, extra);
const image = (name: string, alt: string, cls: string | null = null, props: Record<string, unknown> = {}) =>
  block("image", cls, { src: `{{img:${name}}}`, ...(alt ? { alt } : { decorative: true }), ...props });
const button = (label: string, href: string, variant: "primary" | "secondary" | "link" = "primary", cls: string | null = null) =>
  block("button", cls, { label, href, variant });
const group = (cls: string, children: NodeInput[]) => block("grid", cls, {}, children);
const row = (cls: string, children: NodeInput[], props: Record<string, unknown> = { justify: "start" }) => block("row", cls, props, children);
const columns = (cls: string, cols: { cls?: string; children: NodeInput[] }[]) =>
  block("columns", cls, {}, cols.map((c) => block("column", c.cls ?? null, {}, c.children)));

const tone = (finish: (typeof FINISHES)[number], price: string) => ({
  cls: "m-tone",
  children: [
    image(`tone-${finish.toLowerCase()}`, `The Milo table lamp in ${finish.toLowerCase()} enamel, against a wall of the same color`),
    heading(finish, 3),
    text(price),
    button(`Milo in ${finish.toLowerCase()}`, `/p/milo?variant={{variant:milo:${finish}}}`, "link"),
  ],
});

/** A room, its lamp and the way to it. The scenes stack as the page scrolls. */
const scene = (room: string, alt: string, title: string, line: string, link: string, href: string) => ({
  cls: `m-scene m-${room}`,
  children: [image(`room-${room}`, alt), group("m-about", [heading(title, 3), text(line), button(link, href, "link")])],
});

export const HOME: NodeInput[] = [
  section("m-stage", "hero", [
    group("m-pin", [
      // First in the page, so it is the picture browsers fetch first.
      image("hero-sun", "A cherry red Milo lamp on an oak desk, switched off, with window light on the wall behind it", "m-sun"),
      image("hero-dusk", "", "m-dusk"),
      image("hero-night", "", "m-night"),
      group("m-words", [
        heading("The sun has days covered.", 1),
        text("Milo does the rest.", "m-rest"),
        row("m-go", [button("Shop the lamps", "/collections/lamps"), button("Meet Milo", "/p/milo", "link")]),
      ]),
    ]),
  ], "Milo Studio"),
  section("m-say", "introduction", [
    text("Milo is a steel shade, a brass joint and a heavy base. Point it at the page, the pan or the wall, and it stays there."),
  ], "About Milo"),
  section("m-tones", "colors", [
    heading("Three colors. No beige.", 2),
    columns("m-fan", [tone("Cherry", "$89"), tone("Olive", "$89"), tone("Ink", "$95")]),
  ]),
  section("m-parts", "how it is made", [
    group("m-bench", [
      group("m-lamp", ["cord", "base", "arm", "joint", "bulb", "shade"].map((p) =>
        image(`part-${p}`, p === "shade" ? "A cherry red Milo table lamp drawn apart into its shade, bulb, joint, arm, base and cord" : "", `m-${p}`),
      )),
      group("m-notes", [
        heading("Six parts, and you can replace any of them.", 2),
        text("One hex key takes a Milo apart. If something wears out in year nine, order that piece and keep the lamp."),
        text(
          [
            "- **Shade** Spun steel, enameled inside and out",
            "- **Bulb** Any standard E26",
            "- **Joint** Solid brass, tightened by hand",
            "- **Arm** Steel tube, with the cord inside",
            "- **Base** Four pounds of it",
            "- **Cord** Six and a half feet, in cotton",
          ].join("\n"),
          "m-spec",
        ),
        button("Care and repair", "/pages/care", "link"),
      ]),
    ]),
  ], "How a Milo is put together"),
  section("m-family", "products", [
    row("m-bar", [heading("The whole family", 2), button("See all lamps", "/collections/lamps", "link")], { justify: "between" }),
    block("productGrid", "m-shelf", { source: "collection", collectionHandle: "lamps", limit: 5, showPrice: true }),
  ], "Lamps"),
  section("m-rooms", "rooms", [
    heading("Where they end up", 2),
    columns("m-scenes", [
      scene("reading", "A leather lounge chair at night, lit by a cherry red floor lamp", "The good chair", "The shade tips over your shoulder, so the light lands on the page.", "Floor lamp in cherry, $240", "/p/milo-floor"),
      scene("dining", "Two pendants in ink and olive over a round oak table and a red wall", "Dinner", "Hang them low. Everyone looks better, and so does the food.", "Pendants in ink and olive, $140 each", "/p/milo-pendant"),
      scene("bedside", "An olive wall lamp over a wooden shelf with books and a white vase", "One more chapter", "Pull the cord when you mean it this time.", "Wall lamp in olive, $120", "/p/milo-wall"),
    ]),
  ]),
  section("m-journal", "journal", [
    row("m-bar", [heading("Notes on light", 2), button("Read the journal", "/blog", "link")], { justify: "between" }),
    block("blogPosts", null, { limit: 3, layout: "grid", showExcerpts: true, showImages: true }),
  ], "Journal"),
  section("m-ask", "questions", [
    columns("m-askgrid", [
      { children: [image("care-joint", "The brass joint between the shade and the arm of a cherry red Milo lamp, close up")] },
      {
        children: [
          heading("Before you ask", 2),
          block("faq", null, {
            items: [
              { question: "Can I buy one?", answer: "Not this one. Milo Studio is an example store that shows what Markii can build. Everything works up to payment, and nobody can be charged. [See how it was made](/pages/how-it-was-made)." },
              { question: "Which bulb does it take?", answer: "Any standard E26 bulb up to 60 watts. We like a dimmable LED at 2700 K and about 800 lumens. [More on bulbs](/blog/which-bulb)." },
              { question: "Will the joint loosen?", answer: "A little, after a few years of being moved. A quarter turn with the key that comes in the box tightens it again." },
              { question: "How do I clean the enamel?", answer: "A damp cloth, with the lamp switched off and cool. A drop of dish soap if it lives near the stove." },
              { question: "How long does delivery take?", answer: "Three to five days, in the United States. It costs $12, or nothing on orders over $150." },
            ],
          }),
        ],
      },
    ]),
  ], "Questions"),
];

const CARE = { title: "Looking after it", body: "Wipe it with a damp cloth when it is cool. If the joint loosens, tighten it a quarter turn. [Care and repair](/pages/care) covers the rest." };
const REAL = { title: "Is this real?", body: "No. Milo Studio is an example store, so you can fill the cart but not pay. [See how it was made](/pages/how-it-was-made)." };
/** One template draws every product, so what is only true of lamps shows from $50 up: the bulb and dimmer cost less. */
const details = (items: { title: string; body: string }[], visibleWhen: Extra["visibleWhen"]) => block("accordion", null, { items }, undefined, { visibleWhen });

export const PRODUCT: NodeInput[] = [
  section("m-buy", "product", [
    columns("m-buygrid", [
      { cls: "m-pics", children: [block("productGallery", null, { layout: "grid" })] },
      {
        cls: "m-panel",
        children: [
          block("heading", null, { text: "Product name", level: 1 }, undefined, { bindings: { text: "product.title" } }),
          text("The product's description.", "m-desc", { bindings: { markdown: "product.description" }, visibleWhen: { path: "product.description", op: "exists" } }),
          block("productBuy", null, { showAgentCheckout: false }),
          details(
            [{ title: "What it is made of", body: "Spun steel with a baked enamel finish, solid brass fittings, and a cotton cord on every lamp that plugs in. One hex key, in the box, fits every screw." }, CARE, REAL],
            { path: "product.priceMinor", op: "gte", value: 50_00 },
          ),
          details([REAL], { path: "product.priceMinor", op: "lt", value: 50_00 }),
        ],
      },
    ]),
  ], "Product"),
  block("section", "m-family m-also", {}, [
    heading("Goes with", 2),
    block("repeater", "m-four", { source: "product.related", limit: 4, minItemWidth: "sm" }, [
      block("image", null, { aspect: "auto" }, undefined, { bindings: { src: "item.image", alt: "item.title", href: "item.url" } }),
      block("heading", null, { text: "Product name", level: 3 }, undefined, { bindings: { text: "item.title" } }),
      text("Price", null, { bindings: { markdown: "item.price" } }),
    ]),
  ], { ...bleed, intent: "related products", visibleWhen: { path: "product.relatedCount", op: "gt", value: 0 } }),
];

export const COLLECTION: NodeInput[] = [
  section("m-head", "collection intro", [
    block("heading", null, { text: "Collection title", level: 1 }, undefined, { bindings: { text: "collection.title" } }),
    text("The collection's description.", null, { bindings: { markdown: "collection.description" }, visibleWhen: { path: "collection.description", op: "exists" } }),
  ]),
  section("m-family m-flush", "collection products", [block("productGrid", "m-shelf", { source: "current", limit: 48, showPrice: true })], "Products"),
];

export const ANNOUNCEMENT: NodeInput[] = [
  block("section", "m-note", {}, [
    text("This is an example store, designed with AI and built on Markii. [See how it was made](/pages/how-it-was-made)"),
  ], { styles: { base: { background: "fg", paddingY: "sm", paddingX: "md", width: "full", align: "center", fontSize: "sm" } }, intent: "announcement" }),
];

/**
 * The header and footer style themselves with block settings only: the cart and
 * account pages leave the stylesheet out, and must look like the rest of the store.
 */
const gutter = { base: { paddingX: "lg" }, lg: { paddingX: "2xl" } } as const;

export const HEADER: NodeInput[] = [
  block("row", null, { justify: "between", wrap: false }, [
    block("row", null, { justify: "start" }, [
      block("storeBrand", null, { showName: true }, undefined, { styles: { base: { fontSize: "xl" } } }),
      block("navMenu", null, {
        label: "Main",
        items: [
          { label: "Lamps", href: "/collections/lamps" },
          { label: "Bulbs", href: "/collections/parts" },
          { label: "The studio", href: "/pages/studio" },
          { label: "Journal", href: "/blog" },
        ],
      }, undefined, { styles: { base: { color: "fg", fontSize: "sm", gap: "md" }, md: { fontSize: "md", gap: "lg" } } }),
    ], { styles: { base: { gap: "sm" }, md: { gap: "xl" } } }),
    block("storeLinks", null, { search: false, account: true, cart: true, languages: false }),
  ], { styles: { base: { ...gutter.base, width: "full", gap: "md" }, lg: gutter.lg } }),
];

const footNav = (label: string, items: { label: string; href: string }[]) =>
  block("navMenu", null, { label, direction: "column", items }, undefined, { styles: { base: { color: "bg", fontSize: "md", gap: "sm" } } });

export const FOOTER: NodeInput[] = [
  block("section", null, {}, [
    // The picture fades into the footer's own color.
    image("letters", "The word Milo in red enamel letters, lit by a Milo table lamp"),
    block("columns", null, { stackBelow: "md" }, [
      block("column", null, {}, [
        text("Milo Studio is an example store, designed with AI and built on Markii. Nothing here is for sale.\n\n[Build your own store](https://markii.shop)"),
      ]),
      block("column", null, {}, [
        block("row", null, { justify: "start" }, [
          footNav("Shop", [
            { label: "Lamps", href: "/collections/lamps" },
            { label: "Bulbs and dimmers", href: "/collections/parts" },
            { label: "Search", href: "/search" },
            { label: "Cart", href: "/cart" },
          ]),
          footNav("Studio", [
            { label: "The studio", href: "/pages/studio" },
            { label: "Care and repair", href: "/pages/care" },
            { label: "Journal", href: "/blog" },
            { label: "How it was made", href: "/pages/how-it-was-made" },
          ]),
        ], { styles: { base: { gap: "xl" }, lg: { gap: "3xl" } } }),
      ]),
    ], { styles: { base: { ...gutter.base, paddingY: "xl", gap: "xl" }, lg: gutter.lg } }),
  ], { styles: { base: { background: "fg", paddingY: "0", paddingX: "0", width: "full" } }, intent: "footer" }),
];

/** One repair: the part, what is wrong, what to do. Nothing to open. */
const repair = (part: string, title: string, body: string) =>
  columns("m-fix", [
    { children: [image(`fix-${part}`, "")] },
    { children: [heading(title, 2)] },
    { children: [text(body)] },
  ]);

export const PAGES: { handle: string; title: string; description: string; image: string; tree: NodeInput[] }[] = [
  {
    handle: "studio",
    title: "The studio",
    description: "Milo Studio makes enameled steel lamps in three colors.",
    image: "room-dining",
    tree: [
      section("m-head", "introduction", [
        heading("We make one lamp.", 1),
        text("It took eleven tries to get the joint right, and after that there did not seem much reason to design another."),
      ]),
      section("m-wide", "photo", [image("room-dining", "Two enamel pendants over a round oak table, in front of a red wall")], "In use"),
      section("m-prose", "story", [
        columns("m-two", [
          { children: [heading("Start with the joint", 2)] },
          { children: [text("A lamp you cannot aim is only half a lamp. Springs sag and plastic cracks, so ours is a brass ball held between two brass cups. You set how stiff it is. It has no other moving parts.")] },
        ]),
        columns("m-two", [
          { children: [heading("Then put it everywhere", 2)] },
          { children: [text("The same shade sits on the table, floor, wall and pendant lamps. Put it on a tall stem and it stands by a chair. Hang it from a cord and it lights dinner. One shade for four lamps means the parts are always in stock.\n\nMilo Go is the odd one out. It had to run on a battery, so it got a shade of its own.")] },
        ]),
        columns("m-two", [
          { children: [heading("Pick colors that mean it", 2)] },
          { children: [text("Cherry, olive and ink. A lamp is off for most of the day, so it had better be good to look at.\n\n[Shop the lamps](/collections/lamps)")] },
        ]),
      ], "About the studio"),
    ],
  },
  {
    handle: "care",
    title: "Care and repair",
    description: "How to clean a Milo lamp, tighten its joint, change its bulb and replace a part.",
    image: "care-joint",
    tree: [
      section("m-carehead", "introduction", [
        columns("m-split", [
          { children: [heading("Care and repair", 1), text("Everything on a Milo comes off with the hex key in the box. Unplug it first and let it cool.")] },
          { children: [image("care-joint", "The brass joint between the shade and the arm of a cherry red Milo lamp, close up")] },
        ]),
      ], "Care and repair"),
      section("m-fixes", "instructions", [
        repair("joint", "The shade droops", "Hold the shade where you want it and turn the brass screw on the side of the joint a quarter turn clockwise. If it still moves, give it another."),
        repair("bulb", "Changing the bulb", "Let it cool for ten minutes. Unscrew the old bulb counterclockwise and fit any E26 bulb up to 60 watts. A dimmable LED at 2700 K is the one we use."),
        repair("shade", "Cleaning", "A damp cloth for the enamel, a dry one for the brass. The brass will darken over the years. Metal polish brings back the shine if you would rather it didn't."),
        repair("base", "Chips in the enamel", "Bare steel can rust, so cover a chip soon. A dab of matching enamel paint on the end of a toothpick is enough."),
        repair("arm", "Replacing a part", "Shade, bulb, joint, arm, base and cord each come off without touching the others. If you are not sure which one you need, send us a photo."),
      ], "Instructions"),
      section("m-family m-flush", "products", [
        row("m-bar", [heading("Bulbs and dimmers", 2)], { justify: "between" }),
        block("productGrid", "m-shelf", { source: "collection", collectionHandle: "parts", limit: 4, showPrice: true }),
      ], "Bulbs and dimmers"),
    ],
  },
  {
    handle: "how-it-was-made",
    title: "How it was made",
    description: "Milo Studio is an example store. Its lamps, rooms, words and pages were made with AI and built on Markii.",
    image: "hero-night",
    tree: [
      section("m-head", "introduction", [
        heading("None of these lamps exist.", 1),
        text("Milo Studio is an example store. AI modeled the lamps in 3D, lit the rooms, wrote the words and laid out the pages. The store underneath is a real Markii store."),
      ]),
      section("m-wide", "photo", [image("hero-night", "A cherry red Milo lamp lighting an oak desk at night")], "The lamp"),
      section("m-prose", "explanation", [
        columns("m-two", [
          { children: [heading("The pictures", 2)] },
          { children: [text("There was no photo shoot. AI wrote the lamp as a 3D model, then placed it in rooms, moved the camera and set the lights. That is why the lamp in the opening scene does not move when the sun goes down.\n\nThe pictures were made outside Markii and uploaded, the way you would add your own photos.")] },
        ]),
        columns("m-two", [
          { children: [heading("The pages", 2)] },
          { children: [text("Every page is built from the blocks in Markii's editor, so you could open this store and change any headline or picture yourself. Custom CSS runs the sunset and takes the lamp apart. Neither needs any JavaScript.\n\nIn your own store, Markii's brand agent can write and arrange your pages while you watch.")] },
        ]),
        columns("m-two", [
          { children: [heading("The shop", 2)] },
          { children: [text("The finishes, prices, search and cart all work. No payment account is connected, so checkout stops there and nobody can be charged. You can walk through creating an account too, with details already filled in. No real account is made.")] },
        ]),
        columns("m-two", [
          { children: [heading("What an AI assistant sees", 2)] },
          { children: [text("People get the sunset. AI assistants get the same store as plain text they can read and shop from. Markii makes both for you.\n\n[Read it as an assistant does](/llms.txt)")] },
        ]),
        row("m-go", [button("Build your store", "https://markii.shop/sign-up"), button("Back to Milo Studio", "/", "link")]),
      ], "How this store was made"),
    ],
  },
];
