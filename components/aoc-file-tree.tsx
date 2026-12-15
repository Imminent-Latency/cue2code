"use client";

import { Download, RefreshCw } from "lucide-react";
import type { LanguageId } from "@/lib/languages";
import { FileExplorer } from "./workbench";

export default function AocFileTree({
  project,
  activeFile,
  activeEntryPath,
  runnableSet,
  currentDay,
  rootLabel,
  ariaLabel,
  fetchTitle,
  onSelectFile,
  onSetEntryFile,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onDeletePath,
  onFetchInput,
  fetchingInput,
  canFetchInput,
  onRefreshFiles,
  diskBacked = true,
}: {
  project: {
    language: LanguageId;
    rootDir: string;
    files: Record<string, string>;
    folders: string[];
  };
  activeFile?: string;
  activeEntryPath: string;
  runnableSet: Set<string>;
  currentDay?: number;
  rootLabel?: string;
  ariaLabel?: string;
  fetchTitle?: string;
  onSelectFile: (filePath: string) => void;
  onSetEntryFile: (filePath: string) => void;
  onCreateFile: (filePath: string) => Promise<boolean>;
  onCreateFolder: (folderPath: string) => Promise<boolean>;
  onRenamePath: (oldPath: string, newPath: string) => Promise<boolean>;
  onDeletePath: (targetPath: string) => Promise<boolean>;
  onFetchInput?: () => void;
  fetchingInput?: boolean;
  canFetchInput?: boolean;
  onRefreshFiles?: () => void;
  diskBacked?: boolean;
}) {
  const shortDirLabel =
    rootLabel ??
    `day${String(currentDay ?? 1).padStart(2, "0")}/${project.language}`;

  return (
    <FileExplorer
      files={project.files}
      folders={project.folders}
      activeFile={activeFile}
      activeEntryPath={activeEntryPath}
      runnableSet={runnableSet}
      rootDir={diskBacked ? project.rootDir : undefined}
      rootLabel={shortDirLabel}
      ariaLabel={ariaLabel ?? "AoC project files"}
      onSelectFile={onSelectFile}
      onSetEntryFile={onSetEntryFile}
      onCreateFile={onCreateFile}
      onCreateFolder={onCreateFolder}
      onRenamePath={onRenamePath}
      onDeletePath={onDeletePath}
      onRefreshFiles={onRefreshFiles}
      refreshLabel={diskBacked ? "Reload from disk" : "Reload project files"}
      footerActions={
        onFetchInput && canFetchInput ? (
          <button
            type="button"
            className="aoc-tree-fetch-btn"
            disabled={fetchingInput}
            title={
              fetchTitle ??
              "Download your personal Advent of Code input into input.txt"
            }
            onClick={onFetchInput}
          >
            {fetchingInput ? (
              <RefreshCw size={14} className="spin" />
            ) : (
              <Download size={14} />
            )}
            <span>Fetch input.txt</span>
          </button>
        ) : undefined
      }
    />
  );
}
