export interface TaskItem {
  sheetName: string;
  row: number;
  category: string;
  briefLink: string;
  briefTitle?: string;
  no: number | string;
  taskName: string;
  product?: string;
  hasProductsCol?: boolean;
  sheetId?: number;
  productsCol?: number;
  uploadUrl: string;
  interFolderUrl?: string;
  hasUploadLink: boolean;
  team: string;
  assignee: string;
  assignDate: string;
  status: string;
  isCompleted: boolean;
}

export interface SheetCacheRecord {
  sheetName: string;      // Primary Key เช่น "7 พย"
  tasks: TaskItem[];      // งานของพนักงานทุกคน (ALL) ในวันนั้น
  checksum: string;       // รหัส MD5 + Version สำหรับทำ Delta Sync
  updatedAt: number;      // เวลาที่อัปเดตล่าสุด (Timestamp)
}

export interface ProductCatalogRecord {
  categoryKey: string;    // Primary Key (normalized lowercase trimmed category)
  categoryLabel: string;  // ชื่อหมวดหมู่สำหรับแสดงผล เช่น "คาสิโน"
  products: string[];     // รายชื่อโปรดักส์ที่ไม่ซ้ำกัน (กรองซ้ำแบบ case-insensitive เหลือ 1 ตัว)
  updatedAt: number;
}

const DB_NAME = "GraphicDriveSyncDB";
const DB_VERSION = 4;
const STORE_NAME = "sheets_store";
const PRODUCTS_STORE_NAME = "products_catalog_store";

const IGNORED_PRODUCT_VALUES = new Set(["", "-", "–", "—"]);

/**
 * แปลงชื่อหมวดหมู่เป็นคีย์มาตรฐานสำหรับจัดกลุ่มโปรดักส์
 */
export function normalizeCategoryKey(category?: string): string {
  const clean = (category || "").trim().toLowerCase().replace(/\s+/g, " ");
  return clean || "ทั่วไป";
}

/**
 * แปลงชื่อโปรดักส์เป็นคีย์มาตรฐานสำหรับกรองตัวซ้ำ (case-insensitive + ตัดช่องว่างซ้ำ)
 */
export function normalizeProductKey(product?: string): string {
  return (product || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * สร้างคลังรายการโปรดักส์แบบไม่ซ้ำกันแยกตามหมวดหมู่ จากงานของพนักงานทุกคนในแคช
 * เรียงลำดับจากตัวที่ใช้บ่อยสุดไปหาน้อยสุด แล้วตามด้วยตัวอักษร
 */
export function buildProductCatalogFromSheets(
  sheetsMap: Record<string, { tasks?: TaskItem[] }>
): Record<string, ProductCatalogRecord> {
  const categoryBuckets = new Map<
    string,
    {
      label: string;
      variants: Map<
        string,
        {
          totalCount: number;
          displayCounts: Map<string, number>;
          latestDisplay: string;
        }
      >;
    }
  >();

  for (const sheetEntry of Object.values(sheetsMap)) {
    const list = sheetEntry?.tasks;
    if (!Array.isArray(list)) continue;

    for (const task of list) {
      const rawProduct = (task.product || "").trim();
      if (!rawProduct || IGNORED_PRODUCT_VALUES.has(rawProduct)) continue;

      const catLabel = (task.category || "ทั่วไป").trim() || "ทั่วไป";
      const catKey = normalizeCategoryKey(catLabel);
      const prodKey = normalizeProductKey(rawProduct);
      if (!prodKey) continue;

      let bucket = categoryBuckets.get(catKey);
      if (!bucket) {
        bucket = { label: catLabel, variants: new Map() };
        categoryBuckets.set(catKey, bucket);
      }

      let entry = bucket.variants.get(prodKey);
      if (!entry) {
        entry = {
          totalCount: 0,
          displayCounts: new Map(),
          latestDisplay: rawProduct,
        };
        bucket.variants.set(prodKey, entry);
      }

      entry.totalCount += 1;
      entry.latestDisplay = rawProduct;
      entry.displayCounts.set(rawProduct, (entry.displayCounts.get(rawProduct) || 0) + 1);
    }
  }

  const now = Date.now();
  const catalog: Record<string, ProductCatalogRecord> = {};

  categoryBuckets.forEach((bucket, catKey) => {
    const scoredProducts: Array<{ display: string; count: number }> = [];

    bucket.variants.forEach((entry) => {
      let bestDisplay = entry.latestDisplay;
      let bestCount = -1;
      entry.displayCounts.forEach((cnt, disp) => {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestDisplay = disp;
        }
      });
      scoredProducts.push({ display: bestDisplay, count: entry.totalCount });
    });

    scoredProducts.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.display.localeCompare(b.display, "th", { sensitivity: "base" });
    });

    catalog[catKey] = {
      categoryKey: catKey,
      categoryLabel: bucket.label,
      products: scoredProducts.map((item) => item.display),
      updatedAt: now,
    };
  });

  return catalog;
}

/**
 * เปรียบเทียบว่าคลังโปรดักส์สองชุดเหมือนกันเป๊ะหรือไม่ (ไม่นับ updatedAt)
 */
export function areProductCatalogsEqual(
  a: Record<string, ProductCatalogRecord>,
  b: Record<string, ProductCatalogRecord>
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    const recA = a[key];
    const recB = b[key];
    if (!recB) return false;
    if (recA.products.length !== recB.products.length) return false;
    for (let i = 0; i < recA.products.length; i++) {
      if (recA.products[i] !== recB.products[i]) return false;
    }
  }

  return true;
}

/**
 * เปิดการเชื่อมต่อ IndexedDB (GraphicDriveSyncDB)
 */
export function openSyncDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB is not supported in this environment"));
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "sheetName" });
      } else if (event.oldVersion < 4) {
        const tx = request.transaction;
        if (tx) {
          tx.objectStore(STORE_NAME).clear();
        }
      }
      if (!db.objectStoreNames.contains(PRODUCTS_STORE_NAME)) {
        db.createObjectStore(PRODUCTS_STORE_NAME, { keyPath: "categoryKey" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * 1. ดึงข้อมูลหลายวันจาก IndexedDB พร้อมกัน (ความเร็ว ~1-2ms ใน Memory)
 */
export async function getSheetsFromIndexedDB(
  sheetNames: string[]
): Promise<Record<string, SheetCacheRecord>> {
  if (typeof window === "undefined" || !sheetNames || sheetNames.length === 0) {
    return {};
  }
  try {
    const db = await openSyncDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const result: Record<string, SheetCacheRecord> = {};
      let remaining = sheetNames.length;

      sheetNames.forEach((name) => {
        const cleanName = name.trim();
        const req = store.get(cleanName);
        req.onsuccess = () => {
          if (req.result) {
            result[cleanName] = req.result;
          }
          remaining--;
          if (remaining <= 0) resolve(result);
        };
        req.onerror = () => {
          remaining--;
          if (remaining <= 0) resolve(result);
        };
      });
    });
  } catch (e) {
    console.warn("IndexedDB read error:", e);
    return {};
  }
}

/**
 * ดึงข้อมูลแผ่นงานทั้งหมดที่มีใน IndexedDB (สำหรับเริ่มต้นระบบแบบ 0ms)
 */
export async function getAllSheetsFromIndexedDB(): Promise<Record<string, SheetCacheRecord>> {
  if (typeof window === "undefined") return {};
  try {
    const db = await openSyncDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const result: Record<string, SheetCacheRecord> = {};
        const items = req.result as SheetCacheRecord[];
        if (Array.isArray(items)) {
          items.forEach((item) => {
            if (item && item.sheetName) {
              result[item.sheetName.trim()] = item;
            }
          });
        }
        resolve(result);
      };
      req.onerror = () => resolve({});
    });
  } catch (e) {
    console.warn("IndexedDB getAll error:", e);
    return {};
  }
}

/**
 * ดึงคลังรายการโปรดักส์ที่กรองซ้ำแล้วแยกตามหมวดหมู่จาก IndexedDB (เร็ว ~1ms)
 */
export async function getProductCatalogFromIndexedDB(): Promise<
  Record<string, ProductCatalogRecord>
> {
  if (typeof window === "undefined") return {};
  try {
    const db = await openSyncDB();
    if (!db.objectStoreNames.contains(PRODUCTS_STORE_NAME)) return {};
    return new Promise((resolve) => {
      const tx = db.transaction(PRODUCTS_STORE_NAME, "readonly");
      const store = tx.objectStore(PRODUCTS_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const result: Record<string, ProductCatalogRecord> = {};
        const items = req.result as ProductCatalogRecord[];
        if (Array.isArray(items)) {
          items.forEach((item) => {
            if (item && item.categoryKey) {
              result[item.categoryKey] = item;
            }
          });
        }
        resolve(result);
      };
      req.onerror = () => resolve({});
    });
  } catch (e) {
    console.warn("IndexedDB product catalog read error:", e);
    return {};
  }
}

/**
 * อัปเดตคลังรายการโปรดักส์ลง IndexedDB เฉพาะเมื่อมีการเปลี่ยนแปลงจริงเท่านั้น (ถ้าไม่มีโปรดักส์ใหม่ = 0 writes)
 */
export async function syncProductCatalogInIndexedDB(
  nextCatalog: Record<string, ProductCatalogRecord>,
  prevCatalog?: Record<string, ProductCatalogRecord>
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const baseline = prevCatalog ?? (await getProductCatalogFromIndexedDB());
    if (areProductCatalogsEqual(nextCatalog, baseline)) {
      return false;
    }

    const db = await openSyncDB();
    if (!db.objectStoreNames.contains(PRODUCTS_STORE_NAME)) return false;

    const changedRecords: ProductCatalogRecord[] = [];
    for (const [key, nextRec] of Object.entries(nextCatalog)) {
      const oldRec = baseline[key];
      const same =
        oldRec &&
        oldRec.products.length === nextRec.products.length &&
        oldRec.products.every((val, idx) => val === nextRec.products[idx]);
      if (!same) {
        changedRecords.push(nextRec);
      }
    }

    const removedKeys: string[] = [];
    for (const key of Object.keys(baseline)) {
      if (!nextCatalog[key]) {
        removedKeys.push(key);
      }
    }

    if (changedRecords.length === 0 && removedKeys.length === 0) {
      return false;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(PRODUCTS_STORE_NAME, "readwrite");
      const store = tx.objectStore(PRODUCTS_STORE_NAME);
      changedRecords.forEach((rec) => {
        store.put(rec);
      });
      removedKeys.forEach((key) => {
        store.delete(key);
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn("IndexedDB product catalog sync error:", e);
    return false;
  }
}

/**
 * 2. บันทึกหรือเขียนทับข้อมูลรายวันลงใน IndexedDB แบบ Atomic
 */
export async function saveSheetsToIndexedDB(
  records: SheetCacheRecord[]
): Promise<void> {
  if (typeof window === "undefined" || !records || records.length === 0) return;
  try {
    const db = await openSyncDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      records.forEach((rec) => {
        store.put({
          sheetName: rec.sheetName.trim(),
          tasks: rec.tasks || [],
          checksum: rec.checksum || "",
          updatedAt: rec.updatedAt || Date.now(),
        });
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn("IndexedDB write error:", e);
  }
}

/**
 * 3. อัปเดตเฉพาะแถวที่เพิ่งสร้างโฟลเดอร์เสร็จ (Smart Chip Link + สถานะเสร็จสิ้น)
 * ลงใน IndexedDB ทันทีโดยไม่ต้องดาวน์โหลดชีตใหม่!
 */
export async function patchCreatedFoldersInIndexedDB(
  updatedTasks: Array<{
    sheetName: string;
    row: number;
    taskName: string;
    thFolderUrl: string;
    interFolderUrl: string;
    status?: string;
    product?: string;
  }>
): Promise<void> {
  if (typeof window === "undefined" || !updatedTasks || updatedTasks.length === 0) return;

  // จัดกลุ่มงานตามชื่อวัน (sheetName)
  const bySheet: Record<string, typeof updatedTasks> = {};
  for (const item of updatedTasks) {
    const sName = item.sheetName.trim();
    if (!bySheet[sName]) bySheet[sName] = [];
    bySheet[sName].push(item);
  }

  const sheetNames = Object.keys(bySheet);
  const existingMap = await getSheetsFromIndexedDB(sheetNames);
  const recordsToSave: SheetCacheRecord[] = [];

  for (const sName of sheetNames) {
    const record = existingMap[sName];
    if (!record || !Array.isArray(record.tasks)) continue;

    const updatesForSheet = bySheet[sName];
    const updatedTasksList = record.tasks.map((task) => {
      const match = updatesForSheet.find((u) => Number(u.row) === Number(task.row));
      if (!match) return task;
      return {
        ...task,
        taskName: match.taskName || task.taskName,
        product: typeof match.product === "string" ? match.product : task.product,
        uploadUrl: match.thFolderUrl || task.uploadUrl,
        interFolderUrl: typeof match.interFolderUrl === "string" ? match.interFolderUrl : task.interFolderUrl,
        hasUploadLink: !!(match.thFolderUrl || task.uploadUrl),
        status: match.status || "เสร็จสิ้น",
        isCompleted: true,
      };
    });

    recordsToSave.push({
      ...record,
      tasks: updatedTasksList,
      updatedAt: Date.now(),
    });
  }

  if (recordsToSave.length > 0) {
    await saveSheetsToIndexedDB(recordsToSave);
  }
}

/**
 * 4. อัปเดตเฉพาะช่อง Products ของแถวที่แก้ไขลง IndexedDB ทันที (ไม่เปลี่ยนสถานะหรือลิงก์ใดๆ)
 */
export async function patchProductsInIndexedDB(
  updatedTasks: Array<{
    sheetName: string;
    row: number;
    product: string;
  }>
): Promise<void> {
  if (typeof window === "undefined" || !updatedTasks || updatedTasks.length === 0) return;

  const bySheet: Record<string, typeof updatedTasks> = {};
  for (const item of updatedTasks) {
    const sName = item.sheetName.trim();
    if (!bySheet[sName]) bySheet[sName] = [];
    bySheet[sName].push(item);
  }

  const sheetNames = Object.keys(bySheet);
  const existingMap = await getSheetsFromIndexedDB(sheetNames);
  const recordsToSave: SheetCacheRecord[] = [];

  for (const sName of sheetNames) {
    const record = existingMap[sName];
    if (!record || !Array.isArray(record.tasks)) continue;

    const updatesForSheet = bySheet[sName];
    const updatedTasksList = record.tasks.map((task) => {
      const match = updatesForSheet.find((u) => Number(u.row) === Number(task.row));
      if (!match) return task;
      return {
        ...task,
        product: match.product,
      };
    });

    recordsToSave.push({
      ...record,
      tasks: updatedTasksList,
      updatedAt: Date.now(),
    });
  }

  if (recordsToSave.length > 0) {
    await saveSheetsToIndexedDB(recordsToSave);
  }
}

/**
 * ล้างแคช IndexedDB ทั้งหมด (กรณีต้องการ Reset)
 */
export async function clearIndexedDBCache(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const db = await openSyncDB();
    const storeNames = [STORE_NAME];
    if (db.objectStoreNames.contains(PRODUCTS_STORE_NAME)) {
      storeNames.push(PRODUCTS_STORE_NAME);
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, "readwrite");
      storeNames.forEach((name) => {
        tx.objectStore(name).clear();
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn("IndexedDB clear error:", e);
  }
}
