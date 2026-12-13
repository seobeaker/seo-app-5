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

import { splitBoilerplate } from "./lib";

describe("splitBoilerplate", () => {
  const full = [
    "[Home](/) [About](/about) [Contact](/contact)",
    "",
    "# Kids dentist",
    "",
    "Gentle check-ups for children.",
    "",
    "We use cookies to improve your visit. [Accept](#)",
    "",
    "[Privacy](/p) [Terms](/t)",
  ].join("\n");
  const fit = "# Kids dentist\n\nGentle check-ups for children.";
  it("labels header, cookie notice and footer around the main content", () => {
    const segs = splitBoilerplate(full, fit);
    expect(segs.map((s) => [s.kind, s.label ?? ""])).toEqual([
      ["boiler", "Header and navigation"],
      ["main", ""],
      ["boiler", "Cookie notice"],
      ["boiler", "Footer links"],
    ]);
    expect(segs[1].words).toBe(7); // "check-ups" counts as two words
  });
  it("treats everything as main when fit equals full", () => {
    const segs = splitBoilerplate(fit, fit);
    expect(segs).toHaveLength(1);
    expect(segs[0].kind).toBe("main");
  });
});

import { mdWords } from "./lib";
it("counts adjacent links as separate words", () => {
  expect(mdWords("[Learn](/l)[About](https://x.com/a) Start typing")).toEqual(["learn", "about", "start", "typing"]);
});
