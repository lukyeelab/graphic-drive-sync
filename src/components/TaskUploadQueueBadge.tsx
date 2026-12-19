"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  DriveFileConflictResolution,
  ExistingDriveFileInfo,
  ExistingFileConflictMode,
  extractDroppedEntriesSync,
  findDuplicateEnabledUploadNames,
  formatFileSize,
  hasShareableThPsdForInter,
  isPsdOrPsbName,
  QueuedUploadFile,
  readDroppedFoldersFromEntries,
  resolveDriveConflictForFile,
  TaskDriveFilesState,
  TaskUploadQueue,
  UploadTargetSide,
} from "@/lib/folderUpload";

const QUEUE_FILE_DND_MIME = "application/x-graphic-drive-queue-file";

interface TaskUploadQueuePillProps {
  queue: TaskUploadQueue;
  onToggleExpand: () => void;
  onClearQueue: () => void;
}

/**
 * ป้ายสรุปคิวไฟล์แบบบรรทัดเดียว กะทัดรัด เพื่อไม่ให้ดันความสูงแถวหรือขยายความกว้างคอลัมน์ชื่องาน
 */
export function TaskUploadQueuePill({
  queue,
  onToggleExpand,
  onClearQueue,
}: TaskUploadQueuePillProps) {
  const enabledItems = queue.items.filter((i) => i.enabled);
  const thEnabledCount = enabledItems.filter((i) => i.target === "TH").length;
  const interEnabledCount = enabledItems.filter((i) => i.target === "INTER").length;
  const totalBytes = enabledItems.reduce((sum, i) => sum + i.size, 0);
  const uploadedBytes = enabledItems.reduce((sum, i) => sum + i.uploadedBytes, 0);

  const uploadingItems = enabledItems.filter((i) => i.status === "uploading");
  const queuedItems = enabledItems.filter((i) => i.status === "queued");
  const doneItems = enabledItems.filter((i) => i.status === "done");
  const failedItems = enabledItems.filter((i) => i.status === "error");

  const isRowUploading = uploadingItems.length > 0;
  const isRowActive = isRowUploading || queuedItems.length > 0;
  const allDone = enabledItems.length > 0 && doneItems.length === enabledItems.length;
  const overallPercent =
    totalBytes > 0
      ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100))
      : allDone
      ? 100
      : 0;

  const needsExistingConfirm =
    Boolean(queue.hasExistingBothLinksWarning) && !queue.confirmedUploadToExisting;
  const duplicates = findDuplicateEnabledUploadNames(queue.items);
  const hasDuplicates = duplicates.length > 0;

  return (
    <div
      className={`w-full min-w-0 rounded-xl border overflow-hidden transition-colors ${
        hasDuplicates
          ? "bg-[#FF3B30]/10 border-[#FF3B30]/35"
          : needsExistingConfirm
          ? "bg-[#FF9500]/10 border-[#FF9500]/30"
          : failedItems.length > 0
          ? "bg-[#FF3B30]/[0.07] border-[#FF3B30]/25"
          : allDone
          ? "bg-[#34C759]/[0.08] border-[#34C759]/25"
          : "bg-[#F2F2F7]/85 border-black/[0.08]"
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-1 px-2 py-1">
        <button
          type="button"
          onClick={onToggleExpand}
          className="inline-flex items-center gap-1 text-left min-w-0 flex-1 hover:opacity-80 transition-opacity cursor-pointer"
          title={
            queue.isExpanded
              ? "คลิกเพื่อย่อรายการไฟล์"
              : "คลิกเพื่อเปิดดู/ปรับแต่งรายการไฟล์แบบเต็มแถว"
          }
        >
          {isRowActive ? (
            <Loader2 className="w-3 h-3 text-[#007AFF] animate-spin shrink-0" />
          ) : hasDuplicates ? (
            <AlertTriangle className="w-3 h-3 text-[#FF3B30] shrink-0" />
          ) : needsExistingConfirm ? (
            <AlertTriangle className="w-3 h-3 text-[#FF9500] shrink-0" />
          ) : allDone ? (
            <CheckCircle2 className="w-3 h-3 text-[#34C759] shrink-0" />
          ) : failedItems.length > 0 ? (
            <XCircle className="w-3 h-3 text-[#FF3B30] shrink-0" />
          ) : (
            <FolderOpen className="w-3 h-3 text-[#007AFF] shrink-0" />
          )}

          <span className="inline-flex items-center px-1.5 py-0.25 rounded bg-[#34C759]/15 text-[#248A3D] font-bold text-[10px] shrink-0">
            TH {thEnabledCount}
          </span>
          <span className="inline-flex items-center px-1.5 py-0.25 rounded bg-[#007AFF]/12 text-[#0066D6] font-bold text-[10px] shrink-0">
            INTER {interEnabledCount}
          </span>

          <span
            className={`text-[10px] truncate tabular-nums ${
              hasDuplicates ? "text-[#D70015] font-bold" : "font-medium text-[#636366]"
            }`}
            title={
              uploadingItems.length > 1
                ? `กำลังอัปโหลดพร้อมกัน ${uploadingItems.length} ไฟล์`
                : undefined
            }
          >
            {isRowUploading
              ? uploadingItems.length > 1
                ? `${overallPercent}% · ×${uploadingItems.length}`
                : `${overallPercent}%`
              : queuedItems.length > 0
              ? "รอคิว..."
              : hasDuplicates
              ? "ชื่อไฟล์ซ้ำ"
              : needsExistingConfirm
              ? "รอเช็ก/ยืนยัน"
              : failedItems.length > 0
              ? `พลาด ${failedItems.length}`
              : allDone
              ? "อัปครบแล้ว"
              : formatFileSize(totalBytes)}
          </span>

          {queue.isExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-[#8E8E93] shrink-0 ml-auto" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#8E8E93] shrink-0 ml-auto" />
          )}
        </button>

        {!isRowActive && (
          <button
            type="button"
            onClick={onClearQueue}
            className="w-4 h-4 rounded-full hover:bg-black/10 flex items-center justify-center text-[#8E8E93] hover:text-[#FF3B30] transition-colors cursor-pointer shrink-0"
            title="ล้างคิวไฟล์ของแถวนี้"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {(isRowActive || (doneItems.length > 0 && !allDone) || failedItems.length > 0) && (
        <div className="h-[2px] w-full bg-black/[0.06]">
          <div
            className={`h-full transition-all duration-200 ${
              failedItems.length > 0
                ? "bg-[#FF3B30]"
                : allDone
                ? "bg-[#34C759]"
                : "bg-[#007AFF]"
            }`}
            style={{ width: `${overallPercent}%` }}
          />
        </div>
      )}
    </div>
  );
}

interface TaskUploadQueueDetailRowProps {
  colSpan: number;
  isLastRow: boolean;
  queue: TaskUploadQueue;
  driveFiles?: TaskDriveFilesState;
  hasBothLinks: boolean;
  onDragOver: (e: React.DragEvent<HTMLTableRowElement>) => void;
  onDragLeave: (e: React.DragEvent<HTMLTableRowElement>) => void;
  onDrop: (e: React.DragEvent<HTMLTableRowElement>) => void;
  onToggleExpand: () => void;
  onClearQueue: () => void;
  onToggleFileEnabled: (fileId: string) => void;
  onToggleFileTarget: (fileId: string) => void;
  onMoveFileToTarget: (fileId: string, target: UploadTargetSide) => void;
  onDropFilesToTarget: (files: File[], target: UploadTargetSide) => void;
  onAddSharedPsdClones: () => void;
  onChangeConflictMode: (mode: ExistingFileConflictMode) => void;
  onRefreshDriveFiles?: () => void;
  onConfirmUploadToExisting: () => void;
  onUploadExistingNow: () => void;
  onRetryFailed: () => void;
  onCancelRowUpload?: () => void;
}

/**
 * แถวย่อยแบบเต็มความกว้างตาราง แสดงไฟล์ฝั่ง TH และ INTER แบบ 2 คอลัมน์เคียงข้างกัน
 */
export function TaskUploadQueueDetailRow({
  colSpan,
  isLastRow,
  queue,
  driveFiles,
  hasBothLinks,
  onDragOver,
  onDragLeave,
  onDrop,
  onToggleExpand,
  onClearQueue,
  onToggleFileEnabled,
  onToggleFileTarget,
  onMoveFileToTarget,
  onDropFilesToTarget,
  onAddSharedPsdClones,
  onChangeConflictMode,
  onRefreshDriveFiles,
  onConfirmUploadToExisting,
  onUploadExistingNow,
  onRetryFailed,
  onCancelRowUpload,
}: TaskUploadQueueDetailRowProps) {
  const [draggingFile, setDraggingFile] = useState<{
    id: string;
    fromTarget: UploadTargetSide;
  } | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<UploadTargetSide | null>(null);
  const [dragMode, setDragMode] = useState<"move" | "copy" | null>(null);

  const thItems = queue.items.filter((i) => i.target === "TH");
  const interItems = queue.items.filter((i) => i.target === "INTER");

  const enabledItems = queue.items.filter((i) => i.enabled);
  const enabledThItems = thItems.filter((i) => i.enabled);
  const enabledInterItems = interItems.filter((i) => i.enabled);

  const thBytes = enabledThItems.reduce((sum, i) => sum + i.size, 0);
  const interBytes = enabledInterItems.reduce((sum, i) => sum + i.size, 0);
  const totalBytes = thBytes + interBytes;
  const uploadedBytes = enabledItems.reduce((sum, i) => sum + i.uploadedBytes, 0);

  const uploadingItems = enabledItems.filter((i) => i.status === "uploading");
  const queuedItems = enabledItems.filter((i) => i.status === "queued");
  const doneItems = enabledItems.filter((i) => i.status === "done");
  const failedItems = enabledItems.filter((i) => i.status === "error");
  const pendingItems = enabledItems.filter((i) => i.status === "pending");

  const isRowUploading = uploadingItems.length > 0;
  const isRowActive = isRowUploading || queuedItems.length > 0;
  const allDone = enabledItems.length > 0 && doneItems.length === enabledItems.length;
  const overallPercent =
    totalBytes > 0
      ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100))
      : allDone
      ? 100
      : 0;

  const duplicates = findDuplicateEnabledUploadNames(queue.items);
  const thDuplicates = duplicates.filter((d) => d.target === "TH");
  const interDuplicates = duplicates.filter((d) => d.target === "INTER");
  const duplicateFileIdSet = new Set(duplicates.flatMap((d) => d.fileIds));
  const hasDuplicates = duplicates.length > 0;

  const conflictMode: ExistingFileConflictMode = queue.conflictMode ?? "overwrite";
  const conflictResolutionByFileId = new Map<string, DriveFileConflictResolution>();
  let enabledDriveConflictCount = 0;

  if (driveFiles?.loaded) {
    for (const item of queue.items) {
      const existingList = item.target === "INTER" ? driveFiles.inter : driveFiles.th;
      const resolution = resolveDriveConflictForFile(item, existingList, conflictMode);
      conflictResolutionByFileId.set(item.id, resolution);
      if (item.enabled && resolution.hasExistingMatch && item.status !== "done") {
        enabledDriveConflictCount += 1;
      }
    }
  }

  const hasEnabledInterMedia = enabledInterItems.some(
    (i) => !isPsdOrPsbName(i.uploadName)
  );
  const hasEnabledInterPsd = enabledInterItems.some((i) =>
    isPsdOrPsbName(i.uploadName)
  );
  const hasShareableThPsd = hasShareableThPsdForInter(queue.items);
  const canOfferSharedPsdButton =
    hasEnabledInterMedia &&
    !hasEnabledInterPsd &&
    hasShareableThPsd &&
    !isRowActive &&
    !allDone;

  const skippedSubfolders = queue.skipped.filter((s) => s.reason === "subfolder").length;
  const skippedScreenshots = queue.skipped.filter((s) => s.reason === "screenshot").length;
  const skippedOthers = queue.skipped.length - skippedSubfolders - skippedScreenshots;

  const needsExistingConfirm =
    Boolean(queue.hasExistingBothLinksWarning) && !queue.confirmedUploadToExisting;

  const accentBorder =
    hasDuplicates || failedItems.length > 0
      ? "border-l-[#FF3B30]"
      : needsExistingConfirm
      ? "border-l-[#FF9500]"
      : allDone
      ? "border-l-[#34C759]"
      : "border-l-[#007AFF]";

  const handleColumnDragOver = (
    e: React.DragEvent<HTMLDivElement>,
    columnSide: UploadTargetSide
  ) => {
    if (draggingFile) {
      e.stopPropagation();
      if (draggingFile.fromTarget !== columnSide) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (dragOverTarget !== columnSide || dragMode !== "move") {
          setDragOverTarget(columnSide);
          setDragMode("move");
        }
      }
      return;
    }

    if (
      e.dataTransfer?.types &&
      Array.from(e.dataTransfer.types).includes("Files")
    ) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      if (dragOverTarget !== columnSide || dragMode !== "copy") {
        setDragOverTarget(columnSide);
        setDragMode("copy");
      }
    }
  };

  const handleColumnDragLeave = (
    e: React.DragEvent<HTMLDivElement>,
    columnSide: UploadTargetSide
  ) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    if (dragOverTarget === columnSide) {
      setDragOverTarget(null);
      setDragMode(null);
    }
  };

  const handleColumnDrop = (
    e: React.DragEvent<HTMLDivElement>,
    columnSide: UploadTargetSide
  ) => {
    setDragOverTarget(null);
    setDragMode(null);

    const rawInternal = e.dataTransfer.getData(QUEUE_FILE_DND_MIME);
    if (rawInternal) {
      e.preventDefault();
      e.stopPropagation();
      setDraggingFile(null);
      try {
        const parsed = JSON.parse(rawInternal) as {
          fileId?: string;
          fromTarget?: UploadTargetSide;
        };
        if (parsed.fileId && parsed.fromTarget !== columnSide) {
          onMoveFileToTarget(parsed.fileId, columnSide);
        }
      } catch {
        // Ignore malformed drag payload
      }
      return;
    }

    if (draggingFile) {
      e.preventDefault();
      e.stopPropagation();
      if (draggingFile.fromTarget !== columnSide) {
        onMoveFileToTarget(draggingFile.id, columnSide);
      }
      setDraggingFile(null);
      return;
    }

    if (
      e.dataTransfer?.types &&
      Array.from(e.dataTransfer.types).includes("Files")
    ) {
      // MUST extract entries synchronously before any await
      const entries = extractDroppedEntriesSync(e.dataTransfer);
      if (entries.length > 0 && entries.every((entry) => entry.isFile)) {
        e.preventDefault();
        e.stopPropagation();
        void readDroppedFoldersFromEntries(entries).then(({ looseFiles }) => {
          if (looseFiles.length > 0) {
            onDropFilesToTarget(looseFiles, columnSide);
          }
        });
      }
      // If a directory was dropped, let the event bubble synchronously to <tr onDrop>
    }
  };

  const renderExistingDriveFilesList = (
    files: ExistingDriveFileInfo[],
    side: UploadTargetSide
  ) => {
    if (!driveFiles?.loaded || files.length === 0) return null;
    return (
      <div className="pt-2 mt-2 border-t border-black/[0.06] space-y-1">
        <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#636366]">
          <span className="inline-flex items-center gap-1">
            <HardDrive className="w-3 h-3 text-[#8E8E93]" />
            <span>
              ไฟล์ที่มีอยู่แล้วใน Drive {side} ({files.length} ไฟล์)
            </span>
          </span>
        </div>
        <ul className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
          {files.map((df) => (
            <li
              key={df.id || df.name}
              className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#F2F2F7]/80 text-[10.5px] text-[#3A3A3C]"
            >
              <span className="truncate min-w-0 font-medium" title={df.name}>
                {df.name}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="px-1.5 py-0.25 rounded bg-black/[0.07] text-[#636366] font-mono font-bold text-[9.5px]">
                  V.{Math.max(1, df.versionCount || 1)}
                </span>
                <span className="text-[10px] text-[#8E8E93] tabular-nums">
                  {formatFileSize(df.size)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  const renderFileItem = (item: QueuedUploadFile) => {
    const isLocked =
      item.status === "queued" || item.status === "uploading" || item.status === "done";
    const isBeingDragged = draggingFile?.id === item.id;
    const isDuplicate = item.enabled && duplicateFileIdSet.has(item.id);
    const conflictRes = conflictResolutionByFileId.get(item.id);

    return (
      <li
        key={item.id}
        draggable={!isLocked}
        onDragStart={(e) => {
          if (isLocked) return;
          e.stopPropagation();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(
            QUEUE_FILE_DND_MIME,
            JSON.stringify({ fileId: item.id, fromTarget: item.target })
          );
          e.dataTransfer.setData("text/plain", item.uploadName);
          setDraggingFile({ id: item.id, fromTarget: item.target });
        }}
        onDragEnd={() => {
          setDraggingFile(null);
          setDragOverTarget(null);
          setDragMode(null);
        }}
        className={`rounded-xl px-2.5 py-1.5 border transition-all ${
          !isLocked ? "cursor-grab active:cursor-grabbing" : ""
        } ${
          isBeingDragged
            ? "opacity-45 scale-[0.99] border-[#007AFF]/40 bg-[#007AFF]/[0.05]"
            : !item.enabled
            ? "bg-black/[0.025] border-transparent opacity-55"
            : isDuplicate
            ? "bg-[#FF3B30]/[0.07] border-[#FF3B30]/45"
            : item.status === "error"
            ? "bg-[#FF3B30]/[0.06] border-[#FF3B30]/25"
            : item.status === "done"
            ? "bg-[#34C759]/[0.06] border-[#34C759]/25"
            : item.status === "queued"
            ? "bg-[#007AFF]/[0.03] border-[#007AFF]/20"
            : "bg-white border-black/[0.06] hover:border-black/[0.14]"
        }`}
      >
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={item.enabled}
            disabled={isLocked}
            onChange={() => onToggleFileEnabled(item.id)}
            className="rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]/30 cursor-pointer disabled:cursor-not-allowed shrink-0"
            aria-label={`เลือกไฟล์ ${item.uploadName}`}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="truncate font-medium text-xs text-[#1C1C1E]"
                title={item.uploadName}
              >
                {item.uploadName}
              </span>
              {item.isSharedPsdClone && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#AF52DE]/12 text-[#8932B8] font-semibold text-[10px] shrink-0">
                  ใช้ PSD จาก TH
                </span>
              )}
              {isDuplicate && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#FF3B30]/15 text-[#D70015] font-bold text-[10px] shrink-0">
                  ชื่อซ้ำ
                </span>
              )}
              {!isDuplicate &&
                item.enabled &&
                item.status !== "done" &&
                driveFiles?.loaded &&
                conflictRes &&
                (conflictRes.effectiveMode === "overwrite" ? (
                  <span
                    className="px-1.5 py-0.5 rounded-md bg-[#5856D6]/14 text-[#4341B8] font-bold text-[10px] shrink-0"
                    title={`พบไฟล์เดิมใน Drive (V.${Math.max(
                      1,
                      conflictRes.existingFile?.versionCount || 1
                    )}) จะอัปโหลดทับเป็น V.${conflictRes.nextVersionNumber}`}
                  >
                    ทับเดิม → V.{conflictRes.nextVersionNumber}
                  </span>
                ) : conflictRes.effectiveMode === "separate" ? (
                  <span
                    className="px-1.5 py-0.5 rounded-md bg-[#007AFF]/12 text-[#0066D6] font-bold text-[10px] shrink-0"
                    title={`พบไฟล์เดิมใน Drive จะอัปโหลดแยกเป็นชื่อ ${conflictRes.resolvedUploadName}`}
                  >
                    แยกไฟล์ → V.{conflictRes.nextVersionNumber}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#34C759]/12 text-[#248A3D] font-semibold text-[10px] shrink-0">
                    ไฟล์ใหม่
                  </span>
                ))}
            </div>
            <div className="flex items-center gap-2 text-[10px] text-[#8E8E93] flex-wrap">
              <span className="tabular-nums font-medium">{formatFileSize(item.size)}</span>
              {!isDuplicate &&
                item.enabled &&
                item.status !== "done" &&
                conflictRes?.effectiveMode === "separate" && (
                  <span className="text-[#0066D6] font-medium truncate">
                    จะอัปเป็น: {conflictRes.resolvedUploadName}
                  </span>
                )}
              {!isDuplicate &&
                item.enabled &&
                item.status !== "done" &&
                conflictRes?.cannotEditFallback && (
                  <span className="text-[#C97700] font-medium">
                    (ไม่มีสิทธิ์ทับไฟล์เดิม จึงแยกไฟล์ให้)
                  </span>
                )}
              {item.status === "queued" && (
                <span className="text-[#007AFF] font-semibold inline-flex items-center gap-1">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  รอคิวอัป...
                </span>
              )}
              {item.status === "uploading" && (
                <span className="text-[#007AFF] font-semibold tabular-nums">
                  กำลังอัปโหลด {item.progress}%
                </span>
              )}
              {item.status === "done" && (
                <span className="text-[#248A3D] font-semibold inline-flex items-center gap-0.5">
                  <CheckCircle2 className="w-3 h-3" />
                  สำเร็จ
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isLocked}
            onClick={() => onToggleFileTarget(item.id)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold transition-colors shrink-0 ${
              item.target === "TH"
                ? "bg-[#007AFF]/10 text-[#0066D6] hover:bg-[#007AFF]/20"
                : "bg-[#34C759]/12 text-[#248A3D] hover:bg-[#34C759]/22"
            } disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer`}
            title={
              item.target === "TH"
                ? "ย้ายไฟล์นี้ไปโฟลเดอร์ INTER"
                : "ย้ายไฟล์นี้ไปโฟลเดอร์ TH"
            }
          >
            <ArrowLeftRight className="w-2.5 h-2.5" />
            <span>{item.target === "TH" ? "ไป INTER" : "ไป TH"}</span>
          </button>
        </div>

        {item.status === "uploading" && (
          <div className="mt-1.5 h-1.5 w-full rounded-full bg-black/[0.06] overflow-hidden">
            <div
              className="h-full bg-[#007AFF] rounded-full transition-all duration-150"
              style={{ width: `${item.progress}%` }}
            />
          </div>
        )}

        {item.status === "error" && item.error && (
          <div className="mt-1 text-[10.5px] text-[#D70015] leading-snug break-words">
            {item.error}
          </div>
        )}
      </li>
    );
  };

  return (
    <tr
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="bg-[#F8F9FC]"
    >
      <td
        colSpan={colSpan}
        onClick={(e) => e.stopPropagation()}
        className={`p-0 border-l-[3px] ${accentBorder} ${
          isLastRow ? "rounded-b-[22px]" : "border-b border-[#E5E5EA]"
        }`}
      >
        <div className="px-5 py-3.5 space-y-3">
          {/* Top Header Bar */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1C1C1E] min-w-0">
                <FolderOpen className="w-4 h-4 text-[#007AFF] shrink-0" />
                <span className="truncate max-w-[360px]" title={queue.folderName}>
                  {queue.folderName}
                </span>
              </div>
              <span className="text-[11px] font-mono font-semibold text-[#636366] bg-black/[0.05] px-2 py-0.5 rounded-full tabular-nums">
                รวม {formatFileSize(totalBytes)} ({enabledItems.length} ไฟล์)
              </span>
              {queue.skipped.length > 0 && (
                <span
                  className="text-[11px] text-[#8E8E93]"
                  title={queue.skipped.map((s) => s.name).join(", ")}
                >
                  ข้ามอัตโนมัติ:{" "}
                  {[
                    skippedSubfolders > 0 ? `โฟลเดอร์ย่อย ${skippedSubfolders}` : null,
                    skippedScreenshots > 0 ? `Screenshot ${skippedScreenshots}` : null,
                    skippedOthers > 0 ? `ไฟล์อื่น ${skippedOthers}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {hasBothLinks &&
                queue.confirmedUploadToExisting &&
                pendingItems.length > 0 && (
                  <button
                    type="button"
                    disabled={hasDuplicates}
                    onClick={onUploadExistingNow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold text-xs cursor-pointer transition-colors shadow-xs"
                    title={
                      hasDuplicates
                        ? "กรุณาเลือกไฟล์ที่ชื่อซ้ำให้เหลือเพียง 1 ไฟล์ก่อนอัปโหลด"
                        : undefined
                    }
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>อัปโหลดเข้าโฟลเดอร์เดิมเลย ({pendingItems.length} ไฟล์)</span>
                  </button>
                )}

              {isRowActive && onCancelRowUpload && (
                <button
                  type="button"
                  onClick={onCancelRowUpload}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FF3B30]/12 hover:bg-[#FF3B30]/20 text-[#D70015] border border-[#FF3B30]/25 text-[11px] font-semibold cursor-pointer transition-colors"
                  title="หยุดอัปโหลดเฉพาะงานแถวนี้ (งานอื่นยังวิ่งต่อปกติ)"
                >
                  <X className="w-3 h-3" />
                  <span>หยุดแถวนี้</span>
                </button>
              )}

              {failedItems.length > 0 && !isRowActive && (
                <button
                  type="button"
                  onClick={onRetryFailed}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FF3B30] hover:bg-[#E02E24] text-white font-semibold text-xs cursor-pointer transition-colors shadow-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>ลองอัปโหลดใหม่ ({failedItems.length})</span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleExpand}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-black/5 text-[#636366] border border-black/[0.08] text-[11px] font-semibold cursor-pointer transition-colors"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>ย่อเก็บ</span>
              </button>

              {!isRowActive && (
                <button
                  type="button"
                  onClick={onClearQueue}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-[#FF3B30]/10 text-[#8E8E93] hover:text-[#D70015] border border-black/[0.08] text-[11px] font-semibold cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>ล้างคิว</span>
                </button>
              )}
            </div>
          </div>

          {/* Existing Drive Files Status & Overwrite/Separate Mode Bar */}
          {driveFiles && (
            <div className="rounded-xl bg-white border border-black/[0.08] px-3.5 py-2 flex items-center justify-between gap-3 flex-wrap text-xs">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {driveFiles.loading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 text-[#007AFF] animate-spin shrink-0" />
                    <span className="text-[#636366] font-medium">
                      กำลังตรวจสอบไฟล์ที่มีอยู่แล้วใน Google Drive (TH &amp; INTER)...
                    </span>
                  </>
                ) : driveFiles.error ? (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-[#FF9500] shrink-0" />
                    <span className="text-[#9A5B00] font-medium break-words">
                      {driveFiles.error}
                    </span>
                  </>
                ) : (
                  <>
                    <HardDrive className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                    <span className="text-[#1C1C1E] font-semibold">
                      {driveFiles.th.length === 0 && driveFiles.inter.length === 0
                        ? "โฟลเดอร์ Drive ยังว่างอยู่ (0 ไฟล์)"
                        : `ไฟล์เดิมใน Drive: TH ${driveFiles.th.length} ไฟล์ · INTER ${driveFiles.inter.length} ไฟล์`}
                    </span>
                    {enabledDriveConflictCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#5856D6]/12 text-[#4341B8] font-bold text-[10.5px]">
                        ชื่อตรงกับของเดิม {enabledDriveConflictCount} ไฟล์
                      </span>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {driveFiles.loaded && enabledDriveConflictCount > 0 && !isRowActive && (
                  <div className="inline-flex items-center rounded-full bg-[#F2F2F7] p-0.5 border border-black/[0.06]">
                    <button
                      type="button"
                      onClick={() => onChangeConflictMode("overwrite")}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                        conflictMode === "overwrite"
                          ? "bg-[#5856D6] text-white shadow-2xs"
                          : "text-[#636366] hover:text-[#1C1C1E]"
                      }`}
                      title="อัปโหลดทับไฟล์เดิมใน Google Drive เป็น Revision ใหม่ (V.2, V.3, V.4) โดยใช้ชื่อไฟล์เดิม"
                    >
                      อัปทับเดิม (V.2, V.3...)
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeConflictMode("separate")}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                        conflictMode === "separate"
                          ? "bg-[#007AFF] text-white shadow-2xs"
                          : "text-[#636366] hover:text-[#1C1C1E]"
                      }`}
                      title="เก็บไฟล์เก่าไว้ครบ และอัปไฟล์ใหม่แยกต่างหากโดยเติม _V2, _V3 ต่อท้ายชื่อไฟล์อัตโนมัติ"
                    >
                      แยกไฟล์ (_V2, _V3...)
                    </button>
                  </div>
                )}

                {onRefreshDriveFiles && !driveFiles.loading && (
                  <button
                    type="button"
                    onClick={onRefreshDriveFiles}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#636366] hover:text-[#1C1C1E] text-[11px] font-semibold cursor-pointer transition-colors"
                    title="โหลดรายชื่อไฟล์ล่าสุดจากโฟลเดอร์ Google Drive ใหม่"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>รีเฟรช</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Horizontal Existing-Links Warning Strip */}
          {needsExistingConfirm && (
            <div className="rounded-xl bg-[#FF9500]/12 border border-[#FF9500]/30 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs text-[#9A5B00]">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[#FF9500] shrink-0" />
                <span>
                  แถวนี้มีลิงก์ <strong>TH &amp; INTER</strong> อยู่แล้ว กรุณากดเปิดลิงก์เช็กก่อน
                  หากต้องการอัปโหลดเพิ่มเข้าโฟลเดอร์เดิมให้กดยืนยัน
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onConfirmUploadToExisting}
                  className="px-3 py-1.5 rounded-full bg-[#FF9500] hover:bg-[#E08600] text-white font-semibold text-xs cursor-pointer transition-colors shadow-2xs"
                >
                  ยืนยันอัปโหลดเข้าโฟลเดอร์เดิม
                </button>
                <button
                  type="button"
                  onClick={onClearQueue}
                  className="px-3 py-1.5 rounded-full bg-white hover:bg-black/5 text-[#636366] border border-black/10 font-semibold text-xs cursor-pointer transition-colors"
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          )}

          {/* Overall Upload Progress Strip */}
          {(isRowActive || doneItems.length > 0 || failedItems.length > 0) && (
            <div className="rounded-xl bg-white border border-black/[0.06] px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span
                  className={
                    failedItems.length > 0
                      ? "text-[#D70015] font-semibold"
                      : allDone
                      ? "text-[#248A3D] font-semibold"
                      : "text-[#007AFF] font-semibold"
                  }
                >
                  {uploadingItems.length > 1
                    ? `กำลังอัปโหลดพร้อมกัน ${uploadingItems.length} ไฟล์ (${doneItems.length}/${enabledItems.length} เสร็จแล้ว)`
                    : uploadingItems.length === 1
                    ? `กำลังอัปโหลดไฟล์ขึ้น Google Drive... (${doneItems.length}/${enabledItems.length} ไฟล์)`
                    : queuedItems.length > 0
                    ? `อยู่ในคิวอัปโหลดพร้อมกัน... (รอ ${queuedItems.length} ไฟล์ · เสร็จแล้ว ${doneItems.length}/${enabledItems.length})`
                    : allDone
                    ? `อัปโหลดไฟล์สำเร็จครบทั้งหมด ${doneItems.length} ไฟล์แล้ว`
                    : failedItems.length > 0
                    ? `อัปโหลดสำเร็จ ${doneItems.length} ไฟล์ · ล้มเหลว ${failedItems.length} ไฟล์`
                    : `พร้อมอัปโหลด ${pendingItems.length} ไฟล์`}
                </span>
                <span className="font-mono font-bold tabular-nums text-[#1C1C1E]">
                  {overallPercent}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/[0.06] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    failedItems.length > 0
                      ? "bg-[#FF3B30]"
                      : allDone
                      ? "bg-[#34C759]"
                      : "bg-[#007AFF]"
                  }`}
                  style={{ width: `${overallPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* Side-by-Side 2-Column File Panels (TH | INTER) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Left Column: TH */}
            <div
              onDragOver={(e) => handleColumnDragOver(e, "TH")}
              onDragLeave={(e) => handleColumnDragLeave(e, "TH")}
              onDrop={(e) => handleColumnDrop(e, "TH")}
              className={`rounded-2xl border p-3 space-y-2 transition-all ${
                dragOverTarget === "TH"
                  ? "bg-[#34C759]/[0.08] border-[#34C759] border-dashed ring-2 ring-[#34C759]/30"
                  : "bg-white/80 border-[#34C759]/25"
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#34C759]/15">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-[#34C759] text-white font-bold text-[11px]">
                    TH
                  </span>
                  <span className="text-xs font-semibold text-[#1C1C1E]">
                    {enabledThItems.length} ไฟล์
                  </span>
                  {dragOverTarget === "TH" && (
                    <span className="text-[10.5px] font-bold text-[#248A3D] bg-[#34C759]/15 px-2 py-0.5 rounded-full animate-pulse">
                      {dragMode === "move"
                        ? "ปล่อยเพื่อย้ายมาฝั่ง TH"
                        : "ปล่อยไฟล์เพื่อเพิ่มเข้า TH"}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-[#636366] tabular-nums">
                  {formatFileSize(thBytes)}
                </span>
              </div>

              {thDuplicates.length > 0 && (
                <div className="rounded-xl bg-[#FF3B30]/10 border border-[#FF3B30]/35 px-2.5 py-1.5 flex items-start gap-1.5 text-[11px] font-semibold text-[#D70015]">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#FF3B30] shrink-0 mt-0.5" />
                  <span>
                    มีไฟล์ชื่อซ้ำ ({thDuplicates.map((d) => d.uploadName).join(", ")}) กรุณาเลือกเพียง 1 ไฟล์
                  </span>
                </div>
              )}

              {thItems.length === 0 ? (
                <div className="py-5 rounded-xl border border-dashed border-[#34C759]/30 text-center text-xs text-[#8E8E93]">
                  ลากไฟล์มาวางฝั่ง TH ที่นี่
                </div>
              ) : (
                <ul className="space-y-1.5">{thItems.map(renderFileItem)}</ul>
              )}

              {renderExistingDriveFilesList(driveFiles?.th || [], "TH")}
            </div>

            {/* Right Column: INTER */}
            <div
              onDragOver={(e) => handleColumnDragOver(e, "INTER")}
              onDragLeave={(e) => handleColumnDragLeave(e, "INTER")}
              onDrop={(e) => handleColumnDrop(e, "INTER")}
              className={`rounded-2xl border p-3 space-y-2 transition-all ${
                dragOverTarget === "INTER"
                  ? "bg-[#007AFF]/[0.08] border-[#007AFF] border-dashed ring-2 ring-[#007AFF]/30"
                  : "bg-white/80 border-[#007AFF]/25"
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#007AFF]/15">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-[#007AFF] text-white font-bold text-[11px]">
                    INTER
                  </span>
                  <span className="text-xs font-semibold text-[#1C1C1E]">
                    {enabledInterItems.length} ไฟล์
                  </span>
                  {dragOverTarget === "INTER" && (
                    <span className="text-[10.5px] font-bold text-[#0066D6] bg-[#007AFF]/15 px-2 py-0.5 rounded-full animate-pulse">
                      {dragMode === "move"
                        ? "ปล่อยเพื่อย้ายมาฝั่ง INTER"
                        : "ปล่อยไฟล์เพื่อเพิ่มเข้า INTER"}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-[#636366] tabular-nums">
                  {formatFileSize(interBytes)}
                </span>
              </div>

              {interDuplicates.length > 0 && (
                <div className="rounded-xl bg-[#FF3B30]/10 border border-[#FF3B30]/35 px-2.5 py-1.5 flex items-start gap-1.5 text-[11px] font-semibold text-[#D70015]">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#FF3B30] shrink-0 mt-0.5" />
                  <span>
                    มีไฟล์ชื่อซ้ำ ({interDuplicates.map((d) => d.uploadName).join(", ")}) กรุณาเลือกเพียง 1 ไฟล์
                  </span>
                </div>
              )}

              {interItems.length === 0 ? (
                <div className="py-5 rounded-xl border border-dashed border-[#007AFF]/30 text-center text-xs text-[#8E8E93]">
                  ลากไฟล์มาวางฝั่ง INTER ที่นี่ (หรือไฟล์ขึ้นต้น C_)
                </div>
              ) : (
                <ul className="space-y-1.5">{interItems.map(renderFileItem)}</ul>
              )}

              {canOfferSharedPsdButton && (
                <button
                  type="button"
                  onClick={onAddSharedPsdClones}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#AF52DE]/12 hover:bg-[#AF52DE]/20 text-[#8932B8] font-semibold text-xs cursor-pointer transition-colors"
                >
                  <CopyPlus className="w-3.5 h-3.5" />
                  <span>+ แชร์ PSD จาก TH ไป INTER (เติม C_ อัตโนมัติ)</span>
                </button>
              )}

              {renderExistingDriveFilesList(driveFiles?.inter || [], "INTER")}
            </div>
          </div>

          <div className="text-[10.5px] text-[#8E8E93] flex items-center justify-between flex-wrap gap-2">
            <span>
              ทิป: ลากไฟล์ข้ามไปมาระหว่างฝั่ง <b>TH ↔ INTER</b>, ลากไฟล์จากคอมมาวางเพิ่มในฝั่งที่ต้องการ, หรือกดปุ่มสลับได้เลย
            </span>
          </div>
        </div>
      </td>
    </tr>
  );
}
