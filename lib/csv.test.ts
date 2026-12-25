import { describe, expect, it } from "vitest";
import { csvResponse, exportRefusal, MAX_EXPORT_ROWS } from "./csv";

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
});
