export interface ServerTasksCacheEntry {
  data: unknown;
  timestamp: number;
}

export const SERVER_TASKS_CACHE_TTL_MS = 15000;

export const serverTasksCache = new Map<string, ServerTasksCacheEntry>();

/**
 * ล้างแคชฝั่งเซิร์ฟเวอร์ของรายการงาน (ทั้งหมดหรือเฉพาะแผ่นงานที่ระบุ)
 * เพื่อให้การดึงข้อมูลหลังบันทึก Products ได้ค่าล่าสุดทันทีโดยไม่ติดแคช 15 วินาที
 */
export function invalidateServerTasksCache(sheetNames?: string[]): void {
  if (!sheetNames || sheetNames.length === 0) {
    serverTasksCache.clear();
    return;
  }

  const normalizedTargets = new Set(
    sheetNames.map((name) => name.trim()).filter(Boolean)
  );
  if (normalizedTargets.size === 0) {
    serverTasksCache.clear();
    return;
  }

  for (const key of serverTasksCache.keys()) {
    if (!key.startsWith("tasks_") || key.startsWith("tasks_ALL_")) {
      serverTasksCache.delete(key);
      continue;
    }

    const lastUnderscore = key.lastIndexOf("_");
    const secondLastUnderscore =
      lastUnderscore > 0 ? key.lastIndexOf("_", lastUnderscore - 1) : -1;
    if (secondLastUnderscore <= 6) {
      serverTasksCache.delete(key);
      continue;
    }

    const sheetPart = key.slice(6, secondLastUnderscore);
    const sheetsInKey = sheetPart
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      sheetsInKey.length === 0 ||
      sheetsInKey.includes("ALL") ||
      sheetsInKey.some((s) => normalizedTargets.has(s))
    ) {
      serverTasksCache.delete(key);
    }
  }
}
