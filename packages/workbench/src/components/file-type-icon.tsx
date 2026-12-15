"use client";

import type { ReactNode } from "react";
import { detectFileLanguage } from "@cue2code/code-editor";

export type FileIconKind =
  | "python"
  | "javascript"
  | "react-js"
  | "typescript"
  | "react-ts"
  | "java"
  | "cpp"
  | "c"
  | "rust"
  | "go"
  | "csharp"
  | "ruby"
  | "php"
  | "swift"
  | "kotlin"
  | "scala"
  | "lua"
  | "dart"
  | "elixir"
  | "markdown"
  | "json"
  | "yaml"
  | "toml"
  | "dotenv"
  | "ini"
  | "dockerfile"
  | "html"
  | "xml"
  | "css"
  | "scss"
  | "shell"
  | "sql"
  | "graphql"
  | "proto"
  | "hcl"
  | "generic-code"
  | "text";

export type FileIconSpec = {
  kind: FileIconKind;
  label: string;
  color: string;
  monacoLanguage: string;
};

const SPEC_BY_KIND: Record<
  FileIconKind,
  { label: string; color: string; monacoLanguage: string }
> = {
  python: { label: "Python", color: "#5b9bd5", monacoLanguage: "python" },
  javascript: {
    label: "JavaScript",
    color: "#e5c07b",
    monacoLanguage: "javascript",
  },
  "react-js": {
    label: "JSX",
    color: "#61dafb",
    monacoLanguage: "javascript",
  },
  typescript: {
    label: "TypeScript",
    color: "#569cd6",
    monacoLanguage: "typescript",
  },
  "react-ts": {
    label: "TSX",
    color: "#569cd6",
    monacoLanguage: "typescript",
  },
  java: { label: "Java", color: "#e07a5f", monacoLanguage: "java" },
  cpp: { label: "C++", color: "#659ad2", monacoLanguage: "cpp" },
  c: { label: "C", color: "#7aa2c7", monacoLanguage: "c" },
  rust: { label: "Rust", color: "#d97757", monacoLanguage: "rust" },
  go: { label: "Go", color: "#4ec9b0", monacoLanguage: "go" },
  csharp: { label: "C#", color: "#9b7cd4", monacoLanguage: "csharp" },
  ruby: { label: "Ruby", color: "#d16969", monacoLanguage: "ruby" },
  php: { label: "PHP", color: "#8e9cd8", monacoLanguage: "php" },
  swift: { label: "Swift", color: "#e37b5b", monacoLanguage: "swift" },
  kotlin: { label: "Kotlin", color: "#a78bfa", monacoLanguage: "kotlin" },
  scala: { label: "Scala", color: "#dc6d6d", monacoLanguage: "scala" },
  lua: { label: "Lua", color: "#6c9be0", monacoLanguage: "lua" },
  dart: { label: "Dart", color: "#54b8d8", monacoLanguage: "dart" },
  elixir: { label: "Elixir", color: "#b180d7", monacoLanguage: "elixir" },
  markdown: { label: "Markdown", color: "#6cb6ff", monacoLanguage: "markdown" },
  json: { label: "JSON", color: "#d4b16a", monacoLanguage: "json" },
  yaml: { label: "YAML", color: "#c678dd", monacoLanguage: "yaml" },
  toml: { label: "TOML", color: "#9ca3af", monacoLanguage: "toml" },
  dotenv: { label: "Dotenv", color: "#d4b16a", monacoLanguage: "dotenv" },
  ini: { label: "INI", color: "#8ea6b8", monacoLanguage: "ini" },
  dockerfile: {
    label: "Dockerfile",
    color: "#4db8e8",
    monacoLanguage: "dockerfile",
  },
  html: { label: "HTML", color: "#e06c75", monacoLanguage: "html" },
  xml: { label: "XML", color: "#d19a66", monacoLanguage: "xml" },
  css: { label: "CSS", color: "#61afef", monacoLanguage: "css" },
  scss: { label: "SCSS", color: "#c678dd", monacoLanguage: "scss" },
  shell: { label: "Shell", color: "#7cc9a0", monacoLanguage: "shell" },
  sql: { label: "SQL", color: "#56b6c2", monacoLanguage: "sql" },
  graphql: { label: "GraphQL", color: "#d670b4", monacoLanguage: "graphql" },
  proto: { label: "Protobuf", color: "#7fb896", monacoLanguage: "proto" },
  hcl: { label: "HCL", color: "#8e7cc3", monacoLanguage: "hcl" },
  "generic-code": { label: "Code", color: "#9ba3b4", monacoLanguage: "plaintext" },
  text: { label: "Text", color: "currentColor", monacoLanguage: "plaintext" },
};

const MONACO_TO_KIND: Readonly<Record<string, FileIconKind>> = {
  python: "python",
  javascript: "javascript",
  typescript: "typescript",
  java: "java",
  cpp: "cpp",
  c: "c",
  rust: "rust",
  go: "go",
  csharp: "csharp",
  ruby: "ruby",
  php: "php",
  swift: "swift",
  kotlin: "kotlin",
  scala: "scala",
  lua: "lua",
  dart: "dart",
  elixir: "elixir",
  markdown: "markdown",
  mdx: "markdown",
  restructuredtext: "markdown",
  json: "json",
  yaml: "yaml",
  toml: "toml",
  dotenv: "dotenv",
  ini: "ini",
  dockerfile: "dockerfile",
  html: "html",
  xml: "xml",
  css: "css",
  scss: "scss",
  less: "scss",
  shell: "shell",
  powershell: "shell",
  bat: "shell",
  sql: "sql",
  pgsql: "sql",
  mysql: "sql",
  graphql: "graphql",
  proto: "proto",
  hcl: "hcl",
  bicep: "hcl",
  bicepparam: "hcl",
  perl: "generic-code",
  r: "generic-code",
  clojure: "generic-code",
  fsharp: "generic-code",
  julia: "generic-code",
  "objective-c": "c",
  pascal: "generic-code",
  sol: "generic-code",
  wgsl: "generic-code",
  pug: "html",
  handlebars: "html",
  plaintext: "text",
};

function makeSpec(kind: FileIconKind, monacoLanguage?: string): FileIconSpec {
  const base = SPEC_BY_KIND[kind];
  return {
    kind,
    label: base.label,
    color: base.color,
    monacoLanguage: monacoLanguage || base.monacoLanguage,
  };
}

export function resolveFileIconSpec(
  filePath?: string,
  language?: string,
): FileIconSpec {
  const cleanPath = (filePath ?? "").trim().toLowerCase();
  if (!language && cleanPath) {
    if (cleanPath.endsWith(".tsx")) return makeSpec("react-ts", "typescript");
    if (cleanPath.endsWith(".jsx")) return makeSpec("react-js", "javascript");
    if (cleanPath.endsWith(".svg")) return makeSpec("xml", "xml");
  }

  const monacoLanguage = language
    ? language.trim().toLowerCase()
    : detectFileLanguage(filePath).monacoLanguage;

  const kind = MONACO_TO_KIND[monacoLanguage] ?? "text";
  return makeSpec(kind, monacoLanguage);
}

function renderBadgeFrame(
  color: string,
  children: ReactNode,
  fillAlpha = "0.18",
) {
  return (
    <>
      <rect
        x="1.5"
        y="2"
        width="13"
        height="12"
        rx="2.5"
        fill={color}
        fillOpacity={fillAlpha}
        stroke={color}
        strokeWidth="1.2"
      />
      {children}
    </>
  );
}

function renderGlyph(kind: FileIconKind, color: string) {
  switch (kind) {
    case "python":
      return (
        <>
          <path
            d="M8 2C5.9 2 6 3 6 3v1.6h3.2v.6H4.7C3.4 5.2 2.5 6.2 2.5 8s.9 2.6 2.1 2.6H6v-1.4c0-1.1.9-2 2-2h2.7c.9 0 1.6-.7 1.6-1.6V3.5C12.3 2.6 11.4 2 8 2Z"
            fill="#5b9bd5"
          />
          <path
            d="M8 14c2.1 0 2-1 2-1v-1.6H6.8v-.6h4.5c1.3 0 2.2-1 2.2-2.8s-.9-2.6-2.1-2.6H10v1.4c0 1.1-.9 2-2 2H5.3c-.9 0-1.6.7-1.6 1.6v2.1C3.7 13.4 4.6 14 8 14Z"
            fill="#e5c07b"
          />
          <circle cx="7" cy="3.4" r="0.65" fill="#181b1e" />
          <circle cx="9" cy="12.6" r="0.65" fill="#181b1e" />
        </>
      );
    case "javascript":
      return renderBadgeFrame(
        color,
        <>
          <path
            d="M6.8 5.4v4c0 .7-.5 1.2-1.2 1.2-.5 0-.9-.2-1.2-.6"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M11.7 5.9c-.3-.4-.8-.6-1.4-.6-.9 0-1.5.5-1.5 1.2 0 .8.6 1.1 1.5 1.3.9.2 1.5.5 1.5 1.4 0 .8-.7 1.4-1.6 1.4-.7 0-1.2-.2-1.6-.6"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>,
      );
    case "typescript":
      return renderBadgeFrame(
        color,
        <>
          <path
            d="M4 5.4h3.4M5.7 5.4v5.2"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M11.8 5.9c-.3-.4-.8-.6-1.4-.6-.9 0-1.5.5-1.5 1.2 0 .8.6 1.1 1.5 1.3.9.2 1.5.5 1.5 1.4 0 .8-.7 1.4-1.6 1.4-.7 0-1.2-.2-1.6-.6"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>,
      );
    case "react-js":
    case "react-ts":
      return (
        <>
          <ellipse
            cx="8"
            cy="8"
            rx="6"
            ry="2.4"
            fill="none"
            stroke={color}
            strokeWidth="1.1"
          />
          <ellipse
            cx="8"
            cy="8"
            rx="6"
            ry="2.4"
            transform="rotate(60 8 8)"
            fill="none"
            stroke={color}
            strokeWidth="1.1"
          />
          <ellipse
            cx="8"
            cy="8"
            rx="6"
            ry="2.4"
            transform="rotate(-60 8 8)"
            fill="none"
            stroke={color}
            strokeWidth="1.1"
          />
          <circle cx="8" cy="8" r="1.25" fill={color} />
        </>
      );
    case "java":
      return (
        <>
          <path
            d="M4.2 6.8h6.4v3.4a3.2 3.2 0 0 1-6.4 0V6.8Z"
            fill="none"
            stroke={color}
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M10.6 7.4h1.3a1.3 1.3 0 0 1 0 2.6h-1.3"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
          />
          <path
            d="M5.8 4.9c0-.8.9-1 .9-1.9M8.4 4.9c0-.8.9-1 .9-1.9M3.5 14h8.2"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </>
      );
    case "cpp":
      return renderBadgeFrame(
        color,
        <>
          <path
            d="M7.2 6.2a2.2 2.2 0 1 0 0 3.6"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M10.4 6.2v3.6M8.6 8h3.6"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </>,
      );
    case "c":
      return renderBadgeFrame(
        color,
        <path
          d="M9.9 6.2a2.6 2.6 0 1 0 0 3.6"
          fill="none"
          stroke={color}
          strokeWidth="1.3"
          strokeLinecap="round"
        />,
      );
    case "rust":
      return (
        <>
          <circle
            cx="8"
            cy="8"
            r="4.2"
            fill="none"
            stroke={color}
            strokeWidth="1.4"
          />
          <circle cx="8" cy="8" r="1.4" fill={color} />
          <path
            d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M12.5 3.5l-1.1 1.1M4.6 11.4l-1.1 1.1"
            stroke={color}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </>
      );
    case "go":
      return renderBadgeFrame(
        color,
        <>
          <path
            d="M7.3 6.2a2.1 2.1 0 1 0 .2 2.9V8H6.1"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="10.7"
            cy="8"
            r="1.9"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
          />
        </>,
      );
    case "csharp":
      return renderBadgeFrame(
        color,
        <>
          <path
            d="M6.9 6.2a2.1 2.1 0 1 0 0 3.6"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M9.3 5.8l-.6 4.4M11.3 5.8l-.6 4.4M8.3 7.2h3.8M8 8.9h3.8"
            fill="none"
            stroke={color}
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        </>,
      );
    case "ruby":
      return (
        <path
          d="M4.2 3h7.6L14 6.2 8 13.5 2 6.2 4.2 3Z"
          fill={color}
          fillOpacity="0.2"
          stroke={color}
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
      );
    case "php":
      return (
        <>
          <ellipse
            cx="8"
            cy="8"
            rx="6.5"
            ry="4.4"
            fill={color}
            fillOpacity="0.18"
            stroke={color}
            strokeWidth="1.2"
          />
          <path
            d="M6.5 10.2V5.8h1.8a1.25 1.25 0 0 1 0 2.5H6.5"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M4.2 7l-1.1 1 1.1 1M11.8 7l1.1 1-1.1 1"
            fill="none"
            stroke={color}
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "swift":
      return (
        <path
          d="M12.8 11.4c-1.8 1.5-5.1 1.7-8.2-.2 1.7.4 3.4.1 4.6-.8-2.2-1.1-4.1-3-5.2-5.1 1.6 1.2 3.2 2 4.7 2.4-1.3-1.4-2.3-2.9-2.8-4.5 1.6 1.5 3.4 2.7 5.2 3.4.3-1.2.1-2.5-.5-3.8 2.2 1.6 3.5 4.4 2.6 7.3.5.5.8 1.1.7 1.7-.4-.3-.8-.5-1.1-.4Z"
          fill={color}
        />
      );
    case "kotlin":
      return (
        <path
          d="M2.5 2.5h11L8 8l5.5 5.5h-11v-11Z"
          fill={color}
          fillOpacity="0.2"
          stroke={color}
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
      );
    case "scala":
      return (
        <path
          d="M4 5.4 12 3.6v2.2L4 7.6V5.4Zm0 3.3 8-1.8v2.2l-8 1.8V8.7Zm0 3.3 8-1.8v2.2L4 14.2V12Z"
          fill={color}
        />
      );
    case "lua":
      return (
        <>
          <circle
            cx="7.4"
            cy="8.6"
            r="4.4"
            fill={color}
            fillOpacity="0.18"
            stroke={color}
            strokeWidth="1.3"
          />
          <circle cx="12.6" cy="3.4" r="1.3" fill={color} />
        </>
      );
    case "dart":
      return (
        <>
          <path
            d="M4.2 4.2h5.2l3.8 3.8v4.2H9l-4.8-4.8V4.2Z"
            fill={color}
            fillOpacity="0.22"
            stroke={color}
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <path
            d="M4.2 4.2 9.4 9.4M9.4 4.2v5.2h3.8"
            fill="none"
            stroke={color}
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
        </>
      );
    case "elixir":
      return (
        <path
          d="M8 2.2C6 5 4.2 7.5 4.2 10.1a3.8 3.8 0 0 0 7.6 0C11.8 7.5 10 5 8 2.2Z"
          fill={color}
          fillOpacity="0.2"
          stroke={color}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      );
    case "markdown":
      return (
        <>
          <rect
            x="1.5"
            y="2.5"
            width="13"
            height="11"
            rx="2"
            fill={color}
            fillOpacity="0.14"
            stroke={color}
            strokeWidth="1.2"
          />
          <path
            d="M3.6 10.5V5.6l2 2.4 2-2.4v4.9M11.3 5.5v4.8m0 0-1.5-1.5m1.5 1.5 1.5-1.5"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "json":
      return (
        <path
          d="M5.6 3.2C4.6 3.2 4.3 3.7 4.3 4.6v1.8c0 .8-.5 1.3-1.2 1.6.7.3 1.2.8 1.2 1.6v1.8c0 .9.3 1.4 1.3 1.4M10.4 3.2c1 0 1.3.5 1.3 1.4v1.8c0 .8.5 1.3 1.2 1.6-.7.3-1.2.8-1.2 1.6v1.8c0 .9-.3 1.4-1.3 1.4"
          fill="none"
          stroke={color}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "yaml":
    case "ini":
      return (
        <path
          d="M3 4.2h2.2M7 4.2h6M3 8h2.2M7 8h4.5M3 11.8h2.2M7 11.8h6"
          fill="none"
          stroke={color}
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      );
    case "toml":
      return (
        <path
          d="M5 3H3v10h2M11 3h2v10h-2M6 6h4M8 6v4.5"
          fill="none"
          stroke={color}
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "dotenv":
      return (
        <>
          <circle
            cx="5.6"
            cy="8"
            r="2.4"
            fill="none"
            stroke={color}
            strokeWidth="1.35"
          />
          <path
            d="M8 8h5.5M11.6 8v2.2M13.4 8v1.6"
            fill="none"
            stroke={color}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </>
      );
    case "dockerfile":
      return (
        <>
          <path
            d="M3 7h2v2H3V7Zm2.6 0h2v2h-2V7Zm2.6 0h2v2h-2V7Zm-2.6-2.5h2v2h-2v-2Zm2.6 0h2v2h-2v-2Z"
            fill={color}
          />
          <path
            d="M2.2 10.2h10.8a3.2 3.2 0 0 1-3.1 2.8H5.4a3.2 3.2 0 0 1-3.2-2.8Z"
            fill={color}
            fillOpacity="0.22"
            stroke={color}
            strokeWidth="1.2"
          />
        </>
      );
    case "html":
    case "xml":
      return (
        <path
          d="M5.4 4.8 2.4 8l3 3.2M10.6 4.8 13.6 8l-3 3.2M9 3.6 7 12.4"
          fill="none"
          stroke={color}
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "css":
    case "scss":
      return (
        <path
          d="M5.8 3 4.6 13M11.4 3l-1.2 10M3 6h10.5M2.5 10H13"
          fill="none"
          stroke={color}
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      );
    case "shell":
      return (
        <>
          <rect
            x="1.8"
            y="2.6"
            width="12.4"
            height="10.8"
            rx="2"
            fill={color}
            fillOpacity="0.14"
            stroke={color}
            strokeWidth="1.2"
          />
          <path
            d="m4.4 6 2.3 2-2.3 2M7.8 10h3.6"
            fill="none"
            stroke={color}
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "sql":
      return (
        <>
          <ellipse
            cx="8"
            cy="4.2"
            rx="4.6"
            ry="1.7"
            fill={color}
            fillOpacity="0.18"
            stroke={color}
            strokeWidth="1.25"
          />
          <path
            d="M3.4 4.2v7.6c0 .9 2.1 1.7 4.6 1.7s4.6-.8 4.6-1.7V4.2M3.4 8c0 .9 2.1 1.7 4.6 1.7s4.6-.8 4.6-1.7"
            fill="none"
            stroke={color}
            strokeWidth="1.25"
          />
        </>
      );
    case "graphql":
    case "proto":
    case "hcl":
    case "generic-code":
      return (
        <path
          d="M5.6 4.8 2.4 8l3.2 3.2M10.4 4.8 13.6 8l-3.2 3.2"
          fill="none"
          stroke={color}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "text":
    default:
      return (
        <>
          <path
            d="M4 2.2h5.4l3.2 3.2v8.4H4V2.2Z"
            fill="none"
            stroke={color}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M9 2.2v3.4h3.4M6 7.8h4.2M6 10.3h3.2"
            fill="none"
            stroke={color}
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </>
      );
  }
}

export function FileTypeIcon({
  filePath,
  language,
  size = 14,
  className,
}: {
  filePath?: string;
  language?: string;
  size?: number;
  className?: string;
}) {
  const spec = resolveFileIconSpec(filePath, language);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-file-icon={spec.kind}
      className={className ? `wb-file-icon ${className}` : "wb-file-icon"}
    >
      {renderGlyph(spec.kind, spec.color)}
    </svg>
  );
}
