import { describe, expect, it } from "vitest";
import { csvResponse, csvText, exportRefusal, MAX_EXPORT_ROWS } from "./csv";

describe("CSV exports", () => {
  it("refuses one row past the limit, and says how many there are", () => {
    expect(exportRefusal(MAX_EXPORT_ROWS, "from/to")).toBeNull();
    expect(exportRefusal(MAX_EXPORT_ROWS + 1, "from/to")).toMatch(/10,001 orders.*Narrow it with from\/to/);
  });

  it("quotes only what would break a row, and keeps blanks blank", async () => {
    const res = csvResponse("a.csv", ["id", "name"], [[1, 'Mug, "large"'], [2, null], [3, "two\rlines"]]);
    expect(await res.text()).toBe('id,name\r\n1,"Mug, ""large"""\r\n2,\r\n3,"two\rlines"\r\n');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("never lets a shopper's own text run as a formula, and leaves phones and amounts alone", () => {
    const line = (v: string) => csvText(["x"], [[v]]).split("\r\n")[1];
    expect(line('=HYPERLINK("https://x.example")')).toBe(`"'=HYPERLINK(""https://x.example"")"`);
    for (const bad of ["=1+1", "@SUM(A1)", "+1+cmd|' /C calc'!A0", "-2+A1", "\t=1"]) expect(line(bad), bad).toBe(`'${bad}`);
    for (const fine of ["+1 (555) 010-9999", "-12.50", "a=b", "jo@example.com"]) expect(line(fine)).toBe(fine);
  });
});
