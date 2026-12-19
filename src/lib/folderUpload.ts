export type UploadTargetSide = "TH" | "INTER";

export type QueuedFileStatus = "pending" | "queued" | "uploading" | "done" | "error";

export type ExistingFileConflictMode = "overwrite" | "separate";

export interface ExistingDriveFileInfo {
  id: string;
  name: string;
  size: number;
  modifiedTime?: string;
  mimeType?: string;
  canEdit: boolean;
  versionCount: number;
}

export interface TaskDriveFilesState {
  loading: boolean;
  loaded: boolean;
  error?: string;
  th: ExistingDriveFileInfo[];
  inter: ExistingDriveFileInfo[];
}

export interface DriveFileConflictResolution {
  hasExistingMatch: boolean;
  existingFile?: ExistingDriveFileInfo;
  effectiveMode: "new" | "overwrite" | "separate";
  nextVersionNumber: number;
  resolvedUploadName: string;
  replaceFileId?: string;
  cannotEditFallback?: boolean;
}

export interface QueuedUploadFile {
  id: string;
  file: File;
  originalName: string;
  uploadName: string;
  mimeType: string;
  size: number;
  target: UploadTargetSide;
  isSharedPsdClone?: boolean;
  enabled: boolean;
  status: QueuedFileStatus;
  uploadedBytes: number;
  progress: number;
  error?: string;
}

export interface SkippedEntryInfo {
  name: string;
  reason: "subfolder" | "screenshot" | "unsupported_type" | "system_file";
}

export interface TaskUploadQueue {
  folderName: string;
  items: QueuedUploadFile[];
  skipped: SkippedEntryInfo[];
  conflictMode?: ExistingFileConflictMode;
  hasExistingBothLinksWarning?: boolean;
  confirmedUploadToExisting?: boolean;
  isExpanded?: boolean;
}

export interface DroppedFolderResult {
  folderName: string;
  leadingNo: string | null;
  items: QueuedUploadFile[];
  skipped: SkippedEntryInfo[];
}

export type FolderMatchAmbiguityReason =
  | "duplicate_no"
  | "duplicate_dropped_no"
  | "no_unfinished_match"
  | "no_number_in_name"
  | "already_completed_match";

export interface AutoMatchedFolder<T> {
  folder: DroppedFolderResult;
  task: T;
  taskKey: string;
}

export interface PendingChoiceFolder {
  folder: DroppedFolderResult;
  candidateKeys: string[];
  reason: FolderMatchAmbiguityReason;
}

export interface FolderBatchMatchResult<T> {
  autoMatched: AutoMatchedFolder<T>[];
  needsChoice: PendingChoiceFolder[];
}

export interface DuplicateUploadNameInfo {
  target: UploadTargetSide;
  uploadName: string;
  normalizedName: string;
  fileIds: string[];
}

const ALLOWED_EXTENSIONS = new Set([
  ".psd",
  ".psb",
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".mp4",
  ".mov",
  ".avi",
  ".webm",
  ".mkv",
  ".m4v",
]);

const DESIGN_SOURCE_EXTENSIONS = new Set([".psd", ".psb"]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  ".psd": "image/vnd.adobe.photoshop",
  ".psb": "image/vnd.adobe.photoshop",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
};

const SYSTEM_FILE_NAMES = new Set(["thumbs.db", "desktop.ini"]);
const SCREENSHOT_NAME_REGEX = /^(screenshot|screen\s*shot|ภาพหน้าจอ)/i;

let idCounter = 0;

function generateClientFileId(): string {
  idCounter += 1;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${crypto.randomUUID()}_${idCounter}`;
  }
  return `qf_${Date.now()}_${Math.random().toString(36).slice(2, 9)}_${idCounter}`;
}

export function getFileExtension(fileName: string): string {
  const clean = (fileName || "").trim();
  const dotIdx = clean.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return "";
  return clean.slice(dotIdx).toLowerCase();
}

export function isPsdOrPsbName(fileName: string): boolean {
  return DESIGN_SOURCE_EXTENSIONS.has(getFileExtension(fileName));
}

export function resolveMimeType(file: Pick<File, "name" | "type">): string {
  const declared = (file.type || "").trim();
  if (declared) return declared;
  const ext = getFileExtension(file.name);
  return EXTENSION_MIME_MAP[ext] || "application/octet-stream";
}

export function extractDriveFolderId(urlOrId?: string): string {
  if (!urlOrId || typeof urlOrId !== "string") return "";
  const str = urlOrId.trim();
  if (!str) return "";
  const folderMatch = str.match(/\/folders\/([-\w]{25,})/i);
  if (folderMatch && folderMatch[1]) {
    return folderMatch[1];
  }
  const idParamMatch = str.match(/[?&]id=([-\w]{25,})/i);
  if (idParamMatch && idParamMatch[1]) {
    return idParamMatch[1];
  }
  const exactMatch = str.match(/^[-\w]{25,}$/);
  if (exactMatch) {
    return exactMatch[0];
  }
  const embeddedMatch = str.match(/[-\w]{25,}/);
  return embeddedMatch ? embeddedMatch[0] : "";
}

export function normalizeTaskNo(no: number | string | undefined): string {
  if (no === undefined || no === null) return "";
  const str = String(no).trim();
  if (!str) return "";
  return str.replace(/^0+(\d)/, "$1");
}

export function extractLeadingTaskNo(folderName: string): string | null {
  const trimmed = (folderName || "").trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(?:no\.?\s*)?0*(\d+)(?=[\s._\-]|$)/i);
  return match ? match[1] : null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx += 1;
  }
  const formatted = unitIdx === 0 ? String(Math.round(val)) : val >= 100 ? val.toFixed(0) : val.toFixed(1);
  return `${formatted} ${units[unitIdx]}`;
}

function getShareableThPsdCandidates(
  items: QueuedUploadFile[]
): Array<{ thPsd: QueuedUploadFile; clonedName: string }> {
  const enabledInterNames = new Set(
    items
      .filter((item) => item.target === "INTER" && item.enabled)
      .map((item) => item.uploadName.trim().toLowerCase())
  );

  // Prevent stacking multiple shared clones of the same TH PSD (whether enabled or unchecked)
  const existingSharedCloneOriginals = new Set(
    items
      .filter((item) => item.target === "INTER" && item.isSharedPsdClone)
      .map((item) => item.originalName.trim().toLowerCase())
  );

  const thPsdItems = items.filter(
    (item) => item.target === "TH" && !item.isSharedPsdClone && isPsdOrPsbName(item.originalName)
  );

  const seenClonedNames = new Set<string>();
  const candidates: Array<{ thPsd: QueuedUploadFile; clonedName: string }> = [];

  for (const thPsd of thPsdItems) {
    const origLower = thPsd.originalName.trim().toLowerCase();
    if (existingSharedCloneOriginals.has(origLower)) {
      continue;
    }

    const clonedName = /^c_/i.test(thPsd.originalName)
      ? thPsd.originalName
      : `C_${thPsd.originalName}`;
    const clonedLower = clonedName.trim().toLowerCase();

    if (enabledInterNames.has(clonedLower) || seenClonedNames.has(clonedLower)) {
      continue;
    }

    seenClonedNames.add(clonedLower);
    candidates.push({ thPsd, clonedName });
  }

  return candidates;
}

export function hasShareableThPsdForInter(items: QueuedUploadFile[]): boolean {
  return getShareableThPsdCandidates(items).length > 0;
}

export function createSharedPsdClonesForQueue(items: QueuedUploadFile[]): QueuedUploadFile[] {
  return getShareableThPsdCandidates(items).map(({ thPsd, clonedName }) => ({
    id: generateClientFileId(),
    file: thPsd.file,
    originalName: thPsd.originalName,
    uploadName: clonedName,
    mimeType: thPsd.mimeType,
    size: thPsd.size,
    target: "INTER",
    isSharedPsdClone: true,
    enabled: true,
    status: "pending",
    uploadedBytes: 0,
    progress: 0,
  }));
}

export function findDuplicateEnabledUploadNames(
  items: QueuedUploadFile[]
): DuplicateUploadNameInfo[] {
  const groups = new Map<
    string,
    { target: UploadTargetSide; uploadName: string; normalizedName: string; fileIds: string[] }
  >();

  for (const item of items) {
    if (!item.enabled) continue;
    const normalizedName = item.uploadName.trim().toLowerCase();
    if (!normalizedName) continue;
    const groupKey = `${item.target}::${normalizedName}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.fileIds.push(item.id);
    } else {
      groups.set(groupKey, {
        target: item.target,
        uploadName: item.uploadName.trim(),
        normalizedName,
        fileIds: [item.id],
      });
    }
  }

  const duplicates: DuplicateUploadNameInfo[] = [];
  groups.forEach((entry) => {
    if (entry.fileIds.length > 1) {
      duplicates.push(entry);
    }
  });
  return duplicates;
}

function escapeRegExpString(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * คำนวณชื่อไฟล์เวอร์ชันถัดไป (_V2, _V3, _V4, ...) จากรายการชื่อไฟล์ที่มีอยู่ในโฟลเดอร์ Drive แล้ว
 */
export function computeNextVersionedFileName(
  fileName: string,
  existingNames: string[]
): { nextFileName: string; nextVersionNumber: number } {
  const trimmed = (fileName || "").trim();
  const ext = getFileExtension(trimmed);
  const rawStem = ext ? trimmed.slice(0, trimmed.length - ext.length) : trimmed;
  // ตัด _V2 / _V3 เดิมท้ายชื่อออกเพื่อไม่ให้ซ้อนเป็น _V2_V2
  const baseStem = rawStem.replace(/_v\d+$/i, "") || rawStem;

  const baseFullLower = `${baseStem}${ext}`.toLowerCase();
  const versionPattern = new RegExp(
    `^${escapeRegExpString(baseStem)}_v(\\d+)${escapeRegExpString(ext)}$`,
    "i"
  );

  let maxVersion = 0;
  for (const name of existingNames) {
    const clean = (name || "").trim();
    if (!clean) continue;
    if (clean.toLowerCase() === baseFullLower) {
      maxVersion = Math.max(maxVersion, 1);
      continue;
    }
    const verMatch = clean.match(versionPattern);
    if (verMatch && verMatch[1]) {
      const verNum = parseInt(verMatch[1], 10);
      if (Number.isFinite(verNum)) {
        maxVersion = Math.max(maxVersion, verNum);
      }
    }
  }

  const nextVersionNumber = Math.max(2, maxVersion + 1);
  return {
    nextFileName: `${baseStem}_V${nextVersionNumber}${ext}`,
    nextVersionNumber,
  };
}

/**
 * ตรวจสอบว่าไฟล์ที่จะอัปโหลดชนกับไฟล์เดิมบน Google Drive หรือไม่ และตัดสินชื่อไฟล์ / โหมด (อัปทับ V.2 หรือ แยกไฟล์ _V2)
 */
export function resolveDriveConflictForFile(
  item: Pick<QueuedUploadFile, "uploadName">,
  existingFiles: ExistingDriveFileInfo[],
  mode: ExistingFileConflictMode = "overwrite"
): DriveFileConflictResolution {
  const targetName = (item.uploadName || "").trim();
  const targetLower = targetName.toLowerCase();
  const exactMatch = existingFiles.find(
    (f) => (f.name || "").trim().toLowerCase() === targetLower
  );

  if (!exactMatch) {
    return {
      hasExistingMatch: false,
      effectiveMode: "new",
      nextVersionNumber: 1,
      resolvedUploadName: targetName,
    };
  }

  if (mode === "overwrite" && exactMatch.canEdit) {
    const nextVersionNumber = Math.max(1, exactMatch.versionCount || 1) + 1;
    return {
      hasExistingMatch: true,
      existingFile: exactMatch,
      effectiveMode: "overwrite",
      nextVersionNumber,
      resolvedUploadName: targetName,
      replaceFileId: exactMatch.id,
    };
  }

  const { nextFileName, nextVersionNumber } = computeNextVersionedFileName(
    targetName,
    existingFiles.map((f) => f.name)
  );
  return {
    hasExistingMatch: true,
    existingFile: exactMatch,
    effectiveMode: "separate",
    nextVersionNumber,
    resolvedUploadName: nextFileName,
    cannotEditFallback: mode === "overwrite" && !exactMatch.canEdit,
  };
}

export function classifyTopLevelEntries(
  files: File[],
  subfolderNames: string[]
): { items: QueuedUploadFile[]; skipped: SkippedEntryInfo[] } {
  const skipped: SkippedEntryInfo[] = subfolderNames.map((name) => ({
    name,
    reason: "subfolder",
  }));

  const items: QueuedUploadFile[] = [];

  for (const file of files) {
    const name = (file.name || "").trim();
    const lowerName = name.toLowerCase();

    if (!name || name.startsWith(".") || name.startsWith("~$") || SYSTEM_FILE_NAMES.has(lowerName)) {
      skipped.push({ name: name || "(ไม่มีชื่อ)", reason: "system_file" });
      continue;
    }

    if (SCREENSHOT_NAME_REGEX.test(name)) {
      skipped.push({ name, reason: "screenshot" });
      continue;
    }

    const ext = getFileExtension(name);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      skipped.push({ name, reason: "unsupported_type" });
      continue;
    }

    const target: UploadTargetSide = /^c_/i.test(name) ? "INTER" : "TH";
    items.push({
      id: generateClientFileId(),
      file,
      originalName: name,
      uploadName: name,
      mimeType: resolveMimeType(file),
      size: file.size,
      target,
      enabled: true,
      status: "pending",
      uploadedBytes: 0,
      progress: 0,
    });
  }

  // Smart Shared PSD/PSB Auto-Clone:
  // If INTER has media (jpg/png/gif/webp/video) but NO C_*.psd/psb, and TH has .psd/.psb,
  // auto-queue the TH .psd/.psb for INTER with "C_" prefix.
  const hasInterNonDesignMedia = items.some(
    (item) => item.target === "INTER" && !isPsdOrPsbName(item.originalName)
  );
  const hasInterPsdOrPsb = items.some(
    (item) => item.target === "INTER" && isPsdOrPsbName(item.originalName)
  );

  if (hasInterNonDesignMedia && !hasInterPsdOrPsb) {
    const clones = createSharedPsdClonesForQueue(items);
    items.push(...clones);
  }

  // Sort predictably: TH first (non-PSD then PSD), then INTER (non-PSD then PSD)
  items.sort((a, b) => {
    if (a.target !== b.target) return a.target === "TH" ? -1 : 1;
    const aPsd = isPsdOrPsbName(a.uploadName) ? 1 : 0;
    const bPsd = isPsdOrPsbName(b.uploadName) ? 1 : 0;
    if (aPsd !== bPsd) return aPsd - bPsd;
    return a.uploadName.localeCompare(b.uploadName, "th");
  });

  return { items, skipped };
}

/**
 * สร้างคิวไฟล์สำหรับฝั่ง TH หรือ INTER โดยเฉพาะ (เมื่อผู้ใช้ลากไฟล์เดี่ยวลงกล่องฝั่งนั้นโดยตรง)
 */
export function createQueuedFilesForTarget(
  files: File[],
  target: UploadTargetSide
): { items: QueuedUploadFile[]; skipped: SkippedEntryInfo[] } {
  const skipped: SkippedEntryInfo[] = [];
  const items: QueuedUploadFile[] = [];

  for (const file of files) {
    const name = (file.name || "").trim();
    const lowerName = name.toLowerCase();

    if (!name || name.startsWith(".") || name.startsWith("~$") || SYSTEM_FILE_NAMES.has(lowerName)) {
      skipped.push({ name: name || "(ไม่มีชื่อ)", reason: "system_file" });
      continue;
    }

    if (SCREENSHOT_NAME_REGEX.test(name)) {
      skipped.push({ name, reason: "screenshot" });
      continue;
    }

    const ext = getFileExtension(name);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      skipped.push({ name, reason: "unsupported_type" });
      continue;
    }

    items.push({
      id: generateClientFileId(),
      file,
      originalName: name,
      uploadName: name,
      mimeType: resolveMimeType(file),
      size: file.size,
      target,
      enabled: true,
      status: "pending",
      uploadedBytes: 0,
      progress: 0,
    });
  }

  return { items, skipped };
}

/**
 * MUST be called SYNCHRONOUSLY inside the drop event handler before any `await`,
 * because browsers clear `dataTransfer.items` once the event handler yields.
 */
export function extractDroppedEntriesSync(dataTransfer: DataTransfer): FileSystemEntry[] {
  const entries: FileSystemEntry[] = [];
  if (!dataTransfer || !dataTransfer.items) return entries;

  for (let i = 0; i < dataTransfer.items.length; i++) {
    const item = dataTransfer.items[i];
    if (item.kind !== "file") continue;
    const entry =
      typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry) {
      entries.push(entry);
    }
  }
  return entries;
}

function readFileFromFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readAllTopLevelDirectoryEntries(
  dirEntry: FileSystemDirectoryEntry
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const reader = dirEntry.createReader();
    const collected: FileSystemEntry[] = [];

    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(collected);
            return;
          }
          collected.push(...batch);
          readBatch();
        },
        (err) => reject(err)
      );
    };

    readBatch();
  });
}

export async function readDroppedFoldersFromEntries(
  entries: FileSystemEntry[]
): Promise<{ folders: DroppedFolderResult[]; looseFiles: File[] }> {
  const folders: DroppedFolderResult[] = [];
  const looseFiles: File[] = [];

  for (const entry of entries) {
    if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const children = await readAllTopLevelDirectoryEntries(dirEntry);
      const topLevelFiles: File[] = [];
      const subfolderNames: string[] = [];

      for (const child of children) {
        if (child.isDirectory) {
          subfolderNames.push(child.name);
        } else if (child.isFile) {
          try {
            const file = await readFileFromFileEntry(child as FileSystemFileEntry);
            topLevelFiles.push(file);
          } catch {
            // Skip unreadable file entry without aborting entire folder
          }
        }
      }

      const { items, skipped } = classifyTopLevelEntries(topLevelFiles, subfolderNames);
      folders.push({
        folderName: dirEntry.name.trim(),
        leadingNo: extractLeadingTaskNo(dirEntry.name),
        items,
        skipped,
      });
    } else if (entry.isFile) {
      try {
        const file = await readFileFromFileEntry(entry as FileSystemFileEntry);
        looseFiles.push(file);
      } catch {
        // Skip unreadable file entry
      }
    }
  }

  return { folders, looseFiles };
}

export function matchFoldersToDateTasks<
  T extends { sheetName: string; row: number; no: number | string; category: string }
>(
  folders: DroppedFolderResult[],
  dateTasks: T[],
  hasBothLinks: (task: T) => boolean,
  getTaskKeyFn: (sheetName: string, row: number) => string = (s, r) => `${s}__${r}`
): FolderBatchMatchResult<T> {
  const autoMatched: AutoMatchedFolder<T>[] = [];
  const needsChoice: PendingChoiceFolder[] = [];

  // Count how many dropped folders share the same leading number
  const droppedNoCount = new Map<string, number>();
  for (const folder of folders) {
    if (folder.leadingNo) {
      droppedNoCount.set(folder.leadingNo, (droppedNoCount.get(folder.leadingNo) || 0) + 1);
    }
  }

  const claimedKeys = new Set<string>();

  for (const folder of folders) {
    const no = folder.leadingNo;
    if (!no) {
      needsChoice.push({
        folder,
        candidateKeys: dateTasks.map((t) => getTaskKeyFn(t.sheetName, t.row)),
        reason: "no_number_in_name",
      });
      continue;
    }

    const allNoMatches = dateTasks.filter((t) => normalizeTaskNo(t.no) === no);
    const unfinishedNoMatches = allNoMatches.filter((t) => !hasBothLinks(t));
    const droppedCountForNo = droppedNoCount.get(no) || 0;

    if (droppedCountForNo > 1) {
      const priorityKeys = [
        ...unfinishedNoMatches.map((t) => getTaskKeyFn(t.sheetName, t.row)),
        ...allNoMatches
          .filter((t) => hasBothLinks(t))
          .map((t) => getTaskKeyFn(t.sheetName, t.row)),
      ];
      needsChoice.push({
        folder,
        candidateKeys:
          priorityKeys.length > 0
            ? priorityKeys
            : dateTasks.map((t) => getTaskKeyFn(t.sheetName, t.row)),
        reason: "duplicate_dropped_no",
      });
      continue;
    }

    if (unfinishedNoMatches.length === 1) {
      const targetTask = unfinishedNoMatches[0];
      const key = getTaskKeyFn(targetTask.sheetName, targetTask.row);
      if (!claimedKeys.has(key)) {
        claimedKeys.add(key);
        autoMatched.push({ folder, task: targetTask, taskKey: key });
        continue;
      }
    }

    if (unfinishedNoMatches.length > 1) {
      needsChoice.push({
        folder,
        candidateKeys: unfinishedNoMatches.map((t) => getTaskKeyFn(t.sheetName, t.row)),
        reason: "duplicate_no",
      });
      continue;
    }

    if (allNoMatches.length > 0) {
      needsChoice.push({
        folder,
        candidateKeys: allNoMatches.map((t) => getTaskKeyFn(t.sheetName, t.row)),
        reason: "already_completed_match",
      });
      continue;
    }

    needsChoice.push({
      folder,
      candidateKeys: dateTasks.map((t) => getTaskKeyFn(t.sheetName, t.row)),
      reason: "no_unfinished_match",
    });
  }

  return { autoMatched, needsChoice };
}
