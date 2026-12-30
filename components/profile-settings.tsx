"use client";
import { useState, type ReactNode } from "react";
import { Button, SectionSwitch } from "./ui";
import { Paper, Select, Stack, Text, Title } from "@mantine/core";
import {
  ALL_LANGUAGE_IDS,
  languageConfig,
  type LanguageId,
} from "@/lib/languages";
import type { TodayViewMode } from "@/lib/today-chat-types";

export default function ProfileSettings({
  language,
  profileName,
  onLanguageChange,
  todayMode,
  onTodayModeChange,
  onStartTour,
  children,
}: {
  language: LanguageId;
  profileName?: string;
  onLanguageChange: (language: LanguageId) => Promise<void>;
  todayMode?: TodayViewMode;
  onTodayModeChange?: (mode: TodayViewMode) => void;
  onStartTour?: () => void;
  children?: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  async function save(value: string | null) {
    if (!value) return;
    setSaving(true);
    setMessage("");
    try {
      await onLanguageChange(value as LanguageId);
      setMessage("Practice language saved.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save the practice language.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack gap="md">
      <Paper withBorder className="settings-card settings-rows">
        <div className="settings-row">
          <div className="settings-row-text">
            <Title order={2} className="settings-row-title">
              Practice language
            </Title>
            <Text className="settings-help">
              Used for new assessments, recommendations and editor checks
              {profileName ? ` for ${profileName}` : ""}.
            </Text>
            {message && (
              <Text className="settings-caption" role="status">
                {message}
              </Text>
            )}
          </div>
          <Select
            aria-label="Practice language"
            className="settings-row-control"
            allowDeselect={false}
            value={language}
            disabled={saving}
            data={ALL_LANGUAGE_IDS.map((id) => ({
              value: id,
              label: languageConfig(id).label,
            }))}
            onChange={(value) => void save(value)}
          />
        </div>
      </Paper>
      {todayMode && onTodayModeChange && (
        <Paper withBorder className="settings-card settings-rows">
          <div className="settings-row">
            <div className="settings-row-text">
              <Title order={2} className="settings-row-title">
                Cue page
              </Title>
              <Text className="settings-help">
                Choose between the full-window Cue chat or the classic
                dashboard.
              </Text>
            </div>
            <SectionSwitch
              aria-label="Cue page layout"
              value={todayMode}
              onChange={onTodayModeChange}
              data={[
                { value: "cue", label: "Cue chat" },
                { value: "classic", label: "Classic dashboard" },
              ]}
            />
          </div>
        </Paper>
      )}
      {onStartTour && (
        <Paper withBorder className="settings-card settings-rows">
          <div className="settings-row">
            <div className="settings-row-text">
              <Title order={2} className="settings-row-title">
                Platform walkthrough
              </Title>
              <Text className="settings-help">
                Revisit the guided tour of Cue, Progress, Puzzles, Web IDE,
                and Settings.
              </Text>
            </div>
            <Button className="button secondary" onClick={onStartTour}>
              Start tour
            </Button>
          </div>
        </Paper>
      )}
      {children}
    </Stack>
  );
}
