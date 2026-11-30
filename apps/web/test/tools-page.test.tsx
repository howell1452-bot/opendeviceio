import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => createElement("a", { href, ...rest }, children)
}));

import ToolsPage from "../app/tools/page";
import { DOWNLOADS, RELEASE_BASE } from "../lib/downloads";

const html = renderToStaticMarkup(createElement(ToolsPage));

describe("/tools download buttons", () => {
  it("links every downloads.ts entry at RELEASE_BASE", () => {
    for (const item of DOWNLOADS) {
      expect(html).toContain(`href="${RELEASE_BASE}/${item.file}"`);
    }
  });

  it("does not use a GitHub source tree link as a primary download button", () => {
    const anchors = html.match(/<a\b[^>]*>/g) ?? [];
    const primary = anchors.filter((tag) => tag.includes("download"));
    expect(primary.length).toBe(DOWNLOADS.length);
    for (const tag of primary) {
      expect(tag).not.toContain("/tree/main/integrations");
      expect(tag).toContain(`${RELEASE_BASE}/`);
    }
    const sourceLinks = anchors.filter((tag) => tag.includes("/tree/main/integrations"));
    expect(sourceLinks.length).toBeGreaterThan(0);
    for (const tag of sourceLinks) {
      expect(tag.includes(" download") || tag.endsWith("download>")).toBe(false);
    }
  });

  it("renders install steps and the unsigned note on every integration card", () => {
    const cards = html.split('data-integration="').slice(1);
    expect(cards.map((card) => card.slice(0, card.indexOf('"')))).toEqual([
      "autocad",
      "visio",
      "indesign",
      "mcp",
      "cli"
    ]);
    for (const card of cards) {
      const body = card.slice(0, card.indexOf("</article>"));
      expect(body).toContain("<ol");
      expect(body).toContain("Unsigned build");
    }
  });

  it("drops the old signed-release and developer-preview claims", () => {
    expect(html).toContain(
      "Free, unsigned builds from our GitHub Releases. Your OS may warn the first time; each card says how to allow it."
    );
    expect(html).not.toContain("Signed, installable builds are published to GitHub Releases");
    expect(html).not.toContain("A signed release will follow");
    expect(html).not.toContain("Developer preview");
    expect(html).not.toContain("Get it on GitHub");
    expect(html).toContain("2019–2027");
    expect(html).not.toContain("EasySchematic plugin");
  });
});
