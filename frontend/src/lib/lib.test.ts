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

import { readable, verdict } from "./lib";
import type { CheckResult } from "../types";

function fake(pct: number | null, js: number, extra: Partial<CheckResult> = {}): CheckResult {
  return {
    diff: { available: pct != null, words_raw: 100, words_rendered: 100, words_js_only: js, pct_js_only: pct, blocks: [], removed: [] },
    robots: { bots: [{ name: "GPTBot", verdict: "allowed" }] },
    raw: { blocked: null }, facts: { index: { noindex: false } }, schema: { items: [] }, ...extra,
  } as unknown as CheckResult;
}

describe("verdict", () => {
  it("uses the 5% and 20% thresholds", () => {
    expect(verdict(fake(2, 2)).light).toBe("good");
    expect(verdict(fake(6, 278)).light).toBe("check");
    expect(verdict(fake(6, 278)).title).toBe("AI bots can read 94% of this page");
    expect(verdict(fake(6, 278)).detail).toContain("6% (278 words)");
    expect(verdict(fake(25, 25)).light).toBe("problem");
  });
  it("flags blocked bots even when all text is readable", () => {
    const r = fake(0, 0, { robots: { bots: [{ name: "GPTBot", verdict: "blocked" }] } } as unknown as Partial<CheckResult>);
    expect(verdict(r).light).toBe("check");
    expect(verdict(r).notes.join(" ")).toContain("GPTBot");
  });
});

it("turns Markdown into reading text", () => {
  expect(readable("## [Prices](/p) and **bulk** billing")).toBe("Prices and bulk billing");
  expect(readable("- Check-ups")).toBe("• Check-ups");
  expect(readable("[Learn](/l)[About](/a)")).toBe("Learn About");
  expect(readable("See [more](/m).")).toBe("See more.");
});

import { botMisses, botReadLines } from "./lib";

describe("what the bot reads", () => {
  const r = {
    markdown: {
      raw: { full: "[Home](/) [About](/a)\n\n# Payroll\n\nLoading prices, please wait.\n\nTrusted by many.", fit: "# Payroll\n\nLoading prices, please wait.\n\nTrusted by many." },
      rendered: null,
    },
    diff: {
      available: true,
      removed: [{ text: "Loading prices, please wait.", words: 4 }],
      blocks: [
        { lines: [{ text: "# Payroll", added: false, words: 1 }] },
        { lines: [{ text: "## Pricing", added: true, words: 1, new_words: 1 }, { text: "From [$9](/p) a month.", added: true, words: 4, new_words: 4 }] },
      ],
    },
  } as unknown as CheckResult;
  it("uses the raw Markdown, with menus and swapped-out lines marked", () => {
    const lines = botReadLines(r).filter((l) => !l.blank);
    expect(lines.map((l) => [l.text, l.kind, l.swapped])).toEqual([
      ["Home About", "menu", false],
      ["Payroll", "main", false],
      ["Loading prices, please wait.", "main", true],
      ["Trusted by many.", "main", false],
    ]);
  });
  it("lists what bots miss as reading text", () => {
    expect(botMisses(r)).toEqual([{ lines: [{ text: "Pricing", heading: 2 }, { text: "From $9 a month.", heading: 0 }], words: 5 }]);
  });
  it("still works without a browser render", () => {
    const noRender = { ...r, diff: { ...r.diff, available: false, removed: [], blocks: [] } } as unknown as CheckResult;
    expect(botReadLines(noRender).filter((l) => !l.blank)).toHaveLength(4);
    expect(botMisses(noRender)).toEqual([]);
  });
});

import { chunkLines } from "./lib";

describe("chunkLines", () => {
  it("makes readable lines with headings", () => {
    const l = chunkLines("## [Prices](/p)\n\nBasic is **$9**.\n  * [One](/1)");
    expect(l.map((x) => x.text)).toEqual(["Prices", "", "Basic is $9.", "• One"]);
    expect(l[0].heading).toBe(2);
  });
  it("marks the overlap repeated from the previous chunk", () => {
    const l = chunkLines("tail of last\nnew text here", 8);
    expect(l[0].ov + l[0].text).toBe("tail of last");
    expect(l[0].ov).toBe("tail of ");
    expect(l[1].ov).toBe("");
  });
  it("tidies links cut at the chunk edges and keeps the overlap mark", () => {
    const md = "/c/13)\n  * [Cover option 15](http://x/c/15)\n  * [Cover 16](http://x/c/16)\n[Half";
    const l = chunkLines(md, 15);
    expect(l.map((x) => x.ov + x.text)).toEqual(["• Cover option 15", "• Cover 16", "Half"]);
    expect(l[0].ov).toBe("• Cov");
    expect(chunkLines("a [link text](http://x/y) b", 15)[0].ov.trim()).toBe("a link text");
  });
});

import { ago } from "../components/HistoryPage";

describe("ago", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  it("says how long ago a check ran", () => {
    expect(ago("2026-12-13T09:00:00Z", now)).toBe("today");
    expect(ago("2026-12-12T09:00:00Z", now)).toBe("yesterday");
    expect(ago("2026-12-01T09:00:00Z", now)).toBe("12 days ago");
    expect(ago("2026-10-01T09:00:00Z", now)).toBe("2 months ago");
  });
});
