/** Text files, in whichever encoding they were saved, and rich text (what TextEdit on a Mac saves). */

export function plainText(bytes: Uint8Array): string {
  const starts = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  if (starts(0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes);
  if (starts(0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // What Excel on Windows still saves a CSV as.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Groups holding settings, pictures or repeated page furniture rather than the text. */
const NOT_TEXT = new Set(
  ("fonttbl colortbl stylesheet listtable listoverridetable info pict object header footer headerl headerr headerf footerl footerr footerf " +
    "themedata datastore latentstyles generator xmlnstbl fldinst").split(" "),
);
const AS_TEXT: Record<string, string> = {
  par: "\n", line: "\n", sect: "\n", page: "\n", row: "\n", cell: " | ", tab: " ", emdash: "—", endash: "–", bullet: "•",
  lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”",
};

export function richText(source: string): string {
  if (!source.startsWith("{\\rtf")) throw new Error("Not rich text");
  const page = /\\ansicpg(\d+)/.exec(source.slice(0, 2_000))?.[1];
  let decoder = new TextDecoder("windows-1252");
  try {
    decoder = new TextDecoder(`windows-${page ?? 1252}`);
  } catch {
    // A code page this server does not know. Plain letters are the same in all of them.
  }
  let out = "";
  /** What each open group does with its words, and how many characters stand in for a `\u` one. */
  const groups: { skip: boolean; stand: number }[] = [];
  let now = { skip: false, stand: 1 };
  let standIns = 0;
  let hex: number[] = [];
  const add = (s: string) => {
    if (!now.skip) out += s;
  };
  const flush = () => {
    if (hex.length) add(decoder.decode(new Uint8Array(hex)));
    hex = [];
  };
  const token = /\\([a-z]{1,32})(-?\d{1,10})? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  for (const [, word, amount, byte, symbol, brace, words] of source.matchAll(token)) {
    if (byte) {
      if (standIns > 0) standIns--;
      else hex.push(parseInt(byte, 16));
      continue;
    }
    flush();
    if (brace === "{") {
      groups.push({ ...now });
      standIns = 0;
    } else if (brace === "}") {
      now = groups.pop() ?? now;
      standIns = 0;
    } else if (word === "u") {
      add(String.fromCharCode(Number(amount) & 0xffff));
      standIns = now.stand;
    } else if (word === "uc") now.stand = Number(amount);
    else if (word) {
      if (NOT_TEXT.has(word)) now.skip = true;
      else add(AS_TEXT[word] ?? "");
    } else if (symbol) {
      // `\*` opens a group only newer software knows; `\~` is a space that does not break.
      if (symbol === "*") now.skip = true;
      else if (symbol === "~") add(" ");
      else if ("\\{}".includes(symbol)) add(symbol);
      else if (symbol === "\n" || symbol === "\r") add("\n");
    } else if (words) {
      add(words.slice(standIns));
      standIns = Math.max(0, standIns - words.length);
    }
  }
  flush();
  return out;
}
