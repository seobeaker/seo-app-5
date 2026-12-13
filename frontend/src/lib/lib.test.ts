import { describe, expect, it } from "vitest";
import { addedLines, highlight, htmlLines, listNames, validUrl } from "./lib";

describe("lib", () => {
  it("validates URLs like the backend", () => {
    expect(validUrl("https://example.com/page")).toBe(true);
    expect(validUrl("brightsmile dental kids")).toBe(false);
    expect(validUrl("ftp://example.com")).toBe(false);
    expect(validUrl("https://nodot")).toBe(false);
  });
  it("folds scripts but keeps JSON-LD", () => {
    const { lines, folded } = htmlLines('<head><script>var a=1;</script><script type="application/ld+json">{"a":1}</script></head>', true);
    expect(folded).toBe(1);
    expect(lines.join("")).toContain('{"a":1}');
    expect(lines.join("")).not.toContain("var a=1");
  });
  it("splits minified HTML", () => {
    const long = "<div>" + "x".repeat(500) + "</div><p>y</p>";
    expect(htmlLines(long, false).lines.length).toBeGreaterThan(1);
  });
  it("marks added lines", () => {
    expect(addedLines(["<a>", " <b>"], ["<a>", "<b>", "<c>"])).toEqual([false, false, true]);
  });
  it("escapes and colours", () => {
    expect(highlight('<a href="x">')).toContain('<span class="t-tag">a</span>');
    expect(highlight("<script>")).not.toContain("<script>");
  });
  it("lists names", () => {
    expect(listNames(["A", "B", "C"])).toBe("A, B and C");
  });
});
