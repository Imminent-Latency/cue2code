import type { ResearchSource } from "@/lib/research-types";
import { citationUrl } from "./research-sources";
import Markdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { useId, type ComponentProps } from "react";

const REMARK_PLUGINS: ComponentProps<typeof Markdown>["remarkPlugins"] = [
  remarkGfm,
  remarkMath,
];
const REHYPE_PLUGINS: ComponentProps<typeof Markdown>["rehypePlugins"] = [
  [rehypeKatex, { throwOnError: false, strict: "ignore" }],
];

const INLINE_DISALLOWED = [
  "img",
  "table",
  "pre",
  "blockquote",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
];

/**
 * Renders Markdown safely using remark-gfm and remark-math/rehype-katex, restricting links to verified research sources.
 * Use `inline` inside phrasing containers (`<p>`, `<span>`, `<summary>`, headings, `<button>`, `<li>`).
 */
export default function CoachText({
  children,
  prompt = false,
  sources = [],
  inline = false,
  className,
}: {
  children: string;
  prompt?: boolean;
  sources?: ResearchSource[];
  inline?: boolean;
  className?: string;
}) {
  const footnotePrefix = `coach-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-`;
  // Older questions were stored as one paragraph. Preserve their wording while
  // separating sentences; new prompts already contain authored Markdown.
  const text =
    prompt && !inline && !/[\n`*#$]/.test(children)
      ? children.replace(/([.!?])\s+(?=[A-Z])/g, "$1\n\n")
      : children;

  const anchorComponent: Components["a"] = ({
    node: _node,
    children: label,
    href,
    ...props
  }) => {
    if (href?.startsWith(`#${footnotePrefix}fn`))
      return (
        <a
          {...props}
          href={href}
          aria-describedby={
            props["aria-describedby"] === "footnote-label"
              ? `${footnotePrefix}footnote-label`
              : props["aria-describedby"]
          }
        >
          {label}
        </a>
      );
    const url = href ? citationUrl(href) : undefined;
    return url && sources.some((s) => citationUrl(s.url) === url) ? (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    ) : (
      <span>{label}</span>
    );
  };

  if (inline) {
    return (
      <span
        className={
          className ? `coach-prose-inline ${className}` : "coach-prose-inline"
        }
      >
        <Markdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={REHYPE_PLUGINS}
          remarkRehypeOptions={{ clobberPrefix: footnotePrefix }}
          skipHtml
          unwrapDisallowed
          disallowedElements={INLINE_DISALLOWED}
          components={{
            p: ({ node: _node, children: c }) => (
              <span className="coach-inline-p">{c}</span>
            ),
            li: ({ node: _node, children: c }) => (
              <span className="coach-inline-li">{c}</span>
            ),
            a: anchorComponent,
          }}
        >
          {text}
        </Markdown>
      </span>
    );
  }

  return (
    <div className={className ? `coach-prose ${className}` : "coach-prose"}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        remarkRehypeOptions={{ clobberPrefix: footnotePrefix }}
        skipHtml
        disallowedElements={["img"]}
        components={{
          table: ({ node: _node, ...props }) => (
            <div
              className="coach-table-scroll"
              role="region"
              aria-label="Explanation table"
              tabIndex={0}
            >
              <table {...props} />
            </div>
          ),
          h2: ({ node: _node, id, ...props }) => (
            <h2
              {...props}
              id={
                id === "footnote-label" ? `${footnotePrefix}footnote-label` : id
              }
            />
          ),
          a: anchorComponent,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
