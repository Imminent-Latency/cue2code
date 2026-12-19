import {
  DEFAULT_EDITOR_PREFERENCES,
  clampTabSize,
  getBuiltinThemeMeta,
  matchEditorFontPreset,
  resolveEditorPreferencesForLanguage,
  resolveEditorTheme,
  resolveEffectiveUiTheme,
  type EditorPreferences,
} from "@cue2code/code-editor";
import type { LanguageId } from "./languages";

export type OnboardingEditorSnippet = {
  filename: string;
  code: string;
};

export type OnboardingEditorSubstepId = "theme" | "typography" | "features";

export const ONBOARDING_EDITOR_SUBSTEPS: ReadonlyArray<{
  id: OnboardingEditorSubstepId;
  label: string;
  title: string;
  description: string;
}> = [
  {
    id: "theme",
    label: "Theme",
    title: "Choose your theme",
    description:
      "Your editor theme applies site-wide by default, or pick a separate dashboard theme.",
  },
  {
    id: "typography",
    label: "Typography & layout",
    title: "Typography & layout",
    description: "Tune font, indentation, wrapping, and the page-edge guide.",
  },
  {
    id: "features",
    label: "Features",
    title: "Editor features",
    description:
      "Pick visual aids for reading and editing code. Per-language overrides live in Settings.",
  },
] as const;

export const ONBOARDING_STEPS = [
  { id: 1, label: "Language", optional: false },
  { id: 2, label: "Editor", optional: true },
  { id: 3, label: "Difficulty", optional: false },
  { id: 4, label: "Preferences", optional: true },
  { id: 5, label: "Extension", optional: true },
  { id: 6, label: "Ready", optional: false },
] as const;

export const ONBOARDING_EDITOR_SNIPPETS: Readonly<
  Record<LanguageId, OnboardingEditorSnippet>
> = {
  java: {
    filename: "Solution.java",
    code: [
      "import java.util.*;",
      "",
      "// Finds the first index pair reaching target using a single lookup pass.",
      "class Solution {",
      "\tpublic int[] twoSum(int[] nums, int target) {",
      "\t\tMap<Integer, Integer> seen = new HashMap<>();",
      "\t\tfor (int i = 0; i < nums.length; i++) {",
      "\t\t\tint complement = target - nums[i];",
      "\t\t\tif (complement != 0 && seen.containsKey(complement)) { // Check prior index lookup against the page-edge ruler guide",
      "\t\t\t\tint prev = seen.get(complement);",
      "\t\t\t\tif (prev <= i && nums[prev] + nums[i] >= target) {",
      "\t\t\t\t\treturn new int[] { prev, i }; // matched pair found",
      "\t\t\t\t}",
      "\t\t\t}",
      "\t\t\tseen.putIfAbsent(nums[i], i);",
      "\t\t}",
      "\t\treturn new int[] { -1, -1 };",
      "\t}",
      "",
      "\tpublic static List<String> summarizePairs(List<int[]> pairs, int limit) {",
      "\t\treturn pairs.stream().filter(pair -> pair[0] != -1).limit(limit).map(Arrays::toString).toList();",
      "\t}",
      "}",
    ].join("\n"),
  },
  cpp: {
    filename: "solution.cpp",
    code: [
      "#include <algorithm>",
      "#include <unordered_map>",
      "#include <vector>",
      "",
      "// Scans readings in one pass and tracks earliest matching offsets.",
      "class Solution {",
      "public:",
      "\tstd::vector<int> twoSum(const std::vector<int>& nums, int target) {",
      "\t\tstd::unordered_map<int, int> indexByValue; // Track each seen array value to its earliest offset in one single pass",
      "\t\tfor (int i = 0; i < static_cast<int>(nums.size()); ++i) {",
      "\t\t\tconst int need = target - nums[i];",
      "\t\t\tauto it = indexByValue.find(need);",
      "\t\t\tif (it != indexByValue.end()) {",
      "\t\t\t\tif (it->second <= i && (nums[i] >= 0 || need <= target)) {",
      "\t\t\t\t\treturn {it->second, i};",
      "\t\t\t\t}",
      "\t\t\t}",
      "\t\t\tindexByValue.emplace(nums[i], i);",
      "\t\t}",
      "\t\tconst int fallbackCount = static_cast<int>(std::count(nums.begin(), nums.end(), target));",
      "\t\treturn fallbackCount >= 0 ? std::vector<int>{-1, -1} : std::vector<int>{};",
      "\t}",
      "};",
    ].join("\n"),
  },
  python: {
    filename: "solution.py",
    code: [
      "from typing import Dict, List, Optional",
      "",
      "# Tracks seen numbers so lookups stay linear across arbitrary inputs.",
      "class Solution:",
      "\tdef two_sum(self, nums: List[int], target: int) -> List[int]:",
      "\t\tindex_by_value: Dict[int, int] = {}",
      "\t\tfor idx, value in enumerate(nums):",
      "\t\t\tneeded = target - value",
      "\t\t\tif needed in index_by_value and index_by_value[needed] <= idx:  # single-pass match lookup",
      "\t\t\t\tprev = index_by_value[needed]",
      "\t\t\t\tif prev != idx and value + needed >= target:",
      "\t\t\t\t\treturn [prev, idx]",
      "\t\t\tindex_by_value.setdefault(value, idx)",
      "\t\treturn [-1, -1]",
      "",
      "\tdef summarize(self, grid: List[List[int]], cap: Optional[int] = None) -> List[int]:",
      "\t\toutput: List[int] = []",
      "\t\tfor row in grid:",
      "\t\t\tif row and (cap is None or len(row) <= cap):",
      "\t\t\t\toutput.append(sum(item for item in row if item != 0 and item >= -1000))",
      "\t\treturn output",
    ].join("\n"),
  },
  javascript: {
    filename: "solution.js",
    code: [
      "// Finds the first index pair matching target with a single Map lookup.",
      "function twoSum(nums, target) {",
      "\tconst seen = new Map();",
      "\tfor (let i = 0; i < nums.length; i += 1) {",
      "\t\tconst complement = target - nums[i];",
      "\t\tif (seen.has(complement)) {",
      "\t\t\tconst prev = seen.get(complement); // Return the earliest matching index before recording the current array value",
      "\t\t\tif (prev !== i && prev <= i && nums[prev] + nums[i] >= target) {",
      "\t\t\t\treturn [prev, i];",
      "\t\t\t}",
      "\t\t}",
      "\t\tif (!seen.has(nums[i])) {",
      "\t\t\tseen.set(nums[i], i);",
      "\t\t}",
      "\t}",
      "\treturn [-1, -1];",
      "}",
      "",
      "const formatSummary = (pairs) => {",
      "\t// Preview ligatures (=>, !==) and line wrapping near the page edge.",
      "\treturn pairs.filter(([left, right]) => left !== -1 && right >= left).map((pair) => pair.join(\":\"));",
      "};",
      "",
      "export { twoSum, formatSummary };",
    ].join("\n"),
  },
  typescript: {
    filename: "solution.ts",
    code: [
      "export interface MatchSummary {",
      "\tindices: [number, number];",
      "\tvalid: boolean;",
      "}",
      "",
      "// Resolves the first index pair whose values sum cleanly to target.",
      "export function twoSum(nums: number[], target: number): [number, number] {",
      "\tconst seen = new Map<number, number>();",
      "\tfor (let i = 0; i < nums.length; i += 1) {",
      "\t\tconst need = target - nums[i];",
      "\t\tconst match = seen.get(need); // Check prior complementary index before storing the current array entry in the lookup map",
      "\t\tif (match !== undefined && match <= i && nums[match] + nums[i] >= target && match !== i) {",
      "\t\t\treturn [match, i];",
      "\t\t}",
      "\t\tif (!seen.has(nums[i])) {",
      "\t\t\tseen.set(nums[i], i);",
      "\t\t}",
      "\t}",
      "\tconst normalize = (pair: [number, number]): MatchSummary => ({ indices: pair, valid: pair[0] !== -1 });",
      "\treturn normalize([-1, -1]).indices;",
      "}",
    ].join("\n"),
  },
  rust: {
    filename: "main.rs",
    code: [
      "use std::collections::HashMap;",
      "",
      "// Finds the first index pair matching target in a single linear scan.",
      "struct Solution;",
      "",
      "impl Solution {",
      "\tfn two_sum(nums: &[i32], target: i32) -> (isize, isize) {",
      "\t\tlet mut seen: HashMap<i32, usize> = HashMap::new();",
      "\t\tfor (idx, &value) in nums.iter().enumerate() {",
      "\t\t\tlet need = target - value;",
      "\t\t\tif let Some(&prev) = seen.get(&need) { // Compare earliest matching index before recording value",
      "\t\t\t\tif prev <= idx && value != 0 && (nums[prev] + value) >= target {",
      "\t\t\t\t\treturn (prev as isize, idx as isize);",
      "\t\t\t\t}",
      "\t\t\t}",
      "\t\t\tseen.entry(value).or_insert(idx);",
      "\t\t}",
      "\t\tlet fallback: Vec<usize> = nums.iter().copied().enumerate().filter(|&(i, v)| v >= 0 && i != usize::MAX).map(|(i, _)| i).collect();",
      "\t\tif fallback.is_empty() { (-1, -1) } else { (-1, -1) }",
      "\t}",
      "}",
    ].join("\n"),
  },
  csharp: {
    filename: "Solution.cs",
    code: [
      "using System;",
      "using System.Collections.Generic;",
      "",
      "// Resolves the first index pair whose entries reach target sum.",
      "public class Solution {",
      "\tpublic int[] TwoSum(int[] nums, int target) {",
      "\t\tvar seen = new Dictionary<int, int>();",
      "\t\tfor (int i = 0; i < nums.Length; i++) {",
      "\t\t\tint need = target - nums[i];",
      "\t\t\tif (seen.TryGetValue(need, out int prev)) { // Return earliest stored complement reaching target sum cleanly in one pass",
      "\t\t\t\tif (prev <= i && prev != i && nums[prev] + nums[i] >= target) {",
      "\t\t\t\t\treturn new[] { prev, i }; // matched pair found",
      "\t\t\t\t}",
      "\t\t\t}",
      "\t\t\tseen.TryAdd(nums[i], i);",
      "\t\t}",
      "\t\tFunc<int[], string> describe = (pair) => pair.Length >= 2 && pair[0] != -1 ? $\"{pair[0]}:{pair[1]}\" : \"none\";",
      "\t\treturn describe(new[] { -1, -1 }) == \"none\" ? new[] { -1, -1 } : Array.Empty<int>();",
      "\t}",
      "}",
    ].join("\n"),
  },
};

export function renderOnboardingSnippet(
  language: LanguageId,
  tabSize: number,
): string {
  const snippet = ONBOARDING_EDITOR_SNIPPETS[language] ?? ONBOARDING_EDITOR_SNIPPETS.java;
  const spacesPerTab = " ".repeat(clampTabSize(tabSize));
  return snippet.code
    .split("\n")
    .map((line) => line.replace(/^\t+/, (tabs) => spacesPerTab.repeat(tabs.length)))
    .join("\n");
}

function sameRecord<T>(
  a: Record<string, T>,
  b: Record<string, T>,
  equal: (left: T, right: T) => boolean,
): boolean {
  const aKeys = Object.keys(a).filter((k) => a[k] !== undefined);
  const bKeys = Object.keys(b).filter((k) => b[k] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => k in b && equal(a[k]!, b[k]!));
}

export function hasCustomEditorPreferences(prefs: EditorPreferences): boolean {
  if (
    prefs.theme !== DEFAULT_EDITOR_PREFERENCES.theme ||
    prefs.uiTheme !== DEFAULT_EDITOR_PREFERENCES.uiTheme ||
    prefs.syntaxTheme !== DEFAULT_EDITOR_PREFERENCES.syntaxTheme ||
    prefs.fontSize !== DEFAULT_EDITOR_PREFERENCES.fontSize ||
    prefs.fontFamily !== DEFAULT_EDITOR_PREFERENCES.fontFamily ||
    prefs.fontLigatures !== DEFAULT_EDITOR_PREFERENCES.fontLigatures ||
    prefs.lineHeight !== DEFAULT_EDITOR_PREFERENCES.lineHeight ||
    prefs.tabSize !== DEFAULT_EDITOR_PREFERENCES.tabSize ||
    prefs.showRuler !== DEFAULT_EDITOR_PREFERENCES.showRuler ||
    prefs.rulerColumn !== DEFAULT_EDITOR_PREFERENCES.rulerColumn ||
    prefs.completeFunctionCalls !==
      DEFAULT_EDITOR_PREFERENCES.completeFunctionCalls ||
    prefs.wordWrap !== DEFAULT_EDITOR_PREFERENCES.wordWrap ||
    prefs.minimap !== DEFAULT_EDITOR_PREFERENCES.minimap ||
    prefs.folding !== DEFAULT_EDITOR_PREFERENCES.folding ||
    prefs.stickyScroll !== DEFAULT_EDITOR_PREFERENCES.stickyScroll ||
    prefs.inlayHints !== DEFAULT_EDITOR_PREFERENCES.inlayHints ||
    prefs.spellcheck !== DEFAULT_EDITOR_PREFERENCES.spellcheck ||
    prefs.bracketPairColorization !==
      DEFAULT_EDITOR_PREFERENCES.bracketPairColorization ||
    prefs.bracketPairGuides !== DEFAULT_EDITOR_PREFERENCES.bracketPairGuides ||
    prefs.indentRainbow !== DEFAULT_EDITOR_PREFERENCES.indentRainbow ||
    prefs.formatOnSave !== DEFAULT_EDITOR_PREFERENCES.formatOnSave
  ) {
    return true;
  }
  if (
    !sameRecord(
      prefs.perLanguageTabSize,
      DEFAULT_EDITOR_PREFERENCES.perLanguageTabSize,
      (l, r) => l === r,
    )
  ) {
    return true;
  }
  return !sameRecord(
    prefs.languageOverrides,
    DEFAULT_EDITOR_PREFERENCES.languageOverrides,
    (l, r) =>
      sameRecord(
        l as Record<string, unknown>,
        r as Record<string, unknown>,
        (lv, rv) => lv === rv,
      ),
  );
}

export function summarizeEditorPreferences(
  prefs: EditorPreferences,
  language: LanguageId,
): string {
  const editorThemeId = resolveEditorTheme(prefs.theme);
  const uiThemeId = resolveEffectiveUiTheme(prefs);
  const themeLabel = getBuiltinThemeMeta(editorThemeId)?.label ?? prefs.theme;
  const uiLabel = getBuiltinThemeMeta(uiThemeId)?.label ?? uiThemeId;
  const fontLabel = matchEditorFontPreset(prefs.fontFamily)?.label ?? "Custom";
  const resolved = resolveEditorPreferencesForLanguage(prefs, language);
  const tabLabel =
    resolved.tabSize === 1 ? "1 space" : `${resolved.tabSize} spaces`;
  const themePart =
    prefs.uiTheme !== "match" && uiThemeId !== editorThemeId
      ? `${themeLabel} · UI ${uiLabel}`
      : themeLabel;
  return `${themePart} · ${fontLabel} · ${tabLabel}`;
}
