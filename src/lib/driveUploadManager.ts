import {
  DriveUploadError,
  DriveUploadResult,
  uploadFileToDriveSession,
} from "./driveResumableUpload";

export interface PoolUploadJobInput {
  taskKey: string;
  fileId: string;
  file: File;
  fileName: string;
  mimeType: string;
  size: number;
  folderId: string;
  replaceFileId?: string;
  thFolderId?: string;
  interFolderId?: string;
}

export interface UploadPoolSnapshot {
  isActive: boolean;
  activeUploadCount: number;
  activeTaskCount: number;
  queuedCount: number;
  fetchingSessionCount: number;
  completedCount: number;
  succeededCount: number;
  failedCount: number;
  totalCount: number;
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  activeTaskKeys: string[];
  isRateLimitThrottled: boolean;
}

export interface TaskSettledSummary {
  taskKey: string;
  succeeded: number;
  failed: number;
  aborted: number;
  corsSuspected: boolean;
  thFolderId: string;
  interFolderId: string;
}

export interface PoolIdleSummary {
  succeeded: number;
  failed: number;
  aborted: number;
  total: number;
  corsSuspected: boolean;
  durationMs: number;
}

export interface SessionRequestItem {
  clientId: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  replaceFileId?: string;
}

export interface SessionResponseItem {
  clientId: string;
  success: boolean;
  sessionUri?: string;
  corsOriginEchoed?: string;
  error?: string;
}

export interface SessionBatchResult {
  success: boolean;
  message?: string;
  error?: string;
  sessions?: SessionResponseItem[];
}

export type SessionFetcher = (params: {
  origin?: string;
  files: SessionRequestItem[];
  signal: AbortSignal;
}) => Promise<SessionBatchResult>;

export type FileUploader = (params: {
  file: File;
  sessionUri: string;
  mimeType: string;
  signal: AbortSignal;
  onProgress: (uploadedBytes: number, totalBytes: number) => void;
  onRateLimit: (backoffMs: number) => void;
}) => Promise<DriveUploadResult>;

export interface DriveUploadPoolCallbacks {
  onSnapshot?: (snapshot: UploadPoolSnapshot) => void;
  onFileQueued?: (taskKey: string, fileId: string) => void;
  onFileStart?: (taskKey: string, fileId: string) => void;
  onFileProgress?: (
    taskKey: string,
    fileId: string,
    uploadedBytes: number,
    totalBytes: number
  ) => void;
  onFileDone?: (taskKey: string, fileId: string, size: number) => void;
  onFileError?: (
    taskKey: string,
    fileId: string,
    error: string,
    corsSuspected: boolean
  ) => void;
  onFileAborted?: (taskKey: string, fileId: string) => void;
  onTaskSettled?: (summary: TaskSettledSummary) => void;
  onPoolIdle?: (summary: PoolIdleSummary) => void;
}

export interface DriveUploadPoolOptions {
  maxTotalConcurrency?: number;
  maxLargeConcurrency?: number;
  maxSmallConcurrency?: number;
  largeFileThresholdBytes?: number;
  sessionBatchSize?: number;
  maxConcurrentSessionRequests?: number;
  sessionPrefetchBuffer?: number;
  snapshotThrottleMs?: number;
  requestSessions?: SessionFetcher;
  uploadFile?: FileUploader;
}

interface InternalJob extends PoolUploadJobInput {
  isLarge: boolean;
  sessionRetries: number;
  batchNetworkRetried: boolean;
  lastUploadedBytes: number;
}

interface ReadyJob {
  job: InternalJob;
  sessionUri: string;
}

interface TaskTracker {
  taskKey: string;
  inFlightCount: number;
  succeeded: number;
  failed: number;
  aborted: number;
  corsSuspected: boolean;
  thFolderId: string;
  interFolderId: string;
}

interface SpeedSample {
  timestamp: number;
  bytes: number;
}

export const EMPTY_UPLOAD_POOL_SNAPSHOT: UploadPoolSnapshot = {
  isActive: false,
  activeUploadCount: 0,
  activeTaskCount: 0,
  queuedCount: 0,
  fetchingSessionCount: 0,
  completedCount: 0,
  succeededCount: 0,
  failedCount: 0,
  totalCount: 0,
  uploadedBytes: 0,
  totalBytes: 0,
  percent: 0,
  speedBytesPerSec: 0,
  etaSeconds: null,
  activeTaskKeys: [],
  isRateLimitThrottled: false,
};

const SPEED_WINDOW_MS = 3000;
const THROTTLE_WINDOW_MS = 15000;
const MAX_SESSION_RETRIES = 2;

export function interleaveByTaskKey<T extends { taskKey: string }>(items: T[]): T[] {
  if (items.length <= 1) return [...items];

  const groups = new Map<string, T[]>();
  const taskOrder: string[] = [];

  for (const item of items) {
    let bucket = groups.get(item.taskKey);
    if (!bucket) {
      bucket = [];
      groups.set(item.taskKey, bucket);
      taskOrder.push(item.taskKey);
    }
    bucket.push(item);
  }

  if (taskOrder.length <= 1) return [...items];

  const result: T[] = [];
  let round = 0;
  let remaining = true;

  while (remaining) {
    remaining = false;
    for (const key of taskOrder) {
      const bucket = groups.get(key)!;
      if (round < bucket.length) {
        result.push(bucket[round]);
        if (round + 1 < bucket.length) {
          remaining = true;
        }
      }
    }
    round += 1;
  }

  return result;
}

export function formatUploadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 KB/s";
  const mb = bytesPerSec / (1024 * 1024);
  if (mb >= 1) {
    return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB/s`;
  }
  const kb = bytesPerSec / 1024;
  return `${Math.max(1, Math.round(kb))} KB/s`;
}

export function formatEtaSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    return `${total} วิ`;
  }
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) {
    return secs > 0 ? `${mins} นาที ${secs} วิ` : `${mins} นาที`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} ชม. ${remMins} นาที` : `${hours} ชม.`;
}

function isRateLimitMessage(message: string): boolean {
  const lower = (message || "").toLowerCase();
  return (
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("ratelimitexceeded") ||
    lower.includes("userratelimitexceeded") ||
    lower.includes("quota exceeded for quota metric") ||
    lower.includes("จำกัดความถี่")
  );
}

async function defaultRequestSessions(params: {
  origin?: string;
  files: SessionRequestItem[];
  signal: AbortSignal;
}): Promise<SessionBatchResult> {
  const res = await fetch("/api/upload-sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      origin: params.origin,
      files: params.files,
    }),
    signal: params.signal,
  });

  return (await res.json()) as SessionBatchResult;
}

export class DriveUploadPool {
  private readonly maxTotalConcurrency: number;
  private readonly maxLargeConcurrency: number;
  private readonly maxSmallConcurrency: number;
  private readonly largeFileThresholdBytes: number;
  private readonly sessionBatchSize: number;
  private readonly maxConcurrentSessionRequests: number;
  private readonly sessionPrefetchBuffer: number;
  private readonly snapshotThrottleMs: number;
  private readonly requestSessions: SessionFetcher;
  private readonly uploadFile: FileUploader;
  private readonly callbacks: DriveUploadPoolCallbacks;

  private pendingLargeSessionQueue: InternalJob[] = [];
  private pendingSmallSessionQueue: InternalJob[] = [];
  private readyLargeQueue: ReadyJob[] = [];
  private readySmallQueue: ReadyJob[] = [];

  private readonly inFlightFileIds = new Set<string>();
  private readonly cancelledFileIds = new Set<string>();
  private readonly fetchingSessionJobs = new Map<string, InternalJob>();
  private readonly activeUploadJobs = new Map<string, InternalJob>();
  private readonly activeJobControllers = new Map<string, AbortController>();
  private readonly activeSessionControllers = new Set<AbortController>();
  private readonly taskTrackers = new Map<string, TaskTracker>();

  private activeSessionRequests = 0;
  private activeLargeUploads = 0;
  private activeSmallUploads = 0;
  private preferLargeNext = true;

  private rateLimitUntil = 0;
  private throttleUntil = 0;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshotEmitAt = 0;

  private runStartedAt = 0;
  private runCompleted = 0;
  private runSucceeded = 0;
  private runFailed = 0;
  private runAborted = 0;
  private runTotal = 0;
  private runUploadedBytes = 0;
  private runTotalBytes = 0;
  private runCorsSuspected = false;
  private speedSamples: SpeedSample[] = [];
  private isCancellingAll = false;

  constructor(
    callbacks: DriveUploadPoolCallbacks = {},
    options: DriveUploadPoolOptions = {}
  ) {
    this.callbacks = callbacks;
    this.maxTotalConcurrency = Math.max(1, options.maxTotalConcurrency ?? 14);
    this.maxLargeConcurrency = Math.max(1, options.maxLargeConcurrency ?? 4);
    this.maxSmallConcurrency = Math.max(1, options.maxSmallConcurrency ?? 12);
    this.largeFileThresholdBytes =
      options.largeFileThresholdBytes ?? 50 * 1024 * 1024;
    this.sessionBatchSize = Math.max(1, options.sessionBatchSize ?? 20);
    this.maxConcurrentSessionRequests = Math.max(
      1,
      options.maxConcurrentSessionRequests ?? 2
    );
    this.sessionPrefetchBuffer = Math.max(
      this.maxTotalConcurrency,
      options.sessionPrefetchBuffer ?? 28
    );
    this.snapshotThrottleMs = options.snapshotThrottleMs ?? 120;
    this.requestSessions = options.requestSessions ?? defaultRequestSessions;
    this.uploadFile = options.uploadFile ?? uploadFileToDriveSession;
  }

  enqueue(inputs: PoolUploadJobInput[]): number {
    if (!inputs || inputs.length === 0) return 0;

    const accepted: InternalJob[] = [];
    for (const input of inputs) {
      if (this.inFlightFileIds.has(input.fileId)) continue;
      accepted.push({
        ...input,
        size: Math.max(0, input.size || 0),
        isLarge: (input.size || 0) >= this.largeFileThresholdBytes,
        sessionRetries: 0,
        batchNetworkRetried: false,
        lastUploadedBytes: 0,
      });
    }

    if (accepted.length === 0) return 0;

    const wasActive = this.isCurrentlyActive();
    if (!wasActive) {
      this.runStartedAt = Date.now();
      this.runCompleted = 0;
      this.runSucceeded = 0;
      this.runFailed = 0;
      this.runAborted = 0;
      this.runTotal = 0;
      this.runUploadedBytes = 0;
      this.runTotalBytes = 0;
      this.runCorsSuspected = false;
      this.speedSamples = [];
      this.isCancellingAll = false;
    }

    const newLarge: InternalJob[] = [];
    const newSmall: InternalJob[] = [];

    for (const job of accepted) {
      this.cancelledFileIds.delete(job.fileId);
      this.inFlightFileIds.add(job.fileId);
      this.runTotal += 1;
      this.runTotalBytes += job.size;

      let tracker = this.taskTrackers.get(job.taskKey);
      if (!tracker) {
        tracker = {
          taskKey: job.taskKey,
          inFlightCount: 0,
          succeeded: 0,
          failed: 0,
          aborted: 0,
          corsSuspected: false,
          thFolderId: job.thFolderId || "",
          interFolderId: job.interFolderId || "",
        };
        this.taskTrackers.set(job.taskKey, tracker);
      } else {
        if (job.thFolderId && !tracker.thFolderId) {
          tracker.thFolderId = job.thFolderId;
        }
        if (job.interFolderId && !tracker.interFolderId) {
          tracker.interFolderId = job.interFolderId;
        }
      }
      tracker.inFlightCount += 1;

      if (job.isLarge) {
        newLarge.push(job);
      } else {
        newSmall.push(job);
      }

      this.callbacks.onFileQueued?.(job.taskKey, job.fileId);
    }

    if (newLarge.length > 0) {
      this.pendingLargeSessionQueue = interleaveByTaskKey([
        ...this.pendingLargeSessionQueue,
        ...newLarge,
      ]);
    }
    if (newSmall.length > 0) {
      this.pendingSmallSessionQueue = interleaveByTaskKey([
        ...this.pendingSmallSessionQueue,
        ...newSmall,
      ]);
    }

    this.emitSnapshot(true);
    this.pumpSessions();
    this.pumpUploads();

    return accepted.length;
  }

  cancelTask(taskKey: string): void {
    if (!taskKey) return;
    let changed = false;

    const removePending = (queue: InternalJob[]): InternalJob[] => {
      const kept: InternalJob[] = [];
      for (const job of queue) {
        if (job.taskKey === taskKey) {
          this.finalizeCancelledQueuedJob(job);
          changed = true;
        } else {
          kept.push(job);
        }
      }
      return kept;
    };

    this.pendingLargeSessionQueue = removePending(this.pendingLargeSessionQueue);
    this.pendingSmallSessionQueue = removePending(this.pendingSmallSessionQueue);

    const removeReady = (queue: ReadyJob[]): ReadyJob[] => {
      const kept: ReadyJob[] = [];
      for (const entry of queue) {
        if (entry.job.taskKey === taskKey) {
          this.finalizeCancelledQueuedJob(entry.job);
          changed = true;
        } else {
          kept.push(entry);
        }
      }
      return kept;
    };

    this.readyLargeQueue = removeReady(this.readyLargeQueue);
    this.readySmallQueue = removeReady(this.readySmallQueue);

    // Mark jobs currently inside a shared /api/upload-sessions fetch as cancelled
    // without aborting the shared HTTP request so other tasks in the same batch survive.
    const fetchingToCancel: InternalJob[] = [];
    this.fetchingSessionJobs.forEach((job) => {
      if (job.taskKey === taskKey) {
        fetchingToCancel.push(job);
      }
    });
    for (const job of fetchingToCancel) {
      this.fetchingSessionJobs.delete(job.fileId);
      this.finalizeCancelledQueuedJob(job);
      changed = true;
    }

    // Abort active uploads belonging to this task
    const activeToAbort: string[] = [];
    this.activeUploadJobs.forEach((job, fileId) => {
      if (job.taskKey === taskKey) {
        activeToAbort.push(fileId);
      }
    });
    for (const fileId of activeToAbort) {
      this.cancelledFileIds.add(fileId);
      const ctrl = this.activeJobControllers.get(fileId);
      if (ctrl) {
        ctrl.abort();
      }
      changed = true;
    }

    if (changed) {
      this.emitSnapshot(true);
      this.maybeEmitPoolIdle();
      this.pumpSessions();
      this.pumpUploads();
    }
  }

  cancelAll(): void {
    this.isCancellingAll = true;

    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }
    this.rateLimitUntil = 0;

    const allTaskKeys = new Set<string>(this.taskTrackers.keys());
    this.pendingLargeSessionQueue.forEach((j) => allTaskKeys.add(j.taskKey));
    this.pendingSmallSessionQueue.forEach((j) => allTaskKeys.add(j.taskKey));
    this.readyLargeQueue.forEach((e) => allTaskKeys.add(e.job.taskKey));
    this.readySmallQueue.forEach((e) => allTaskKeys.add(e.job.taskKey));
    this.fetchingSessionJobs.forEach((j) => allTaskKeys.add(j.taskKey));
    this.activeUploadJobs.forEach((j) => allTaskKeys.add(j.taskKey));

    // Abort all shared session fetch requests
    this.activeSessionControllers.forEach((ctrl) => ctrl.abort());
    this.activeSessionControllers.clear();

    allTaskKeys.forEach((taskKey) => {
      this.cancelTask(taskKey);
    });

    this.isCancellingAll = false;
    this.emitSnapshot(true);
    this.maybeEmitPoolIdle();
  }

  getSnapshot(): UploadPoolSnapshot {
    const isActive = this.isCurrentlyActive();
    const now = Date.now();
    const activeTaskSet = new Set<string>();
    this.taskTrackers.forEach((tracker, key) => {
      if (tracker.inFlightCount > 0) {
        activeTaskSet.add(key);
      }
    });

    const queuedCount =
      this.pendingLargeSessionQueue.length +
      this.pendingSmallSessionQueue.length +
      this.readyLargeQueue.length +
      this.readySmallQueue.length +
      this.fetchingSessionJobs.size;

    const percent = !isActive && this.runTotal === 0
      ? 0
      : this.runTotalBytes > 0
      ? Math.min(100, Math.round((this.runUploadedBytes / this.runTotalBytes) * 100))
      : this.runTotal > 0
      ? Math.min(100, Math.round((this.runCompleted / this.runTotal) * 100))
      : 0;

    const speedBytesPerSec = isActive ? this.computeSpeedBytesPerSec(now) : 0;
    const remainingBytes = Math.max(0, this.runTotalBytes - this.runUploadedBytes);
    const etaSeconds =
      isActive && speedBytesPerSec > 0 && remainingBytes > 0
        ? remainingBytes / speedBytesPerSec
        : null;

    return {
      isActive,
      activeUploadCount: this.activeLargeUploads + this.activeSmallUploads,
      activeTaskCount: activeTaskSet.size,
      queuedCount,
      fetchingSessionCount: this.fetchingSessionJobs.size,
      completedCount: this.runCompleted,
      succeededCount: this.runSucceeded,
      failedCount: this.runFailed,
      totalCount: this.runTotal,
      uploadedBytes: this.runUploadedBytes,
      totalBytes: this.runTotalBytes,
      percent,
      speedBytesPerSec,
      etaSeconds,
      activeTaskKeys: Array.from(activeTaskSet),
      isRateLimitThrottled: now < this.throttleUntil,
    };
  }

  private isCurrentlyActive(): boolean {
    return (
      this.inFlightFileIds.size > 0 ||
      this.activeLargeUploads > 0 ||
      this.activeSmallUploads > 0 ||
      this.activeSessionRequests > 0
    );
  }

  private notifyRateLimit(backoffMs: number): void {
    const now = Date.now();
    this.rateLimitUntil = Math.max(this.rateLimitUntil, now + Math.min(backoffMs, 10000));
    this.throttleUntil = Math.max(this.throttleUntil, now + THROTTLE_WINDOW_MS);
    this.scheduleCooldownResume();
    this.emitSnapshot(true);
  }

  private scheduleCooldownResume(): void {
    if (this.cooldownTimer) return;
    const waitMs = Math.max(50, this.rateLimitUntil - Date.now());
    this.cooldownTimer = setTimeout(() => {
      this.cooldownTimer = null;
      if (Date.now() < this.rateLimitUntil) {
        this.scheduleCooldownResume();
        return;
      }
      this.pumpSessions();
      this.pumpUploads();
      this.emitSnapshot(true);
    }, waitMs);
  }

  private computeSpeedBytesPerSec(now: number): number {
    const cutoff = now - SPEED_WINDOW_MS;
    this.speedSamples = this.speedSamples.filter((s) => s.timestamp >= cutoff);
    if (this.speedSamples.length === 0) return 0;

    let totalBytes = 0;
    let oldest = this.speedSamples[0].timestamp;
    for (const s of this.speedSamples) {
      totalBytes += s.bytes;
      if (s.timestamp < oldest) oldest = s.timestamp;
    }

    const elapsedMs = Math.max(250, now - oldest);
    return (totalBytes * 1000) / elapsedMs;
  }

  private emitSnapshot(force = false): void {
    if (!this.callbacks.onSnapshot) return;
    const now = Date.now();
    if (force || now - this.lastSnapshotEmitAt >= this.snapshotThrottleMs) {
      if (this.snapshotTimer) {
        clearTimeout(this.snapshotTimer);
        this.snapshotTimer = null;
      }
      this.lastSnapshotEmitAt = now;
      this.callbacks.onSnapshot(this.getSnapshot());
      return;
    }

    if (!this.snapshotTimer) {
      const delay = Math.max(20, this.snapshotThrottleMs - (now - this.lastSnapshotEmitAt));
      this.snapshotTimer = setTimeout(() => {
        this.snapshotTimer = null;
        this.lastSnapshotEmitAt = Date.now();
        this.callbacks.onSnapshot?.(this.getSnapshot());
      }, delay);
    }
  }

  private finalizeCancelledQueuedJob(job: InternalJob): void {
    this.cancelledFileIds.add(job.fileId);
    if (!this.inFlightFileIds.delete(job.fileId)) {
      return;
    }

    // Subtract cancelled queued job from overall run totals so remaining % stays accurate
    this.runTotal = Math.max(0, this.runTotal - 1);
    this.runTotalBytes = Math.max(0, this.runTotalBytes - job.size);
    if (job.lastUploadedBytes > 0) {
      this.runUploadedBytes = Math.max(0, this.runUploadedBytes - job.lastUploadedBytes);
      job.lastUploadedBytes = 0;
    }
    this.runAborted += 1;

    const tracker = this.taskTrackers.get(job.taskKey);
    if (tracker) {
      tracker.aborted += 1;
      tracker.inFlightCount = Math.max(0, tracker.inFlightCount - 1);
      if (tracker.inFlightCount === 0) {
        this.taskTrackers.delete(job.taskKey);
        this.callbacks.onTaskSettled?.({
          taskKey: tracker.taskKey,
          succeeded: tracker.succeeded,
          failed: tracker.failed,
          aborted: tracker.aborted,
          corsSuspected: tracker.corsSuspected,
          thFolderId: tracker.thFolderId,
          interFolderId: tracker.interFolderId,
        });
      }
    }

    this.callbacks.onFileAborted?.(job.taskKey, job.fileId);
  }

  private markJobFinished(
    job: InternalJob,
    outcome: "done" | "error" | "aborted",
    error?: string,
    corsSuspected = false
  ): void {
    this.inFlightFileIds.delete(job.fileId);
    this.activeUploadJobs.delete(job.fileId);
    this.fetchingSessionJobs.delete(job.fileId);

    if (outcome === "aborted") {
      this.runTotal = Math.max(0, this.runTotal - 1);
      this.runTotalBytes = Math.max(0, this.runTotalBytes - job.size);
      if (job.lastUploadedBytes > 0) {
        this.runUploadedBytes = Math.max(0, this.runUploadedBytes - job.lastUploadedBytes);
        job.lastUploadedBytes = 0;
      }
      this.runAborted += 1;
    } else if (outcome === "done") {
      const remaining = Math.max(0, job.size - job.lastUploadedBytes);
      if (remaining > 0) {
        job.lastUploadedBytes = job.size;
        this.runUploadedBytes += remaining;
        this.speedSamples.push({ timestamp: Date.now(), bytes: remaining });
      }
      this.runSucceeded += 1;
      this.runCompleted += 1;
      this.callbacks.onFileDone?.(job.taskKey, job.fileId, job.size);
    } else {
      this.runFailed += 1;
      this.runCompleted += 1;
      if (corsSuspected) {
        this.runCorsSuspected = true;
      }
      this.callbacks.onFileError?.(
        job.taskKey,
        job.fileId,
        error || "เกิดข้อผิดพลาดระหว่างอัปโหลดไฟล์",
        corsSuspected
      );
    }

    if (outcome === "aborted") {
      this.callbacks.onFileAborted?.(job.taskKey, job.fileId);
    }

    const tracker = this.taskTrackers.get(job.taskKey);
    if (tracker) {
      if (outcome === "done") tracker.succeeded += 1;
      else if (outcome === "error") tracker.failed += 1;
      else tracker.aborted += 1;
      if (corsSuspected) tracker.corsSuspected = true;

      tracker.inFlightCount = Math.max(0, tracker.inFlightCount - 1);
      if (tracker.inFlightCount === 0) {
        this.taskTrackers.delete(job.taskKey);
        this.callbacks.onTaskSettled?.({
          taskKey: tracker.taskKey,
          succeeded: tracker.succeeded,
          failed: tracker.failed,
          aborted: tracker.aborted,
          corsSuspected: tracker.corsSuspected,
          thFolderId: tracker.thFolderId,
          interFolderId: tracker.interFolderId,
        });
      }
    }
  }

  private maybeEmitPoolIdle(): void {
    if (this.isCurrentlyActive()) return;
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }

    const totalProcessed = this.runSucceeded + this.runFailed;
    const totalReported = totalProcessed + this.runAborted;

    if (totalReported > 0) {
      const durationMs = Math.max(0, Date.now() - this.runStartedAt);
      const summary: PoolIdleSummary = {
        succeeded: this.runSucceeded,
        failed: this.runFailed,
        aborted: this.runAborted,
        total: totalProcessed > 0 ? totalProcessed : totalReported,
        corsSuspected: this.runCorsSuspected,
        durationMs,
      };
      this.runCompleted = 0;
      this.runSucceeded = 0;
      this.runFailed = 0;
      this.runAborted = 0;
      this.runTotal = 0;
      this.runUploadedBytes = 0;
      this.runTotalBytes = 0;
      this.runCorsSuspected = false;
      this.speedSamples = [];
      this.callbacks.onPoolIdle?.(summary);
    }

    this.emitSnapshot(true);
  }

  private pumpSessions(): void {
    if (this.isCancellingAll) return;

    if (Date.now() < this.rateLimitUntil) {
      this.scheduleCooldownResume();
      return;
    }

    while (
      this.activeSessionRequests < this.maxConcurrentSessionRequests &&
      this.pendingLargeSessionQueue.length + this.pendingSmallSessionQueue.length > 0 &&
      this.readyLargeQueue.length + this.readySmallQueue.length < this.sessionPrefetchBuffer
    ) {
      const batch: InternalJob[] = [];

      // Prioritize pulling a few large files early so heavy uploads start alongside small ones
      if (
        this.pendingLargeSessionQueue.length > 0 &&
        this.readyLargeQueue.length < this.maxLargeConcurrency * 3
      ) {
        const takeLarge = Math.min(
          4,
          this.sessionBatchSize,
          this.pendingLargeSessionQueue.length
        );
        batch.push(...this.pendingLargeSessionQueue.splice(0, takeLarge));
      }

      if (batch.length < this.sessionBatchSize && this.pendingSmallSessionQueue.length > 0) {
        const takeSmall = Math.min(
          this.sessionBatchSize - batch.length,
          this.pendingSmallSessionQueue.length
        );
        batch.push(...this.pendingSmallSessionQueue.splice(0, takeSmall));
      }

      if (batch.length < this.sessionBatchSize && this.pendingLargeSessionQueue.length > 0) {
        const takeMoreLarge = Math.min(
          this.sessionBatchSize - batch.length,
          this.pendingLargeSessionQueue.length
        );
        batch.push(...this.pendingLargeSessionQueue.splice(0, takeMoreLarge));
      }

      if (batch.length === 0) break;

      void this.fetchSessionBatch(batch);
    }
  }

  private async fetchSessionBatch(batch: InternalJob[]): Promise<void> {
    this.activeSessionRequests += 1;
    const ctrl = new AbortController();
    this.activeSessionControllers.add(ctrl);

    for (const job of batch) {
      this.fetchingSessionJobs.set(job.fileId, job);
    }
    this.emitSnapshot(true);

    try {
      const origin = typeof window !== "undefined" ? window.location.origin : undefined;
      const result = await this.requestSessions({
        origin,
        signal: ctrl.signal,
        files: batch.map((j) => ({
          clientId: j.fileId,
          folderId: j.folderId,
          fileName: j.fileName,
          mimeType: j.mimeType,
          fileSize: j.size,
          ...(j.replaceFileId ? { replaceFileId: j.replaceFileId } : {}),
        })),
      });

      const activeBatch = batch.filter((j) => {
        this.fetchingSessionJobs.delete(j.fileId);
        return !this.cancelledFileIds.has(j.fileId) && this.inFlightFileIds.has(j.fileId);
      });

      if (activeBatch.length === 0) return;

      if (!result || !result.success || !Array.isArray(result.sessions)) {
        const errMsg =
          result?.message ||
          result?.error ||
          "ไม่สามารถสร้าง Upload Session กับ Google Drive ได้";
        this.handleFailedSessionSlice(activeBatch, errMsg);
        return;
      }

      const sessionByClientId = new Map<string, SessionResponseItem>();
      for (const s of result.sessions) {
        sessionByClientId.set(s.clientId, s);
      }

      const newReadyLarge: ReadyJob[] = [];
      const newReadySmall: ReadyJob[] = [];
      const requeueLarge: InternalJob[] = [];
      const requeueSmall: InternalJob[] = [];
      let sawRateLimit = false;

      for (const job of activeBatch) {
        const sess = sessionByClientId.get(job.fileId);
        if (sess && sess.success && sess.sessionUri) {
          const readyEntry: ReadyJob = { job, sessionUri: sess.sessionUri };
          if (job.isLarge) newReadyLarge.push(readyEntry);
          else newReadySmall.push(readyEntry);
          continue;
        }

        const errMsg = sess?.error || "ไม่ได้รับ Upload Session URL จาก Google Drive";
        if (job.sessionRetries < MAX_SESSION_RETRIES && isRateLimitMessage(errMsg)) {
          job.sessionRetries += 1;
          sawRateLimit = true;
          if (job.isLarge) requeueLarge.push(job);
          else requeueSmall.push(job);
          continue;
        }

        this.markJobFinished(job, "error", errMsg, false);
      }

      if (sawRateLimit) {
        this.notifyRateLimit(2000);
      }

      if (requeueLarge.length > 0) {
        this.pendingLargeSessionQueue = interleaveByTaskKey([
          ...this.pendingLargeSessionQueue,
          ...requeueLarge,
        ]);
      }
      if (requeueSmall.length > 0) {
        this.pendingSmallSessionQueue = interleaveByTaskKey([
          ...this.pendingSmallSessionQueue,
          ...requeueSmall,
        ]);
      }

      if (newReadyLarge.length > 0) {
        this.readyLargeQueue = this.interleaveReadyQueue([
          ...this.readyLargeQueue,
          ...newReadyLarge,
        ]);
      }
      if (newReadySmall.length > 0) {
        this.readySmallQueue = this.interleaveReadyQueue([
          ...this.readySmallQueue,
          ...newReadySmall,
        ]);
      }
    } catch (err) {
      const activeBatch = batch.filter((j) => {
        this.fetchingSessionJobs.delete(j.fileId);
        return !this.cancelledFileIds.has(j.fileId) && this.inFlightFileIds.has(j.fileId);
      });

      if ((err as Error)?.name === "AbortError" || ctrl.signal.aborted) {
        for (const job of activeBatch) {
          this.markJobFinished(job, "aborted");
        }
        return;
      }

      const errMsg =
        err instanceof Error
          ? err.message
          : "เกิดข้อผิดพลาดในการเชื่อมต่อเพื่อสร้าง Upload Session";
      this.handleFailedSessionSlice(activeBatch, errMsg);
    } finally {
      this.activeSessionControllers.delete(ctrl);
      this.activeSessionRequests = Math.max(0, this.activeSessionRequests - 1);
      this.emitSnapshot(true);
      this.pumpSessions();
      this.pumpUploads();
      this.maybeEmitPoolIdle();
    }
  }

  private handleFailedSessionSlice(slice: InternalJob[], errMsg: string): void {
    const rateLimited = isRateLimitMessage(errMsg);
    const retryLarge: InternalJob[] = [];
    const retrySmall: InternalJob[] = [];

    for (const job of slice) {
      const canRetry =
        (rateLimited && job.sessionRetries < MAX_SESSION_RETRIES) ||
        !job.batchNetworkRetried;
      if (canRetry) {
        if (rateLimited) job.sessionRetries += 1;
        job.batchNetworkRetried = true;
        if (job.isLarge) retryLarge.push(job);
        else retrySmall.push(job);
      } else {
        this.markJobFinished(job, "error", errMsg, false);
      }
    }

    if (retryLarge.length > 0 || retrySmall.length > 0) {
      this.rateLimitUntil = Math.max(
        this.rateLimitUntil,
        Date.now() + (rateLimited ? 2000 : 1500)
      );
      if (rateLimited) {
        this.throttleUntil = Math.max(this.throttleUntil, Date.now() + THROTTLE_WINDOW_MS);
      }
      if (retryLarge.length > 0) {
        this.pendingLargeSessionQueue = interleaveByTaskKey([
          ...this.pendingLargeSessionQueue,
          ...retryLarge,
        ]);
      }
      if (retrySmall.length > 0) {
        this.pendingSmallSessionQueue = interleaveByTaskKey([
          ...this.pendingSmallSessionQueue,
          ...retrySmall,
        ]);
      }
      this.scheduleCooldownResume();
    }
  }

  private interleaveReadyQueue(entries: ReadyJob[]): ReadyJob[] {
    if (entries.length <= 1) return entries;
    const wrapped = entries.map((entry) => ({
      taskKey: entry.job.taskKey,
      entry,
    }));
    return interleaveByTaskKey(wrapped).map((w) => w.entry);
  }

  private pumpUploads(): void {
    if (this.isCancellingAll) return;

    if (Date.now() < this.rateLimitUntil) {
      this.scheduleCooldownResume();
      return;
    }

    const isThrottled = Date.now() < this.throttleUntil;
    const effTotal = isThrottled
      ? Math.max(2, Math.floor(this.maxTotalConcurrency / 2))
      : this.maxTotalConcurrency;
    const effLarge = isThrottled
      ? Math.max(1, Math.floor(this.maxLargeConcurrency / 2))
      : this.maxLargeConcurrency;
    const effSmall = isThrottled
      ? Math.max(2, Math.floor(this.maxSmallConcurrency / 2))
      : this.maxSmallConcurrency;

    while (this.activeLargeUploads + this.activeSmallUploads < effTotal) {
      const canLarge =
        this.activeLargeUploads < effLarge && this.readyLargeQueue.length > 0;
      const canSmall =
        this.activeSmallUploads < effSmall && this.readySmallQueue.length > 0;

      if (!canLarge && !canSmall) break;

      let next: ReadyJob | undefined;
      if (canLarge && (!canSmall || this.preferLargeNext)) {
        next = this.readyLargeQueue.shift();
        this.preferLargeNext = false;
      } else if (canSmall) {
        next = this.readySmallQueue.shift();
        this.preferLargeNext = true;
      }

      if (!next) break;

      if (
        this.cancelledFileIds.has(next.job.fileId) ||
        !this.inFlightFileIds.has(next.job.fileId)
      ) {
        continue;
      }

      void this.executeUploadJob(next.job, next.sessionUri);
    }
  }

  private async executeUploadJob(job: InternalJob, sessionUri: string): Promise<void> {
    if (job.isLarge) this.activeLargeUploads += 1;
    else this.activeSmallUploads += 1;

    const ctrl = new AbortController();
    this.activeUploadJobs.set(job.fileId, job);
    this.activeJobControllers.set(job.fileId, ctrl);

    this.callbacks.onFileStart?.(job.taskKey, job.fileId);
    this.emitSnapshot(true);

    try {
      await this.uploadFile({
        file: job.file,
        sessionUri,
        mimeType: job.mimeType,
        signal: ctrl.signal,
        onProgress: (uploadedBytes, totalBytes) => {
          if (this.cancelledFileIds.has(job.fileId)) return;
          const clamped = Math.min(uploadedBytes, job.size || totalBytes);
          const delta = Math.max(0, clamped - job.lastUploadedBytes);
          if (delta > 0) {
            job.lastUploadedBytes = clamped;
            this.runUploadedBytes += delta;
            this.speedSamples.push({ timestamp: Date.now(), bytes: delta });
          }
          this.callbacks.onFileProgress?.(
            job.taskKey,
            job.fileId,
            clamped,
            totalBytes
          );
          this.emitSnapshot(false);
        },
        onRateLimit: (backoffMs) => {
          this.notifyRateLimit(backoffMs);
        },
      });

      if (this.cancelledFileIds.has(job.fileId) || ctrl.signal.aborted) {
        this.markJobFinished(job, "aborted");
      } else {
        this.markJobFinished(job, "done");
      }
    } catch (err) {
      const isAborted =
        this.cancelledFileIds.has(job.fileId) ||
        ctrl.signal.aborted ||
        (err instanceof DriveUploadError && err.code === "ABORTED") ||
        (err as Error)?.name === "AbortError";

      if (isAborted) {
        this.markJobFinished(job, "aborted");
      } else {
        const isCors =
          err instanceof DriveUploadError && err.code === "CORS_OR_NETWORK";
        const errMsg =
          err instanceof Error
            ? err.message
            : "เกิดข้อผิดพลาดระหว่างอัปโหลดไฟล์";
        this.markJobFinished(job, "error", errMsg, isCors);
      }
    } finally {
      this.activeJobControllers.delete(job.fileId);
      if (job.isLarge) {
        this.activeLargeUploads = Math.max(0, this.activeLargeUploads - 1);
      } else {
        this.activeSmallUploads = Math.max(0, this.activeSmallUploads - 1);
      }
      this.emitSnapshot(true);
      this.pumpSessions();
      this.pumpUploads();
      this.maybeEmitPoolIdle();
    }
  }
}
