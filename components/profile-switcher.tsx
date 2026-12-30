"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Menu, Modal, Paper, Text, TextInput, Title } from "@mantine/core";
import {
  Check,
  ChevronsUpDown,
  Ellipsis,
  Pencil,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import { Button } from "./ui";
import { languageConfig, type LanguageId } from "@/lib/languages";

export type ProfileSummaryDto = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
  isDefault: boolean;
  isActive: boolean;
  onboardingComplete: boolean;
  language: LanguageId;
  attemptCount: number;
};

export type ProfilesPayloadDto = {
  activeProfileId: string;
  profiles: ProfileSummaryDto[];
  lockedToEnvDatabase?: boolean;
  managementAvailable?: boolean;
};

export type ProfileSwitcherProps = {
  profiles?: ProfilesPayloadDto;
  variant?: "sidebar" | "pill" | "settings";
  /** Menu entries shown after the profile actions. The sidebar uses this for Settings, Docs and the host's account entries. */
  menuExtras?: ReactNode;
  disabled?: boolean;
  sandboxMode?: boolean;
  onSwitch: (profileId: string) => Promise<void>;
  onCreate: (name: string) => Promise<void>;
  onRename: (profileId: string, name: string) => Promise<void>;
  onDelete: (profileId: string) => Promise<void>;
  onError: (err: unknown) => void;
};

function profileMeta(p: ProfileSummaryDto) {
  const lang = languageConfig(p.language).shortLabel;
  if (!p.onboardingComplete) return `${lang} · New profile`;
  const count =
    p.attemptCount === 1 ? "1 session" : `${p.attemptCount} sessions`;
  return `${lang} · ${count}`;
}

function profileInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "P";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export default function ProfileSwitcher({
  profiles,
  variant = "sidebar",
  menuExtras,
  disabled = false,
  sandboxMode = false,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
  onError,
}: ProfileSwitcherProps) {
  const createFieldId = useId();
  const [creating, setCreating] = useState(false);
  const newProfileRef = useRef<HTMLButtonElement>(null);
  const focusNewProfile = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);

  const list = profiles?.profiles ?? [];
  const active =
    list.find((p) => p.id === profiles?.activeProfileId) ?? list[0];
  const switchingLocked =
    disabled ||
    sandboxMode ||
    profiles?.managementAvailable === false ||
    Boolean(profiles?.lockedToEnvDatabase);

  // One fixed profile leaves nothing to pick or manage, so a menu with other entries drops the section.
  const showProfiles =
    menuExtras == null ||
    list.length > 1 ||
    profiles?.managementAvailable !== false;

  useEffect(() => {
    if (!manageOpen) {
      setCreating(false);
      setEditingId(null);
      setEditingName("");
      setConfirmDeleteId(null);
    }
  }, [manageOpen]);

  // "New profile" is hidden or disabled while the form is open, so it can only take focus after the form closes.
  useEffect(() => {
    if (creating || !focusNewProfile.current) return;
    focusNewProfile.current = false;
    newProfileRef.current?.focus();
  }, [creating]);

  if (!active) {
    // Profiles arrive with the app state. Until then the sidebar still offers its other entries.
    if (variant !== "sidebar" || menuExtras == null) return null;
    return (
      <Menu position="top-start" width={256} shadow="md" withinPortal>
        <Menu.Target>
          <button
            type="button"
            className="profile-switcher-sidebar"
            aria-label="Menu"
          >
            <span className="profile-avatar" aria-hidden="true">
              <Ellipsis size={16} />
            </span>
            <span className="profile-switcher-text">
              <strong>Menu</strong>
            </span>
            <ChevronsUpDown size={16} className="profile-switcher-chevron" />
          </button>
        </Menu.Target>
        <Menu.Dropdown className="profile-menu-dropdown">
          {menuExtras}
        </Menu.Dropdown>
      </Menu>
    );
  }

  // One row form is open at a time: create, rename or delete.
  const startCreate = () => {
    setEditingId(null);
    setConfirmDeleteId(null);
    setNewName("");
    setCreating(true);
  };

  const cancelCreate = () => {
    focusNewProfile.current = true;
    setCreating(false);
  };

  const submitCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || busy || switchingLocked) return;
    setBusy(true);
    try {
      await onCreate(trimmed);
      setCreating(false);
      setManageOpen(false);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const handleSwitch = async (id: string) => {
    if (id === active.id || switchingLocked) return;
    setBusy(true);
    try {
      await onSwitch(id);
      setManageOpen(false);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const submitRename = async (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await onRename(id, trimmed);
      setEditingId(null);
      setEditingName("");
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const intro =
    "Each profile keeps its own practice sessions, skill ratings, language, and coaching history.";
  const newProfileButton = (
    <Button
      ref={newProfileRef}
      className="button secondary"
      disabled={busy || switchingLocked || creating}
      onClick={startCreate}
    >
      <Plus size={16} /> New profile
    </Button>
  );
  const profileRows = (
    <div className="profile-manage-list">
      {list.map((p) => {
        const editing = editingId === p.id;
        const confirmingDelete = confirmDeleteId === p.id;
        return (
          <div
            key={p.id}
            className={[
              "profile-manage-row",
              p.isActive ? "active" : "",
              confirmingDelete ? "confirming" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <div className="profile-manage-info">
              {editing ? (
                <div className="profile-rename-row">
                  <TextInput
                    aria-label={`Rename ${p.name}`}
                    size="xs"
                    value={editingName}
                    maxLength={40}
                    disabled={busy}
                    autoFocus
                    onChange={(e) => setEditingName(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && editingName.trim()) {
                        e.preventDefault();
                        void submitRename(p.id);
                      } else if (e.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                  />
                  <Button
                    className="button primary compact"
                    disabled={busy || !editingName.trim()}
                    onClick={() => void submitRename(p.id)}
                  >
                    Save
                  </Button>
                  <Button
                    className="text-button"
                    disabled={busy}
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <>
                  <div className="profile-manage-title">
                    <strong title={p.name}>{p.name}</strong>
                    {p.isActive && <span className="pill mint">Active</span>}
                    {p.isDefault && <span className="pill">Default</span>}
                  </div>
                  <span className="small">{profileMeta(p)}</span>
                </>
              )}
            </div>
            {!editing && (
              <div
                className={
                  confirmingDelete
                    ? "profile-manage-actions profile-manage-confirm"
                    : "profile-manage-actions"
                }
              >
                {confirmingDelete ? (
                  <>
                    <label
                      className="profile-delete-prompt"
                      htmlFor={`profile-delete-${p.id}`}
                    >
                      Type DELETE to remove {p.name} and its practice data
                    </label>
                    <TextInput
                      id={`profile-delete-${p.id}`}
                      className="profile-delete-input"
                      size="xs"
                      disabled={busy}
                      value={confirmation}
                      onChange={(e) => setConfirmation(e.currentTarget.value)}
                      autoFocus
                    />
                    <Button
                      className="button secondary compact profile-delete-confirm"
                      disabled={
                        busy || switchingLocked || confirmation !== "DELETE"
                      }
                      onClick={() => void handleDelete(p.id)}
                    >
                      Delete profile
                    </Button>
                    <Button
                      className="text-button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    {!p.isActive && (
                      <Button
                        className="button secondary compact"
                        disabled={busy || switchingLocked}
                        onClick={() => void handleSwitch(p.id)}
                      >
                        Switch
                      </Button>
                    )}
                    <Button
                      className="icon-button"
                      aria-label={`Rename ${p.name}`}
                      disabled={busy || switchingLocked}
                      onClick={() => {
                        setCreating(false);
                        setConfirmDeleteId(null);
                        setEditingId(p.id);
                        setEditingName(p.name);
                      }}
                    >
                      <Pencil size={14} />
                    </Button>
                    {!p.isDefault && (
                      <Button
                        className="icon-button"
                        aria-label={`Delete profile ${p.name}`}
                        title="Delete profile"
                        disabled={busy || switchingLocked}
                        onClick={() => {
                          setCreating(false);
                          setConfirmation("");
                          setConfirmDeleteId(p.id);
                        }}
                      >
                        <Trash2 size={14} />
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
      {creating && (
        <div className="profile-manage-row profile-create-row">
          <label className="profile-create-label" htmlFor={createFieldId}>
            Profile name
          </label>
          <TextInput
            id={createFieldId}
            className="profile-create-input"
            size="xs"
            placeholder="e.g. C++ interview prep"
            aria-describedby={`${createFieldId}-help`}
            value={newName}
            maxLength={40}
            disabled={busy}
            autoFocus
            // The dialog's focus trap would otherwise focus its close button.
            data-autofocus
            onChange={(e) => setNewName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitCreate();
              } else if (e.key === "Escape" && variant === "settings") {
                // In the dialog, Escape closes the whole dialog, which returns focus itself.
                cancelCreate();
              }
            }}
          />
          <Button
            className="button primary compact"
            disabled={busy || switchingLocked || !newName.trim()}
            onClick={() => void submitCreate()}
          >
            {busy ? "Creating…" : "Create profile"}
          </Button>
          <Button
            className="text-button"
            disabled={busy}
            onClick={cancelCreate}
          >
            Cancel
          </Button>
          <p id={`${createFieldId}-help`} className="profile-create-help">
            Starts with a clean learning history, skill rating, and guided
            setup. Your LeetCode extension and cached problems stay available.
          </p>
        </div>
      )}
    </div>
  );

  // Settings › Profiles: one card with the action in its header row, like the
  // other Settings cards. The modal keeps its intro, list and footer buttons.
  const settingsCard = (
    <Paper withBorder className="settings-card settings-rows">
      <div className="settings-row">
        <div className="settings-row-text">
          <Title order={2} className="settings-row-title">
            Profiles
          </Title>
          <Text className="settings-help">{intro}</Text>
        </div>
        {newProfileButton}
      </div>
      {profileRows}
    </Paper>
  );

  return (
    <>
      {variant === "settings" ? (
        settingsCard
      ) : (
        <Menu
          position={variant === "sidebar" ? "top-start" : "bottom-end"}
          width={256}
          shadow="md"
          withinPortal
        >
          <Menu.Target>
            <button
              ref={triggerRef}
              type="button"
              className={
                variant === "sidebar"
                  ? "profile-switcher-sidebar"
                  : "profile-switcher-pill"
              }
              // With other entries in the menu the trigger stays usable. The profile items carry the busy state.
              disabled={menuExtras == null && (busy || disabled)}
              aria-label={
                menuExtras == null
                  ? `Switch profile (${active.name})`
                  : `Profile menu (${active.name})`
              }
              title={`${active.name} · ${profileMeta(active)}`}
            >
              <span className="profile-avatar" aria-hidden="true">
                {profileInitials(active.name)}
              </span>
              <span className="profile-switcher-text">
                <strong>{active.name}</strong>
                {variant === "sidebar" && <small>{profileMeta(active)}</small>}
              </span>
              <ChevronsUpDown size={16} className="profile-switcher-chevron" />
            </button>
          </Menu.Target>

          <Menu.Dropdown className="profile-menu-dropdown">
            {showProfiles && (
              <>
                <Menu.Label>Profiles</Menu.Label>
                <div className="profile-menu-list">
                  {list.map((p) => (
                    <Menu.Item
                      key={p.id}
                      disabled={
                        busy || disabled || (switchingLocked && !p.isActive)
                      }
                      onClick={() => void handleSwitch(p.id)}
                      rightSection={
                        p.isActive ? <Check size={14} /> : undefined
                      }
                      data-active-profile={p.isActive || undefined}
                      aria-current={p.isActive || undefined}
                      title={p.name}
                    >
                      <div className="profile-menu-item">
                        <span>{p.name}</span>
                        <small>{profileMeta(p)}</small>
                      </div>
                    </Menu.Item>
                  ))}
                </div>
                <Menu.Divider />
                <Menu.Item
                  leftSection={<Plus size={14} />}
                  disabled={busy || switchingLocked}
                  onClick={() => {
                    startCreate();
                    setManageOpen(true);
                  }}
                >
                  New profile
                </Menu.Item>
                <Menu.Item
                  leftSection={<Users size={14} />}
                  disabled={busy || switchingLocked}
                  onClick={() => setManageOpen(true)}
                >
                  Manage profiles…
                </Menu.Item>
              </>
            )}
            {showProfiles && menuExtras != null && <Menu.Divider />}
            {menuExtras}
          </Menu.Dropdown>
        </Menu>
      )}

      <Modal
        opened={manageOpen}
        onClose={() => !busy && setManageOpen(false)}
        // The menu item that opened the dialog is gone by now, so focus goes back to the menu's button.
        returnFocus={false}
        onExitTransitionEnd={() => triggerRef.current?.focus()}
        title="Manage profiles"
        size={520}
        className="c2c-prepare-modal"
      >
        <p className="modal-intro">{intro}</p>
        {profileRows}
        {/* The create form has its own buttons. */}
        {!creating && (
          <div className="profile-modal-actions">
            {newProfileButton}
            <Button
              className="button primary"
              disabled={busy}
              onClick={() => setManageOpen(false)}
            >
              Done
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}
