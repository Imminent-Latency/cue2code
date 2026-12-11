"use client";

import { useRef, useState } from "react";
import { Alert, Button, FileButton, Group, Modal, Paper, Select, Text, Title } from "@mantine/core";
import { Download, Upload } from "lucide-react";
import type { CaptureScope, DiagnosticRestorePreview } from "@/lib/diagnostic-bundle-archive";

const endpoint = "/api/data/diagnostics";

function countsText(counts: Pick<DiagnosticRestorePreview, "reports" | "feedback">) {
  const reports = counts.reports === 1 ? "report" : "reports";
  const feedback = counts.feedback === 1 ? "feedback entry" : "feedback entries";
  return `${counts.reports} ${reports} and ${counts.feedback} ${feedback}`;
}

export default function DiagnosticArchives() {
  const [scope, setScope] = useState<CaptureScope>("practice");
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<DiagnosticRestorePreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const resetFile = useRef<() => void>(null);

  async function send(selected: File, token?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const query = new URLSearchParams({ scope });
      if (token) query.set("token", token);
      const res = await fetch(`${endpoint}?${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: selected,
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Could not read the diagnostic archive.");
      if (token) {
        setPreview(undefined);
        setFile(undefined);
        setNotice(`Restored ${countsText(result)}.`);
      } else {
        setFile(selected);
        setPreview(result as DiagnosticRestorePreview);
      }
    } catch (error) {
      setPreview(undefined);
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper withBorder className="settings-card">
      <div className="settings-card-heading">
        <Title order={3} className="settings-section-title">Diagnostic archives</Title>
        <Text className="settings-help">
          Back up reports and AI feedback with their captured traces. Each archive covers one library.
          Screenshot files stay on this device.
        </Text>
      </div>
      <Group align="flex-end">
        <Select
          label="Diagnostics library"
          value={scope}
          data={[
            { value: "practice", label: "Practice" },
            { value: "test", label: "Test" },
          ]}
          allowDeselect={false}
          disabled={busy}
          onChange={(value) => {
            setScope(value === "test" ? "test" : "practice");
            setPreview(undefined);
            setFile(undefined);
            setNotice("");
            setError("");
          }}
        />
        <Button
          component="a"
          href={`${endpoint}?scope=${scope}`}
          download
          variant="default"
          leftSection={<Download size={16} />}
        >
          Download archive
        </Button>
        <FileButton
          resetRef={resetFile}
          accept="application/json,.json"
          onChange={(selected) => {
            resetFile.current?.();
            if (selected) void send(selected);
          }}
        >
          {(props) => (
            <Button {...props} loading={busy} variant="default" leftSection={<Upload size={16} />}>
              Preview archive restore
            </Button>
          )}
        </FileButton>
      </Group>
      {error && <Alert color="red" role="alert" mt="sm">{error}</Alert>}
      {notice && <Text role="status" className="settings-caption">{notice}</Text>}
      <Modal
        opened={!!preview}
        title={`Restore ${scope === "test" ? "test" : "practice"} diagnostics`}
        onClose={() => { if (!busy) setPreview(undefined); }}
        centered
      >
        {preview && (
          <>
            <Text size="sm">
              Add {countsText(preview)}.
              {preview.skipped > 0 && ` Keep ${preview.skipped} existing ${preview.skipped === 1 ? "entry" : "entries"}.`}
            </Text>
            <Group justify="flex-end" mt="md">
              <Button variant="default" disabled={busy} onClick={() => setPreview(undefined)}>Cancel</Button>
              <Button
                loading={busy}
                disabled={!file || preview.reports + preview.feedback === 0}
                onClick={() => { if (file) void send(file, preview.token); }}
              >
                Restore diagnostics
              </Button>
            </Group>
          </>
        )}
      </Modal>
    </Paper>
  );
}
