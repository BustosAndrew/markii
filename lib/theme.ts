/**
 * Light, dark and auto on Markii's own pages (D63).
 *
 * The choice lives in `localStorage`, not a cookie the server reads: reading a
 * cookie in the root layout would make every marketing page dynamic. An inline
 * script resolves it before the first paint, so there is no flash of light.
 *
 * `<html>` holds the answer in two attributes, and everything reads them there:
 * `data-theme` is what is showing (`light` or `dark`, what the CSS matches) and
 * `data-theme-choice` is what was picked, which may be `auto`.
 *
 * Storefronts have a root layout of their own and never get the script. A store
 * looks the way its merchant designed it, whatever the shopper's device prefers.
 */

export const THEME_CHOICES = ["light", "dark", "auto"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type Theme = "light" | "dark";

export const THEME_KEY = "markii-theme";
/** Fired on `window` whenever either attribute changes. */
export const THEME_EVENT = "markii:theme";

/**
 * Runs in `<head>` and stays for the life of the page: it is also what follows
 * the device while on auto, and a choice made in another tab.
 *
 * The observer puts the attributes back when React removes them. If anything on
 * the page differs from what the server drew (a date in another time zone, a
 * browser extension's edit), React draws the whole page again and strips
 * `<html>` of every attribute it does not know. That left a page light whatever
 * was picked, with a switch that took Auto as already chosen and ignored it. An
 * observer runs before the next paint, so nothing flashes.
 */
export const themeScript = `(function(){
var d=document.documentElement,m=matchMedia("(prefers-color-scheme: dark)"),last;
function saved(){try{return localStorage.getItem("${THEME_KEY}")}catch(e){return d.dataset.themeChoice||last}}
function apply(){
var c=saved();if(c!=="light"&&c!=="dark")c="auto";
d.dataset.themeChoice=c;d.dataset.theme=c==="auto"?(m.matches?"dark":"light"):c;
dispatchEvent(new Event("${THEME_EVENT}"))}
apply();
new MutationObserver(function(){if(d.dataset.theme&&d.dataset.themeChoice)last=d.dataset.themeChoice;else apply()})
.observe(d,{attributes:true,attributeFilter:["data-theme","data-theme-choice"]});
m.addEventListener("change",apply);
addEventListener("storage",function(e){if(e.key===null||e.key==="${THEME_KEY}")apply()});
})()`;

export function chooseTheme(choice: ThemeChoice) {
  const { dataset } = document.documentElement;
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage is blocked: the choice still holds until the page is reloaded.
  }
  const deviceIsDark = matchMedia("(prefers-color-scheme: dark)").matches;
  dataset.themeChoice = choice;
  dataset.theme = choice === "auto" ? (deviceIsDark ? "dark" : "light") : choice;
  window.dispatchEvent(new Event(THEME_EVENT));
}
