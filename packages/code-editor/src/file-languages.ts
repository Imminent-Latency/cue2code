import type * as Monaco from "monaco-editor";

export type DetectedFileLanguage = {
  monacoLanguage: string;
  label: string;
};

const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
  java: "Java",
  cpp: "C++",
  c: "C",
  rust: "Rust",
  go: "Go",
  csharp: "C#",
  ruby: "Ruby",
  php: "PHP",
  swift: "Swift",
  kotlin: "Kotlin",
  scala: "Scala",
  lua: "Lua",
  perl: "Perl",
  r: "R",
  dart: "Dart",
  elixir: "Elixir",
  clojure: "Clojure",
  fsharp: "F#",
  julia: "Julia",
  "objective-c": "Objective-C",
  pascal: "Pascal",
  sol: "Solidity",
  wgsl: "WGSL",
  markdown: "Markdown",
  mdx: "MDX",
  restructuredtext: "reStructuredText",
  html: "HTML",
  xml: "XML",
  css: "CSS",
  scss: "SCSS",
  less: "Less",
  pug: "Pug",
  handlebars: "Handlebars",
  json: "JSON",
  yaml: "YAML",
  toml: "TOML",
  dotenv: "Dotenv",
  ini: "INI",
  dockerfile: "Dockerfile",
  shell: "Shell",
  powershell: "PowerShell",
  bat: "Batch",
  sql: "SQL",
  pgsql: "PostgreSQL",
  mysql: "MySQL",
  graphql: "GraphQL",
  proto: "Protobuf",
  hcl: "HCL / Terraform",
  bicep: "Bicep",
  bicepparam: "Bicep",
  plaintext: "Plain text",
};

const BASENAME_MAP: Readonly<Record<string, string>> = {
  ".env": "dotenv",
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "shell",
  gnumakefile: "shell",
  "cargo.lock": "toml",
  "poetry.lock": "toml",
  "uv.lock": "toml",
  "pipfile.lock": "json",
  ".eslintrc": "json",
  ".prettierrc": "json",
  ".babelrc": "json",
  ".swcrc": "json",
  ".jshintrc": "json",
  ".envrc": "shell",
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".bash_profile": "shell",
  ".zprofile": "shell",
  ".profile": "shell",
  ".editorconfig": "ini",
  ".npmrc": "ini",
  ".yarnrc": "ini",
  ".gitconfig": "ini",
  ".gitignore": "ini",
  ".dockerignore": "ini",
  ".eslintignore": "ini",
  ".prettierignore": "ini",
  ".npmignore": "ini",
  gemfile: "ruby",
  rakefile: "ruby",
  vagrantfile: "ruby",
  podfile: "ruby",
  license: "plaintext",
  copying: "plaintext",
  authors: "plaintext",
  changelog: "plaintext",
};

const EXT_MAP: Readonly<Record<string, string>> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  py: "python",
  pyw: "python",
  pyi: "python",
  java: "java",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  h: "cpp",
  c: "c",
  rs: "rust",
  go: "go",
  cs: "csharp",
  rb: "ruby",
  php: "php",
  swift: "swift",
  kt: "kotlin",
  kts: "kotlin",
  scala: "scala",
  lua: "lua",
  pl: "perl",
  pm: "perl",
  r: "r",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  clj: "clojure",
  cljs: "clojure",
  edn: "clojure",
  fs: "fsharp",
  fsx: "fsharp",
  jl: "julia",
  m: "objective-c",
  mm: "objective-c",
  pas: "pascal",
  sol: "sol",
  wgsl: "wgsl",
  md: "markdown",
  markdown: "markdown",
  mdown: "markdown",
  mdx: "mdx",
  rst: "restructuredtext",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  plist: "xml",
  xhtml: "xml",
  csproj: "xml",
  pom: "xml",
  css: "css",
  scss: "scss",
  less: "less",
  pug: "pug",
  hbs: "handlebars",
  handlebars: "handlebars",
  json: "json",
  jsonc: "json",
  json5: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  env: "dotenv",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  properties: "ini",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ksh: "shell",
  ps1: "powershell",
  psm1: "powershell",
  psd1: "powershell",
  bat: "bat",
  cmd: "bat",
  sql: "sql",
  psql: "pgsql",
  graphql: "graphql",
  gql: "graphql",
  proto: "proto",
  tf: "hcl",
  tfvars: "hcl",
  hcl: "hcl",
  bicep: "bicep",
  txt: "plaintext",
  log: "plaintext",
  csv: "plaintext",
  tsv: "plaintext",
  in: "plaintext",
  out: "plaintext",
  dat: "plaintext",
};

export const SUPPORTED_FILE_LANGUAGES: ReadonlyArray<{
  id: string;
  label: string;
}> = Object.entries(LANGUAGE_LABELS).map(([id, label]) => ({ id, label }));

export function formatFileLanguageLabel(monacoLanguage?: string): string {
  if (!monacoLanguage) return LANGUAGE_LABELS.plaintext!;
  const clean = monacoLanguage.trim().toLowerCase();
  if (clean in LANGUAGE_LABELS) return LANGUAGE_LABELS[clean]!;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function detectFromShebang(content?: string): string | null {
  if (!content || !content.startsWith("#!")) return null;
  const firstLine = content.slice(0, 160).split(/\r?\n/, 1)[0]!.toLowerCase();
  if (/\bpython\d*(?:\.\d+)?\b/.test(firstLine)) return "python";
  if (/\b(?:ts-node|tsx)\b/.test(firstLine)) return "typescript";
  if (/\b(?:node|nodejs|deno|bun)\b/.test(firstLine)) return "javascript";
  if (/\b(?:bash|sh|zsh|ash|dash|ksh)\b/.test(firstLine)) return "shell";
  if (/\bruby\b/.test(firstLine)) return "ruby";
  if (/\bperl\b/.test(firstLine)) return "perl";
  if (/\bphp\b/.test(firstLine)) return "php";
  if (/\blua\b/.test(firstLine)) return "lua";
  return null;
}

export function detectFileLanguage(
  filePath?: string,
  content?: string,
): DetectedFileLanguage {
  const base = (filePath ?? "").split("/").pop()?.trim().toLowerCase() ?? "";

  if (base) {
    if (base === ".env" || base.startsWith(".env.") || base.endsWith(".env")) {
      return { monacoLanguage: "dotenv", label: formatFileLanguageLabel("dotenv") };
    }
    if (
      base === "dockerfile" ||
      base.startsWith("dockerfile.") ||
      base.endsWith(".dockerfile") ||
      base === "containerfile"
    ) {
      return {
        monacoLanguage: "dockerfile",
        label: formatFileLanguageLabel("dockerfile"),
      };
    }
    if (base in BASENAME_MAP) {
      const id = BASENAME_MAP[base]!;
      return { monacoLanguage: id, label: formatFileLanguageLabel(id) };
    }
    const dot = base.lastIndexOf(".");
    if (dot > 0 && dot < base.length - 1) {
      const ext = base.slice(dot + 1);
      if (ext === "mk") {
        return { monacoLanguage: "shell", label: formatFileLanguageLabel("shell") };
      }
      if (ext in EXT_MAP) {
        const id = EXT_MAP[ext]!;
        return { monacoLanguage: id, label: formatFileLanguageLabel(id) };
      }
    }
  }

  const shebangId = detectFromShebang(content);
  if (shebangId) {
    return { monacoLanguage: shebangId, label: formatFileLanguageLabel(shebangId) };
  }

  return { monacoLanguage: "plaintext", label: formatFileLanguageLabel("plaintext") };
}

const registeredMonacoInstances = new WeakSet<object>();

export function registerExtraMonacoLanguages(monaco: typeof Monaco): void {
  if (registeredMonacoInstances.has(monaco)) return;
  registeredMonacoInstances.add(monaco);

  const existingIds = new Set(monaco.languages.getLanguages().map((l) => l.id));

  if (!existingIds.has("dotenv")) {
    monaco.languages.register({
      id: "dotenv",
      extensions: [".env"],
      filenames: [".env"],
      aliases: ["Dotenv", "dotenv", "env"],
    });
    monaco.languages.setLanguageConfiguration("dotenv", {
      comments: { lineComment: "#" },
    });
    monaco.languages.setMonarchTokensProvider("dotenv", {
      tokenizer: {
        root: [
          [/^\s*#.*$/, "comment"],
          [/^\s*export(?=\s+)/, "keyword"],
          [/[ \t]+/, ""],
          [
            /([A-Za-z_][A-Za-z0-9_.]*)(\s*)(=)/,
            ["attribute.name", "", { token: "operator", next: "@value" }],
          ],
          [/[A-Za-z_][A-Za-z0-9_.]*/, "attribute.name"],
        ],
        value: [
          [/\r?\n/, { token: "", next: "@pop" }],
          [/[ \t]+/, ""],
          [/#.*$/, { token: "comment", next: "@pop" }],
          [/"/, { token: "string", next: "@dquote" }],
          [/'/, { token: "string", next: "@squote" }],
          [/\b(?:true|false|yes|no|on|off)\b/i, "keyword"],
          [/-?\d+(?:\.\d+)?(?=\s*(?:#|$))/, "number"],
          [/\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*/, "variable"],
          [/[^\s#"']+/, "string"],
        ],
        dquote: [
          [/"/, { token: "string", next: "@pop" }],
          [/\\./, "string.escape"],
          [/\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*/, "variable"],
          [/[^\\"$]+/, "string"],
          [/\$/, "string"],
        ],
        squote: [
          [/'/, { token: "string", next: "@pop" }],
          [/[^']+/, "string"],
        ],
      },
    });
  }

  if (!existingIds.has("toml")) {
    monaco.languages.register({
      id: "toml",
      extensions: [".toml"],
      aliases: ["TOML", "toml"],
    });
    monaco.languages.setLanguageConfiguration("toml", {
      comments: { lineComment: "#" },
      brackets: [
        ["{", "}"],
        ["[", "]"],
      ],
      autoClosingPairs: [
        { open: "{", close: "}" },
        { open: "[", close: "]" },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
    });
    monaco.languages.setMonarchTokensProvider("toml", {
      tokenizer: {
        root: [
          [/#.*$/, "comment"],
          [/^\s*\[\[[^\]]+\]\]/, "type"],
          [/^\s*\[[^\]]+\]/, "type"],
          [/[A-Za-z0-9_-]+(?=\s*=)/, "attribute.name"],
          [/=/, "operator"],
          [/"""/, { token: "string", next: "@tripleDquote" }],
          [/'''/, { token: "string", next: "@tripleSquote" }],
          [/"/, { token: "string", next: "@dquote" }],
          [/'[^']*'/, "string"],
          [/\b(?:true|false)\b/, "keyword"],
          [
            /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?/,
            "number",
          ],
          [
            /(?:0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+|[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)/,
            "number",
          ],
          [/[\[\]{},.]/, "delimiter"],
          [/[ \t\r\n]+/, ""],
        ],
        tripleDquote: [
          [/"""/, { token: "string", next: "@pop" }],
          [/\\./, "string.escape"],
          [/[^\\"]+/, "string"],
          [/"/, "string"],
        ],
        tripleSquote: [
          [/'''/, { token: "string", next: "@pop" }],
          [/[^']+/, "string"],
          [/'/, "string"],
        ],
        dquote: [
          [/"/, { token: "string", next: "@pop" }],
          [/\\./, "string.escape"],
          [/[^\\"]+/, "string"],
        ],
      },
    });
  }
}
