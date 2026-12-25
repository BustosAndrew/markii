import type { Finding } from "@/lib/cron/findings";
import { esc, paragraph, renderHtml, renderText, type RenderedEmail } from "./layout";

const MAX_LINES = 25;

/** What went wrong on its own since the last one (D75). Markii's own mail, to Markii. */
export function jobReport(findings: Finding[]): RenderedEmail {
  const heading = "Something needs a look";
  const intro = "These went wrong since the last report. You only get this email when something does.";
  const short = findings.map(({ title, lines }) => ({
    title,
    lines: lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `and ${lines.length - MAX_LINES} more`] : lines,
  }));
  return {
    subject: `Markii: ${findings[0].title}${findings.length > 1 ? ` and ${findings.length - 1} more to check` : ""}`,
    html: renderHtml({
      storeName: "Markii",
      heading,
      blocks: [
        paragraph(intro),
        ...short.map(
          (f) =>
            `<h3 style="margin:20px 0 8px;font-size:15px">${esc(f.title)}</h3>` +
            `<ul style="margin:0;padding-left:18px">${f.lines.map((l) => `<li style="margin:4px 0;font-size:13px;overflow-wrap:anywhere">${esc(l)}</li>`).join("")}</ul>`,
        ),
      ],
    }),
    text: renderText([heading, "", intro, "", ...short.flatMap((f) => [f.title, ...f.lines.map((l) => `- ${l}`), ""])]),
  };
}
