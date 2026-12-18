"use client";
import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Group,
  Radio,
  Stack,
  Text,
  Textarea,
  Title,
} from "@mantine/core";
import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import type { Attempt } from "@/lib/types";
import { migrateLegacyDuoStorage } from "@/lib/browser-data";
import { attemptCompletionSummary } from "@/lib/assessment-completion";
import {
  familiarityLabels,
  isRevisitAttempt,
  reflectionIntakeSchemaForAttempt,
} from "@/lib/reflection-intake";

export default function ReflectionIntakeForm({
  attempt,
  analyzing,
  stopping = false,
  onSave,
  onRetry,
  onStop,
  onError,
}: {
  attempt: Attempt;
  analyzing: boolean;
  stopping?: boolean;
  onSave: (body: unknown) => Promise<void>;
  onRetry: () => void;
  onStop?: () => void;
  onError: (error: unknown) => void;
}) {
  const [familiarity, setFamiliarity] = useState("");
  const [intendedImplementation, setIntendedImplementation] = useState("");
  const [space, setSpace] = useState("");
  const [runtime, setRuntime] = useState("");
  const [requestId, setRequestId] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const completion = attemptCompletionSummary(attempt);
  const incomplete = completion.incomplete;
  const isRevisit = isRevisitAttempt(attempt);
  const priorComplexity = attempt.revisitOf?.priorComplexity;
  const priorRuntime = priorComplexity?.timeComplexity?.trim() ?? "";
  const priorSpace = priorComplexity?.spaceComplexity?.trim() ?? "";
  const hasPriorComplexity = Boolean(priorRuntime || priorSpace);
  const storageKey = `c2c-reflection-intake-${attempt.id}`;
  useEffect(() => {
    migrateLegacyDuoStorage();
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    } catch {}
    setFamiliarity(
      ["new", "revisit", "solved"].includes(saved?.familiarity)
        ? saved.familiarity
        : "",
    );
    setIntendedImplementation(
      typeof saved?.intendedImplementation === "string"
        ? saved.intendedImplementation
        : "",
    );
    setSpace(
      typeof saved?.spaceComplexity === "string" ? saved.spaceComplexity : "",
    );
    setRuntime(
      typeof saved?.timeComplexity === "string" ? saved.timeComplexity : "",
    );
    setRequestId(
      typeof saved?.id === "string" ? saved.id : crypto.randomUUID(),
    );
    setLoaded(true);
  }, [storageKey]);
  const answers = {
    id: requestId,
    ...(isRevisit ? {} : { familiarity }),
    ...(incomplete ? { intendedImplementation } : {}),
    spaceComplexity: space,
    timeComplexity: runtime,
  };
  useEffect(() => {
    if (loaded)
      try {
        localStorage.setItem(storageKey, JSON.stringify(answers));
      } catch {}
  }, [
    loaded,
    requestId,
    familiarity,
    intendedImplementation,
    space,
    runtime,
    storageKey,
  ]);
  const complete =
    loaded && reflectionIntakeSchemaForAttempt(attempt).safeParse(answers).success;
  const hasFamiliarity =
    loaded && ["new", "revisit", "solved"].includes(familiarity);
  const canSkipCheckIn = loaded && (isRevisit || hasFamiliarity);
  const fieldNum = (index: number) => (isRevisit ? index : index + 1);
  const prepared = attempt.reflection?.analysisReady;
  const statusBadgeLabel = completion.hasPendingSubmit
    ? "Checking submission…"
    : completion.reason === "time-expired"
      ? completion.latestSubmitVerdict
        ? `Time ended · Last submit: ${completion.latestSubmitVerdict}`
        : "Time ended · No passing submission"
      : completion.reason === "finished-early"
        ? completion.latestSubmitVerdict
          ? `Ended early · Last submit: ${completion.latestSubmitVerdict}`
          : "Ended early · No passing submission"
        : completion.latestSubmitVerdict
          ? `Incomplete · Last submit: ${completion.latestSubmitVerdict}`
          : "Incomplete · No passing submission";
  const submitMode = async (mode: "continue" | "defer" | "skip-coaching") => {
    if (!complete || saving) return;
    setSaving(mode);
    try {
      await onSave({ action: "reflection-intake", answers, mode });
      try {
        localStorage.removeItem(storageKey);
      } catch {}
    } catch (e) {
      onError(e);
    } finally {
      setSaving(null);
    }
  };
  const submitSkipCheckIn = async () => {
    if (!canSkipCheckIn || saving) return;
    setSaving("skip-checkin");
    try {
      await onSave({
        action: "skip-checkin",
        ...(isRevisit ? {} : { familiarity }),
      });
      try {
        localStorage.removeItem(storageKey);
      } catch {}
    } catch (e) {
      onError(e);
    } finally {
      setSaving(null);
    }
  };
  return (
    <section
      className="reflection-intake-panel"
      aria-label="Initial reflection"
    >
      <div className="reflection-intake-heading">
        <Title order={2} size="h3">
          {isRevisit ? "Follow-up check-in" : "Quick check-in"}
        </Title>
        {isRevisit && attempt.revisitOf?.direction && (
          <Badge size="sm" variant="light" mt={6} maw="100%">
            Revisit · {attempt.revisitOf.direction}
          </Badge>
        )}
        {incomplete && (
          <Badge
            size="sm"
            variant="light"
            color="yellow"
            mt={6}
            maw="100%"
            title={statusBadgeLabel}
          >
            {statusBadgeLabel}
          </Badge>
        )}
        <Text c="dimmed" size="sm" mt={4}>
          {incomplete
            ? "No passing submission was recorded. Share what you were aiming to build plus your complexity estimates so Cue has context."
            : isRevisit
              ? "Review your revisit solution and confirm or update your complexity estimates."
              : "Review your solution, then share three quick answers."}
        </Text>
      </div>
      <form
        className="reflection-intake-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submitMode("continue");
        }}
      >
        <div className="reflection-intake-fields">
          <Stack gap="md">
            {!isRevisit && (
              <Radio.Group
                label="1. Have you seen or solved this problem before?"
                value={familiarity}
                onChange={setFamiliarity}
                required
              >
                <Group mt="sm" gap="md">
                  {Object.entries(familiarityLabels).map(([value, label]) => (
                    <Radio
                      key={value}
                      value={value}
                      label={label}
                      disabled={!!saving}
                    />
                  ))}
                </Group>
              </Radio.Group>
            )}
            {incomplete && (
              <Textarea
                label={`${fieldNum(1)}. How did you intend to implement your solution?`}
                description="Briefly describe the approach you were working toward, what remained to finish, or where you got stuck."
                placeholder="Outline the data structures, steps, or edge cases you had in mind — or say “I wasn’t sure how to start.”"
                required
                autosize
                minRows={3}
                maxRows={8}
                maxLength={5000}
                value={intendedImplementation}
                onChange={(e) =>
                  setIntendedImplementation(e.currentTarget.value)
                }
                disabled={!!saving}
              />
            )}
            {isRevisit && hasPriorComplexity && (
              <div className="reflection-intake-prior-complexity">
                <Group justify="space-between" align="center" gap="xs" mb={4}>
                  <Text size="xs" c="dimmed">
                    Previous round:
                    {priorRuntime ? ` Time ${priorRuntime}` : ""}
                    {priorRuntime && priorSpace ? " ·" : ""}
                    {priorSpace ? ` Space ${priorSpace}` : ""}
                  </Text>
                  <Button
                    type="button"
                    variant="light"
                    size="compact-xs"
                    disabled={!!saving}
                    onClick={() => {
                      if (priorRuntime) setRuntime(priorRuntime);
                      if (priorSpace) setSpace(priorSpace);
                    }}
                  >
                    Copy previous round&apos;s complexity
                  </Button>
                </Group>
              </div>
            )}
            <Textarea
              label={
                incomplete
                  ? `${fieldNum(2)}. What is your intended solution’s runtime complexity?`
                  : `${fieldNum(1)}. What is your solution’s runtime complexity?`
              }
              description={
                incomplete
                  ? "How running time for your intended approach grows as the input gets larger."
                  : "How running time grows as the input gets larger."
              }
              placeholder="Use Big O or explain in your own words."
              required
              autosize
              minRows={2}
              maxRows={6}
              maxLength={5000}
              value={runtime}
              onChange={(e) => setRuntime(e.currentTarget.value)}
              disabled={!!saving}
            />
            <Textarea
              label={
                incomplete
                  ? `${fieldNum(3)}. What is your intended solution’s auxiliary space complexity?`
                  : `${fieldNum(2)}. What is your solution’s auxiliary space complexity?`
              }
              description={
                incomplete
                  ? "The extra memory your intended approach uses, beyond the input."
                  : "The extra memory your solution uses, beyond the input."
              }
              placeholder="Use Big O or explain in your own words."
              required
              autosize
              minRows={2}
              maxRows={6}
              maxLength={5000}
              value={space}
              onChange={(e) => setSpace(e.currentTarget.value)}
              disabled={!!saving}
            />
            <Text size="sm" c="dimmed">
              A brief answer is enough. “I’m not sure” is a valid answer, too.
            </Text>
          </Stack>
        </div>
        <div className="reflection-intake-footer">
          <Group justify="space-between" gap="xs">
            <Text size="xs" c="dimmed" role="status">
              {prepared ? (
                <>
                  <Check size={14} /> Recording analyzed
                </>
              ) : analyzing ? (
                <>
                  <LoaderCircle size={14} className="spin" /> Analyzing your
                  recording…
                </>
              ) : (
                "Preparing your recording…"
              )}
            </Text>
            {analyzing && !prepared && onStop && (
              <Button
                variant="subtle"
                color="red"
                size="compact-xs"
                disabled={stopping}
                onClick={onStop}
              >
                {stopping ? "Stopping…" : "Stop"}
              </Button>
            )}
            {!analyzing && !prepared && (
              <Button variant="subtle" size="compact-xs" onClick={onRetry}>
                Retry analysis
              </Button>
            )}
          </Group>
          <Button
            type="submit"
            fullWidth
            disabled={!complete || !!saving}
            loading={saving === "continue"}
            rightSection={<ArrowRight size={16} />}
          >
            Continue to reflection
          </Button>
          <Group gap="xs" className="reflection-intake-secondary">
            <Button
              type="button"
              variant="light"
              disabled={!complete || !!saving}
              loading={saving === "defer"}
              onClick={() => void submitMode("defer")}
            >
              Come back later
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={!complete || !!saving}
              loading={saving === "skip-coaching"}
              onClick={() => void submitMode("skip-coaching")}
            >
              Submit &amp; skip coaching
            </Button>
          </Group>
          <Button
            type="button"
            variant="subtle"
            size="compact-sm"
            className="reflection-intake-skip"
            disabled={!canSkipCheckIn || !!saving}
            loading={saving === "skip-checkin"}
            onClick={() => void submitSkipCheckIn()}
          >
            {canSkipCheckIn
              ? "Skip check-in (unlock next problem)"
              : "Select familiarity above to skip check-in"}
          </Button>
        </div>
      </form>
    </section>
  );
}
