"use client";
import DOMPurify from "dompurify";
import { useMemo } from "react";

const LEETCODE_ORIGIN = "https://leetcode.com";
const LEETCODE_ASSET_ORIGIN = "https://assets.leetcode.com";

export function formatProblem(html: string) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ["video", "audio", "iframe", "style", "form", "source"],
    FORBID_ATTR: ["style", "srcset"],
  });
  if (!fragment) return "";
  for (const img of fragment.querySelectorAll("img")) {
    const src = img.getAttribute("src")?.trim();
    let url: URL | undefined;
    try {
      if (src) url = new URL(src, LEETCODE_ORIGIN);
    } catch {
      // Invalid image URLs are removed below.
    }
    if (
      !url ||
      url.protocol !== "https:" ||
      (url.origin !== LEETCODE_ASSET_ORIGIN && url.origin !== LEETCODE_ORIGIN) ||
      url.username ||
      url.password
    ) {
      img.remove();
      continue;
    }
    img.src = url.href;
    img.referrerPolicy = "no-referrer";
  }
  for (const p of fragment.querySelectorAll("p")) {
    if (!p.textContent?.replace(/\u00a0/g, " ").trim() && !p.children.length)
      p.remove();
  }
  // Group both LeetCode example-block markup and older flat p/pre examples.
  let card: HTMLElement | undefined;
  const doc = fragment.ownerDocument;
  const result = doc.createElement("div");
  for (const node of Array.from(fragment.childNodes)) {
    const text = node.textContent?.trim() ?? "";
    if (
      node.nodeType === Node.ELEMENT_NODE &&
      /^(?:Example\s*\d*\s*:?)$/.test(text)
    ) {
      card = doc.createElement("section");
      card.className = "problem-example";
      const title = doc.createElement("h4");
      title.textContent = text.replace(/:$/, "");
      card.append(title);
      result.append(card);
    } else {
      if (/^(?:Constraints|Follow[ -]up)\s*:/i.test(text)) card = undefined;
      (card ?? result).append(node);
    }
  }
  return result.innerHTML;
}
export default function ProblemDescription({ content }: { content: string }) {
  const html = useMemo(
    () => (typeof window === "undefined" ? "" : formatProblem(content)),
    [content],
  );
  return (
    <div
      className="problem-description"
      data-report-redact="block"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
