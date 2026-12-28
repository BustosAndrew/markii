import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeSwitch } from "@/components/theme-switch";
import { THEME_KEY, themeScript } from "@/lib/theme";

const html = document.documentElement;
let device: { matches: boolean; change: () => void };

/** What the browser does with the script in `<head>`. */
const loadPage = () => new Function(themeScript)();

beforeEach(() => {
  const listeners: (() => void)[] = [];
  device = { matches: false, change: () => listeners.forEach((l) => l()) };
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return device.matches;
    },
    addEventListener: (_: string, listener: () => void) => listeners.push(listener),
  }));
  // Node's own `localStorage` global hides happy-dom's and has no methods without a flag.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  delete html.dataset.theme;
  delete html.dataset.themeChoice;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("light, dark and auto", () => {
  it("follows the device until someone chooses, including while the page is open", () => {
    device.matches = true;
    loadPage();
    render(<ThemeSwitch />);
    expect(html.dataset.theme).toBe("dark");
    expect(screen.getByLabelText<HTMLInputElement>("Auto").checked).toBe(true);

    device.matches = false;
    act(() => device.change());
    expect(html.dataset.theme).toBe("light");
  });

  it("keeps a choice over the device's, and on the next page load", () => {
    loadPage();
    render(<ThemeSwitch />);
    fireEvent.click(screen.getByLabelText("Dark"));
    expect(html.dataset.theme).toBe("dark");
    expect(screen.getByLabelText<HTMLInputElement>("Dark").checked).toBe(true);
    act(() => device.change());
    expect(html.dataset.theme).toBe("dark");

    delete html.dataset.theme;
    loadPage();
    expect(html.dataset.theme).toBe("dark");
  });

  it("returns to the device when auto is chosen", () => {
    localStorage.setItem(THEME_KEY, "light");
    device.matches = true;
    loadPage();
    expect(html.dataset.theme).toBe("light");
    render(<ThemeSwitch />);
    fireEvent.click(screen.getByLabelText("Auto"));
    expect(html.dataset.theme).toBe("dark");
  });

  it("shows all three options, and every switch on the page agrees", () => {
    loadPage();
    render(<><ThemeSwitch /><ThemeSwitch labels /></>);
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    fireEvent.click(screen.getAllByLabelText("Dark")[0]);
    for (const dark of screen.getAllByLabelText<HTMLInputElement>("Dark")) expect(dark.checked).toBe(true);
  });

  it.each([["storage works", false], ["storage is blocked", true]])(
    "puts the choice back when React strips <html>, and Auto still works: %s",
    async (_name, blocked) => {
      if (blocked) {
        const refuse = () => {
          throw new Error("blocked");
        };
        vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
      }
      device.matches = false;
      loadPage();
      render(<ThemeSwitch />);
      fireEvent.click(screen.getByLabelText("Dark"));
      await act(async () => {});

      await act(async () => {
        html.removeAttribute("data-theme");
        html.removeAttribute("data-theme-choice");
      });
      await waitFor(() => expect(html.dataset.theme).toBe("dark"));
      expect(screen.getByLabelText<HTMLInputElement>("Dark").checked).toBe(true);

      fireEvent.click(screen.getByLabelText("Auto"));
      expect(html.dataset.themeChoice).toBe("auto");
      expect(html.dataset.theme).toBe("light");
    },
  );

  it("ignores a stored value it does not know", () => {
    localStorage.setItem(THEME_KEY, "sepia");
    loadPage();
    expect(html.dataset.themeChoice).toBe("auto");
    expect(html.dataset.theme).toBe("light");
  });
});
