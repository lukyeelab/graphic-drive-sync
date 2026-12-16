"use client";

import React from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  FolderOpen,
  Loader2,
  RotateCcw,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  formatFileSize,
  isPsdOrPsbName,
  TaskUploadQueue,
} from "@/lib/folderUpload";

interface TaskUploadQueueBadgeProps {
  queue: TaskUploadQueue;
  hasBothLinks: boolean;
  isUploading: boolean;
  onToggleExpand: () => void;
  onClearQueue: () => void;
  onToggleFileEnabled: (fileId: string) => void;
  onToggleFileTarget: (fileId: string) => void;
  onAddSharedPsdClones: () => void;
  onConfirmUploadToExisting: () => void;
  onUploadExistingNow: () => void;
  onRetryFailed: () => void;
}

export function TaskUploadQueueBadge({
  queue,
  hasBothLinks,
  isUploading,
  onToggleExpand,
  onClearQueue,
  onToggleFileEnabled,
  onToggleFileTarget,
  onAddSharedPsdClones,
  onConfirmUploadToExisting,
  onUploadExistingNow,
  onRetryFailed,
}: TaskUploadQueueBadgeProps) {
  const enabledItems = queue.items.filter((i) => i.enabled);
  const thEnabledCount = enabledItems.filter((i) => i.target === "TH").length;
  const interEnabledCount = enabledItems.filter((i) => i.target === "INTER").length;
  const totalBytes = enabledItems.reduce((sum, i) => sum + i.size, 0);
  const uploadedBytes = enabledItems.reduce((sum, i) => sum + i.uploadedBytes, 0);

  const uploadingItems = enabledItems.filter((i) => i.status === "uploading");
  const doneItems = enabledItems.filter((i) => i.status === "done");
  const failedItems = enabledItems.filter((i) => i.status === "error");
  const pendingItems = enabledItems.filter((i) => i.status === "pending");

  const isRowUploading = uploadingItems.length > 0;
  const allDone = enabledItems.length > 0 && doneItems.length === enabledItems.length;
  const overallPercent =
    totalBytes > 0
      ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100))
      : allDone
      ? 100
      : 0;

  // Check if user manually flipped a non-PSD media file to INTER and TH has a PSD not yet cloned
  const hasEnabledInterMedia = enabledItems.some(
    (i) => i.target === "INTER" && !isPsdOrPsbName(i.uploadName)
  );
  const hasEnabledInterPsd = enabledItems.some(
    (i) => i.target === "INTER" && isPsdOrPsbName(i.uploadName)
  );
  const hasThPsd = queue.items.some(
    (i) => i.target === "TH" && !i.isSharedPsdClone && isPsdOrPsbName(i.originalName)
  );
  const canOfferSharedPsdButton =
    hasEnabledInterMedia && !hasEnabledInterPsd && hasThPsd && !isRowUploading && !allDone;

  const skippedSubfolders = queue.skipped.filter((s) => s.reason === "subfolder").length;
  const skippedScreenshots = queue.skipped.filter((s) => s.reason === "screenshot").length;
  const skippedOthers = queue.skipped.length - skippedSubfolders - skippedScreenshots;

  const needsExistingConfirm =
    Boolean(queue.hasExistingBothLinksWarning) && !queue.confirmedUploadToExisting;

  return (
    <div
      className="mt-1.5 rounded-xl border border-black/[0.08] bg-[#F2F2F7]/75 px-2.5 py-2 text-[11px] text-[#1C1C1E]"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Compact Header Summary */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={onToggleExpand}
          className="inline-flex items-center gap-1.5 text-left hover:opacity-85 transition-opacity cursor-pointer min-w-0 flex-1"
          title="คลิกเพื่อดู/ปรับแต่งรายชื่อไฟล์ก่อนอัปโหลด"
        >
          {isRowUploading ? (
            <Loader2 className="w-3.5 h-3.5 text-[#007AFF] animate-spin shrink-0" />
          ) : allDone ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#34C759] shrink-0" />
          ) : failedItems.length > 0 ? (
            <XCircle className="w-3.5 h-3.5 text-[#FF3B30] shrink-0" />
          ) : (
            <FolderOpen className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
          )}

          <div className="flex items-center gap-1 flex-wrap">
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#34C759]/15 text-[#248A3D] font-bold text-[10px]">
              TH {thEnabledCount}
            </span>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#007AFF]/12 text-[#0066D6] font-bold text-[10px]">
              INTER {interEnabledCount}
            </span>
            <span className="text-[10px] text-[#8E8E93] font-medium tabular-nums">
              {formatFileSize(totalBytes)}
            </span>
            {queue.skipped.length > 0 && (
              <span className="text-[10px] text-[#8E8E93]">
                (ข้าม {queue.skipped.length})
              </span>
            )}
          </div>

          {queue.isExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-[#8E8E93] shrink-0 ml-auto" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#8E8E93] shrink-0 ml-auto" />
          )}
        </button>

        {!isRowUploading && (
          <button
            type="button"
            onClick={onClearQueue}
            className="w-5 h-5 rounded-full hover:bg-black/10 flex items-center justify-center text-[#8E8E93] hover:text-[#FF3B30] transition-colors cursor-pointer shrink-0"
            title="ล้างคิวไฟล์ของแถวนี้"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Warning when dropped onto a row that already has both TH & INTER links */}
      {needsExistingConfirm && (
        <div className="mt-2 rounded-lg bg-[#FF9500]/12 border border-[#FF9500]/30 p-2 text-[10px] text-[#9A5B00] space-y-1.5">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#FF9500] shrink-0 mt-0.5" />
            <span>
              แถวนี้มีลิงก์ <strong>TH &amp; INTER</strong> อยู่แล้ว กรุณากดเปิดลิงก์เช็กก่อน
              หากต้องการอัปโหลดเพิ่มเข้าโฟลเดอร์เดิมให้กดยืนยัน
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onConfirmUploadToExisting}
              className="px-2 py-1 rounded-lg bg-[#FF9500] hover:bg-[#E08600] text-white font-semibold cursor-pointer transition-colors"
            >
              ยืนยันอัปโหลดเข้าโฟลเดอร์เดิม
            </button>
            <button
              type="button"
              onClick={onClearQueue}
              className="px-2 py-1 rounded-lg bg-white hover:bg-black/5 text-[#636366] border border-black/10 font-medium cursor-pointer transition-colors"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      )}

      {/* Direct upload trigger for confirmed existing-folder rows */}
      {hasBothLinks &&
        queue.confirmedUploadToExisting &&
        !isUploading &&
        !isRowUploading &&
        pendingItems.length > 0 && (
          <div className="mt-2">
            <button
              type="button"
              onClick={onUploadExistingNow}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[11px] cursor-pointer transition-colors shadow-2xs"
            >
              <Upload className="w-3 h-3" />
              <span>อัปโหลดเข้าโฟลเดอร์เดิมเลย ({pendingItems.length} ไฟล์)</span>
            </button>
          </div>
        )}

      {/* Progress / Result Bar */}
      {(isRowUploading || doneItems.length > 0 || failedItems.length > 0) && (
        <div className="mt-2 space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span
              className={
                failedItems.length > 0
                  ? "text-[#D70015] font-semibold"
                  : allDone
                  ? "text-[#248A3D] font-semibold"
                  : "text-[#007AFF] font-semibold"
              }
            >
              {isRowUploading
                ? `กำลังอัปโหลด... (${doneItems.length}/${enabledItems.length})`
                : allDone
                ? `อัปโหลดสำเร็จครบ ${doneItems.length} ไฟล์`
                : failedItems.length > 0
                ? `สำเร็จ ${doneItems.length} · ล้มเหลว ${failedItems.length}`
                : `พร้อมอัปโหลด ${pendingItems.length} ไฟล์`}
            </span>
            <span className="font-mono font-bold tabular-nums text-[#636366]">
              {overallPercent}%
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-black/[0.08] overflow-hidden">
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
          {failedItems.length > 0 && !isUploading && !isRowUploading && (
            <button
              type="button"
              onClick={onRetryFailed}
              className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FF3B30]/12 hover:bg-[#FF3B30]/20 text-[#D70015] font-semibold text-[10px] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>ลองอัปโหลดไฟล์ที่ล้มเหลวใหม่ ({failedItems.length})</span>
            </button>
          )}
        </div>
      )}

      {/* Collapsible File List */}
      {queue.isExpanded && (
        <div className="mt-2 pt-2 border-t border-black/[0.07] space-y-1.5">
          {queue.items.length === 0 ? (
            <div className="text-[10px] text-[#8E8E93] italic py-1">
              ไม่พบไฟล์สื่อ (.psd/.psb/รูป/วิดีโอ) ในชั้นนอกสุดของโฟลเดอร์นี้
            </div>
          ) : (
            <ul className="space-y-1 max-h-52 overflow-y-auto pr-0.5">
              {queue.items.map((item) => {
                const isLocked =
                  item.status === "uploading" || item.status === "done" || isUploading;
                return (
                  <li
                    key={item.id}
                    className={`rounded-lg px-2 py-1 border transition-colors ${
                      !item.enabled
                        ? "bg-black/[0.03] border-transparent opacity-55"
                        : item.status === "error"
                        ? "bg-[#FF3B30]/[0.07] border-[#FF3B30]/25"
                        : item.status === "done"
                        ? "bg-[#34C759]/[0.07] border-[#34C759]/25"
                        : "bg-white border-black/[0.06]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        disabled={isLocked}
                        onChange={() => onToggleFileEnabled(item.id)}
                        className="rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]/30 cursor-pointer disabled:cursor-not-allowed shrink-0"
                        aria-label={`เลือกไฟล์ ${item.uploadName}`}
                      />

                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate font-medium text-[11px] text-[#1C1C1E]"
                          title={item.uploadName}
                        >
                          {item.uploadName}
                        </div>
                        <div className="flex items-center gap-1.5 text-[9.5px] text-[#8E8E93] flex-wrap">
                          <span className="tabular-nums">{formatFileSize(item.size)}</span>
                          {item.isSharedPsdClone && (
                            <span className="px-1 py-0.2 rounded bg-[#AF52DE]/12 text-[#8932B8] font-semibold">
                              ใช้ PSD จาก TH
                            </span>
                          )}
                          {item.status === "uploading" && (
                            <span className="text-[#007AFF] font-semibold tabular-nums">
                              {item.progress}%
                            </span>
                          )}
                          {item.status === "done" && (
                            <span className="text-[#248A3D] font-semibold">สำเร็จ</span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => onToggleFileTarget(item.id)}
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors shrink-0 ${
                          item.target === "INTER"
                            ? "bg-[#007AFF]/15 text-[#0066D6] hover:bg-[#007AFF]/25"
                            : "bg-[#34C759]/15 text-[#248A3D] hover:bg-[#34C759]/25"
                        } disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer`}
                        title="คลิกเพื่อสลับโฟลเดอร์ปลายทาง TH ↔ INTER"
                      >
                        <span>{item.target}</span>
                        {!isLocked && <ArrowLeftRight className="w-2.5 h-2.5 opacity-70" />}
                      </button>
                    </div>

                    {item.status === "uploading" && (
                      <div className="mt-1 h-1 w-full rounded-full bg-black/[0.06] overflow-hidden">
                        <div
                          className="h-full bg-[#007AFF] rounded-full transition-all duration-150"
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                    )}

                    {item.status === "error" && item.error && (
                      <div className="mt-1 text-[10px] text-[#D70015] leading-snug break-words">
                        {item.error}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {canOfferSharedPsdButton && (
            <button
              type="button"
              onClick={onAddSharedPsdClones}
              className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-[#AF52DE]/12 hover:bg-[#AF52DE]/20 text-[#8932B8] font-semibold text-[10px] cursor-pointer transition-colors"
            >
              <CopyPlus className="w-3 h-3" />
              <span>+ แชร์ PSD จาก TH ไป INTER (ตั้งชื่อ C_ อัตโนมัติ)</span>
            </button>
          )}

          {queue.skipped.length > 0 && (
            <div
              className="text-[10px] text-[#8E8E93] pt-1 border-t border-black/[0.05] leading-relaxed"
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
            </div>
          )}
        </div>
      )}
    </div>
  );
}
