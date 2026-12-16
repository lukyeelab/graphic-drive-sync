export const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB (multiple of 256 KiB required by Google Drive API)

const MAX_CHUNK_RETRIES = 3;

export class DriveUploadError extends Error {
  readonly code: "ABORTED" | "CORS_OR_NETWORK" | "HTTP_ERROR" | "QUOTA_EXCEEDED";
  readonly status?: number;

  constructor(
    message: string,
    code: "ABORTED" | "CORS_OR_NETWORK" | "HTTP_ERROR" | "QUOTA_EXCEEDED",
    status?: number
  ) {
    super(message);
    this.name = "DriveUploadError";
    this.code = code;
    this.status = status;
  }
}

export interface DriveUploadResult {
  id?: string;
  name?: string;
}

interface XhrChunkResponse {
  status: number;
  rangeHeader: string;
  responseText: string;
}

function parseRangeUpperBound(rangeHeader: string): number | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.match(/bytes=\d+-(\d+)/i);
  if (!match) return null;
  const upper = parseInt(match[1], 10);
  return Number.isFinite(upper) ? upper : null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DriveUploadError("ยกเลิกการอัปโหลดแล้ว", "ABORTED"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DriveUploadError("ยกเลิกการอัปโหลดแล้ว", "ABORTED"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function sendXhrPut(params: {
  url: string;
  body: Blob | null;
  headers: Record<string, string>;
  signal?: AbortSignal;
  onChunkProgress?: (loaded: number) => void;
}): Promise<XhrChunkResponse> {
  return new Promise((resolve, reject) => {
    if (params.signal?.aborted) {
      reject(new DriveUploadError("ยกเลิกการอัปโหลดแล้ว", "ABORTED"));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", params.url, true);

    for (const [key, value] of Object.entries(params.headers)) {
      xhr.setRequestHeader(key, value);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DriveUploadError("ยกเลิกการอัปโหลดแล้ว", "ABORTED"));
    };

    params.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      params.signal?.removeEventListener("abort", onAbort);
    };

    if (params.onChunkProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable || ev.loaded >= 0) {
          params.onChunkProgress?.(ev.loaded);
        }
      };
    }

    xhr.onload = () => {
      cleanup();
      let rangeHeader = "";
      try {
        rangeHeader = xhr.getResponseHeader("Range") || "";
      } catch {
        rangeHeader = "";
      }
      resolve({
        status: xhr.status,
        rangeHeader,
        responseText: xhr.responseText || "",
      });
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new DriveUploadError(
          "เชื่อมต่อ Google Drive ไม่สำเร็จ (อาจติด CORS จาก Resumable Session หรืออินเทอร์เน็ตหลุด)",
          "CORS_OR_NETWORK",
          0
        )
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DriveUploadError("ยกเลิกการอัปโหลดแล้ว", "ABORTED"));
    };

    xhr.send(params.body);
  });
}

async function queryUploadedOffset(
  sessionUri: string,
  totalSize: number,
  signal?: AbortSignal
): Promise<{ done: boolean; nextOffset: number; result?: DriveUploadResult }> {
  const probe = await sendXhrPut({
    url: sessionUri,
    body: null,
    headers: {
      "Content-Range": `bytes */${totalSize}`,
    },
    signal,
  });

  if (probe.status === 200 || probe.status === 201) {
    let parsed: DriveUploadResult = {};
    try {
      parsed = JSON.parse(probe.responseText || "{}") as DriveUploadResult;
    } catch {
      parsed = {};
    }
    return { done: true, nextOffset: totalSize, result: parsed };
  }

  if (probe.status === 308) {
    const upper = parseRangeUpperBound(probe.rangeHeader);
    return { done: false, nextOffset: upper !== null ? upper + 1 : 0 };
  }

  throw new DriveUploadError(
    `ตรวจสอบตำแหน่งอัปโหลดต่อไม่สำเร็จ (HTTP ${probe.status})`,
    "HTTP_ERROR",
    probe.status
  );
}

function parseDriveErrorFromResponse(status: number, bodyText: string): DriveUploadError {
  const lower = (bodyText || "").toLowerCase();
  if (lower.includes("storagequotaexceeded") || lower.includes("quota")) {
    return new DriveUploadError(
      "พื้นที่ Google Drive ของบัญชีที่ Deploy Apps Script เต็มแล้ว",
      "QUOTA_EXCEEDED",
      status
    );
  }
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText || "{}") as { error?: { message?: string } };
    detail = parsed?.error?.message || "";
  } catch {
    detail = "";
  }
  return new DriveUploadError(
    detail
      ? `อัปโหลดไม่สำเร็จ (${status}): ${detail}`
      : `อัปโหลดไม่สำเร็จ (HTTP ${status})`,
    "HTTP_ERROR",
    status
  );
}

export async function uploadFileToDriveSession(params: {
  file: File;
  sessionUri: string;
  mimeType: string;
  signal?: AbortSignal;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
}): Promise<DriveUploadResult> {
  const { file, sessionUri, mimeType, signal, onProgress } = params;
  const totalSize = file.size;
  const safeMime = mimeType || "application/octet-stream";

  if (totalSize === 0) {
    const res = await sendXhrPut({
      url: sessionUri,
      body: new Blob([]),
      headers: {
        "Content-Type": safeMime,
      },
      signal,
    });
    if (res.status === 200 || res.status === 201) {
      onProgress?.(0, 0);
      try {
        return JSON.parse(res.responseText || "{}") as DriveUploadResult;
      } catch {
        return {};
      }
    }
    throw parseDriveErrorFromResponse(res.status, res.responseText);
  }

  let offset = 0;
  let retries = 0;

  while (offset < totalSize) {
    if (signal?.aborted) {
      throw new DriveUploadError("ยกเลิกการอัปโหลดแล้ว", "ABORTED");
    }

    const end = Math.min(offset + CHUNK_SIZE, totalSize);
    const chunk = file.slice(offset, end);
    const chunkStart = offset;

    try {
      const res = await sendXhrPut({
        url: sessionUri,
        body: chunk,
        headers: {
          "Content-Type": safeMime,
          "Content-Range": `bytes ${chunkStart}-${end - 1}/${totalSize}`,
        },
        signal,
        onChunkProgress: (loadedInChunk) => {
          const currentBytes = Math.min(chunkStart + loadedInChunk, totalSize);
          onProgress?.(currentBytes, totalSize);
        },
      });

      if (res.status === 200 || res.status === 201) {
        onProgress?.(totalSize, totalSize);
        try {
          return JSON.parse(res.responseText || "{}") as DriveUploadResult;
        } catch {
          return {};
        }
      }

      if (res.status === 308) {
        retries = 0;
        const upper = parseRangeUpperBound(res.rangeHeader);
        offset = upper !== null ? Math.max(upper + 1, end) : end;
        onProgress?.(Math.min(offset, totalSize), totalSize);
        continue;
      }

      const isTransient =
        res.status === 429 ||
        res.status === 500 ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504;

      if (isTransient && retries < MAX_CHUNK_RETRIES) {
        retries += 1;
        await sleep(1000 * Math.pow(2, retries - 1), signal);
        const statusCheck = await queryUploadedOffset(sessionUri, totalSize, signal);
        if (statusCheck.done) {
          onProgress?.(totalSize, totalSize);
          return statusCheck.result || {};
        }
        offset = statusCheck.nextOffset;
        continue;
      }

      throw parseDriveErrorFromResponse(res.status, res.responseText);
    } catch (err) {
      if (err instanceof DriveUploadError && err.code === "ABORTED") {
        throw err;
      }

      // If network/CORS failed on very first chunk at offset 0, retry once briefly in case of transient hiccup,
      // otherwise surface clear CORS/network error immediately.
      if (
        err instanceof DriveUploadError &&
        err.code === "CORS_OR_NETWORK" &&
        offset > 0 &&
        retries < MAX_CHUNK_RETRIES
      ) {
        retries += 1;
        await sleep(1200 * retries, signal);
        try {
          const statusCheck = await queryUploadedOffset(sessionUri, totalSize, signal);
          if (statusCheck.done) {
            onProgress?.(totalSize, totalSize);
            return statusCheck.result || {};
          }
          offset = statusCheck.nextOffset;
          continue;
        } catch {
          // Fall through to throw original error on final retry
        }
      }

      throw err;
    }
  }

  return {};
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  const safeLimit = Math.max(1, Math.min(limit, items.length || 1));
  let cursor = 0;

  const runners = Array.from({ length: safeLimit }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) return;
      const currentIdx = cursor;
      cursor += 1;
      await worker(items[currentIdx]);
    }
  });

  await Promise.all(runners);
}
