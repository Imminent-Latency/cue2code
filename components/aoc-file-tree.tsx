"use client";

import { Download, RefreshCw } from "lucide-react";
import type { AocProjectSnapshot } from "@/lib/aoc-project";
import { FileExplorer } from "./workbench";

export default function AocFileTree({
  project,
  activeFile,
  activeEntryPath,
  runnableSet,
  currentDay,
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
}: {
  project: AocProjectSnapshot;
  activeFile: string;
  activeEntryPath: string;
  runnableSet: Set<string>;
  currentDay: number;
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
}) {
  const shortDirLabel = `day${String(currentDay).padStart(2, "0")}/${project.language}`;

  return (
    <FileExplorer
      files={project.files}
      folders={project.folders}
      activeFile={activeFile}
      activeEntryPath={activeEntryPath}
      runnableSet={runnableSet}
      rootDir={project.rootDir}
      rootLabel={shortDirLabel}
      ariaLabel="AoC project files"
      onSelectFile={onSelectFile}
      onSetEntryFile={onSetEntryFile}
      onCreateFile={onCreateFile}
      onCreateFolder={onCreateFolder}
      onRenamePath={onRenamePath}
      onDeletePath={onDeletePath}
      onRefreshFiles={onRefreshFiles}
      footerActions={
        onFetchInput && canFetchInput ? (
          <button
            type="button"
            className="aoc-tree-fetch-btn"
            disabled={fetchingInput}
            title="Download your personal Advent of Code input into input.txt"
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
