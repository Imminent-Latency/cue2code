import { z } from "zod";
import type { AuditIssue } from "../../agent-evidence";

export const auditSeveritySchema = z.enum(["blocking", "advisory"]);
export type AuditSeverity = z.infer<typeof auditSeveritySchema>;

export const auditIssueKindV2Schema = z.enum([
  "contradicted-claim",
  "unsupported-interpretation",
  "fabricated-citation",
  "premature-ready",
  "missing-evidence",
  "invalid-evidence",
  "invalid-response",
]);

export const auditIssueDomainSchema = z.enum([
  "recording",
  "technical",
  "learner",
  "response",
]);

export const auditIssueV2Schema = z.object({
  id: z.string().min(1),
  severity: auditSeveritySchema,
  kind: auditIssueKindV2Schema,
  domain: auditIssueDomainSchema,
  fieldPath: z.string().default("root"),
  message: z.string().min(1),
  sequences: z.array(z.number().int().positive()).max(8),
  repairHint: z.string().min(1),
  goalpostDowngraded: z.boolean().optional(),
  source: z.enum(["hydrator", "auditor"]).optional(),
});

export type AuditIssueV2 = z.infer<typeof auditIssueV2Schema>;

export const priorIssueResolutionSchema = z.object({
  issueId: z.string().min(1),
  status: z.enum(["resolved", "unresolved"]),
  note: z.string(),
});

export type PriorIssueResolution = z.infer<typeof priorIssueResolutionSchema>;

export const evidenceAuditV2ModelSchema = z.object({
  ok: z.boolean(),
  issues: z
    .array(
      z.object({
        severity: auditSeveritySchema,
        kind: auditIssueKindV2Schema,
        domain: auditIssueDomainSchema,
        fieldPath: z.string(),
        message: z.string().min(1),
        repairHint: z.string(),
        sequences: z.array(z.number().int().positive()).max(8),
      }),
    )
    .max(6),
  priorResolutions: z.array(priorIssueResolutionSchema),
});

export type PriorAuditContext = {
  pass: number;
  previousDraft: Record<string, unknown>;
  previousBlockingIssues: AuditIssueV2[];
  changedFields: string[];
};

export type AuditResultV2 = {
  ok: boolean;
  blockingIssues: AuditIssueV2[];
  advisoryIssues: AuditIssueV2[];
  priorResolutions?: PriorIssueResolution[];
  goalpostDowngradedCount: number;
  toolRounds?: number;
};

const V2_TO_LEGACY_KIND: Record<AuditIssueV2["kind"], AuditIssue["kind"]> = {
  "contradicted-claim": "contradicted-claim",
  "unsupported-interpretation": "unsupported-interpretation",
  "fabricated-citation": "invalid-evidence",
  "premature-ready": "unsupported-interpretation",
  "missing-evidence": "missing-evidence",
  "invalid-evidence": "invalid-evidence",
  "invalid-response": "invalid-response",
};

function normAnchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function issueFingerprint(issue: {
  domain: string;
  kind: string;
  fieldPath?: string;
  sequences?: number[];
  message?: string;
}): string {
  const fp = (issue.fieldPath || "root").trim() || "root";
  const seqs =
    issue.sequences && issue.sequences.length > 0
      ? [...issue.sequences].sort((a, b) => a - b).join(",")
      : normAnchor(issue.message ?? "");
  return `${issue.domain}:${issue.kind}:${fp}:${seqs}`;
}

export function toLegacyAuditIssue(issue: AuditIssueV2): AuditIssue {
  return {
    kind: V2_TO_LEGACY_KIND[issue.kind],
    domain: issue.domain,
    message: issue.message,
    sequences: [...issue.sequences],
  };
}

function normalizeSeqList(raw: unknown): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    let n: number | null = null;
    if (typeof item === "number") n = Number.isInteger(item) ? item : null;
    else if (typeof item === "string" && /^\d+$/.test(item.trim())) {
      n = Number(item.trim());
    } else if (item && typeof item === "object" && typeof (item as any).seq === "number") {
      n = Number.isInteger((item as any).seq) ? (item as any).seq : null;
    }
    if (n !== null && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
      if (out.length >= 8) break;
    }
  }
  return out;
}

/**
 * Accepts both V2 structured audit outputs (`severity`, `fieldPath`, `repairHint`, `priorResolutions`)
 * and legacy V1 outputs (`{ ok, issues: [{ kind, domain, message, sequences }] }`),
 * defaulting omitted `severity` to `"blocking"` so existing fixtures/tests remain valid.
 */
export function normalizeAuditResultV2(raw: unknown): {
  issues: AuditIssueV2[];
  priorResolutions?: PriorIssueResolution[];
} {
  let candidate: unknown = raw;
  if (typeof candidate === "string") {
    try {
      const parsed = JSON.parse(candidate.trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        candidate = parsed;
      }
    } catch {}
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("Auditor output was not a JSON object.");
  }
  const obj = candidate as Record<string, any>;
  const rawIssues = Array.isArray(obj.issues) ? obj.issues.slice(0, 6) : [];
  const normalizedIssues: AuditIssueV2[] = [];

  for (const item of rawIssues) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rawKind = String(item.kind ?? "unsupported-interpretation");
    const kind = auditIssueKindV2Schema.safeParse(rawKind).success
      ? (rawKind as AuditIssueV2["kind"])
      : "unsupported-interpretation";
    const rawDomain = String(item.domain ?? "recording");
    const domain = auditIssueDomainSchema.safeParse(rawDomain).success
      ? (rawDomain as AuditIssueV2["domain"])
      : "recording";
    const severity: AuditSeverity =
      item.severity === "advisory" ? "advisory" : "blocking";
    const fieldPath =
      typeof item.fieldPath === "string" && item.fieldPath.trim()
        ? item.fieldPath.trim()
        : inferFieldPathFromIssue({ kind, domain, message: String(item.message ?? "") });
    const message =
      typeof item.message === "string" && item.message.trim()
        ? item.message.trim()
        : "Evidence check raised an unspecified issue.";
    const repairHint =
      typeof item.repairHint === "string" && item.repairHint.trim()
        ? item.repairHint.trim()
        : message;
    const sequences = normalizeSeqList(item.sequences);
    const id =
      typeof item.id === "string" && item.id.trim()
        ? item.id.trim()
        : issueFingerprint({ domain, kind, fieldPath, sequences, message });

    normalizedIssues.push({
      id,
      severity,
      kind,
      domain,
      fieldPath,
      message,
      sequences,
      repairHint,
      source: "auditor",
    });
  }

  let priorResolutions: PriorIssueResolution[] | undefined;
  if (Array.isArray(obj.priorResolutions)) {
    const parsedRes: PriorIssueResolution[] = [];
    for (const r of obj.priorResolutions) {
      const check = priorIssueResolutionSchema.safeParse(r);
      if (check.success) parsedRes.push(check.data);
    }
    if (parsedRes.length > 0) priorResolutions = parsedRes;
  }

  return { issues: normalizedIssues, priorResolutions };
}

function inferFieldPathFromIssue(issue: {
  kind: AuditIssueV2["kind"];
  domain: AuditIssueV2["domain"];
  message: string;
}): string {
  const m = issue.message.toLowerCase();
  if (issue.kind === "premature-ready" || /\bstatus\b.*ready/.test(m)) {
    return "status";
  }
  if (/\bexercise(\.rubric|\.prompt)?\b/.test(m)) return "evaluation.exercise";
  if (/\bmoments?\b/.test(m)) return "evaluation.moments";
  if (/\bdevelopment\b|\brevisit/.test(m)) return "evaluation.development";
  if (/\bfocus\b/.test(m)) return "focus";
  if (/\bchecks?\.timecomplexity\b|time complexity/.test(m)) {
    return "checks.timeComplexity";
  }
  if (/\bchecks?\.spacecomplexity\b|space complexity/.test(m)) {
    return "checks.spaceComplexity";
  }
  if (/\bchecks?\.approach\b/.test(m)) return "checks.approach";
  if (issue.domain === "learner") return "checks";
  if (issue.domain === "technical" || /\bmessage\b/.test(m)) return "message";
  return "";
}

/** Computes which top-level and dotted sub-fields changed between draft revisions. */
export function diffCandidateFields(prevRaw: unknown, nextRaw: unknown): string[] {
  const prev =
    prevRaw && typeof prevRaw === "object" && !Array.isArray(prevRaw)
      ? (prevRaw as Record<string, unknown>)
      : {};
  const next =
    nextRaw && typeof nextRaw === "object" && !Array.isArray(nextRaw)
      ? (nextRaw as Record<string, unknown>)
      : {};

  const changed = new Set<string>();
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const key of keys) {
    if (key === "technicalClaims") continue;
    const a = prev[key];
    const b = next[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    changed.add(key);

    if (
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b)
    ) {
      const aRec = a as Record<string, unknown>;
      const bRec = b as Record<string, unknown>;
      const subKeys = new Set([...Object.keys(aRec), ...Object.keys(bRec)]);
      for (const sk of subKeys) {
        if (JSON.stringify(aRec[sk]) !== JSON.stringify(bRec[sk])) {
          changed.add(`${key}.${sk}`);
        }
      }
    }
  }
  return [...changed];
}
