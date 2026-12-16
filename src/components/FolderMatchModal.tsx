"use client";

import React, { useState, useMemo } from "react";
import { AlertCircle, CheckCircle2, FolderOpen, Layers, X } from "lucide-react";
import {
  DroppedFolderResult,
  FolderMatchAmbiguityReason,
  formatFileSize,
  PendingChoiceFolder,
} from "@/lib/folderUpload";

export interface FolderMatchTaskOption {
  key: string;
  sheetName: string;
  row: number;
  category: string;
  no: number | string;
  taskName: string;
  product?: string;
  hasBothLinks: boolean;
}

interface FolderMatchModalProps {
  dateSheet: string;
  dateTasks: FolderMatchTaskOption[];
  autoMatchedCount: number;
  pendingMatches: PendingChoiceFolder[];
  alreadyAssignedKeys: Set<string>;
  onConfirm: (
    assignments: Array<{ folder: DroppedFolderResult; taskKey: string | null }>
  ) => void;
  onClose: () => void;
}

function getReasonBadgeText(
  reason: FolderMatchAmbiguityReason,
  leadingNo: string | null,
  candidateCount: number
): string {
  switch (reason) {
    case "duplicate_no":
      return `เลข NO. ${leadingNo} ซ้ำกัน ${candidateCount} หมวดหมู่`;
    case "duplicate_dropped_no":
      return `โยนโฟลเดอร์เลข NO. ${leadingNo} ซ้ำกันหลายโฟลเดอร์`;
    case "already_completed_match":
      return `แถวเลข NO. ${leadingNo} มีลิงก์ TH & INTER อยู่แล้ว`;
    case "no_number_in_name":
      return "ไม่พบเลข NO. หน้าชื่อโฟลเดอร์";
    case "no_unfinished_match":
    default:
      return leadingNo
        ? `ไม่พบงานที่ยังไม่เสร็จสำหรับ NO. ${leadingNo}`
        : "เลือกแถวงานที่ต้องการผูกโฟลเดอร์";
  }
}

export function FolderMatchModal({
  dateSheet,
  dateTasks,
  autoMatchedCount,
  pendingMatches,
  alreadyAssignedKeys,
  onConfirm,
  onClose,
}: FolderMatchModalProps) {
  const [selections, setSelections] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {};
    pendingMatches.forEach((_, idx) => {
      initial[idx] = "";
    });
    return initial;
  });

  const duplicateSelectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    Object.values(selections).forEach((val) => {
      if (val) {
        counts.set(val, (counts.get(val) || 0) + 1);
      }
    });
    return counts;
  }, [selections]);

  const hasDuplicatePick = useMemo(() => {
    for (const c of duplicateSelectionCounts.values()) {
      if (c > 1) return true;
    }
    return false;
  }, [duplicateSelectionCounts]);

  const selectedCount = useMemo(
    () => Object.values(selections).filter((v) => v !== "").length,
    [selections]
  );

  const handleSubmit = () => {
    const assignments = pendingMatches.map((pm, idx) => ({
      folder: pm.folder,
      taskKey: selections[idx] || null,
    }));
    onConfirm(assignments);
  };

  return (
    <div
      className="fixed inset-0 bg-black/40 backdrop-blur-md flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-[28px] max-w-2xl w-full p-6 sm:p-7 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.25)] border border-black/[0.08] max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 bg-[#D1D1D6] rounded-full mx-auto mb-4 shrink-0" />

        <div className="flex items-center justify-between border-b border-[#E5E5EA] pb-4 shrink-0">
          <div>
            <h3 className="text-base sm:text-lg font-semibold text-[#1C1C1E] flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#007AFF]" />
              <span>เลือกแถวงานสำหรับโฟลเดอร์ ({dateSheet})</span>
            </h3>
            <p className="text-xs text-[#8E8E93] mt-0.5">
              {autoMatchedCount > 0
                ? `จับคู่อัตโนมัติไปแล้ว ${autoMatchedCount} โฟลเดอร์ · เหลือ ${pendingMatches.length} โฟลเดอร์ที่ต้องเลือกแถว`
                : `พบ ${pendingMatches.length} โฟลเดอร์ที่ต้องเลือกแถวงานเพื่อป้องกันอัปผิดหมวด`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#E5E5EA] hover:bg-[#D1D1D6] flex items-center justify-center text-[#8E8E93] hover:text-[#1C1C1E] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="py-4 space-y-4 overflow-y-auto flex-1 pr-1">
          {pendingMatches.map((pm, idx) => {
            const thCount = pm.folder.items.filter((i) => i.target === "TH").length;
            const interCount = pm.folder.items.filter((i) => i.target === "INTER").length;
            const totalSize = pm.folder.items.reduce((sum, i) => sum + i.size, 0);
            const candidateSet = new Set(pm.candidateKeys);
            const orderedTasks = [
              ...dateTasks.filter((t) => candidateSet.has(t.key)),
              ...dateTasks.filter((t) => !candidateSet.has(t.key)),
            ];
            const pickedKey = selections[idx] || "";

            return (
              <div
                key={`${pm.folder.folderName}_${idx}`}
                className="rounded-2xl border border-black/[0.08] bg-[#F2F2F7]/55 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-sm text-[#1C1C1E]">
                      <FolderOpen className="w-4 h-4 text-[#007AFF] shrink-0" />
                      <span className="break-words">{pm.folder.folderName}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1 text-[11px]">
                      <span className="px-1.5 py-0.5 rounded bg-[#34C759]/15 text-[#248A3D] font-bold">
                        TH {thCount}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#007AFF]/12 text-[#0066D6] font-bold">
                        INTER {interCount}
                      </span>
                      <span className="text-[#8E8E93]">{formatFileSize(totalSize)}</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FF9500]/15 text-[#C97700] border border-[#FF9500]/25 shrink-0">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>
                      {getReasonBadgeText(
                        pm.reason,
                        pm.folder.leadingNo,
                        pm.candidateKeys.length
                      )}
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-1.5">
                  {orderedTasks.map((opt) => {
                    const isCandidate = candidateSet.has(opt.key);
                    const isPickedHere = pickedKey === opt.key;
                    const isAlreadyAutoAssigned = alreadyAssignedKeys.has(opt.key);
                    const isDuplicateChoice =
                      isPickedHere && (duplicateSelectionCounts.get(opt.key) || 0) > 1;

                    return (
                      <label
                        key={opt.key}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                          isDuplicateChoice
                            ? "bg-[#FF3B30]/10 border-[#FF3B30] ring-1 ring-[#FF3B30]/30"
                            : isPickedHere
                            ? "bg-[#007AFF]/10 border-[#007AFF] ring-1 ring-[#007AFF]/25"
                            : isCandidate
                            ? "bg-white border-black/[0.1] hover:border-[#007AFF]/50"
                            : "bg-white/60 border-black/[0.05] opacity-75 hover:opacity-100"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="radio"
                            name={`folder_match_${idx}`}
                            checked={isPickedHere}
                            onChange={() =>
                              setSelections((prev) => ({ ...prev, [idx]: opt.key }))
                            }
                            className="text-[#007AFF] focus:ring-[#007AFF] cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-[#8E8E93]">
                                #{opt.row}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-black/[0.06] text-[#1C1C1E] font-semibold text-[11px]">
                                {opt.category}
                              </span>
                              <span className="font-mono font-bold text-[#1C1C1E]">
                                NO. {opt.no || "-"}
                              </span>
                              {opt.product && (
                                <span className="text-[11px] text-[#636366] truncate max-w-[180px]">
                                  · {opt.product}
                                </span>
                              )}
                            </div>
                            {opt.taskName && (
                              <div className="text-[11px] text-[#8E8E93] truncate mt-0.5">
                                ชื่อปัจจุบัน: {opt.taskName}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isAlreadyAutoAssigned && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#007AFF]/12 text-[#0066D6]">
                              จับคู่อัตโนมัติแล้ว
                            </span>
                          )}
                          {opt.hasBothLinks ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FF9500]/15 text-[#C97700]">
                              มี TH &amp; INTER แล้ว
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#34C759]/12 text-[#248A3D]">
                              รอสร้างโฟลเดอร์
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })}

                  <label
                    className={`flex items-center gap-2.5 p-2 rounded-xl border text-xs cursor-pointer transition-all ${
                      pickedKey === ""
                        ? "bg-white border-black/20 text-[#1C1C1E] font-semibold"
                        : "bg-transparent border-transparent text-[#8E8E93] hover:bg-white/60"
                    }`}
                  >
                    <input
                      type="radio"
                      name={`folder_match_${idx}`}
                      checked={pickedKey === ""}
                      onChange={() =>
                        setSelections((prev) => ({ ...prev, [idx]: "" }))
                      }
                      className="text-[#8E8E93] cursor-pointer"
                    />
                    <span>ไม่ผูกแถวนี้ (ข้ามโฟลเดอร์นี้)</span>
                  </label>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-[#E5E5EA] flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="text-xs">
            {hasDuplicatePick ? (
              <span className="text-[#D70015] font-semibold">
                มีโฟลเดอร์ที่เลือกแถวซ้ำกัน กรุณาเลือกให้ไม่ซ้ำแถว
              </span>
            ) : (
              <span className="text-[#8E8E93]">
                เลือกผูกแล้ว {selectedCount} / {pendingMatches.length} โฟลเดอร์
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full text-xs font-semibold text-[#636366] bg-[#F2F2F7] hover:bg-[#E5E5EA] transition-colors cursor-pointer"
            >
              ปิด
            </button>
            <button
              type="button"
              disabled={hasDuplicatePick}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold text-white bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shadow-xs"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>ยืนยันการจับคู่</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
