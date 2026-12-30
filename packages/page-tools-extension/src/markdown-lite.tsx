import { Fragment, type ReactNode } from "react";

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let part = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${part++}`;
    if (match[1] !== undefined) {
      nodes.push(<code key={key}>{match[1]}</code>);
    } else if (match[2] !== undefined) {
      nodes.push(<strong key={key}>{match[2]}</strong>);
    } else if (match[3] !== undefined) {
      nodes.push(<em key={key}>{match[3]}</em>);
    } else if (match[4] !== undefined && match[5] !== undefined) {
      nodes.push(
        <a
          key={key}
          href={match[5]}
          target="_blank"
          rel="noopener noreferrer"
        >
          {match[4]}
        </a>,
      );
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const heading = /^(#{1,3})\s+(\S.*)$/;
const bullet = /^\s*[-*]\s+/;
const numbered = /^\s*\d+\.\s+/;

export function MarkdownLite({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    // A streamed reply can end on an incomplete marker. Always consume that line.
    const line = lines[i++]!;

    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={`b-${blockKey++}`}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (!line.trim()) continue;

    const headingMatch = heading.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderInline(headingMatch[2]!, `h-${blockKey}`);
      const key = `b-${blockKey++}`;
      blocks.push(
        level === 1 ? (
          <h1 key={key}>{content}</h1>
        ) : level === 2 ? (
          <h2 key={key}>{content}</h2>
        ) : (
          <h3 key={key}>{content}</h3>
        ),
      );
      continue;
    }

    const marker = bullet.test(line) ? bullet : numbered.test(line) ? numbered : null;
    if (marker) {
      const List = marker === bullet ? "ul" : "ol";
      const items = [line.replace(marker, "")];
      while (i < lines.length && marker.test(lines[i]!)) {
        items.push(lines[i++]!.replace(marker, ""));
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <List key={key}>
          {items.map((item, idx) => (
            <li key={`${key}-${idx}`}>{renderInline(item, `${key}-${idx}`)}</li>
          ))}
        </List>,
      );
      continue;
    }

    if (line.startsWith(">")) {
      const quoteLines = [line.replace(/^>\s?/, "")];
      while (i < lines.length && lines[i]!.startsWith(">")) {
        quoteLines.push(lines[i]!.replace(/^>\s?/, ""));
        i++;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <blockquote key={key}>
          {quoteLines.map((q, idx) => (
            <Fragment key={`${key}-${idx}`}>
              {idx > 0 && <br />}
              {renderInline(q, `${key}-${idx}`)}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    const paraLines = [line];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !lines[i]!.trim().startsWith("```") &&
      !heading.test(lines[i]!) &&
      !bullet.test(lines[i]!) &&
      !numbered.test(lines[i]!) &&
      !lines[i]!.startsWith(">")
    ) {
      paraLines.push(lines[i]!);
      i++;
    }
    const key = `b-${blockKey++}`;
    blocks.push(
      <p key={key}>
        {paraLines.map((p, idx) => (
          <Fragment key={`${key}-${idx}`}>
            {idx > 0 && <br />}
            {renderInline(p, `${key}-${idx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <div className="pt-md">{blocks}</div>;
}
