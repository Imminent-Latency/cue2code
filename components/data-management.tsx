"use client";
import { useEffect, useState } from "react";
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Checkbox,
  FileButton,
  Group,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { Archive, Download, Upload, RotateCcw, Trash2 } from "lucide-react";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import { captureBrowserData, finishDataChange } from "@/lib/browser-data";
import {
  emptySelection,
  selectEverything,
  type DataOperation,
  type DataSelection,
  type LibraryImage,
  type LibrarySelection,
  type SnapshotArchive,
  type SnapshotSummary,
} from "@/lib/snapshot-types";
import type { DataPreview } from "@/lib/snapshots";
import type { Attempt } from "@/lib/types";
import DiagnosticArchives from "./diagnostic-archives";
import { SavedSession } from "./practice-library";
import { SectionSwitch } from "./ui";
const when = (s: string | number) => new Date(s).toLocaleString();
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Snapshot shelf shows this many rows before "Show all".
const SHELF_FIRST = 5;
// Session rows listed per library in the review panel before "Show all".
const SESSIONS_FIRST = 8;

export default function DataManagement({
  beforeSnapshot,
  profileId,
  profileName,
  isDefaultProfile = false,
  sandboxMode = false,
  lockedToEnvDatabase = false,
  onDeleteProfile,
  attemptIds,
}: {
  beforeSnapshot?: () => Promise<unknown>;
  profileId?: string;
  profileName?: string;
  isDefaultProfile?: boolean;
  sandboxMode?: boolean;
  lockedToEnvDatabase?: boolean;
  onDeleteProfile?: (profileId: string) => Promise<void>;
  attemptIds?: string[];
}) {
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"restore" | "reset">("restore");
  const [source, setSource] = useState<SnapshotArchive>();
  const [selection, setSelection] = useState<DataSelection>(emptySelection);
  const [attemptMode, setAttemptMode] = useState<"whole" | "coaching">("whole");
  const [conflicts, setConflicts] = useState<"keep" | "replace">("keep");
  const [preview, setPreview] = useState<DataPreview>();
  const [confirmation, setConfirmation] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [showAllSnapshots, setShowAllSnapshots] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [inspect, setInspect] = useState<Attempt>();
  const load = async () => setSnapshots((await api("/api/data")).snapshots);
  useEffect(() => {
    void load().catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    setPreview(undefined);
    setConfirmation("");
  }, [source, selection, attemptMode, conflicts, mode]);
  const task = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = (s: SnapshotArchive, nextMode: "restore" | "reset") => {
    setSource(s);
    setMode(nextMode);
    setSelection(emptySelection());
    setInspect(undefined);
    setAttemptMode("whole");
  };
  const create = () =>
    task(async () => {
      await beforeSnapshot?.();
      const { snapshot } = await api("/api/data", {
        action: "snapshot",
        name:
          name.trim() ||
          `${profileName ? `${profileName} snapshot` : "Practice snapshot"} · ${new Date().toLocaleString()}`,
        browser: captureBrowserData(attemptIds),
      });
      setName("");
      await load();
      pick(snapshot, "restore");
      setNotice("Snapshot saved. Review it here or download a portable copy.");
    });
  const upload = (file: File | null) => {
    if (!file) return;
    void task(async () => {
      if (file.size > 64 * 1024 * 1024)
        throw new Error("Choose a snapshot under 64 MB.");
      const archive = JSON.parse(await file.text());
      const { snapshot } = await api("/api/data", {
        action: "upload",
        archive,
      });
      await load();
      pick(snapshot, "restore");
      setNotice(
        "Snapshot validated and added to the shelf. Nothing has been restored to your live library.",
      );
    });
  };
  const operation: DataOperation = {
    action: mode,
    selection,
    attemptMode,
    conflicts,
  };
  const makePreview = () =>
    task(async () => {
      const browser = captureBrowserData(attemptIds);
      const result = await api("/api/data", {
        action: "preview",
        operation,
        sourceId: mode === "restore" ? source?.id : undefined,
        browser,
      });
      setPreview(result.preview);
    });
  const apply = () =>
    task(async () => {
      const result = await api("/api/data", {
        action: "apply",
        operation,
        sourceId: mode === "restore" ? source?.id : undefined,
        browser: captureBrowserData(attemptIds),
        token: preview!.token,
        confirmation: "APPLY",
      });
      if (result.unchanged) {
        setPreview(undefined);
        setNotice("No data needed changing.");
        return;
      }
      try {
        await finishDataChange(result.browser, result.affectedAttempts, {
          profileId,
          activeAttemptIds: attemptIds,
        });
      } catch {
        setNotice(
          "Library updated. Browser preferences could not all be restored; reload before continuing.",
        );
        setPreview(undefined);
        return;
      }
      window.location.reload();
    });
  const deleteDisabledReason = sandboxMode
    ? "Account deletion is unavailable in test mode."
    : lockedToEnvDatabase
      ? "Account deletion is unavailable while C2C_DATABASE is set."
      : isDefaultProfile
        ? "The Default account cannot be deleted. Use Start fresh above to clear its data."
        : !profileId || !onDeleteProfile
          ? "Account deletion is unavailable."
          : "";
  const confirmDelete = () => {
    if (!profileId || !onDeleteProfile || deleteConfirmation !== "DELETE")
      return;
    void task(async () => {
      await onDeleteProfile(profileId);
      setDeleteOpen(false);
      setDeleteConfirmation("");
    });
  };
  useManagedToast(
    "data-mgmt-error",
    !inspect && error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss data error",
          onDismiss: () => setError(""),
          content: `Could not complete this action: ${error}`,
        }
      : null,
  );
  useManagedToast(
    "data-mgmt-notice",
    !inspect && notice
      ? {
          variant: "success",
          role: "status",
          contentKey: notice,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss data notice",
          onDismiss: () => setNotice(""),
          content: notice,
        }
      : null,
  );
  if (inspect)
    return (
      <div className="settings-subpage">
        <SavedSession
          key={inspect.id}
          attempt={inspect}
          readOnly
          onUpdated={() => {}}
          onBack={() => setInspect(undefined)}
          onContinue={() => {}}
        />
      </div>
    );
  return (
    <div className="settings-subpage data-page">
      <p className="subpage-description">
        Export, restore, or reset local practice data
        {profileName ? ` for ${profileName}` : ""}.
      </p>
      <Stack gap="md">
        <Paper withBorder className="settings-card">
          <div className="settings-card-heading">
            <Title order={3} className="settings-section-title">
              Save a practice snapshot
            </Title>
            <Text className="settings-help">
              Includes practice and test sessions, recordings, results,
              coaching, skill evidence and corrections, coach preferences, agent
              settings, and this browser’s layouts and reflection drafts.
              Sign-ins stay connected and are never exported.
            </Text>
          </div>
          <div className="snapshot-create">
            <TextInput
              className="snapshot-name"
              label="Snapshot name"
              placeholder="Before trying a different coaching approach"
              value={name}
              maxLength={160}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <div className="snapshot-create-actions">
              <Button
                leftSection={<Archive size={16} />}
                loading={busy}
                onClick={create}
              >
                Save snapshot
              </Button>
              <FileButton accept="application/json,.json" onChange={upload}>
                {(props) => (
                  <Button
                    {...props}
                    variant="default"
                    disabled={busy}
                    leftSection={<Upload size={16} />}
                  >
                    Open snapshot file
                  </Button>
                )}
              </FileButton>
            </div>
          </div>
          <Text className="settings-caption">
            Captures the last saved state and stays on this device; download a
            copy to keep it elsewhere. Recovery queues and live connections are
            not included.
          </Text>
        </Paper>
        <SectionSwitch
          aria-label="Snapshot actions"
          value={mode}
          onChange={(v) => {
            if (v === "reset")
              void task(async () => {
                const { snapshot } = await api("/api/data", {
                  action: "current",
                  browser: captureBrowserData(attemptIds),
                });
                pick(snapshot, "reset");
              });
            else {
              setMode("restore");
              setSource(undefined);
            }
          }}
          data={[
            { value: "restore", label: "Saved snapshots" },
            { value: "reset", label: "Start fresh" },
          ]}
        />
        {mode === "restore" && (
          <Paper withBorder className="settings-card">
            <Title order={3} className="settings-section-title">
              Your snapshot shelf
            </Title>
            {!snapshots.length && (
              <Text className="settings-help">
                Save your first snapshot before trying a different setup.
              </Text>
            )}
            {snapshots.length > 0 && (
              <div className="snapshot-shelf">
                {(showAllSnapshots
                  ? snapshots
                  : snapshots.slice(0, SHELF_FIRST)
                ).map((s) => (
                  <div key={s.id} className="snapshot-row">
                    <div className="snapshot-row-text">
                      <Text fw={500} className="snapshot-row-name">
                        {s.name}
                      </Text>
                      <Text className="settings-caption">
                        {when(s.createdAt)} · {s.practice} practice ·{" "}
                        {s.sandbox} test · {(s.bytes / 1024).toFixed(0)} KB
                        {s.profile?.name && s.profile.name !== profileName
                          ? ` · From ${s.profile.name}`
                          : ""}
                      </Text>
                    </div>
                    <Group
                      gap="xs"
                      wrap="nowrap"
                      className="snapshot-row-actions"
                    >
                      <Button
                        variant="light"
                        size="xs"
                        disabled={busy}
                        onClick={() =>
                          task(async () =>
                            pick(
                              (await api(`/api/data?id=${s.id}`)).snapshot,
                              "restore",
                            ),
                          )
                        }
                      >
                        Review & restore
                      </Button>
                      <Button
                        component="a"
                        href={`/api/data?id=${s.id}&download=1`}
                        variant="subtle"
                        size="xs"
                        leftSection={<Download size={16} />}
                      >
                        Download
                      </Button>
                    </Group>
                  </div>
                ))}
                {snapshots.length > SHELF_FIRST && (
                  <button
                    type="button"
                    className="earlier-show-all snapshot-show-all"
                    onClick={() => setShowAllSnapshots((v) => !v)}
                  >
                    {showAllSnapshots
                      ? "Show fewer"
                      : `Show all ${snapshots.length} (${snapshots.length - SHELF_FIRST} more)`}
                  </button>
                )}
              </div>
            )}
          </Paper>
        )}
        {source && (
          <Paper withBorder className="settings-card">
            <div className="settings-card-heading">
              <Group gap="sm">
                <Badge color={mode === "reset" ? "orange" : "teal"}>
                  {mode === "reset" ? "Live library" : "Read-only snapshot"}
                </Badge>
                <Text size="sm" c="dimmed">
                  {when(source.createdAt)}
                </Text>
              </Group>
              <Title
                order={3}
                className="settings-section-title snapshot-source-title"
              >
                {mode === "reset" ? "Choose what to clear" : source.name}
              </Title>
              <Text className="settings-help">
                {mode === "reset"
                  ? "Only selected data will be removed. Saved snapshots remain available. A recovery snapshot is also saved before applying."
                  : "Review any session without importing it. Select only the parts you want back in your live library."}
              </Text>
            </div>
            <div className="data-source-controls">
              {mode === "reset" ? (
                <Select
                  className="data-select"
                  comboboxProps={{
                    classNames: { dropdown: "settings-dropdown" },
                  }}
                  label="For selected sessions"
                  value={attemptMode}
                  allowDeselect={false}
                  onChange={(v) => setAttemptMode(v as typeof attemptMode)}
                  data={[
                    { value: "whole", label: "Remove entire sessions" },
                    {
                      value: "coaching",
                      label:
                        "Clear coaching only (keep solutions, recordings, and judge results)",
                    },
                  ]}
                />
              ) : (
                <Select
                  className="data-select"
                  comboboxProps={{
                    classNames: { dropdown: "settings-dropdown" },
                  }}
                  label="If a selected record already exists"
                  value={conflicts}
                  allowDeselect={false}
                  onChange={(v) => setConflicts(v as typeof conflicts)}
                  data={[
                    { value: "keep", label: "Keep my current version" },
                    {
                      value: "replace",
                      label: "Replace it with the snapshot version",
                    },
                  ]}
                />
              )}
              <Group gap="xs" wrap="nowrap">
                <Button
                  variant="light"
                  size="xs"
                  onClick={() => setSelection(selectEverything(source))}
                >
                  Select everything
                </Button>
                <Button
                  variant="subtle"
                  size="xs"
                  onClick={() => setSelection(emptySelection())}
                >
                  Clear selection
                </Button>
              </Group>
            </div>
            <LibraryChoices
              title="Practice"
              library={source.practice}
              value={selection.practice}
              onChange={(practice) => setSelection({ ...selection, practice })}
              onInspect={setInspect}
              restoring={mode === "restore"}
            />
            <LibraryChoices
              title="Test sessions"
              library={source.sandbox}
              value={selection.sandbox}
              onChange={(sandbox) => setSelection({ ...selection, sandbox })}
              onInspect={setInspect}
              restoring={mode === "restore"}
              sandbox
            />
            <Checkbox
              label="Agent settings"
              description={
                mode === "reset"
                  ? "Return all features to the Low preset."
                  : "Use the model and effort choices saved in this snapshot."
              }
              checked={selection.settings}
              disabled={!source.settings}
              onChange={(e) =>
                setSelection({
                  ...selection,
                  settings: e.currentTarget.checked,
                })
              }
            />
            {!!source.settings && (
              <Text className="settings-caption data-settings-summary">
                {Object.entries(source.settings.features)
                  .map(([role, s]) => `${role}: ${s.model} / ${s.effort}`)
                  .join(" · ")}
              </Text>
            )}
            <Checkbox
              label="This browser’s layouts and reflection drafts"
              description={`${Object.keys(source.browser).length} saved values. Other browsers keep their own layout preferences.`}
              checked={selection.browser}
              onChange={(e) =>
                setSelection({
                  ...selection,
                  browser: e.currentTarget.checked,
                })
              }
            />
            <Checkbox
              label="Staged Pages import preview"
              description="The saved proposal only. Does not import historical Pages sessions."
              checked={selection.pagesPreview}
              disabled={!source.pagesPreview}
              onChange={(e) =>
                setSelection({
                  ...selection,
                  pagesPreview: e.currentTarget.checked,
                })
              }
            />
            <Text className="settings-caption">
              Skill evidence and coaching are selected separately. Keeping
              evidence after clearing its session preserves the observation and
              source excerpts; the full recording remains available in your
              snapshot. Progress totals continue to reflect the sessions in your
              live library.
            </Text>
            <Group justify="flex-end">
              <Button
                loading={busy}
                color={mode === "reset" ? "orange" : "teal"}
                leftSection={<RotateCcw size={16} />}
                onClick={makePreview}
              >
                {mode === "reset" ? "Preview reset" : "Preview restore"}
              </Button>
            </Group>
          </Paper>
        )}
        <DiagnosticArchives />
        <Paper withBorder className="settings-card settings-rows danger-card">
          <div className="settings-row">
            <div className="settings-row-text">
              <Title order={3} className="settings-section-title">
                Delete account
              </Title>
              <Text className="settings-help">
                {deleteDisabledReason ||
                  `Permanently delete ${profileName || "this account"} and its local sessions, ratings, snapshots, backups, and diagnostics. You will be switched back to Default.`}
              </Text>
            </div>
            <Button
              color="red"
              variant="light"
              leftSection={<Trash2 size={16} />}
              disabled={busy || Boolean(deleteDisabledReason)}
              onClick={() => {
                setDeleteConfirmation("");
                setDeleteOpen(true);
              }}
            >
              Delete account
            </Button>
          </div>
        </Paper>
      </Stack>
      <Modal
        opened={!!preview}
        onClose={() => !busy && setPreview(undefined)}
        title={mode === "reset" ? "Review your reset" : "Review your restore"}
        size="lg"
      >
        <Stack>
          {preview && (
            <>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Data</Table.Th>
                    <Table.Th>Add</Table.Th>
                    <Table.Th>Replace</Table.Th>
                    <Table.Th>Remove</Table.Th>
                    <Table.Th>Keep</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {Object.entries(preview.counts)
                    .filter(([, c]) => Object.values(c).some(Boolean))
                    .map(([label, c]) => (
                      <Table.Tr key={label}>
                        <Table.Td>
                          {label}
                          {c.coachingCleared > 0 && (
                            <Text size="xs">
                              Clear coaching in {c.coachingCleared} sessions
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>{c.added}</Table.Td>
                        <Table.Td>{c.replaced}</Table.Td>
                        <Table.Td>{c.removed}</Table.Td>
                        <Table.Td>{c.kept}</Table.Td>
                      </Table.Tr>
                    ))}
                </Table.Tbody>
              </Table>
              {preview.notes.map((n) => (
                <Text key={n} size="sm">
                  {n}
                </Text>
              ))}
              {!preview.changed && (
                <Alert>
                  No changes selected, or the selected records are already
                  present.
                </Alert>
              )}
              {mode === "reset" && preview.changed && (
                <TextInput
                  label="Type RESET to apply these removals"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.currentTarget.value)}
                />
              )}
              <Group justify="flex-end">
                <Button
                  variant="default"
                  disabled={busy}
                  onClick={() => setPreview(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  color={mode === "reset" ? "red" : "teal"}
                  loading={busy}
                  disabled={
                    !preview.changed ||
                    (mode === "reset" && confirmation !== "RESET")
                  }
                  onClick={apply}
                >
                  {mode === "reset" ? "Apply reset" : "Restore selected data"}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Modal>
      <Modal
        opened={deleteOpen}
        onClose={() => {
          if (busy) return;
          setDeleteOpen(false);
          setDeleteConfirmation("");
        }}
        title="Delete account"
        size="md"
      >
        <Stack>
          <Text size="sm">
            This permanently removes{" "}
            <strong>{profileName || "this account"}</strong> and all of its
            local sessions, recordings, ratings, saved snapshots, backups, and
            diagnostics. You will be switched back to Default. Your LeetCode
            sign-in and other accounts stay untouched.
          </Text>
          <Text size="sm" c="dimmed">
            Download a snapshot first if you want to keep a copy.
          </Text>
          <TextInput
            label="Type DELETE to confirm"
            placeholder="DELETE"
            value={deleteConfirmation}
            disabled={busy}
            autoFocus
            onChange={(e) => setDeleteConfirmation(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                deleteConfirmation === "DELETE" &&
                !busy
              ) {
                e.preventDefault();
                confirmDelete();
              }
            }}
          />
          <Group justify="flex-end">
            <Button
              variant="default"
              disabled={busy}
              onClick={() => {
                setDeleteOpen(false);
                setDeleteConfirmation("");
              }}
            >
              Cancel
            </Button>
            <Button
              color="red"
              loading={busy}
              disabled={deleteConfirmation !== "DELETE"}
              onClick={confirmDelete}
            >
              Delete account
            </Button>
          </Group>
        </Stack>
      </Modal>
    </div>
  );
}

function LibraryChoices({
  title,
  library,
  value,
  onChange,
  onInspect,
  restoring,
  sandbox = false,
}: {
  title: string;
  library: LibraryImage;
  value: LibrarySelection;
  onChange: (v: LibrarySelection) => void;
  onInspect: (a: Attempt) => void;
  restoring: boolean;
  sandbox?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const matches = library.attempts.filter((a) =>
    a.problem.title.toLowerCase().includes(query.toLowerCase()),
  );
  const toggle = (
    field: "attempts" | "evidence" | "imported",
    id: string,
    checked: boolean,
  ) =>
    onChange({
      ...value,
      [field]: checked
        ? [...value[field], id]
        : value[field].filter((x) => x !== id),
    });
  const group = (
    field: "attempts" | "evidence" | "imported",
    ids: string[],
    label: string,
  ) => (
    <Checkbox
      label={`${label} (${ids.length})`}
      checked={ids.length > 0 && value[field].length === ids.length}
      indeterminate={
        value[field].length > 0 && value[field].length < ids.length
      }
      disabled={!ids.length}
      onChange={(e) =>
        onChange({ ...value, [field]: e.currentTarget.checked ? ids : [] })
      }
    />
  );
  return (
    <Paper withBorder radius="md" className="library-choices">
      <Stack gap="sm">
        <Title order={4} className="library-choices-title">
          {title}
        </Title>
        {group(
          "attempts",
          library.attempts.map((a) => a.id),
          "Sessions",
        )}
        {restoring && (
          <Checkbox
            ml="lg"
            label="Include saved reflection, feedback, and focused coaching"
            checked={value.coaching}
            onChange={(e) =>
              onChange({ ...value, coaching: e.currentTarget.checked })
            }
          />
        )}
        {library.attempts.length > 0 && (
          <>
            <TextInput
              aria-label={`Search ${title.toLowerCase()} sessions`}
              placeholder="Filter sessions by problem"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
            {(showAll ? matches : matches.slice(0, SESSIONS_FIRST)).map((a) => (
              <Group
                key={a.id}
                justify="space-between"
                wrap="nowrap"
                gap="sm"
                ml="lg"
                className="library-session-row"
              >
                <Checkbox
                  checked={value.attempts.includes(a.id)}
                  onChange={(e) =>
                    toggle("attempts", a.id, e.currentTarget.checked)
                  }
                  label={a.problem.title}
                  description={`${when(a.createdAt)} · ${a.phase} · ${a.events.length} events`}
                />
                <Button
                  variant="subtle"
                  size="compact-sm"
                  onClick={() => onInspect(a)}
                >
                  View recording & chat
                </Button>
              </Group>
            ))}
            {matches.length > SESSIONS_FIRST && (
              <button
                type="button"
                className="earlier-show-all"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll
                  ? "Show fewer"
                  : `Show all ${matches.length} (${matches.length - SESSIONS_FIRST} more)`}
              </button>
            )}
          </>
        )}
        {!sandbox && (
          <>
            <Checkbox
              label={`Coach preferences (${library.memory.preferences.length})`}
              description="Includes sources, revision history, pending suggestions, and forgotten-preference records."
              checked={value.preferences}
              onChange={(e) =>
                onChange({ ...value, preferences: e.currentTarget.checked })
              }
            />
            <Accordion
              variant="contained"
              radius="sm"
              className="library-accordion"
            >
              <Accordion.Item value="preferences">
                <Accordion.Control>Inspect saved preferences</Accordion.Control>
                <Accordion.Panel>
                  <Stack>
                    {library.memory.preferences.map((p) => (
                      <div key={p.id}>
                        <Text size="sm">{p.text}</Text>
                        <Text size="xs" c="dimmed">
                          {p.scope} · {p.status} · revision {p.revision}
                        </Text>
                        <Text size="xs">Source: {p.source.quote}</Text>
                      </div>
                    ))}
                    {!library.memory.preferences.length && (
                      <Text size="sm">No saved preferences.</Text>
                    )}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
            {group(
              "evidence",
              library.memory.evidence.map((e) => e.id),
              "Skill evidence and corrections",
            )}
            <Accordion
              variant="contained"
              radius="sm"
              className="library-accordion"
            >
              <Accordion.Item value="evidence">
                <Accordion.Control>
                  Choose individual skill observations
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack>
                    {library.memory.evidence.map((row) => {
                      const e = JSON.parse(row.data),
                        correction = library.memory.corrections
                          .filter((c) => c.id === row.id)
                          .sort((a, b) => b.revision - a.revision)[0];
                      return (
                        <Checkbox
                          key={row.id}
                          checked={value.evidence.includes(row.id)}
                          onChange={(ev) =>
                            toggle("evidence", row.id, ev.currentTarget.checked)
                          }
                          label={`${e.skill} · ${e.outcome}`}
                          description={
                            <>
                              {e.observation}
                              {correction && (
                                <Text size="xs">
                                  Your correction:{" "}
                                  {JSON.parse(correction.data).text}
                                </Text>
                              )}
                            </>
                          }
                        />
                      );
                    })}
                    {!library.memory.evidence.length && (
                      <Text size="sm">No recorded observations.</Text>
                    )}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
            {group(
              "imported",
              library.importedEvidence.map((e) => e.id),
              "Imported historical notes",
            )}
            <Accordion
              variant="contained"
              radius="sm"
              className="library-accordion"
            >
              <Accordion.Item value="notes">
                <Accordion.Control>Choose imported notes</Accordion.Control>
                <Accordion.Panel>
                  <Stack>
                    {library.importedEvidence.map((e) => (
                      <Checkbox
                        key={e.id}
                        label={e.skill}
                        description={e.observation}
                        checked={value.imported.includes(e.id)}
                        onChange={(ev) =>
                          toggle("imported", e.id, ev.currentTarget.checked)
                        }
                      />
                    ))}
                    {!library.importedEvidence.length && (
                      <Text size="sm">No imported notes.</Text>
                    )}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
            <Checkbox
              label={`Memory usage receipts (${library.memory.uses.length})`}
              description="The record of which preferences and evidence were supplied to earlier replies."
              checked={value.receipts}
              onChange={(e) =>
                onChange({ ...value, receipts: e.currentTarget.checked })
              }
            />
          </>
        )}
      </Stack>
    </Paper>
  );
}
