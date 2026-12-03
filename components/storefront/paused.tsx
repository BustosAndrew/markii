import { labelsFor } from "@markii/renderer/i18n";
import { ThemeRoot } from "./theme-root";

export function StorePaused({
  siteName,
  themeId,
  lang,
}: {
  siteName: string;
  themeId?: string | null;
  lang?: string;
}) {
  return (
    <ThemeRoot themeId={themeId} lang={lang}>
      <main className="sf-main" style={{ textAlign: "center", paddingTop: "4rem" }}>
        <h1 className="sf-title">{siteName}</h1>
        <p className="sf-lede">
          {labelsFor(lang).store.paused}
        </p>
      </main>
    </ThemeRoot>
  );
}
