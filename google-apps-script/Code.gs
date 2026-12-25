/**
 * Graphic Drive Sync - Google Apps Script Backend (v4 - Exact Folder Naming - Ultra Fast Optimized)
 * ---------------------------------------------------------------------
 * รองรับการตั้งชื่อโฟลเดอร์ตามมาตรฐานจริงของบริษัท:
 * 
 * ฝั่ง TH:
 *   - โฟลเดอร์วันที่: "07 พ.ย. 69" (DD พ.ย. 69)
 *   - โฟลเดอร์หมวดหมู่: "หวย APB", "สล็อต SLOT", "คาสิโน CASINO", "บอล FOOTBALL", "มวย BOXING" ฯลฯ
 *   - โฟลเดอร์งาน: ตั้งตามชื่องานที่พิมพ์จาก Web App (เช่น "2 หวยรอบเที่ยง แจกโชคหลักล้าน ที่ APB")
 *   - นำลิงก์ TH ไปแปะใน Col F พร้อมเปลี่ยนสถานะ Col L เป็น "เสร็จสิ้น"
 * 
 * ฝั่ง INTER:
 *   - โฟลเดอร์วันที่: "NOV 07,2026" (MONTH DD,YYYY)
 *   - โฟลเดอร์หมวดหมู่: "APB", "SLOT", "CASINO", "FOOTBALL", "BOXING" ฯลฯ
 *   - โฟลเดอร์งาน: "2 (07.11)" หรือเลขงานตามวันที่
 * 
 * คืนค่าลิงก์ทั้งฝั่ง TH และ INTER ให้แสดงบน Web App เพื่อให้อัปโหลดงานได้ทันที
 */

const CONFIG = {
  HEADER_ROW: 3,               // แถวที่ 3 มีลิงก์โฟลเดอร์หลัก TH (Col F) และ INTER (Col G)
  DATA_START_ROW: 4,           // แถวที่ 4 เริ่มต้นรายการงาน
  COL_CATEGORY_NAME: 3,        // Col C: หมวด (สล็อต, คาสิโน, บอล ฯลฯ - merged)
  COL_BRIEF_LINK: 4,           // Col D: ใบบรีฟ (merged)
  COL_NO: 5,                   // Col E: No. (ลำดับงาน)
  COL_UPLOAD_LINK: 6,          // Col F: Link อัปไฟล์งาน (F-G merged)
  COL_TEAM: 9,                 // Col I: ทีม (A TH, B TH)
  COL_ASSIGNEE: 10,            // Col J: ผู้รับงาน (เช่น ลูกหยี, บอย, วิน)
  COL_ASSIGN_DATE: 11,         // Col K: วันที่จ่ายงาน
  COL_STATUS: 12,              // Col L: Status (เสร็จสิ้น, กำลังทำ ฯลฯ)
  COL_RECEIVER: 14,            // Col N: ชื่อคนรับ
  EMPTY_ROW_STREAK_LIMIT: 25,  // หยุดกวาดทันทีเมื่อเจอแถวว่างติดต่อกันครบ 25 แถว
};

// In-Memory Cache สำหรับเก็บรายการโฟลเดอร์ย่อยระหว่างรัน เพื่อลดการเรียก DriveApp.getFolders() ซ้ำซ้อน
const FOLDER_CHILDREN_CACHE = {};
const CATEGORY_INFO_CACHE = {};
const DATE_FORMAT_CACHE = {};
const B64_KEY_CACHE = {};
const SHEET_COL_MAP_CACHE = {};
let CACHED_OAUTH_TOKEN = null;
let CACHED_SPREADSHEET_ID = null;
let CACHED_ACTIVE_SS = null;
let CACHED_PERM_PROD_META = null;

/**
 * คืนค่าตำแหน่งคอลัมน์เริ่มต้น (1-based) ตามโครงสร้างเดิม
 */
function getDefaultColumnMap() {
  return {
    category: CONFIG.COL_CATEGORY_NAME, // 3 (C)
    brief: CONFIG.COL_BRIEF_LINK,       // 4 (D)
    no: CONFIG.COL_NO,                  // 5 (E)
    upload: CONFIG.COL_UPLOAD_LINK,     // 6 (F)
    products: null,                     // คอลัมน์ Products (มีเฉพาะฟอร์มใหม่ตั้งแต่ 11 ธค)
    team: CONFIG.COL_TEAM,              // 9 (I)
    assignee: CONFIG.COL_ASSIGNEE,      // 10 (J)
    assignDate: CONFIG.COL_ASSIGN_DATE, // 11 (K)
    status: CONFIG.COL_STATUS,          // 12 (L)
    receiver: CONFIG.COL_RECEIVER,      // 14 (N)
  };
}

/**
 * แปลงเลขคอลัมน์ (1-based) เป็นตัวอักษรคอลัมน์แบบ A1 เช่น 1->A, 6->F, 12->L, 13->M
 */
function colNumberToLetter(colNum) {
  let n = Math.max(1, parseInt(colNum, 10) || 1);
  let letter = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

/**
 * ตรวจจับตำแหน่งคอลัมน์จริงจากแถวหัวตาราง (เช่น แถว 2 และแถว 3) แบบ Dynamic ต่อแผ่นงาน
 * รองรับทั้งฟอร์มเก่า (1-10 ธค) และฟอร์มใหม่ที่มีคอลัมน์ Products แทรก (11 ธค เป็นต้นไป)
 */
function detectSheetColumnMapFromRows(headerRows, colOffset) {
  const offset = colOffset || 1;
  const map = getDefaultColumnMap();
  if (!Array.isArray(headerRows) || headerRows.length === 0) {
    return map;
  }

  const found = {};
  for (let r = 0; r < headerRows.length; r++) {
    const row = headerRows[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < row.length; c++) {
      const raw = (row[c] || "").toString().trim();
      if (!raw) continue;
      const norm = raw.replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, "").toLowerCase();
      const colNum = offset + c;

      if (
        !found.brief &&
        norm.length <= 30 &&
        (norm.includes("ใบบรีฟ") ||
          norm === "บรีฟ" ||
          norm === "brief" ||
          norm.includes("บรีฟงาน") ||
          norm.includes("linkบรีฟ") ||
          norm.includes("ลิงก์บรีฟ"))
      ) {
        map.brief = colNum;
        found.brief = true;
      } else if (!found.no && (norm === "no." || norm === "no" || norm === "ลำดับ")) {
        map.no = colNum;
        found.no = true;
      } else if (!found.upload && (norm.includes("อัปไฟล์") || norm.includes("อัพไฟล์") || norm.includes("linkอัป"))) {
        map.upload = colNum;
        found.upload = true;
      } else if (
        !found.products &&
        (norm === "products" || norm === "product" || norm.startsWith("product") || norm.includes("โปรดัก"))
      ) {
        map.products = colNum;
        found.products = true;
      } else if (!found.team && (norm === "ทีม" || norm === "team")) {
        map.team = colNum;
        found.team = true;
      } else if (!found.assignee && (norm.includes("ผู้รับงาน") || norm === "กราฟิก" || norm === "ผู้รับผิดชอบ" || norm === "assignee")) {
        map.assignee = colNum;
        found.assignee = true;
      } else if (!found.assignDate && (norm.includes("วันที่จ่ายงาน") || norm.includes("วันจ่ายงาน") || norm === "วันที่จ่าย")) {
        map.assignDate = colNum;
        found.assignDate = true;
      } else if (!found.status && (norm.startsWith("status") || norm.includes("สถานะ"))) {
        map.status = colNum;
        found.status = true;
      } else if (!found.receiver && (norm.includes("ชื่อคนรับ") || norm === "คนรับ")) {
        map.receiver = colNum;
        found.receiver = true;
      }
    }
  }

  return map;
}

/**
 * อ่านหัวตารางแถว 2-3 สดจากแผ่นงานเพื่อหาตำแหน่งคอลัมน์จริง (แคชเฉพาะในหน่วยความจำรอบรันปัจจุบัน)
 */
function getSheetColumnMap(sheet) {
  if (!sheet) return getDefaultColumnMap();
  const sName = sheet.getName();
  if (SHEET_COL_MAP_CACHE[sName]) {
    return SHEET_COL_MAP_CACHE[sName];
  }
  try {
    const maxCols = Math.min(Math.max(sheet.getLastColumn(), 1), 20);
    const headerRows = sheet.getRange(2, 1, 2, maxCols).getValues();
    const colMap = detectSheetColumnMapFromRows(headerRows, 1);
    SHEET_COL_MAP_CACHE[sName] = colMap;
    return colMap;
  } catch (e) {
    Logger.log("getSheetColumnMap fallback for " + sName + ": " + e.message);
    return getDefaultColumnMap();
  }
}

/**
 * ดึง OAuth Token โดยจำค่าไว้ในตัวแปรตลอดรอบรัน (ไม่ต้องเรียก ScriptApp ซ้ำ)
 */
function getFastOAuthToken() {
  if (!CACHED_OAUTH_TOKEN) {
    CACHED_OAUTH_TOKEN = ScriptApp.getOAuthToken();
  }
  return CACHED_OAUTH_TOKEN;
}

/**
 * ดึง Active Spreadsheet Object โดยจำค่าไว้ในตัวแปรตลอดรอบรัน
 */
function getFastActiveSpreadsheet() {
  if (!CACHED_ACTIVE_SS) {
    CACHED_ACTIVE_SS = SpreadsheetApp.getActiveSpreadsheet();
  }
  return CACHED_ACTIVE_SS;
}

/**
 * ดึง Spreadsheet ID แบบเร็วพิเศษจาก Memory -> CacheService -> PropertiesService (ถาวร ไม่หมดอายุทุก 6 ชม.)
 * เพื่อไม่ต้องปลุก SpreadsheetApp.getActiveSpreadsheet() เลย
 */
function getFastSpreadsheetId() {
  if (CACHED_SPREADSHEET_ID) return CACHED_SPREADSHEET_ID;
  const cache = CacheService.getScriptCache();
  const cachedId = cache.get("STATIC_SS_ID_V1");
  if (cachedId) {
    CACHED_SPREADSHEET_ID = cachedId;
    return cachedId;
  }
  try {
    const permId = PropertiesService.getScriptProperties().getProperty("STATIC_SS_ID_PERM_V1");
    if (permId) {
      CACHED_SPREADSHEET_ID = permId;
      try {
        cache.put("STATIC_SS_ID_V1", permId, 21600);
      } catch (e) {}
      return permId;
    }
  } catch (e) {}

  const ss = getFastActiveSpreadsheet();
  CACHED_SPREADSHEET_ID = ss.getId();
  try {
    PropertiesService.getScriptProperties().setProperty("STATIC_SS_ID_PERM_V1", CACHED_SPREADSHEET_ID);
  } catch (e) {}
  try {
    cache.put("STATIC_SS_ID_V1", CACHED_SPREADSHEET_ID, 21600);
  } catch (e) {}
  return CACHED_SPREADSHEET_ID;
}

/**
 * แปลงข้อความเป็นรหัส MD5 WebSafe สำหรับทำ Cache Key (ไม่ซ้ำกันแม้ชื่อภาษาไทยยาว)
 */
function getSafeB64Key(str, maxLen) {
  const limit = Math.min(maxLen || 22, 22);
  const raw = (str || "").toString();
  const cacheKey = `${limit}_${raw}`;
  if (B64_KEY_CACHE[cacheKey] !== undefined) {
    return B64_KEY_CACHE[cacheKey];
  }
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, raw, Utilities.Charset.UTF_8);
  const encoded = Utilities.base64EncodeWebSafe(digest).replace(/=+$/, "").slice(0, limit);
  B64_KEY_CACHE[cacheKey] = encoded;
  return encoded;
}

/**
 * ดึงรายการโฟลเดอร์ย่อยพร้อมจำค่าไว้ใน In-Memory Cache (เรียก DriveApp เพียง 1 ครั้งต่อโฟลเดอร์หลัก)
 */
function getCachedSubFoldersList(parentFolder) {
  if (!parentFolder) return [];
  const parentId = parentFolder.getId();
  let folderList = FOLDER_CHILDREN_CACHE[parentId];
  if (!folderList) {
    folderList = [];
    const subFolders = parentFolder.getFolders();
    while (subFolders.hasNext()) {
      const f = subFolders.next();
      const fName = f.getName();
      const cleanName = normalizeStringFuzzy(fName);
      folderList.push({
        id: f.getId(),
        folder: f,
        name: fName,
        clean: cleanName,
        noDiacritics: stripThaiDiacritics(cleanName),
      });
    }
    FOLDER_CHILDREN_CACHE[parentId] = folderList;
  }
  return folderList;
}

/**
 * ระบบ Auto-Heal (In-Memory): ตรวจสอบและย้ายโฟลเดอร์วันที่ที่อาจเคยถูกสร้างสลับที่ระหว่าง TH และ INTER
 * Optimized: ตรวจสอบจาก Memory Cache ทันทีใน 0ms โดยไม่ต้องยิง DriveApp.getFoldersByName() ซ้ำในลูป
 */
function autoHealMisplacedDateFolders(thFolder, interFolder, dateInfo) {
  if (!thFolder || !interFolder) return;
  try {
    const thList = getCachedSubFoldersList(thFolder);
    const interList = getCachedSubFoldersList(interFolder);
    const targetInterClean = dateInfo ? normalizeStringFuzzy(dateInfo.interFolderName) : null;
    const targetThClean = dateInfo ? normalizeStringFuzzy(dateInfo.thFolderName) : null;

    const interDatePattern = /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+\d{1,2},?\s*\d{4}/i;
    const thDatePattern = /^\d{1,2}\s+(ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?)\s+\d{2,4}/i;

    for (let i = thList.length - 1; i >= 0; i--) {
      const isInter = (targetInterClean && (thList[i].clean === targetInterClean || thList[i].name === dateInfo.interFolderName)) || interDatePattern.test(thList[i].name);
      if (isInter) {
        const wf = thList[i].folder;
        Logger.log(`[Auto-Heal] ย้ายโฟลเดอร์ ${wf.getName()} จาก TH (${thFolder.getName()}) ไปยัง INTER (${interFolder.getName()})`);
        try {
          wf.moveTo(interFolder);
        } catch (eM1) {
          interFolder.addFolder(wf);
          thFolder.removeFolder(wf);
        }
        const movedItem = thList.splice(i, 1)[0];
        interList.push(movedItem);
      }
    }

    for (let i = interList.length - 1; i >= 0; i--) {
      const isTh = (targetThClean && (interList[i].clean === targetThClean || interList[i].name === dateInfo.thFolderName)) || thDatePattern.test(interList[i].name);
      if (isTh) {
        const wf = interList[i].folder;
        Logger.log(`[Auto-Heal] ย้ายโฟลเดอร์ ${wf.getName()} จาก INTER (${interFolder.getName()}) ไปยัง TH (${thFolder.getName()})`);
        try {
          wf.moveTo(thFolder);
        } catch (eM2) {
          thFolder.addFolder(wf);
          interFolder.removeFolder(wf);
        }
        const movedItem = interList.splice(i, 1)[0];
        thList.push(movedItem);
      }
    }
  } catch (eHeal) {
    Logger.log("[Auto-Heal] Error moving misplaced date folders: " + eHeal.message);
  }
}

/**
 * ฟังก์ชันช่วยตรวจสอบและให้สิทธิ์การเข้าถึง (Authorization)
 */
function authorizePermissions() {
  const token = ScriptApp.getOAuthToken();
  Logger.log("OAuth Token: " + (token ? "พร้อมใช้งาน" : "ไม่พบ"));
  try {
    const res = UrlFetchApp.fetch("https://www.google.com", { muteHttpExceptions: true });
    Logger.log("UrlFetchApp สิทธิ์ถูกต้องสมบูรณ์ (Response: " + res.getResponseCode() + ")");
  } catch (e) {
    Logger.log("UrlFetchApp authorization error: " + e.message);
  }
}

const CATEGORY_MAP_TH = {
  "สล็อต": "สล็อต SLOT",
  "เกมสล็อต": "สล็อต SLOT",
  "คาสิโน": "คาสิโน CASINO",
  "บอล": "บอล FOOTBALL",
  "มวย": "มวย BOXING",
  "ไก่ชน": "ไก่ชน COCK FIGHTING",
  "วัวชน": "วัวชน COW FIGHTING",
  "กีฬาอื่นๆ": "กีฬาอื่นๆ Other Sports",
  "หวย APB": "หวย APB",
  "UFA NEWS": "UFA NEWS",
  "แคมเปญ": "แคมเปญ",
  "กิจกรรมกลาง": "กิจกรรมกลาง",
};

const CATEGORY_MAP_INTER = {
  "สล็อต": "SLOT",
  "เกมสล็อต": "SLOT",
  "คาสิโน": "CASINO",
  "บอล": "FOOTBALL",
  "มวย": "BOXING",
  "ไก่ชน": "COCK FIGHTING",
  "วัวชน": "COW FIGHTING",
  "กีฬาอื่นๆ": "OTHER SPORTS",
  "หวย APB": "APB",
  "UFA NEWS": "UFA NEWS",
  "แคมเปญ": "CAMPAIGN",
  "กิจกรรมกลาง": "MAIN ACTIVITY",
};

function extractFolderId(urlOrId) {
  if (!urlOrId || typeof urlOrId !== "string") return null;
  const str = urlOrId.trim();
  const folderMatch = str.match(/\/folders\/([-\w]{25,})/i);
  if (folderMatch && folderMatch[1]) {
    return folderMatch[1];
  }
  const idParamMatch = str.match(/[?&]id=([-\w]{25,})/i);
  if (idParamMatch && idParamMatch[1]) {
    return idParamMatch[1];
  }
  const generalMatch = str.match(/^[-\w]{25,}$/);
  if (generalMatch) {
    return generalMatch[0];
  }
  const embeddedMatch = str.match(/[-\w]{25,}/);
  return embeddedMatch ? embeddedMatch[0] : null;
}

/**
 * แปลงชื่อแผ่นงาน (เช่น "7 พย", "15 ธค", "5 มค") เป็นชื่อโฟลเดอร์ TH, INTER, และรหัสวันที่ (รองรับครบ 12 เดือน)
 */
function parseDateFormats(sheetName) {
  const cleanKey = (sheetName || "").toString().trim();
  if (DATE_FORMAT_CACHE[cleanKey]) {
    return DATE_FORMAT_CACHE[cleanKey];
  }

  // 1. ดักจับวัน เดือน และปี (รองรับทั้ง 2 หลักและ 4 หลัก เช่น "5 มค 70", "5 ม.ค. 2570", "5/1/2027")
  const match = cleanKey.match(/^(\d+)\s*([^\d\s]+)?(?:\s*(\d{2,4}))?/);
  const day = match ? parseInt(match[1], 10) : 7;
  const padDay = day < 10 ? "0" + day : "" + day;
  const monthStr = match && match[2] ? match[2].trim() : "พย";
  const explicitYearStr = match && match[3] ? match[3].trim() : "";

  const MONTH_LIST = [
    { keys: ["มค", "ม.ค.", "มกรา", "มกราคม"], th: "ม.ค.", inter: "JAN", num: "01", val: 1 },
    { keys: ["กพ", "ก.พ.", "กุมภา", "กุมภาพันธ์"], th: "ก.พ.", inter: "FEB", num: "02", val: 2 },
    { keys: ["มีค", "มี.ค."], th: "มี.ค.", inter: "MAR", num: "03", val: 3 },
    { keys: ["เมย", "เม.ย.", "เมษา", "เมษายน"], th: "เม.ย.", inter: "APR", num: "04", val: 4 },
    { keys: ["พค", "พ.ค.", "พฤษภา", "พฤษภาคม"], th: "พ.ค.", inter: "MAY", num: "05", val: 5 },
    { keys: ["มิย", "มิ.ย.", "มิถุนา", "มิถุนายน"], th: "มิ.ย.", inter: "JUN", num: "06", val: 6 },
    { keys: ["กค", "ก.ค.", "กรกฎา", "กรกฎาคม"], th: "ก.ค.", inter: "JUL", num: "07", val: 7 },
    { keys: ["สค", "ส.ค.", "สิงหา", "สิงหาคม"], th: "ส.ค.", inter: "AUG", num: "08", val: 8 },
    { keys: ["กย", "ก.ย.", "กันยา", "กันยายน"], th: "ก.ย.", inter: "SEP", num: "09", val: 9 },
    { keys: ["ตค", "ต.ค.", "ตุลา", "ตุลาคม"], th: "ต.ค.", inter: "OCT", num: "10", val: 10 },
    { keys: ["พย", "พ.ย.", "พฤศจิกา", "พฤศจิกายน"], th: "พ.ย.", inter: "NOV", num: "11", val: 11 },
    { keys: ["ธค", "ธ.ค.", "ธันวา", "ธันวาคม"], th: "ธ.ค.", inter: "DEC", num: "12", val: 12 }
  ];

  let thMonth = "พ.ย.";
  let interMonth = "NOV";
  let numMonth = "11";
  let targetMonthVal = 11;

  for (let i = 0; i < MONTH_LIST.length; i++) {
    const m = MONTH_LIST[i];
    if (m.keys.some(k => monthStr.includes(k))) {
      thMonth = m.th;
      interMonth = m.inter;
      numMonth = m.num;
      targetMonthVal = m.val;
      break;
    }
  }

  // คำนวณปีอัจฉริยะ (Smart Cross-Year Detection)
  let calculatedEngYear = 2026;
  try {
    calculatedEngYear = new Date().getFullYear();
  } catch (e) {}

  if (explicitYearStr) {
    let y = parseInt(explicitYearStr, 10);
    if (y > 2500) {
      calculatedEngYear = y - 543;
    } else if (y > 2000) {
      calculatedEngYear = y;
    } else if (y >= 50) {
      // ปี พ.ศ. 2 หลัก เช่น 69, 70, 71
      calculatedEngYear = 2500 + y - 543;
    } else {
      // ปี ค.ศ. 2 หลัก เช่น 26, 27
      calculatedEngYear = 2000 + y;
    }
  } else {
    // ไม่มีระบุปีในชื่อชีท: ตรวจจับการทำงานล่วงหน้าข้ามปีอัตโนมัติ
    try {
      const now = new Date();
      const currentMonth = now.getMonth() + 1; // 1-12
      // หากเดือนปัจจุบันอยู่ช่วงปลายปี (ต.ค.-ธ.ค. เดือน 10-12) แต่งานที่กำลังทำเป็นต้นปี (ม.ค.-มี.ค. เดือน 1-3)
      if (currentMonth >= 10 && targetMonthVal <= 3) {
        calculatedEngYear = now.getFullYear() + 1; // ปัดเป็นปีถัดไป เช่น 2026 -> 2027 (พ.ศ. 2570 / 70)
      } else if (currentMonth <= 3 && targetMonthVal >= 10) {
        calculatedEngYear = now.getFullYear() - 1; // ตรวจงานย้อนหลังข้ามปีก่อนหน้า
      } else {
        calculatedEngYear = now.getFullYear();
      }
    } catch (e) {}
  }

  const engYear = calculatedEngYear.toString();
  const thYear = (calculatedEngYear + 543).toString().slice(-2);

  const parsedResult = {
    dayNumber: day,
    padDay: padDay,
    padMonth: numMonth,
    thMonth: thMonth,
    interMonth: interMonth,
    thYear: thYear,
    engYear: engYear,
    thFolderName: `${padDay} ${thMonth} ${thYear}`,
    interFolderName: `${interMonth} ${padDay},${engYear}`,
    interDateSuffix: `${padDay}.${numMonth}`,
  };
  DATE_FORMAT_CACHE[cleanKey] = parsedResult;
  return parsedResult;
}

function stripThaiDiacritics(str) {
  if (!str || typeof str !== "string") return "";
  return str.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, "");
}

function normalizeStringFuzzy(str) {
  if (!str || typeof str !== "string") return "";
  return str.toLowerCase().replace(/\s+/g, " ").trim();
}

function escapeRegExp(str) {
  return (str || "").toString().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function updateCachedFolderName(parentFolder, folderId, newName) {
  if (!parentFolder || !folderId || !newName) return;
  const parentId = parentFolder.getId();
  const list = FOLDER_CHILDREN_CACHE[parentId];
  if (!list) return;
  const clean = normalizeStringFuzzy(newName);
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === folderId) {
      list[i].name = newName;
      list[i].clean = clean;
      list[i].noDiacritics = stripThaiDiacritics(clean);
      break;
    }
  }
}

function isFolderInsideAncestor(folder, targetParentId, maxDepth) {
  if (!folder || !targetParentId) return false;
  const limit = maxDepth || 1;
  try {
    let currentLevel = [folder];
    for (let depth = 0; depth < limit; depth++) {
      const nextLevel = [];
      for (let i = 0; i < currentLevel.length; i++) {
        const parents = currentLevel[i].getParents();
        while (parents.hasNext()) {
          const p = parents.next();
          if (p.getId() === targetParentId) {
            return true;
          }
          if (depth + 1 < limit) {
            nextLevel.push(p);
          }
        }
      }
      if (nextLevel.length === 0) break;
      currentLevel = nextLevel;
    }
  } catch (e) {}
  return false;
}

function extractInterNoteInfo(cellNote) {
  if (!cellNote || typeof cellNote !== "string") {
    return { interUrl: "", sheetName: "" };
  }
  const noteMatch = cellNote.match(/INTER:\s*(https:\/\/[^\s]+)/i);
  const sheetMatch = cellNote.match(/SHEET:\s*([^\r\n]+)/i);
  return {
    interUrl: noteMatch && noteMatch[1] ? noteMatch[1].trim() : "",
    sheetName: sheetMatch && sheetMatch[1] ? sheetMatch[1].trim() : "",
  };
}

function buildInterCellNote(interUrl, sheetName) {
  if (!interUrl) return "";
  const cleanSheet = (sheetName || "").toString().trim();
  return cleanSheet ? `INTER: ${interUrl}\nSHEET: ${cleanSheet}` : `INTER: ${interUrl}`;
}

function getCategoryInfoSmart(rawCategory) {
  const cat = (rawCategory || "").toString().trim();
  if (CATEGORY_INFO_CACHE[cat]) {
    return CATEGORY_INFO_CACHE[cat];
  }

  const catLower = cat.toLowerCase();
  const catClean = stripThaiDiacritics(catLower).replace(/\s+/g, "");
  let result = null;

  if (catClean.includes("สลอต") || catLower.includes("slot")) {
    result = {
      thTarget: "สล็อต SLOT",
      interTarget: "SLOT",
      keywords: ["สล็อต", "slot", "สลอต", "เกมสล็อต"]
    };
  } else if (catClean.includes("คาสโน") || catLower.includes("casino") || catClean.includes("บาคารา")) {
    result = {
      thTarget: "คาสิโน CASINO",
      interTarget: "CASINO",
      keywords: ["คาสิโน", "casino", "คาสโน", "บาคาร่า"]
    };
  } else if (catClean.includes("บอล") || catLower.includes("football") || catLower.includes("soccer")) {
    result = {
      thTarget: "บอล FOOTBALL",
      interTarget: "FOOTBALL",
      keywords: ["บอล", "football", "ฟุตบอล", "soccer"]
    };
  } else if (catClean.includes("มวย") || catLower.includes("boxing")) {
    result = {
      thTarget: "มวย BOXING",
      interTarget: "BOXING",
      keywords: ["มวย", "boxing", "มวยไทย"]
    };
  } else if (catClean.includes("ไกชน") || catClean.includes("ไก") || catLower.includes("cock")) {
    result = {
      thTarget: "ไก่ชน COCK FIGHTING",
      interTarget: "COCK FIGHTING",
      keywords: ["ไก่ชน", "ไก่", "cock"]
    };
  } else if (catClean.includes("ววชน") || catClean.includes("วว") || catLower.includes("cow")) {
    result = {
      thTarget: "วัวชน COW FIGHTING",
      interTarget: "COW FIGHTING",
      keywords: ["วัวชน", "วัว", "cow"]
    };
  } else if (catClean.includes("หวย") || catLower.includes("apb") || catLower.includes("lotto")) {
    result = {
      thTarget: "หวย APB",
      interTarget: "APB",
      keywords: ["หวย APB", "หวย", "apb", "lotto"]
    };
  } else if (catLower.includes("ufa") || catLower.includes("news")) {
    result = {
      thTarget: "UFA NEWS",
      interTarget: "UFA NEWS",
      keywords: ["ufa news", "ufa", "news"]
    };
  } else if (catClean.includes("แคมเปญ") || catLower.includes("campaign")) {
    result = {
      thTarget: "แคมเปญ",
      interTarget: "CAMPAIGN",
      keywords: ["แคมเปญ", "campaign"]
    };
  } else if (catClean.includes("กจกรรม") || catLower.includes("activity")) {
    result = {
      thTarget: "กิจกรรมกลาง",
      interTarget: "MAIN ACTIVITY",
      keywords: ["กิจกรรมกลาง", "กิจกรรม", "activity"]
    };
  } else if (catClean.includes("กฬา") || catLower.includes("sport")) {
    result = {
      thTarget: "กีฬาอื่นๆ Other Sports",
      interTarget: "OTHER SPORTS",
      keywords: ["กีฬาอื่นๆ", "กีฬา", "sport"]
    };
  } else {
    result = {
      thTarget: CATEGORY_MAP_TH[cat] || cat || "ทั่วไป",
      interTarget: CATEGORY_MAP_INTER[cat] || cat || "GENERAL",
      keywords: [cat]
    };
  }

  CATEGORY_INFO_CACHE[cat] = result;
  return result;
}

/**
 * ดึงหรือสร้างโฟลเดอร์แบบ Fuzzy & Smart พร้อมระบบ In-Memory Cache ลดการเรียก DriveApp ซ้ำซ้อน
 */
function getOrCreateFolderSmart(parentFolder, targetName, aliases, matchOptions) {
  if (!parentFolder) return null;
  const targetClean = normalizeStringFuzzy(targetName);
  const targetNoDiacritics = stripThaiDiacritics(targetClean);
  const cleanAliases = (aliases || []).map(a => normalizeStringFuzzy(a)).filter(Boolean);

  const folderList = getCachedSubFoldersList(parentFolder);

  // Tier 1: ตรงเป๊ะ
  for (let i = 0; i < folderList.length; i++) {
    const item = folderList[i];
    if (item.clean === targetClean) {
      return item.folder;
    }
  }

  // Tier 2: ตรงกับ Aliases ใดๆ
  for (let i = 0; i < folderList.length; i++) {
    const item = folderList[i];
    if (cleanAliases.includes(item.clean)) {
      return item.folder;
    }
  }

  // Tier 3: ลบวรรณยุกต์ไทยออกแล้วตรงกัน
  for (let i = 0; i < folderList.length; i++) {
    const item = folderList[i];
    if (item.noDiacritics === targetNoDiacritics) {
      return item.folder;
    }
    for (let a = 0; a < cleanAliases.length; a++) {
      if (item.noDiacritics === stripThaiDiacritics(cleanAliases[a])) {
        return item.folder;
      }
    }
  }

  // Tier 4: ตรวจจับกรณีคนตั้งแค่เลข 1, 2, 3 ตามลำดับงาน (Task Number Match)
  if (matchOptions && matchOptions.taskNo !== undefined && matchOptions.taskNo !== null && matchOptions.taskNo !== "") {
    const noStr = matchOptions.taskNo.toString().trim();
    const noRegex = new RegExp(`^0*${escapeRegExp(noStr)}([\\s_\\(\\.\\-]|$)`, "i");
    for (let i = 0; i < folderList.length; i++) {
      const item = folderList[i];
      if (item.clean === noStr || noRegex.test(item.clean)) {
        return item.folder;
      }
    }
  }

  // Tier 5: ตรวจจับหมวดหมู่ที่มีคำหลักปรากฏ (Category Keyword Fuzzy Match)
  if (matchOptions && matchOptions.isCategory && matchOptions.keywords && matchOptions.keywords.length > 0) {
    for (let i = 0; i < folderList.length; i++) {
      const item = folderList[i];
      for (let k = 0; k < matchOptions.keywords.length; k++) {
        const kw = normalizeStringFuzzy(matchOptions.keywords[k]);
        if (kw && item.clean.includes(kw)) {
          return item.folder;
        }
      }
    }
  }

  // Tier 6: ตรวจจับโฟลเดอร์วันที่อย่างแม่นยำ (ป้องกันเลขวัน 2, 6, 9, 20 ไปชนกับเลขปี 69 หรือ 2026 เด็ดขาด 100%)
  if (matchOptions && matchOptions.isDate && matchOptions.dayNumber) {
    const dNum = parseInt(matchOptions.dayNumber, 10);
    const exactDayBoundaryRegex = new RegExp(`(?:^|[^\\d])0*${dNum}(?:[^\\d]|$)`);
    for (let i = 0; i < folderList.length; i++) {
      const item = folderList[i];
      const strWithoutYear = item.clean
        .replace(/\b20\d{2}\b/g, " ")
        .replace(/\b25\d{2}\b/g, " ")
        .replace(/(ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?)\s*\d{2}\b/g, "$1 ");

      if (exactDayBoundaryRegex.test(strWithoutYear) && matchOptions.monthKeywords) {
        if (matchOptions.monthKeywords.some(mk => item.clean.includes(normalizeStringFuzzy(mk)))) {
          return item.folder;
        }
      }
    }
  }

  // Tier 7: สร้างโฟลเดอร์ใหม่และบันทึกเข้า Memory Cache ทันที
  const newFolderName = targetName.trim();
  const newFolder = parentFolder.createFolder(newFolderName);
  const cleanNew = normalizeStringFuzzy(newFolderName);
  folderList.push({
    id: newFolder.getId(),
    folder: newFolder,
    name: newFolderName,
    clean: cleanNew,
    noDiacritics: stripThaiDiacritics(cleanNew),
  });
  return newFolder;
}

function getOrCreateFolderFlexible(parentFolder, targetName, aliases) {
  return getOrCreateFolderSmart(parentFolder, targetName, aliases, {});
}

function extractCellLinkAndTitle(val, richText, formula) {
  let link = "";
  let title = (val || "").toString().trim();

  if (formula && typeof formula === "string" && formula.toUpperCase().indexOf("HYPERLINK") !== -1) {
    const match = formula.match(/HYPERLINK\(\s*["']([^"']+)["']/i);
    if (match && match[1]) {
      link = match[1].trim();
    }
  }

  if (!link && richText) {
    const directUrl = richText.getLinkUrl();
    if (directUrl) {
      link = directUrl.trim();
    } else {
      const runs = richText.getRuns();
      if (runs && runs.length > 0) {
        for (let i = 0; i < runs.length; i++) {
          const runUrl = runs[i].getLinkUrl();
          if (runUrl) {
            link = runUrl.trim();
            break;
          }
        }
      }
    }
  }

  if (!link && title) {
    if (title.startsWith("http://") || title.startsWith("https://")) {
      link = title;
    } else if (title.startsWith("drive.google.com") || title.startsWith("docs.google.com")) {
      link = "https://" + title;
    }
  }

  return { link: link, title: title };
}

function isGenericBriefPlaceholder(str) {
  const clean = (str || "").toString().trim().toLowerCase();
  return !clean || clean === "-" || clean === "–" || clean === "—" || clean === "ใบบรีฟ" || clean === "บรีฟ" || clean === "brief";
}

function getDriveFileViewUrl(fileObj) {
  if (!fileObj) return "";
  if (fileObj.webViewLink && typeof fileObj.webViewLink === "string") {
    return fileObj.webViewLink.trim();
  }
  const id = fileObj.id || "";
  if (!id) return "";
  if (fileObj.mimeType === "application/vnd.google-apps.presentation") {
    return `https://docs.google.com/presentation/d/${id}/edit`;
  }
  if (fileObj.mimeType === "application/vnd.google-apps.document") {
    return `https://docs.google.com/document/d/${id}/edit`;
  }
  if (fileObj.mimeType === "application/vnd.google-apps.spreadsheets") {
    return `https://docs.google.com/spreadsheets/d/${id}/edit`;
  }
  return `https://drive.google.com/file/d/${id}/view`;
}

function findDriveFileOrFolderUrl(title) {
  if (!title || typeof title !== "string") return "";
  const cleanTitle = title.trim();
  if (!cleanTitle || cleanTitle.length < 2 || isGenericBriefPlaceholder(cleanTitle)) return "";

  const singleSpaced = cleanTitle.replace(/\s+/g, " ");
  const titleWithoutExt = singleSpaced.replace(/\.(pptx?|pdf|docx?|xlsx?)$/i, "").trim();
  if (!titleWithoutExt || isGenericBriefPlaceholder(titleWithoutExt)) return "";

  const namesToCheck = [cleanTitle, singleSpaced, titleWithoutExt];
  if (singleSpaced.includes("-")) {
    const withSpacedDash = singleSpaced.replace(/\s*-\s*/g, " - ");
    const withNoSpacedDash = singleSpaced.replace(/\s*-\s*/g, "-");
    namesToCheck.push(withSpacedDash);
    namesToCheck.push(withNoSpacedDash);
    namesToCheck.push(withSpacedDash.replace(/\.(pptx?|pdf|docx?|xlsx?)$/i, "").trim());
    namesToCheck.push(withNoSpacedDash.replace(/\.(pptx?|pdf|docx?|xlsx?)$/i, "").trim());
  }

  const extList = [".pptx", ".ppt"];
  const baseCount = namesToCheck.length;
  for (let i = 0; i < baseCount; i++) {
    if (/\.(pptx?|pdf|docx?|xlsx?)$/i.test(namesToCheck[i])) continue;
    for (let j = 0; j < extList.length; j++) {
      namesToCheck.push(namesToCheck[i] + extList[j]);
    }
  }

  const uniqueNames = [];
  const checkedSet = {};
  for (let n = 0; n < namesToCheck.length; n++) {
    const name = namesToCheck[n].trim();
    if (name && !checkedSet[name]) {
      checkedSet[name] = true;
      uniqueNames.push(name);
    }
  }

  const normalizeNameTokens = function(s) {
    return (s || "")
      .toLowerCase()
      .replace(/\.(pptx?|pdf|docx?|xlsx?)$/i, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  };
  const targetTokens = normalizeNameTokens(titleWithoutExt);

  // 1. ค้นหาผ่าน Google Drive REST API (รองรับ Shared Drives + Slides + .pptx/.ppt + Docs + Sheets + PDF)
  try {
    const token = getFastOAuthToken();
    if (token && titleWithoutExt) {
      const escaped = titleWithoutExt.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const mimeFilter =
        "(mimeType = 'application/vnd.google-apps.presentation' or " +
        "mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation' or " +
        "mimeType = 'application/vnd.ms-powerpoint' or " +
        "mimeType = 'application/vnd.google-apps.document' or " +
        "mimeType = 'application/vnd.google-apps.spreadsheets' or " +
        "mimeType = 'application/pdf')";
      const q = `name contains '${escaped}' and ${mimeFilter} and trashed = false`;
      const url = `https://www.googleapis.com/drive/v3/files?corpora=allDrives&includeItemsFromAllDrives=true&supportsAllDrives=true&pageSize=15&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,webViewLink)&q=${encodeURIComponent(q)}`;
      const res = UrlFetchApp.fetch(url, {
        method: "get",
        headers: { "Authorization": "Bearer " + token },
        muteHttpExceptions: true
      });
      if (res.getResponseCode() === 200) {
        const data = JSON.parse(res.getContentText());
        if (data && data.files && data.files.length > 0) {
          const cleanTarget = titleWithoutExt.toLowerCase().replace(/\s+/g, " ").trim();
          let exactMatch = null;
          let strongTokenMatch = null;

          for (let f = 0; f < data.files.length; f++) {
            const fileObj = data.files[f];
            const fname = (fileObj.name || "").toLowerCase().replace(/\s+/g, " ").trim();
            const fnameNoExt = fname.replace(/\.(pptx?|pdf|docx?|xlsx?)$/i, "").trim();
            if (fname === cleanTarget || fnameNoExt === cleanTarget) {
              exactMatch = fileObj;
              break;
            }
            if (!strongTokenMatch && targetTokens.length > 0) {
              const fTokens = normalizeNameTokens(fnameNoExt);
              const allPresent = targetTokens.every(tok => fTokens.includes(tok));
              if (allPresent) {
                strongTokenMatch = fileObj;
              }
            }
          }

          const chosen = exactMatch || strongTokenMatch;
          if (chosen) {
            return getDriveFileViewUrl(chosen);
          }
        }
      }
    }
  } catch (eApi) {}

  try {
    const titleQueries = uniqueNames.map(n => `title = '${n.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(" or ");
    const batchQuery = `(${titleQueries}) and trashed = false`;
    const files = DriveApp.searchFiles(batchQuery);
    while (files.hasNext()) {
      const f = files.next();
      if (!f.isTrashed()) {
        return f.getUrl();
      }
    }
  } catch (e) {
    for (let n = 0; n < Math.min(uniqueNames.length, 3); n++) {
      try {
        const files = DriveApp.getFilesByName(uniqueNames[n]);
        while (files.hasNext()) {
          const f = files.next();
          if (!f.isTrashed()) {
            return f.getUrl();
          }
        }
      } catch (err) {}
    }
  }

  try {
    const words = targetTokens.filter(w => w.length >= 2 || /^\d+$/.test(w));
    const numericWords = words.filter(w => /^\d+$/.test(w));
    if (words.length >= 2) {
      const qTokens = words.slice(0, 4).map(w => `title contains '${w.replace(/['"\\]/g, "")}'`).join(" and ");
      const q = `${qTokens} and trashed = false`;
      const slides = DriveApp.searchFiles(q);
      while (slides.hasNext()) {
        const f = slides.next();
        if (!f.isTrashed()) {
          const fTokens = normalizeNameTokens(f.getName());
          if (numericWords.length === 0 || numericWords.every(nw => fTokens.includes(nw))) {
            return f.getUrl();
          }
        }
      }
    }
  } catch (e) {
    Logger.log("Keyword search error: " + e.message);
  }

  return "";
}

function resolveBriefSlideUrl(title, force) {
  if (!title || typeof title !== "string") return "";
  const cleanTitle = title.trim();
  if (!cleanTitle || isGenericBriefPlaceholder(cleanTitle)) return "";

  // ถ้าใน title เป็น URL เต็มอยู่แล้ว คืนค่า URL เดิมตรงๆ ไม่แปลงชนิดไฟล์มั่ว
  if (cleanTitle.startsWith("http://") || cleanTitle.startsWith("https://")) {
    return cleanTitle;
  }

  const scriptCache = CacheService.getScriptCache();
  const cacheKey = "RESOLVE_BRIEF_SLIDE_V6_" + getSafeB64Key(cleanTitle, 22);
  if (!force) {
    try {
      const cached = scriptCache.get(cacheKey);
      if (cached) return cached;
    } catch (e) {}
  }

  const slideUrl = findDriveFileOrFolderUrl(cleanTitle);
  if (slideUrl) {
    try {
      scriptCache.put(cacheKey, slideUrl, 7200);
    } catch (e) {}
    return slideUrl;
  }
  return "";
}

function normalizeToPresentationUrl(rawUrl, briefTitle, scriptCache, memoryBriefCache, allowDriveSearch) {
  let url = (rawUrl || "").toString().trim();

  if (url.includes("docs.google.com/presentation/d/")) {
    return url;
  }

  if (url && !url.includes("/folders/")) {
    const dMatch = url.match(/\/d\/([-\w]{25,})/i);
    const idMatch = url.match(/[?&]id=([-\w]{25,})/i);
    const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);
    if (fileId) {
      return `https://docs.google.com/presentation/d/${fileId}/edit`;
    }
  }

  if (briefTitle) {
    const cacheKey = "SLIDE_URL_V2_" + getSafeB64Key(briefTitle, 60);
    if (memoryBriefCache && memoryBriefCache[briefTitle] !== undefined) {
      return memoryBriefCache[briefTitle] || url;
    }
    const cachedUrl = scriptCache ? scriptCache.get(cacheKey) : null;
    if (cachedUrl !== null) {
      if (memoryBriefCache) memoryBriefCache[briefTitle] = cachedUrl;
      return cachedUrl || url;
    }

    if (allowDriveSearch) {
      const foundSlideUrl = findDriveFileOrFolderUrl(briefTitle);
      const finalUrl = foundSlideUrl || url;
      if (memoryBriefCache) memoryBriefCache[briefTitle] = finalUrl;
      try {
        if (scriptCache) {
          scriptCache.put(cacheKey, finalUrl || "", 21600);
        }
      } catch (e) {}
      return finalUrl;
    }
  }

  return url;
}

function extractDriveFolderFromCell(cell) {
  if (!cell) return null;

  try {
    const formula = cell.getFormula();
    if (formula && typeof formula === "string" && formula.toUpperCase().indexOf("HYPERLINK") !== -1) {
      const match = formula.match(/HYPERLINK\(\s*["']([^"']+)["']/i);
      if (match && match[1]) {
        const id = extractFolderId(match[1]);
        if (id) return id;
      }
    }
  } catch (e) {}

  try {
    const rich = cell.getRichTextValue();
    if (rich) {
      const directUrl = rich.getLinkUrl();
      if (directUrl) {
        const id = extractFolderId(directUrl);
        if (id) return id;
      }
      const runs = rich.getRuns();
      if (runs && runs.length > 0) {
        for (let i = 0; i < runs.length; i++) {
          const runUrl = runs[i].getLinkUrl();
          if (runUrl) {
            const id = extractFolderId(runUrl);
            if (id) return id;
          }
        }
      }
    }
  } catch (e) {}

  try {
    const val = cell.getValue();
    if (val && typeof val === "string") {
      const id = extractFolderId(val);
      if (id) return id;
    }
  } catch (e) {}

  return null;
}

function findFolderByNameSmart(cellText, fallbackNames) {
  const candidates = [];
  if (cellText && typeof cellText === "string") {
    const raw = cellText.trim();
    const stripped = raw.replace(/^(TH|INTER)\s*/i, "").trim();
    if (stripped) candidates.push(stripped);
    if (raw !== stripped) candidates.push(raw);
  }

  if (fallbackNames && Array.isArray(fallbackNames)) {
    for (let i = 0; i < fallbackNames.length; i++) {
      if (!candidates.includes(fallbackNames[i])) {
        candidates.push(fallbackNames[i]);
      }
    }
  }

  for (let i = 0; i < candidates.length; i++) {
    const name = candidates[i];
    try {
      const iter = DriveApp.getFoldersByName(name);
      while (iter.hasNext()) {
        const folder = iter.next();
        if (!folder.isTrashed()) {
          return folder;
        }
      }
    } catch (e) {
      Logger.log(`ค้นหาโฟลเดอร์ ${name} ไม่สำเร็จ: ${e.message}`);
    }
  }

  return null;
}

function getCellSmartChipUri(spreadsheetId, sheetName, a1Notation) {
  try {
    const token = getFastOAuthToken();
    const encodedRange = encodeURIComponent(`'${sheetName}'!${a1Notation}`);
    const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?ranges=${encodedRange}&fields=sheets(data(rowData(values(chipRuns))))`;
    
    const res = UrlFetchApp.fetch(apiUrl, {
      method: "get",
      headers: { "Authorization": "Bearer " + token },
      muteHttpExceptions: true
    });

    if (res.getResponseCode() === 200) {
      const data = JSON.parse(res.getContentText());
      const rows = data.sheets?.[0]?.data?.[0]?.rowData;
      if (rows && rows.length > 0) {
        for (let r = 0; r < rows.length; r++) {
          const vals = rows[r].values;
          if (!vals) continue;
          for (let c = 0; c < vals.length; c++) {
            const chips = vals[c].chipRuns;
            if (chips && chips.length > 0) {
              for (let k = 0; k < chips.length; k++) {
                const uri = chips[k].chip?.richLinkProperties?.uri;
                if (uri) return uri;
              }
            }
          }
        }
      }
    }
  } catch (e) {
    Logger.log("Error in getCellSmartChipUri: " + e.message);
  }
  return null;
}

function getSheetSmartChipsMap(spreadsheetId, sheetName, lastRow) {
  const chipMap = {};
  try {
    const token = getFastOAuthToken();
    const encodedRange = encodeURIComponent(`'${sheetName}'!A1:R${lastRow}`);
    const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?ranges=${encodedRange}&fields=sheets(data(rowData(values(chipRuns))))`;
    
    const res = UrlFetchApp.fetch(apiUrl, {
      method: "get",
      headers: { "Authorization": "Bearer " + token },
      muteHttpExceptions: true
    });

    if (res.getResponseCode() === 200) {
      const data = JSON.parse(res.getContentText());
      const rows = data.sheets?.[0]?.data?.[0]?.rowData;
      if (rows && rows.length > 0) {
        for (let r = 0; r < rows.length; r++) {
          const vals = rows[r].values;
          if (!vals) continue;
          for (let c = 0; c < vals.length; c++) {
            const chips = vals[c].chipRuns;
            if (chips && chips.length > 0) {
              for (let k = 0; k < chips.length; k++) {
                const uri = chips[k].chip?.richLinkProperties?.uri;
                if (uri) {
                  chipMap[`${r + 1}_${c + 1}`] = uri;
                  break;
                }
              }
            }
          }
        }
      }
    }
  } catch (e) {
    Logger.log("Error in getSheetSmartChipsMap: " + e.message);
  }
  return chipMap;
}

function isInterMonthlyFolderName(name) {
  if (!name || typeof name !== "string") return false;
  const n = name.toUpperCase().trim();
  if (/[ก-๙]/.test(n)) return false;

  if (n.includes("INTER")) return true;
  if (/^M\d{1,2}$/i.test(n) || /^INTER\s*M\d{1,2}$/i.test(n)) return true;
  if (/^\[\d{1,2}\]/.test(n)) return true;
  if (/^\d{1,2}\s*[-/]?\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)/i.test(n)) return true;
  if (/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)/i.test(n)) return true;
  return false;
}

function isThMonthlyFolderName(name) {
  if (!name || typeof name !== "string") return false;
  const n = name.toUpperCase().trim();
  if (n.includes("INTER")) return false;
  if (/[ก-๙]/.test(n)) return true;
  if (/\bTH\b/i.test(n) || n.startsWith("TH ") || n.endsWith(" TH")) return true;
  return false;
}

function getExactCellsSmartChipUrisBatch(spreadsheetId, sheetName, a1NotationList) {
  const result = {};
  if (!a1NotationList || a1NotationList.length === 0) return result;

  try {
    if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && typeof Sheets.Spreadsheets.get === "function") {
      try {
        const ranges = a1NotationList.map(a1 => `'${sheetName}'!${a1}`);
        const res = Sheets.Spreadsheets.get(spreadsheetId, {
          ranges: ranges,
          fields: "sheets(data(rowData(values(chipRuns))))"
        });
        const dataBlocks = res?.sheets?.[0]?.data || [];
        for (let i = 0; i < a1NotationList.length; i++) {
          const chips = dataBlocks[i]?.rowData?.[0]?.values?.[0]?.chipRuns;
          if (chips && chips.length > 0) {
            for (let k = 0; k < chips.length; k++) {
              const uri = chips[k].chip?.richLinkProperties?.uri;
              if (uri) {
                result[a1NotationList[i]] = uri;
                break;
              }
            }
          }
        }
        return result;
      } catch (eAdv) {}
    }

    const token = getFastOAuthToken();
    const rangesParam = a1NotationList
      .map(a1 => `ranges=${encodeURIComponent(`'${sheetName}'!${a1}`)}`)
      .join("&");
    const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?${rangesParam}&fields=sheets(data(rowData(values(chipRuns))))`;
    const res = UrlFetchApp.fetch(apiUrl, {
      method: "get",
      headers: { "Authorization": "Bearer " + token },
      muteHttpExceptions: true
    });

    if (res.getResponseCode() === 200) {
      const data = JSON.parse(res.getContentText());
      const dataBlocks = data.sheets?.[0]?.data || [];
      for (let i = 0; i < a1NotationList.length; i++) {
        const chips = dataBlocks[i]?.rowData?.[0]?.values?.[0]?.chipRuns;
        if (chips && chips.length > 0) {
          for (let k = 0; k < chips.length; k++) {
            const uri = chips[k].chip?.richLinkProperties?.uri;
            if (uri) {
              result[a1NotationList[i]] = uri;
              break;
            }
          }
        }
      }
    }
  } catch (e) {
    Logger.log("Error in getExactCellsSmartChipUrisBatch: " + e.message);
  }
  return result;
}

function getDriveFolderFromExactCell(sheet, row, col, a1Notation, preFetchedChipUri) {
  let chipUri = preFetchedChipUri;
  if (chipUri === undefined) {
    const ss = sheet.getParent();
    chipUri = getCellSmartChipUri(ss.getId(), sheet.getName(), a1Notation);
  }
  if (chipUri) {
    const id = extractFolderId(chipUri);
    if (id) {
      try {
        const f = DriveApp.getFolderById(id);
        if (f && !f.isTrashed()) return f;
      } catch (e) {}
    }
  }

  try {
    const cell = sheet.getRange(row, col);
    const directId = extractDriveFolderFromCell(cell);
    if (directId) {
      try {
        const f = DriveApp.getFolderById(directId);
        if (f && !f.isTrashed()) return f;
      } catch (e) {}
    }

    const note = cell.getNote() || "";
    if (note) {
      const noteId = extractFolderId(note);
      if (noteId) {
        try {
          const f = DriveApp.getFolderById(noteId);
          if (f && !f.isTrashed()) return f;
        } catch (e) {}
      }
    }
  } catch (eCell) {}

  return null;
}

function getMonthlyRootFolders(sheet) {
  const ss = sheet.getParent();
  const ssId = ss.getId();
  const sheetName = sheet.getName();
  const cache = CacheService.getScriptCache();
  const cacheKey = "ROOT_FOLDERS_V5_" + getSafeB64Key(sheetName, 50);

  const cached = cache.get(cacheKey);
  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      const thF = parsed.thId ? DriveApp.getFolderById(parsed.thId) : null;
      const interF = parsed.interId ? DriveApp.getFolderById(parsed.interId) : null;
      if (thF) {
        if (!parsed.verified) {
          if (!thF.isTrashed() && !isInterMonthlyFolderName(thF.getName())) {
            return { thFolder: thF, interFolder: interF };
          }
        } else {
          return { thFolder: thF, interFolder: interF };
        }
      }
    } catch (e) {}
  }

  const colMap = getSheetColumnMap(sheet);
  const thCol = colMap.upload;
  const interCol = colMap.upload + 1;
  const thA1 = colNumberToLetter(thCol) + CONFIG.HEADER_ROW;
  const interA1 = colNumberToLetter(interCol) + CONFIG.HEADER_ROW;

  const chipUris = getExactCellsSmartChipUrisBatch(ssId, sheetName, [thA1, interA1]);
  let thFolder = getDriveFolderFromExactCell(sheet, CONFIG.HEADER_ROW, thCol, thA1, chipUris[thA1] || null);
  let interFolder = getDriveFolderFromExactCell(sheet, CONFIG.HEADER_ROW, interCol, interA1, chipUris[interA1] || null);

  const dateInfo = parseDateFormats(sheetName);
  const thDynamicNames = [
    `TH ใบขาย ${dateInfo.thMonth} ${dateInfo.interMonth} ${dateInfo.thYear}`,
    `ใบขาย ${dateInfo.thMonth} ${dateInfo.interMonth} ${dateInfo.thYear}`,
    `TH ใบขาย ${dateInfo.thMonth} ${dateInfo.thYear}`,
    `ใบขาย ${dateInfo.thMonth} ${dateInfo.thYear}`,
    `เดือน ${dateInfo.padMonth}`,
    `เดือน ${parseInt(dateInfo.padMonth, 10)}`,
    `TH เดือน ${dateInfo.padMonth}`,
    `ใบขาย ${dateInfo.thMonth}`,
  ];
  const interDynamicNames = [
    `INTER [${dateInfo.padMonth}] ${dateInfo.interMonth} ${dateInfo.engYear}`,
    `INTER  [${dateInfo.padMonth}] ${dateInfo.interMonth} ${dateInfo.engYear}`,
    `[${dateInfo.padMonth}] ${dateInfo.interMonth} ${dateInfo.engYear}`,
    `M${dateInfo.padMonth}`,
    `M${parseInt(dateInfo.padMonth, 10)}`,
    `INTER M${dateInfo.padMonth}`,
    `[${dateInfo.padMonth}] ${dateInfo.interMonth}`,
    `${dateInfo.padMonth} ${dateInfo.interMonth} ${dateInfo.engYear}`,
    "INTER",
  ];

  if (!thFolder) {
    const f3Val = sheet.getRange(CONFIG.HEADER_ROW, thCol).getValue()?.toString() || "";
    thFolder = findFolderByNameSmart(f3Val, thDynamicNames);
  }

  if (!interFolder) {
    const g3Val = sheet.getRange(CONFIG.HEADER_ROW, interCol).getValue()?.toString() || "";
    interFolder = findFolderByNameSmart(g3Val, interDynamicNames);
  }

  if (thFolder || interFolder) {
    const thName = thFolder ? thFolder.getName() : "";
    const interName = interFolder ? interFolder.getName() : "";

    const thLooksInter = isInterMonthlyFolderName(thName);
    const thLooksTh = isThMonthlyFolderName(thName);
    const interLooksTh = isThMonthlyFolderName(interName);

    if (thLooksInter && (interLooksTh || !interFolder)) {
      Logger.log(`[Anti-Swap] สลับกลับตำแหน่งที่ถูกต้อง: ${thA1}="${thName}" (เป็น INTER), ${interA1}="${interName}" (เป็น TH)`);
      const temp = thFolder;
      thFolder = interFolder;
      interFolder = temp;
    } else if (interLooksTh && !thLooksTh) {
      Logger.log(`[Anti-Swap] ตรวจพบว่า ${interA1} เป็น TH: ${interA1}="${interName}"`);
      const temp = thFolder;
      thFolder = interFolder;
      interFolder = temp;
    }
  }

  if (!thFolder) {
    const f3Val = sheet.getRange(CONFIG.HEADER_ROW, thCol).getValue() || "";
    throw new Error(`ไม่พบโฟลเดอร์ Google Drive ของ TH ในช่อง ${thA1} (ค่าในช่องคือ "${f3Val}") กรุณาตรวจสอบว่ามีโฟลเดอร์ชื่อ เดือน 11 หรือ ใบขาย พ.ย. NOV 69 ใน Google Drive`);
  }

  try {
    cache.put(cacheKey, JSON.stringify({
      thId: thFolder.getId(),
      interId: interFolder ? interFolder.getId() : "",
      verified: true
    }), 21600);
  } catch (e) {}

  return { thFolder: thFolder, interFolder: interFolder };
}

function cacheSheetIdsFromProperties(sheetsList) {
  if (!Array.isArray(sheetsList) || sheetsList.length === 0) return;
  try {
    const idMap = {};
    for (let i = 0; i < sheetsList.length; i++) {
      const props = sheetsList[i] && sheetsList[i].properties ? sheetsList[i].properties : null;
      if (!props || !props.title) continue;
      const trimmed = props.title.trim();
      if (trimmed === "TEM") continue;
      if (props.sheetId !== undefined && props.sheetId !== null) {
        idMap[trimmed] = { sheetId: props.sheetId, title: props.title };
      }
    }
    if (Object.keys(idMap).length > 0) {
      CacheService.getScriptCache().put("SHEET_IDS_V1", JSON.stringify(idMap), 21600);
    }
  } catch (e) {}
}

function fetchSheetNamesViaApiFast(spreadsheetId) {
  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && typeof Sheets.Spreadsheets.get === "function") {
    try {
      const res = Sheets.Spreadsheets.get(spreadsheetId, { fields: "sheets.properties(sheetId,title)" });
      if (res && res.sheets) {
        cacheSheetIdsFromProperties(res.sheets);
        return res.sheets.map(s => s.properties.title).filter(n => n.trim() !== "TEM");
      }
    } catch (e) {}
  }

  try {
    const token = getFastOAuthToken();
    const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title)`;
    const res = UrlFetchApp.fetch(apiUrl, {
      method: "get",
      headers: { "Authorization": "Bearer " + token },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) {
      const data = JSON.parse(res.getContentText());
      if (data && data.sheets) {
        cacheSheetIdsFromProperties(data.sheets);
        return data.sheets.map(s => s.properties.title).filter(n => n.trim() !== "TEM");
      }
    }
  } catch (e) {}

  const allSheets = getFastActiveSpreadsheet().getSheets();
  try {
    const idMap = {};
    for (let i = 0; i < allSheets.length; i++) {
      const title = allSheets[i].getName();
      const trimmed = title.trim();
      if (trimmed !== "TEM") {
        idMap[trimmed] = { sheetId: allSheets[i].getSheetId(), title: title };
      }
    }
    if (Object.keys(idMap).length > 0) {
      CacheService.getScriptCache().put("SHEET_IDS_V1", JSON.stringify(idMap), 21600);
    }
  } catch (e) {}
  return allSheets.map(s => s.getName()).filter(n => n.trim() !== "TEM");
}

function isValidStaffName(val) {
  if (!val) return false;
  const s = val.toString().trim();
  if (
    !s ||
    s === "-" ||
    s === "ผู้รับงาน" ||
    s === "กราฟิก" ||
    s === "ชื่อ" ||
    s === "ทีม" ||
    s === "undefined" ||
    /^[AB]\s*TH$/i.test(s)
  ) {
    return false;
  }
  return true;
}

function getInitialMetadata(force) {
  const cache = CacheService.getScriptCache();
  if (!force) {
    const cachedMeta = cache.get("INITIAL_METADATA_V7");
    if (cachedMeta) {
      try {
        return JSON.parse(cachedMeta);
      } catch (e) {}
    }
  }

  const ssId = getFastSpreadsheetId();
  const sheetNames = fetchSheetNamesViaApiFast(ssId);
  const staffSet = { "ลูกหยี": true };

  const sortedForStaff = sortSheetNamesDesc(sheetNames);
  const dateSheets = sortedForStaff.filter(n => {
    const t = n.trim();
    return t !== "TEM" && /^\d+\s*[\u0E00-\u0E7F]/.test(t);
  });
  const sheetsToCheck = dateSheets.length > 0 ? dateSheets.slice(0, 40) : sortedForStaff.slice(0, 40);
  const dataOffset = Math.max(0, CONFIG.DATA_START_ROW - 2);
  let apiFetched = false;

  const collectStaffFromValueRanges = function(valueRanges) {
    for (let i = 0; i < valueRanges.length; i++) {
      const rows = valueRanges[i].values || [];
      if (rows.length <= dataOffset) continue;
      const colMap = detectSheetColumnMapFromRows(rows.slice(0, dataOffset), 9);
      const assigneeIdx = colMap.assignee - 9;
      if (assigneeIdx < 0) continue;
      for (let r = dataOffset; r < rows.length; r++) {
        const val = (rows[r] && rows[r][assigneeIdx] !== undefined ? rows[r][assigneeIdx] : "").toString().trim();
        if (isValidStaffName(val)) {
          staffSet[val] = true;
        }
      }
    }
  };

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && Sheets.Spreadsheets.Values && typeof Sheets.Spreadsheets.Values.batchGet === "function") {
    try {
      const ranges = sheetsToCheck.map(n => `'${n}'!I2:O`);
      const res = Sheets.Spreadsheets.Values.batchGet(ssId, {
        ranges: ranges,
        fields: "valueRanges(values)"
      });
      if (res && res.valueRanges) {
        collectStaffFromValueRanges(res.valueRanges);
        apiFetched = true;
      }
    } catch (eAdv) {
      Logger.log("getInitialMetadata Advanced Service error: " + eAdv.message);
    }
  }

  if (!apiFetched) {
    try {
      const token = getFastOAuthToken();
      const chunkSize = 20;
      const requests = [];
      for (let c = 0; c < sheetsToCheck.length; c += chunkSize) {
        const chunk = sheetsToCheck.slice(c, c + chunkSize);
        const rangesParam = chunk
          .map(n => `ranges=${encodeURIComponent(`'${n}'!I2:O`)}`)
          .join("&");
        const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${ssId}/values:batchGet?${rangesParam}&fields=valueRanges(values)`;
        requests.push({
          url: apiUrl,
          method: "get",
          headers: { "Authorization": "Bearer " + token },
          muteHttpExceptions: true
        });
      }
      const responses = UrlFetchApp.fetchAll(requests);
      for (let rIdx = 0; rIdx < responses.length; rIdx++) {
        const res = responses[rIdx];
        if (res.getResponseCode() === 200) {
          const data = JSON.parse(res.getContentText());
          collectStaffFromValueRanges(data.valueRanges || []);
          apiFetched = true;
        }
      }
    } catch (e) {
      Logger.log("getInitialMetadata UrlFetchApp error: " + e.message);
    }
  }

  if (!apiFetched) {
    const ss = getFastActiveSpreadsheet();
    const fallbackSheets = sheetsToCheck.slice(0, 15);
    for (let s = 0; s < fallbackSheets.length; s++) {
      const sheet = ss.getSheetByName(fallbackSheets[s]);
      if (!sheet) continue;
      const lastRow = sheet.getLastRow();
      if (lastRow >= CONFIG.DATA_START_ROW) {
        const colMap = getSheetColumnMap(sheet);
        const assignees = sheet.getRange(CONFIG.DATA_START_ROW, colMap.assignee, lastRow - CONFIG.DATA_START_ROW + 1, 1).getValues();
        for (let r = 0; r < assignees.length; r++) {
          const val = assignees[r][0]?.toString().trim();
          if (isValidStaffName(val)) {
            staffSet[val] = true;
          }
        }
      }
    }
  }

  const result = {
    success: true,
    sheetNames: sheetNames,
    staffList: Object.keys(staffSet).sort(),
  };

  try {
    cache.put("INITIAL_METADATA_V7", JSON.stringify(result), 1800);
  } catch (e) {}

  return result;
}

function getSheetNamesFast(ss) {
  const cache = CacheService.getScriptCache();
  const cachedMeta = cache.get("INITIAL_METADATA_V7");
  if (cachedMeta) {
    try {
      const parsed = JSON.parse(cachedMeta);
      if (parsed && Array.isArray(parsed.sheetNames) && parsed.sheetNames.length > 0) {
        return parsed.sheetNames;
      }
    } catch (e) {}
  }
  const ssId = ss ? ss.getId() : getFastSpreadsheetId();
  return fetchSheetNamesViaApiFast(ssId);
}

function cleanAssigneeName(str) {
  if (!str) return "";
  return str.toString().replace(/[\u200B-\u200D\uFEFF]/g, "").toLowerCase().trim();
}

function getMatchingSheetsForStaff(assignee, targetSheet) {
  const ssId = getFastSpreadsheetId();
  const allSheetNames = getSheetNamesFast(null);
  const searchNameClean = cleanAssigneeName(assignee);

  let sheetsToScan = [];
  if (targetSheet && targetSheet !== "ALL") {
    const rawList = targetSheet.split(",").map(s => s.trim()).filter(Boolean);
    const trimmedMap = {};
    for (let i = 0; i < allSheetNames.length; i++) {
      trimmedMap[allSheetNames[i].trim()] = allSheetNames[i];
    }
    for (let i = 0; i < rawList.length; i++) {
      if (trimmedMap[rawList[i]]) sheetsToScan.push(trimmedMap[rawList[i]]);
    }
  } else {
    sheetsToScan = sortSheetNamesDesc(allSheetNames);
  }

  if (!searchNameClean || searchNameClean === "all" || sheetsToScan.length === 0) {
    return {
      success: true,
      assignee: assignee,
      matchingSheets: sheetsToScan,
      totalSheetsScanned: sheetsToScan.length
    };
  }

  const dataOffset = Math.max(0, CONFIG.DATA_START_ROW - 2);
  let valueRanges = null;

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && Sheets.Spreadsheets.Values && typeof Sheets.Spreadsheets.Values.batchGet === "function") {
    try {
      const ranges = sheetsToScan.map(n => `'${n}'!I2:O`);
      const res = Sheets.Spreadsheets.Values.batchGet(ssId, {
        ranges: ranges,
        fields: "valueRanges(values)"
      });
      if (res && res.valueRanges) valueRanges = res.valueRanges;
    } catch (eAdv) {}
  }

  if (!valueRanges) {
    try {
      const token = getFastOAuthToken();
      const chunkSize = 25;
      const requests = [];
      for (let c = 0; c < sheetsToScan.length; c += chunkSize) {
        const chunk = sheetsToScan.slice(c, c + chunkSize);
        const rangesParam = chunk
          .map(n => `ranges=${encodeURIComponent(`'${n}'!I2:O`)}`)
          .join("&");
        requests.push({
          url: `https://sheets.googleapis.com/v4/spreadsheets/${ssId}/values:batchGet?${rangesParam}&fields=valueRanges(values)`,
          method: "get",
          headers: { "Authorization": "Bearer " + token },
          muteHttpExceptions: true
        });
      }
      const responses = UrlFetchApp.fetchAll(requests);
      valueRanges = [];
      for (let r = 0; r < responses.length; r++) {
        if (responses[r].getResponseCode() === 200) {
          const data = JSON.parse(responses[r].getContentText());
          if (data.valueRanges) valueRanges.push(...data.valueRanges);
        }
      }
    } catch (e) {}
  }

  const matchingSheets = [];
  if (valueRanges && valueRanges.length === sheetsToScan.length) {
    for (let i = 0; i < sheetsToScan.length; i++) {
      const rows = valueRanges[i].values || [];
      const colMap = detectSheetColumnMapFromRows(rows.slice(0, dataOffset), 9);
      const assigneeIdx = colMap.assignee - 9;
      let found = false;
      if (assigneeIdx >= 0) {
        for (let r = dataOffset; r < rows.length; r++) {
          const cellVal = cleanAssigneeName(rows[r] && rows[r][assigneeIdx]);
          if (cellVal && (cellVal === searchNameClean || cellVal.includes(searchNameClean))) {
            found = true;
            break;
          }
        }
      }
      if (found) {
        matchingSheets.push(sheetsToScan[i]);
      }
    }
  } else {
    return {
      success: true,
      assignee: assignee,
      matchingSheets: sheetsToScan,
      totalSheetsScanned: sheetsToScan.length
    };
  }

  return {
    success: true,
    assignee: assignee,
    matchingSheets: matchingSheets,
    totalSheetsScanned: sheetsToScan.length
  };
}

/**
 * กวาดข้อมูลจากบนลงล่าง และหยุดทันทีเมื่อเจอแถวว่างติดต่อกันครบ 25 แถว (CONFIG.EMPTY_ROW_STREAK_LIMIT = 25)
 */
function trimRowsAtFirstEmptyBoundary(rawRows, colMap, colOffset) {
  if (!rawRows || rawRows.length === 0) return [];
  const map = colMap || getDefaultColumnMap();
  const COL_OFFSET = colOffset || 3; // คอลัมน์ C คือ Index 0
  const CAT_IDX = map.category - COL_OFFSET;
  const BRIEF_IDX = map.brief - COL_OFFSET;
  const NO_IDX = map.no - COL_OFFSET;
  const UPLOAD_IDX = map.upload - COL_OFFSET;
  const PRODUCTS_IDX = map.products ? (map.products - COL_OFFSET) : -1;
  const ASSIGNEE_IDX = map.assignee - COL_OFFSET;
  const MAX_EMPTY_STREAK = CONFIG.EMPTY_ROW_STREAK_LIMIT || 25;

  let consecutiveEmpty = 0;
  let lastDataRowIndex = -1;

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const hasData = row && (
      (NO_IDX >= 0 && row[NO_IDX] !== undefined && row[NO_IDX].toString().trim() !== "") ||
      (UPLOAD_IDX >= 0 && row[UPLOAD_IDX] !== undefined && row[UPLOAD_IDX].toString().trim() !== "") ||
      (PRODUCTS_IDX >= 0 && row[PRODUCTS_IDX] !== undefined && row[PRODUCTS_IDX].toString().trim() !== "") ||
      (ASSIGNEE_IDX >= 0 && row[ASSIGNEE_IDX] !== undefined && row[ASSIGNEE_IDX].toString().trim() !== "") ||
      (CAT_IDX >= 0 && row[CAT_IDX] !== undefined && row[CAT_IDX].toString().trim() !== "") ||
      (BRIEF_IDX >= 0 && row[BRIEF_IDX] !== undefined && row[BRIEF_IDX].toString().trim() !== "")
    );

    if (hasData) {
      consecutiveEmpty = 0;
      lastDataRowIndex = i;
    } else {
      consecutiveEmpty++;
      if (consecutiveEmpty >= MAX_EMPTY_STREAK) {
        break;
      }
    }
  }

  return lastDataRowIndex >= 0 ? rawRows.slice(0, lastDataRowIndex + 1) : [];
}

/**
 * ดึงค่าข้อความดิบแบบ Open-Range (C2:P ไม่จำกัดเพดานแถว maxRow) พร้อมตรวจจับหัวตารางต่อแผ่นงานในครั้งเดียว (~0.12 วินาที)
 * และตัดจบด้วย trimRowsAtFirstEmptyBoundary เมื่อเจอแถวว่างติดกัน 25 แถว
 */
function fetchSheetsValuesAndChecksumFast(spreadsheetId, sheetNames) {
  const checksumMap = {};
  const valuesMap = {};
  const colMaps = {};
  const dataOffset = Math.max(0, CONFIG.DATA_START_ROW - 2);

  try {
    let valueRanges = null;

    if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && Sheets.Spreadsheets.Values && typeof Sheets.Spreadsheets.Values.batchGet === "function") {
      try {
        const ranges = sheetNames.map(name => `'${name}'!C2:P`);
        const res = Sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
          ranges: ranges,
          valueRenderOption: "FORMATTED_VALUE",
          fields: "valueRanges(values)"
        });
        if (res && res.valueRanges) valueRanges = res.valueRanges;
      } catch (eAdv) {}
    }

    if (!valueRanges) {
      const token = getFastOAuthToken();
      const chunkSize = 20;
      if (sheetNames.length <= chunkSize) {
        const rangesParam = sheetNames
          .map(name => `ranges=${encodeURIComponent(`'${name}'!C2:P`)}`)
          .join("&");
        const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${rangesParam}&valueRenderOption=FORMATTED_VALUE&fields=valueRanges(values)`;
        const res = UrlFetchApp.fetch(apiUrl, {
          method: "get",
          headers: { "Authorization": "Bearer " + token },
          muteHttpExceptions: true
        });
        if (res.getResponseCode() === 200) {
          const data = JSON.parse(res.getContentText());
          valueRanges = data.valueRanges || [];
        }
      } else {
        const requests = [];
        for (let c = 0; c < sheetNames.length; c += chunkSize) {
          const chunk = sheetNames.slice(c, c + chunkSize);
          const rangesParam = chunk
            .map(name => `ranges=${encodeURIComponent(`'${name}'!C2:P`)}`)
            .join("&");
          requests.push({
            url: `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${rangesParam}&valueRenderOption=FORMATTED_VALUE&fields=valueRanges(values)`,
            method: "get",
            headers: { "Authorization": "Bearer " + token },
            muteHttpExceptions: true
          });
        }
        const responses = UrlFetchApp.fetchAll(requests);
        valueRanges = [];
        for (let r = 0; r < responses.length; r++) {
          if (responses[r].getResponseCode() === 200) {
            const data = JSON.parse(responses[r].getContentText());
            if (data.valueRanges) valueRanges.push(...data.valueRanges);
          }
        }
      }
    }

    if (valueRanges && valueRanges.length === sheetNames.length) {
      for (let i = 0; i < sheetNames.length; i++) {
        const sName = sheetNames[i];
        const allRows = valueRanges[i].values || [];
        const headerRows = allRows.slice(0, dataOffset);
        const colMap = detectSheetColumnMapFromRows(headerRows, 3);
        const rawDataRows = allRows.slice(dataOffset);
        const rows = trimRowsAtFirstEmptyBoundary(rawDataRows, colMap, 3);
        valuesMap[sName] = rows;
        colMaps[sName] = colMap;

        const maxRelCol = Math.max(
          colMap.category,
          colMap.brief,
          colMap.no,
          colMap.upload,
          colMap.products || 0,
          colMap.team,
          colMap.assignee,
          colMap.assignDate,
          colMap.status
        );
        const relWidth = Math.max(1, maxRelCol - 3 + 1);
        const relevantRows = rows.map(row => (Array.isArray(row) ? row.slice(0, relWidth) : []));
        const rawVals = "V12|" + JSON.stringify(colMap) + "|" + JSON.stringify(relevantRows);
        const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, rawVals, Utilities.Charset.UTF_8);
        checksumMap[sName] = Utilities.base64EncodeWebSafe(digest).slice(0, 16);
      }
      return { checksumMap: checksumMap, valuesMap: valuesMap, colMaps: colMaps };
    }
  } catch (e) {
    Logger.log("fetchSheetsValuesAndChecksumFast error: " + e.message);
  }
  return null;
}

/**
 * ดึงข้อมูล Links, Smart Chips, Notes และ Merged Ranges ของคอลัมน์ใบบรีฟถึงลิงก์อัปงาน (เช่น D4:F{maxRow})
 */
function fetchSheetsLinksGridDataFast(spreadsheetId, sheetRequests) {
  if (!sheetRequests || sheetRequests.length === 0) return null;
  const startRow = CONFIG.DATA_START_ROW; // แถวที่ 4
  const fields = "sheets(properties(sheetId,title),merges,data(rowData(values(formattedValue,hyperlink,note,userEnteredValue(formulaValue),textFormatRuns(format(link(uri))),chipRuns))))";

  const buildReqRange = function(req) {
    const startL = req.startColLetter || "D";
    const endL = req.endColLetter || "F";
    const escapedName = (req.name || "").replace(/'/g, "''");
    return `'${escapedName}'!${startL}${startRow}:${endL}${req.maxRow}`;
  };

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && typeof Sheets.Spreadsheets.get === "function") {
    try {
      const chunkSizeAdv = 15;
      if (sheetRequests.length <= chunkSizeAdv) {
        const ranges = sheetRequests.map(buildReqRange);
        const res = Sheets.Spreadsheets.get(spreadsheetId, { ranges: ranges, fields: fields });
        if (res && res.sheets) {
          return res;
        }
      } else {
        const combinedAdv = [];
        for (let c = 0; c < sheetRequests.length; c += chunkSizeAdv) {
          const chunk = sheetRequests.slice(c, c + chunkSizeAdv);
          const ranges = chunk.map(buildReqRange);
          const part = Sheets.Spreadsheets.get(spreadsheetId, { ranges: ranges, fields: fields });
          if (part && part.sheets) {
            combinedAdv.push(...part.sheets);
          }
        }
        if (combinedAdv.length > 0) {
          return { sheets: combinedAdv };
        }
      }
    } catch (eAdv) {
      Logger.log("fetchSheetsLinksGridDataFast Advanced Service: " + eAdv.message);
    }
  }

  try {
    const token = getFastOAuthToken();
    const chunkSize = 15;
    if (sheetRequests.length <= chunkSize) {
      const rangesParam = sheetRequests
        .map(req => `ranges=${encodeURIComponent(buildReqRange(req))}`)
        .join("&");
      const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?${rangesParam}&fields=${encodeURI(fields)}`;

      const res = UrlFetchApp.fetch(apiUrl, {
        method: "get",
        headers: { "Authorization": "Bearer " + token },
        muteHttpExceptions: true
      });

      if (res.getResponseCode() !== 200) {
        Logger.log("fetchSheetsLinksGridDataFast error code: " + res.getResponseCode());
        return null;
      }
      return JSON.parse(res.getContentText());
    } else {
      const requests = [];
      for (let c = 0; c < sheetRequests.length; c += chunkSize) {
        const chunk = sheetRequests.slice(c, c + chunkSize);
        const rangesParam = chunk
          .map(req => `ranges=${encodeURIComponent(buildReqRange(req))}`)
          .join("&");
        const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?${rangesParam}&fields=${encodeURI(fields)}`;
        requests.push({
          url: apiUrl,
          method: "get",
          headers: { "Authorization": "Bearer " + token },
          muteHttpExceptions: true
        });
      }
      const responses = UrlFetchApp.fetchAll(requests);
      const combinedSheets = [];
      for (let r = 0; r < responses.length; r++) {
        if (responses[r].getResponseCode() !== 200) {
          Logger.log("fetchSheetsLinksGridDataFast chunk " + r + " error code: " + responses[r].getResponseCode());
          continue;
        }
        try {
          const part = JSON.parse(responses[r].getContentText());
          if (part && part.sheets) {
            combinedSheets.push(...part.sheets);
          }
        } catch (eParse) {}
      }
      return combinedSheets.length > 0 ? { sheets: combinedSheets } : null;
    }
  } catch (e) {
    Logger.log("fetchSheetsLinksGridDataFast exception: " + e.message);
    return null;
  }
}

function sortSheetNamesDesc(sheets) {
  const monthWeights = {
    "ธค": 12, "ธ.ค.": 12, "พย": 11, "พ.ย.": 11, "ตค": 10, "ต.ค.": 10,
    "กย": 9, "ก.ย.": 9, "สค": 8, "ส.ค.": 8, "กค": 7, "ก.ค.": 7,
    "มิย": 6, "มิ.ย.": 6, "พค": 5, "พ.ค.": 5, "เมย": 4, "เม.ย.": 4,
    "มีค": 3, "มี.ค.": 3, "กพ": 2, "ก.พ.": 2, "มค": 1, "ม.ค.": 1
  };
  return sheets
    .map(name => {
      const match = name.trim().match(/^(\d+)\s*([^\d\s]+)?/);
      if (!match) return { name: name, day: 0, mWeight: 0 };
      const day = parseInt(match[1], 10);
      const mStr = (match[2] || "").trim();
      return { name: name, day: day, mWeight: monthWeights[mStr] || 0 };
    })
    .sort((pA, pB) => (pA.mWeight !== pB.mWeight ? pB.mWeight - pA.mWeight : pB.day - pA.day))
    .map(item => item.name);
}

function extractDeepUriOrId(obj, depth) {
  if (!obj || typeof obj !== "object" || (depth || 0) > 6) return "";
  if (obj.uri && typeof obj.uri === "string" && obj.uri.startsWith("http")) return obj.uri.trim();
  if (obj.url && typeof obj.url === "string" && obj.url.startsWith("http")) return obj.url.trim();
  if (obj.fileId && typeof obj.fileId === "string" && obj.fileId.length >= 20) {
    return "https://drive.google.com/open?id=" + obj.fileId.trim();
  }
  if (obj.driveFileId && typeof obj.driveFileId === "string" && obj.driveFileId.length >= 20) {
    return "https://drive.google.com/open?id=" + obj.driveFileId.trim();
  }
  for (const k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      const val = obj[k];
      if (typeof val === "string" && (val.startsWith("https://drive.google.com") || val.startsWith("https://docs.google.com"))) {
        return val.trim();
      }
      if (typeof val === "object" && val !== null) {
        const found = extractDeepUriOrId(val, (depth || 0) + 1);
        if (found) return found;
      }
    }
  }
  return "";
}

function sanitizeChipTitle(rawTitle) {
  const cleaned = (rawTitle || "")
    .toString()
    .replace(/[\uFFFC\u200B-\u200D\uFEFF]/g, "")
    .trim();
  if (cleaned === "@") return "";
  return cleaned;
}

function extractApiCellInfo(cellObj) {
  if (!cellObj) return { title: "", link: "", note: "" };
  const title = sanitizeChipTitle(cellObj.formattedValue || "");
  const note = (cellObj.note || "").toString().trim();
  let link = "";

  // 1. Smart Chip (chipRuns) มีความแม่นยำสูงสุดและอัปเดตล่าสุดเสมอ
  if (cellObj.chipRuns && cellObj.chipRuns.length > 0) {
    for (let i = 0; i < cellObj.chipRuns.length; i++) {
      const chipObj = cellObj.chipRuns[i];
      const directChipUri = chipObj?.chip?.richLinkProperties?.uri;
      const chipUri = (directChipUri && typeof directChipUri === "string")
        ? directChipUri.trim()
        : extractDeepUriOrId(chipObj);
      if (chipUri) {
        link = chipUri;
        break;
      }
    }
  }

  // 2. ลิงก์ใน textFormatRuns
  if (!link && cellObj.textFormatRuns && cellObj.textFormatRuns.length > 0) {
    for (let i = 0; i < cellObj.textFormatRuns.length; i++) {
      const uri = cellObj.textFormatRuns[i].format?.link?.uri;
      if (uri && typeof uri === "string" && uri.trim()) {
        link = uri.trim();
        break;
      }
    }
  }

  // 3. สูตร =HYPERLINK("url", "label")
  if (!link && cellObj.userEnteredValue && cellObj.userEnteredValue.formulaValue) {
    const f = cellObj.userEnteredValue.formulaValue;
    if (typeof f === "string" && f.toUpperCase().includes("HYPERLINK")) {
      const m = f.match(/HYPERLINK\(\s*["']([^"']+)["']/i);
      if (m && m[1]) link = m[1].trim();
    }
  }

  // 4. Cell-level hyperlink
  if (!link && cellObj.hyperlink && typeof cellObj.hyperlink === "string") {
    link = cellObj.hyperlink.trim();
  }

  // 5. ลิงก์ที่วางเป็นข้อความตรงๆ หรือแทรกอยู่ในข้อความ (ห้ามกวาดจาก cellObj.note เด็ดขาด)
  if (!link && title) {
    if (title.startsWith("http://") || title.startsWith("https://")) {
      link = title;
    } else if (title.startsWith("drive.google.com/") || title.startsWith("docs.google.com/")) {
      link = "https://" + title;
    } else {
      const embeddedUrl = title.match(/https?:\/\/[^\s]+/i);
      if (embeddedUrl && embeddedUrl[0]) {
        link = embeddedUrl[0].trim();
      }
    }
  }

  return { title: title, link: link, note: note };
}

function fastFormatPresentationUrl(rawUrl) {
  const url = (rawUrl || "").toString().trim();
  if (!url) return "";
  // คง URL จริงทุกชนิดไว้ตามต้นฉบับ (Slides พร้อม #slide=, .pptx พร้อม rtpof/resourcekey, Docs, Sheets, PDF, Drive Folder, Canva ฯลฯ)
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }
  if (url.startsWith("docs.google.com/") || url.startsWith("drive.google.com/")) {
    return "https://" + url;
  }
  return "";
}

/**
 * สร้างรายการงานของแผ่นงานจากตารางข้อความดิบ (valuesRows C4:P) ผสานกับข้อมูลลิงก์อัปงานและใบบรีฟ (colFRowData D4:F)
 * รองรับ Merged Ranges จริงจาก Google Sheets API (แก้ปัญหา merge คอลัมน์ D เหลื่อมแถว เช่น D54:D59 vs C55:C59)
 */
function buildSheetTasksFromHybridData(sheetName, valuesRows, colFRowData, colMap, gridStartCol, sheetMerges, sheetId) {
  const parsedSheetTasks = [];
  const totalRows = Math.max(valuesRows ? valuesRows.length : 0, colFRowData ? colFRowData.length : 0);
  const map = colMap || getDefaultColumnMap();
  const COL_OFFSET = 3; // เริ่มที่คอลัมน์ C (Index 0 = C)
  const gStart = gridStartCol || Math.min(map.brief, map.upload);
  const dIdx = map.brief - gStart;
  const fIdx = map.upload - gStart;
  const dataStartRow0 = CONFIG.DATA_START_ROW - 1; // 0-based (แถว 4 = 3)
  const briefCol0 = map.brief - 1;
  const catCol0 = map.category - 1;

  const getVal = function(row, col) {
    const idx = col - COL_OFFSET;
    return (idx >= 0 && row && row[idx] !== undefined) ? row[idx] : "";
  };

  // สร้างแผนที่ Merged Cell ของคอลัมน์ใบบรีฟ (Col D) และคอลัมน์หมวดหมู่ (Col C) จาก sheetMerges (0-based)
  const briefMergeAnchorByRow0 = {};
  const catMergeAnchorByRow0 = {};
  if (Array.isArray(sheetMerges)) {
    for (let m = 0; m < sheetMerges.length; m++) {
      const mg = sheetMerges[m];
      if (!mg) continue;
      const rStart = mg.startRowIndex || 0;
      const rEnd = mg.endRowIndex || 0;
      const cStart = mg.startColumnIndex || 0;
      const cEnd = mg.endColumnIndex || 0;
      if (rEnd <= rStart || cEnd <= cStart) continue;

      if (cStart <= briefCol0 && briefCol0 < cEnd) {
        for (let r0 = rStart; r0 < rEnd; r0++) {
          briefMergeAnchorByRow0[r0] = rStart;
        }
      }
      if (cStart <= catCol0 && catCol0 < cEnd) {
        for (let r0 = rStart; r0 < rEnd; r0++) {
          catMergeAnchorByRow0[r0] = rStart;
        }
      }
    }
  }

  const readBriefCellAtRowIdx = function(targetRIdx) {
    if (targetRIdx < 0 || targetRIdx >= totalRows) {
      return { title: "", link: "" };
    }
    const tvRow = (valuesRows && valuesRows[targetRIdx]) ? valuesRows[targetRIdx] : [];
    const tfVals = (colFRowData && colFRowData[targetRIdx] && colFRowData[targetRIdx].values) ? colFRowData[targetRIdx].values : [];
    const tdVal = (tfVals && dIdx >= 0 && dIdx < tfVals.length) ? tfVals[dIdx] : null;

    const rawText = sanitizeChipTitle(getVal(tvRow, map.brief));
    let title = "";
    let link = "";

    if (rawText && rawText !== "-") {
      title = rawText;
      const maybeUrl = fastFormatPresentationUrl(rawText);
      if (maybeUrl) {
        link = maybeUrl;
      }
    }
    if (tdVal) {
      const briefInfo = extractApiCellInfo(tdVal);
      if (briefInfo.title && briefInfo.title !== "-") title = briefInfo.title;
      if (briefInfo.link) {
        const formatted = fastFormatPresentationUrl(briefInfo.link);
        if (formatted) link = formatted;
      }
    }
    if (!link && isGenericBriefPlaceholder(title)) {
      title = "";
    }
    return { title: title, link: link };
  };

  const mergedBriefCache = {};
  const getResolvedBriefForRowIdx = function(targetRIdx) {
    const row0 = dataStartRow0 + targetRIdx;
    if (briefMergeAnchorByRow0[row0] !== undefined) {
      const anchorRow0 = briefMergeAnchorByRow0[row0];
      const anchorRIdx = anchorRow0 - dataStartRow0;
      if (mergedBriefCache[anchorRIdx] === undefined) {
        mergedBriefCache[anchorRIdx] = readBriefCellAtRowIdx(anchorRIdx);
      }
      return {
        inMerge: true,
        title: mergedBriefCache[anchorRIdx].title,
        link: mergedBriefCache[anchorRIdx].link,
      };
    }
    const direct = readBriefCellAtRowIdx(targetRIdx);
    return {
      inMerge: false,
      title: direct.title,
      link: direct.link,
    };
  };

  let currentCategory = "";
  let unmergedBriefTitle = "";
  let unmergedBriefLink = "";

  for (let rIdx = 0; rIdx < totalRows; rIdx++) {
    const actualRowNumber = CONFIG.DATA_START_ROW + rIdx;
    const row0 = dataStartRow0 + rIdx;
    const vRow = (valuesRows && valuesRows[rIdx]) ? valuesRows[rIdx] : [];
    const fVals = (colFRowData && colFRowData[rIdx] && colFRowData[rIdx].values) ? colFRowData[rIdx].values : [];

    // คอลัมน์หมวดหมู่งาน (รองรับ merge จริงก่อน ถ้าไม่ merge ค่อยอ่านตรงจากแถวนี้)
    let categoryCell = getVal(vRow, map.category).toString().trim();
    if (!categoryCell && catMergeAnchorByRow0[row0] !== undefined) {
      const catAnchorRIdx = catMergeAnchorByRow0[row0] - dataStartRow0;
      if (catAnchorRIdx >= 0 && valuesRows && valuesRows[catAnchorRIdx]) {
        categoryCell = getVal(valuesRows[catAnchorRIdx], map.category).toString().trim();
      }
    }

    // คอลัมน์ No., ลิงก์อัปงาน, ทีม, ผู้รับงาน, วันที่จ่ายงาน, สถานะ, Products
    const fVal = (fVals && fIdx >= 0 && fIdx < fVals.length) ? fVals[fIdx] : null;
    const rowAssignee = getVal(vRow, map.assignee).toString().trim();
    const noVal = getVal(vRow, map.no) || "";
    const uploadInfo = extractApiCellInfo(fVal);
    const rawUploadText = getVal(vRow, map.upload).toString().trim();
    const uploadCellText = uploadInfo.title || rawUploadText;
    const status = getVal(vRow, map.status).toString().trim();
    const hasProductsCol = !!(map.products && map.products > 0);
    const productVal = hasProductsCol ? getVal(vRow, map.products).toString().trim() : "";

    // แถวคั่นว่างระหว่างหมวดหมู่: รีเซ็ตสถานะ unmerged brief เพื่อป้องกันลิงก์ไหลข้ามหมวด
    if (!categoryCell && !rowAssignee && !noVal && !uploadCellText && !productVal) {
      unmergedBriefTitle = "";
      unmergedBriefLink = "";
      continue;
    }

    if (categoryCell && categoryCell !== currentCategory) {
      currentCategory = categoryCell;
      unmergedBriefTitle = "";
      unmergedBriefLink = "";
    }

    const resolvedBrief = getResolvedBriefForRowIdx(rIdx);
    let finalBriefTitle = "";
    let finalBriefLink = "";

    if (resolvedBrief.inMerge) {
      // แถวนี้อยู่ใน Merged Range ของคอลัมน์ใบบรีฟโดยตรง -> ใช้ค่าจากเซลล์ต้นทางของ merge ทันที
      finalBriefTitle = resolvedBrief.title;
      finalBriefLink = resolvedBrief.link;
    } else {
      if (resolvedBrief.title || resolvedBrief.link) {
        unmergedBriefTitle = resolvedBrief.title;
        unmergedBriefLink = resolvedBrief.link;
      }
      finalBriefTitle = unmergedBriefTitle;
      finalBriefLink = unmergedBriefLink;
    }

    if (!rowAssignee && !noVal && !uploadCellText) continue;

    let uploadUrl = uploadInfo.link;
    if (!uploadUrl && rawUploadText && (rawUploadText.startsWith("http://") || rawUploadText.startsWith("https://"))) {
      uploadUrl = rawUploadText;
    }

    const hasName = !!(uploadCellText && uploadCellText.trim() !== "");
    const hasLink = !!(uploadUrl && uploadUrl.trim() !== "");
    const cellNote = uploadInfo.note;
    const interNoteInfo = extractInterNoteInfo(cellNote);
    const isStaleSheetNote = !!(interNoteInfo.sheetName && interNoteInfo.sheetName !== sheetName.trim());
    const interFolderUrl = (hasLink && !isStaleSheetNote) ? interNoteInfo.interUrl : "";
    const isCompleted = (hasName && hasLink) ? (status.includes("เสร็จสิ้น") || uploadUrl !== "") : false;
    const team = getVal(vRow, map.team).toString().trim();
    const assignDate = getVal(vRow, map.assignDate) || "";

    parsedSheetTasks.push({
      sheetName: sheetName,
      row: actualRowNumber,
      category: currentCategory || "ทั่วไป",
      briefLink: finalBriefLink || "",
      briefTitle: finalBriefTitle || "",
      no: noVal || 1,
      taskName: uploadCellText,
      product: productVal,
      hasProductsCol: hasProductsCol,
      sheetId: (sheetId !== undefined && sheetId !== null) ? sheetId : undefined,
      productsCol: hasProductsCol ? map.products : undefined,
      uploadUrl: uploadUrl,
      interFolderUrl: interFolderUrl,
      hasUploadLink: !!uploadUrl,
      team: team,
      assignee: rowAssignee,
      assignDate: assignDate,
      status: status,
      isCompleted: isCompleted,
    });
  }

  return parsedSheetTasks;
}

/**
 * ดึงรายการงานตามชื่อพนักงาน (Ultra-Light Col-F Hybrid Version + Multi-Staff Shared Cache + IndexedDB Delta Sync)
 */
function getStaffTasks(assignee, targetSheet, pendingOnly, force, knownHashesJson) {
  const ssId = getFastSpreadsheetId();
  const scriptCache = CacheService.getScriptCache();
  const searchNameClean = cleanAssigneeName(assignee);
  const isSpecificAssignee = !!(searchNameClean && searchNameClean !== "all");

  let clientKnownHashes = {};
  if (knownHashesJson && typeof knownHashesJson === "string") {
    try {
      clientKnownHashes = JSON.parse(knownHashesJson) || {};
    } catch (e) {}
  }

  let rawTargetList = [];
  if (targetSheet && targetSheet !== "ALL") {
    rawTargetList = targetSheet.split(",").map(s => s.trim()).filter(Boolean);
  }

  const initialCacheKeys = ["INITIAL_METADATA_V7"];
  for (let i = 0; i < rawTargetList.length; i++) {
    const b64 = getSafeB64Key(rawTargetList[i], 35);
    initialCacheKeys.push("SHEET_VER_" + b64);
    if (!force) {
      initialCacheKeys.push("LAST_HASH_V12_" + b64);
    }
  }
  const initialBatch = scriptCache.getAll(initialCacheKeys) || {};

  let allSheetNames = null;
  if (initialBatch["INITIAL_METADATA_V7"]) {
    try {
      const parsedMeta = JSON.parse(initialBatch["INITIAL_METADATA_V7"]);
      if (parsedMeta && Array.isArray(parsedMeta.sheetNames) && parsedMeta.sheetNames.length > 0) {
        allSheetNames = parsedMeta.sheetNames;
      }
    } catch (e) {}
  }

  let targetSheetNames = [];
  let verBatch = initialBatch;

  if (rawTargetList.length > 0 && allSheetNames) {
    const trimmedToActualMap = {};
    for (let i = 0; i < allSheetNames.length; i++) {
      trimmedToActualMap[allSheetNames[i].trim()] = allSheetNames[i];
    }
    for (let i = 0; i < rawTargetList.length; i++) {
      const reqName = rawTargetList[i];
      if (trimmedToActualMap[reqName]) {
        targetSheetNames.push(trimmedToActualMap[reqName]);
      }
    }
  }

  if (targetSheetNames.length === 0 || (rawTargetList.length > 0 && targetSheetNames.length < rawTargetList.length)) {
    allSheetNames = fetchSheetNamesViaApiFast(ssId);
    targetSheetNames = [];
    const trimmedToActualMap = {};
    for (let i = 0; i < allSheetNames.length; i++) {
      trimmedToActualMap[allSheetNames[i].trim()] = allSheetNames[i];
    }

    if (rawTargetList.length > 0) {
      for (let i = 0; i < rawTargetList.length; i++) {
        const reqName = rawTargetList[i];
        if (trimmedToActualMap[reqName]) {
          targetSheetNames.push(trimmedToActualMap[reqName]);
        }
      }
      if (targetSheetNames.length === 0) {
        return { success: false, error: `ไม่พบแผ่นงานชื่อ: ${targetSheet}` };
      }
    } else {
      const sortedSheets = sortSheetNamesDesc(allSheetNames);
      const limitSheets = Math.min(sortedSheets.length, 60);
      targetSheetNames = sortedSheets.slice(0, limitSheets);
      const extraKeys = [];
      for (let i = 0; i < targetSheetNames.length; i++) {
        const b64 = getSafeB64Key(targetSheetNames[i].trim(), 35);
        extraKeys.push("SHEET_VER_" + b64);
        if (!force) extraKeys.push("LAST_HASH_V12_" + b64);
      }
      verBatch = scriptCache.getAll(extraKeys) || {};
    }
  }

  const sheetsTasksMap = {};
  let sheetsNeedingChecksum = [];

  // 0. Fast-Switch Cache Path: หากไม่ได้กดรีเฟรชบังคับ (!force)
  if (!force) {
    const fastCacheKeys = [];
    const sheetToFastKey = {};
    for (let i = 0; i < targetSheetNames.length; i++) {
      const sName = targetSheetNames[i];
      const b64Name = getSafeB64Key(sName.trim(), 35);
      const lastHash = verBatch["LAST_HASH_V12_" + b64Name];
      const ver = verBatch["SHEET_VER_" + b64Name] || "0";
      if (lastHash) {
        const fKey = "FAST_TASKS_V12_" + b64Name + "_" + lastHash + "_" + ver;
        sheetToFastKey[sName] = fKey;
        fastCacheKeys.push(fKey);
      }
    }

    const fastCachedData = fastCacheKeys.length > 0 ? (scriptCache.getAll(fastCacheKeys) || {}) : {};
    for (let i = 0; i < targetSheetNames.length; i++) {
      const sName = targetSheetNames[i];
      const fKey = sheetToFastKey[sName];
      if (fKey && fastCachedData[fKey]) {
        try {
          sheetsTasksMap[sName] = JSON.parse(fastCachedData[fKey]);
          continue;
        } catch (e) {}
      }
      sheetsNeedingChecksum.push(sName);
    }
  } else {
    sheetsNeedingChecksum = targetSheetNames.slice();
  }

  // 1. กวาดข้อความดิบ C2:P เฉพาะแผ่นงานที่ยังไม่อยู่ใน Fast Cache หรือเมื่อกดปุ่มค้นหารีเฟรช (force=true)
  let liveChecksums = null;
  let liveValuesMap = null;
  let liveColMaps = null;
  if (sheetsNeedingChecksum.length > 0) {
    const fastScan = fetchSheetsValuesAndChecksumFast(ssId, sheetsNeedingChecksum);
    liveChecksums = fastScan ? fastScan.checksumMap : null;
    liveValuesMap = fastScan ? fastScan.valuesMap : null;
    liveColMaps = fastScan ? fastScan.colMaps : null;
  }

  const sheetsToFetchFromApi = [];
  const cacheKeyMap = {};
  const sheetCompositeHashMap = {};
  const cacheKeysToRequest = [];
  const hashPointerMap = {};

  for (let i = 0; i < sheetsNeedingChecksum.length; i++) {
    const sName = sheetsNeedingChecksum[i];
    const b64Name = getSafeB64Key(sName.trim(), 35);
    const ver = verBatch["SHEET_VER_" + b64Name] || "0";
    const hashVal = (liveChecksums && liveChecksums[sName]) ? liveChecksums[sName] : "";
    const compositeHash = hashVal ? (hashVal + "_" + ver) : "";
    const hashSuffix = compositeHash ? ("_" + compositeHash) : "";
    const key = "FAST_TASKS_V12_" + b64Name + hashSuffix;
    cacheKeyMap[sName] = key;
    if (compositeHash) {
      sheetCompositeHashMap[sName] = compositeHash;
      sheetCompositeHashMap[sName.trim()] = compositeHash;
      if (!force) {
        cacheKeysToRequest.push(key);
      }
      hashPointerMap[sName] = { key: "LAST_HASH_V12_" + b64Name, val: hashVal };
    }
  }

  // เติม compositeHash สำหรับแผ่นงานที่ดึงมาจาก Fast-Switch Cache Path (ขั้นตอนที่ 0)
  for (let i = 0; i < targetSheetNames.length; i++) {
    const sName = targetSheetNames[i];
    if (!sheetCompositeHashMap[sName]) {
      const b64Name = getSafeB64Key(sName.trim(), 35);
      const lastHash = verBatch["LAST_HASH_V12_" + b64Name];
      const ver = verBatch["SHEET_VER_" + b64Name] || "0";
      if (lastHash) {
        const compHash = lastHash + "_" + ver;
        sheetCompositeHashMap[sName] = compHash;
        sheetCompositeHashMap[sName.trim()] = compHash;
      }
    }
  }

  // ตรวจสอบว่ามีแผ่นงานไหนที่ข้อมูลใน IndexedDB ของหน้าบ้านตรงกับชีตปัจจุบันเป๊ะๆ อยู่แล้วบ้าง (Delta Sync - ข้ามเมื่อ force=true)
  const unchangedSheets = [];
  const unchangedSet = {};
  if (!force) {
    for (let i = 0; i < targetSheetNames.length; i++) {
      const sName = targetSheetNames[i];
      const currentCompHash = sheetCompositeHashMap[sName];
      const clientHash = clientKnownHashes[sName] || clientKnownHashes[sName.trim()];
      if (currentCompHash && clientHash && currentCompHash === clientHash) {
        unchangedSheets.push(sName);
        if (sName.trim() !== sName) {
          unchangedSheets.push(sName.trim());
        }
        unchangedSet[sName] = true;
        unchangedSet[sName.trim()] = true;
      }
    }
  }

  // 2. ตรวจสอบจาก Cache ตาม Checksum (ข้ามเมื่อ force=true เพื่อให้ดึงลิงก์/Smart Chip สดจริงทุกครั้ง)
  const cachedBatch = (!force && cacheKeysToRequest.length > 0) ? (scriptCache.getAll(cacheKeysToRequest) || {}) : {};
  const directCacheToPut = {};

  for (let i = 0; i < sheetsNeedingChecksum.length; i++) {
    const sName = sheetsNeedingChecksum[i];
    if (unchangedSet[sName]) continue;

    const key = cacheKeyMap[sName];

    if (!force && cachedBatch[key]) {
      try {
        sheetsTasksMap[sName] = JSON.parse(cachedBatch[key]);
        if (hashPointerMap[sName]) {
          directCacheToPut[hashPointerMap[sName].key] = hashPointerMap[sName].val;
        }
        continue;
      } catch (e) {}
    }

    if (!force && liveValuesMap && liveValuesMap[sName] && liveValuesMap[sName].length === 0) {
      sheetsTasksMap[sName] = [];
      if (key) {
        directCacheToPut[key] = "[]";
      }
      if (hashPointerMap[sName]) {
        directCacheToPut[hashPointerMap[sName].key] = hashPointerMap[sName].val;
      }
      continue;
    }

    sheetsToFetchFromApi.push(sName);
  }

  if (Object.keys(directCacheToPut).length > 0) {
    try {
      scriptCache.putAll(directCacheToPut, 1800);
    } catch (e) {}
  }

  // 3. ดึงข้อมูล Links, Smart Chips และ Merged Ranges ของแผ่นงานที่ต้องการอัปเดต
  if (sheetsToFetchFromApi.length > 0) {
    const sheetRequests = sheetsToFetchFromApi.map(sName => {
      const rows = (liveValuesMap && liveValuesMap[sName]) ? liveValuesMap[sName] : null;
      const colMap = (liveColMaps && liveColMaps[sName]) ? liveColMaps[sName] : getDefaultColumnMap();
      const actualMaxRow = rows && rows.length > 0 ? (CONFIG.DATA_START_ROW + rows.length - 1) : CONFIG.DATA_START_ROW;
      const startCol = Math.min(colMap.brief, colMap.upload);
      const endCol = Math.max(colMap.brief, colMap.upload);
      return {
        name: sName,
        maxRow: Math.max(actualMaxRow, CONFIG.DATA_START_ROW),
        colMap: colMap,
        startCol: startCol,
        endCol: endCol,
        startColLetter: colNumberToLetter(startCol),
        endColLetter: colNumberToLetter(endCol)
      };
    });

    const apiData = fetchSheetsLinksGridDataFast(ssId, sheetRequests);
    const cacheToPut = {};
    const prodMetaToPut = {};
    const permProdMetaUpdates = {};

    let cachedSheetIdsMap = {};
    try {
      const rawIds = scriptCache.get("SHEET_IDS_V1");
      if (rawIds) cachedSheetIdsMap = JSON.parse(rawIds) || {};
    } catch (e) {}

    const gridByTitle = {};
    const mergesByTitle = {};
    const sheetIdByTitle = {};
    if (apiData && apiData.sheets && apiData.sheets.length > 0) {
      for (let sIdx = 0; sIdx < apiData.sheets.length; sIdx++) {
        const sheetObj = apiData.sheets[sIdx];
        const title = sheetObj.properties?.title || sheetsToFetchFromApi[sIdx];
        if (!title) continue;
        const rowData = sheetObj.data?.[0]?.rowData || [];
        const merges = sheetObj.merges || [];
        const sId = sheetObj.properties?.sheetId;
        gridByTitle[title] = rowData;
        gridByTitle[title.trim()] = rowData;
        mergesByTitle[title] = merges;
        mergesByTitle[title.trim()] = merges;
        if (sId !== undefined && sId !== null) {
          sheetIdByTitle[title] = sId;
          sheetIdByTitle[title.trim()] = sId;
        }
      }
    }

    for (let i = 0; i < sheetsToFetchFromApi.length; i++) {
      const sName = sheetsToFetchFromApi[i];
      const vRows = (liveValuesMap && liveValuesMap[sName]) ? liveValuesMap[sName] : [];
      const colMap = sheetRequests[i].colMap;
      const hasGridData = gridByTitle[sName] !== undefined || gridByTitle[sName.trim()] !== undefined;
      const resolvedSheetId =
        sheetIdByTitle[sName] !== undefined
          ? sheetIdByTitle[sName]
          : sheetIdByTitle[sName.trim()] !== undefined
          ? sheetIdByTitle[sName.trim()]
          : cachedSheetIdsMap[sName.trim()]?.sheetId;

      if (colMap.products && colMap.products > 0) {
        permProdMetaUpdates[sName.trim()] = {
          title: sName,
          col: colMap.products,
          ...(resolvedSheetId !== undefined && resolvedSheetId !== null ? { sheetId: resolvedSheetId } : {}),
        };
        if (resolvedSheetId !== undefined && resolvedSheetId !== null) {
          const metaKey = "SHEET_PROD_META_V1_" + getSafeB64Key(sName.trim(), 35);
          prodMetaToPut[metaKey] = JSON.stringify({
            sheetId: resolvedSheetId,
            actualTitle: sName,
            productsCol: colMap.products,
          });
        }
      }

      if (hasGridData) {
        const fRows = gridByTitle[sName] !== undefined ? gridByTitle[sName] : gridByTitle[sName.trim()];
        const sheetMerges = mergesByTitle[sName] !== undefined ? mergesByTitle[sName] : (mergesByTitle[sName.trim()] || []);
        const parsedSheetTasks = buildSheetTasksFromHybridData(sName, vRows, fRows, colMap, sheetRequests[i].startCol, sheetMerges, resolvedSheetId);
        sheetsTasksMap[sName] = parsedSheetTasks;
        const cKey = cacheKeyMap[sName];
        if (cKey) {
          cacheToPut[cKey] = JSON.stringify(parsedSheetTasks);
        }
        if (hashPointerMap[sName]) {
          cacheToPut[hashPointerMap[sName].key] = hashPointerMap[sName].val;
        }
      } else {
        // หากดึง Grid/Links ไม่สำเร็จ ห้ามส่ง checksum และห้ามแคชผลที่ไม่มีลิงก์ เพื่อไม่ให้ IndexedDB ติดค่าเสียถาวร
        sheetsTasksMap[sName] = buildSheetTasksFromHybridData(sName, vRows, [], colMap, sheetRequests[i].startCol, [], resolvedSheetId);
        delete sheetCompositeHashMap[sName];
        delete sheetCompositeHashMap[sName.trim()];
      }
    }

    try {
      if (Object.keys(prodMetaToPut).length > 0) {
        scriptCache.putAll(prodMetaToPut, 21600);
      }
    } catch (e) {}

    try {
      if (Object.keys(permProdMetaUpdates).length > 0) {
        mergePermanentProductsMetaMap(permProdMetaUpdates);
      }
    } catch (e) {}

    try {
      if (Object.keys(cacheToPut).length > 0) {
        scriptCache.putAll(cacheToPut, 1800);
      }
    } catch (e) {}
  }

  // 4. กรองข้อมูลใน Memory ทันที (ข้ามแผ่นงานที่อยู่ใน unchangedSet เพราะหน้าบ้านมีใน IndexedDB แล้ว)
  const finalTasks = [];

  for (let i = 0; i < targetSheetNames.length; i++) {
    const sName = targetSheetNames[i];
    if (unchangedSet[sName]) continue;
    const sheetTasks = sheetsTasksMap[sName] || [];
    for (let t = 0; t < sheetTasks.length; t++) {
      const item = sheetTasks[t];
      if (isSpecificAssignee) {
        if (!item.assignee) continue;
        const rowNameClean = cleanAssigneeName(item.assignee);
        if (rowNameClean !== searchNameClean && !rowNameClean.includes(searchNameClean)) {
          continue;
        }
      }
      if (pendingOnly && item.isCompleted) {
        continue;
      }
      finalTasks.push(item);
    }
  }

  const sheetOrderMap = {};
  for (let i = 0; i < targetSheetNames.length; i++) {
    sheetOrderMap[targetSheetNames[i]] = i;
    sheetOrderMap[targetSheetNames[i].trim()] = i;
  }
  finalTasks.sort(function(a, b) {
    const orderA = sheetOrderMap[a.sheetName] ?? 999;
    const orderB = sheetOrderMap[b.sheetName] ?? 999;
    if (orderA !== orderB) return orderA - orderB;
    return (a.row || 0) - (b.row || 0);
  });

  return {
    success: true,
    sheetName: targetSheet,
    sheets: allSheetNames,
    fetchedSheets: targetSheetNames,
    unchangedSheets: unchangedSheets,
    checksums: sheetCompositeHashMap,
    assignee: assignee,
    totalFound: finalTasks.length,
    tasks: finalTasks,
  };
}

/**
 * ฟังก์ชันช่วยเขียน Google Drive Smart Chip + Note ลิงก์ INTER + สถานะเสร็จสิ้น
 * รองรับตำแหน่งคอลัมน์แบบ Dynamic ต่อแผ่นงาน (ไม่เขียนทับวันที่จ่ายงานบนฟอร์มใหม่)
 */
function writeSmartChipsBatchToSheet(spreadsheetId, sheet, updates, colMap) {
  if (!updates || updates.length === 0) return { success: false, error: "No updates" };
  const sheetId = sheet.getSheetId();
  const activeColMap = colMap || getSheetColumnMap(sheet);
  const uploadCol = activeColMap.upload;
  const statusCol = activeColMap.status;
  const productsCol = activeColMap.products;

  const requests = [];
  for (let i = 0; i < updates.length; i++) {
    const u = updates[i];
    const rowIndex = u.row - 1;

    const cellValueObj = {
      userEnteredValue: { stringValue: "@" },
      chipRuns: [
        {
          startIndex: 0,
          chip: {
            richLinkProperties: {
              uri: u.thUrl
            }
          }
        }
      ]
    };
    let fieldsStr = "userEnteredValue,chipRuns";
    const noteText = u.interUrl ? buildInterCellNote(u.interUrl, u.sheetName || sheet.getName()) : "";
    if (noteText) {
      cellValueObj.note = noteText;
      fieldsStr += ",note";
    } else if (u.clearNoteIfEmpty) {
      cellValueObj.note = "";
      fieldsStr += ",note";
    }

    requests.push({
      updateCells: {
        range: {
          sheetId: sheetId,
          startRowIndex: rowIndex,
          endRowIndex: rowIndex + 1,
          startColumnIndex: uploadCol - 1,
          endColumnIndex: uploadCol
        },
        rows: [{
          values: [cellValueObj]
        }],
        fields: fieldsStr
      }
    });

    if (u.updateProduct === true && productsCol && productsCol > 0) {
      const prodText = (u.product !== undefined && u.product !== null) ? u.product.toString().trim() : "";
      requests.push({
        updateCells: {
          range: {
            sheetId: sheetId,
            startRowIndex: rowIndex,
            endRowIndex: rowIndex + 1,
            startColumnIndex: productsCol - 1,
            endColumnIndex: productsCol
          },
          rows: [{
            values: [
              prodText !== ""
                ? { userEnteredValue: { stringValue: prodText } }
                : { userEnteredValue: {} }
            ]
          }],
          fields: "userEnteredValue"
        }
      });
    }

    requests.push({
      updateCells: {
        range: {
          sheetId: sheetId,
          startRowIndex: rowIndex,
          endRowIndex: rowIndex + 1,
          startColumnIndex: statusCol - 1,
          endColumnIndex: statusCol
        },
        rows: [{
          values: [{
            userEnteredValue: { stringValue: "เสร็จสิ้น ✅" }
          }]
        }],
        fields: "userEnteredValue"
      }
    });
  }

  let apiSuccess = false;
  let errorDetail = "";

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && typeof Sheets.Spreadsheets.batchUpdate === "function") {
    try {
      Sheets.Spreadsheets.batchUpdate({ requests: requests }, spreadsheetId);
      apiSuccess = true;
    } catch (eAdv) {
      errorDetail = "Sheets Advanced Service: " + eAdv.message;
    }
  }

  if (!apiSuccess) {
    try {
      const token = getFastOAuthToken();
      const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`;
      const res = UrlFetchApp.fetch(apiUrl, {
        method: "post",
        contentType: "application/json",
        headers: { "Authorization": "Bearer " + token },
        payload: JSON.stringify({ requests: requests }),
        muteHttpExceptions: true
      });

      if (res.getResponseCode() === 200) {
        apiSuccess = true;
      } else {
        errorDetail = `UrlFetchApp (${res.getResponseCode()}): ${res.getContentText()}`;
      }
    } catch (e) {
      errorDetail = e.message;
    }
  }

  if (!apiSuccess) {
    for (let i = 0; i < updates.length; i++) {
      const u = updates[i];
      try {
        const cellF = sheet.getRange(u.row, uploadCol);
        if (u.thUrl) {
          const richValue = SpreadsheetApp.newRichTextValue()
            .setText(u.taskName || `งานแถวที่ ${u.row}`)
            .setLinkUrl(u.thUrl)
            .build();
          cellF.setRichTextValue(richValue);
          cellF.setFontLine("none");
          cellF.setFontColor("#000000");
        } else if (u.taskName) {
          cellF.setValue(u.taskName);
        }
        const noteText = u.interUrl ? buildInterCellNote(u.interUrl, u.sheetName || sheet.getName()) : "";
        if (noteText) {
          cellF.setNote(noteText);
        } else if (u.clearNoteIfEmpty) {
          cellF.clearNote();
        }
        if (u.updateProduct === true && productsCol && productsCol > 0) {
          const prodText = (u.product !== undefined && u.product !== null) ? u.product.toString().trim() : "";
          sheet.getRange(u.row, productsCol).setValue(prodText);
        }
        setSafeStatusCompleted(sheet, u.row, statusCol);
      } catch (eRich) {}
    }
  }

  return {
    success: true,
    smartChip: apiSuccess,
    error: errorDetail
  };
}

/**
 * เขียนเฉพาะข้อความธรรมดาลงคอลัมน์ Products (ไม่แก้ฟอนต์/สี/กรอบ/รูปแบบเซลล์เดิม และไม่แตะต้องลิงก์หรือสถานะ)
 */
function writeProductsBatchToSheet(spreadsheetId, sheet, updates, colMap) {
  if (!updates || updates.length === 0) return { success: true, count: 0 };
  const activeColMap = colMap || getSheetColumnMap(sheet);
  const productsCol = activeColMap.products;
  if (!productsCol || productsCol <= 0) {
    return {
      success: false,
      skipped: true,
      error: "แผ่นงานนี้ไม่มีคอลัมน์ Products"
    };
  }

  const sheetId = sheet.getSheetId();
  const requests = [];
  for (let i = 0; i < updates.length; i++) {
    const u = updates[i];
    const rowIndex = u.row - 1;
    const text = (u.product !== undefined && u.product !== null) ? u.product.toString().trim() : "";
    const cellValueObj = text !== ""
      ? { userEnteredValue: { stringValue: text } }
      : { userEnteredValue: {} };

    requests.push({
      updateCells: {
        range: {
          sheetId: sheetId,
          startRowIndex: rowIndex,
          endRowIndex: rowIndex + 1,
          startColumnIndex: productsCol - 1,
          endColumnIndex: productsCol
        },
        rows: [{
          values: [cellValueObj]
        }],
        fields: "userEnteredValue"
      }
    });
  }

  let apiSuccess = false;
  let errorDetail = "";

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && typeof Sheets.Spreadsheets.batchUpdate === "function") {
    try {
      Sheets.Spreadsheets.batchUpdate({ requests: requests }, spreadsheetId);
      apiSuccess = true;
    } catch (eAdv) {
      errorDetail = "Sheets Advanced Service: " + eAdv.message;
    }
  }

  if (!apiSuccess) {
    try {
      const token = getFastOAuthToken();
      const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`;
      const res = UrlFetchApp.fetch(apiUrl, {
        method: "post",
        contentType: "application/json",
        headers: { "Authorization": "Bearer " + token },
        payload: JSON.stringify({ requests: requests }),
        muteHttpExceptions: true
      });
      if (res.getResponseCode() === 200) {
        apiSuccess = true;
      } else {
        errorDetail = `UrlFetchApp (${res.getResponseCode()}): ${res.getContentText()}`;
      }
    } catch (e) {
      errorDetail = e.message;
    }
  }

  if (!apiSuccess) {
    for (let i = 0; i < updates.length; i++) {
      const u = updates[i];
      const text = (u.product !== undefined && u.product !== null) ? u.product.toString().trim() : "";
      sheet.getRange(u.row, productsCol).setValue(text);
    }
    apiSuccess = true;
  }

  return {
    success: apiSuccess,
    count: updates.length,
    error: apiSuccess ? "" : errorDetail
  };
}

/**
 * อ่านแผนที่ตำแหน่งคอลัมน์ Products ถาวรจาก PropertiesService (อยู่ข้าม Deploy และไม่หมดอายุใน 6 ชม.)
 */
function getPermanentProductsMetaMap() {
  if (CACHED_PERM_PROD_META !== null) return CACHED_PERM_PROD_META;
  try {
    const raw = PropertiesService.getScriptProperties().getProperty("SHEET_PROD_META_PERM_V1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        CACHED_PERM_PROD_META = parsed;
        return CACHED_PERM_PROD_META;
      }
    }
  } catch (e) {
    Logger.log("getPermanentProductsMetaMap error: " + e.message);
  }
  CACHED_PERM_PROD_META = {};
  return CACHED_PERM_PROD_META;
}

/**
 * บันทึก/อัปเดตแผนที่ตำแหน่งคอลัมน์ Products ถาวรลง PropertiesService เฉพาะเมื่อมีการเปลี่ยนแปลงจริง
 */
function mergePermanentProductsMetaMap(entries) {
  if (!entries || typeof entries !== "object") return;
  const keys = Object.keys(entries);
  if (keys.length === 0) return;

  const map = getPermanentProductsMetaMap();
  let changed = false;

  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const incoming = entries[k];
    if (!incoming || !incoming.title || !incoming.col || incoming.col <= 0) continue;
    const prev = map[k];
    const nextEntry = {
      title: incoming.title,
      col: incoming.col,
      ...(incoming.sheetId !== undefined && incoming.sheetId !== null
        ? { sheetId: incoming.sheetId }
        : prev && prev.sheetId !== undefined && prev.sheetId !== null
        ? { sheetId: prev.sheetId }
        : {}),
    };
    if (
      !prev ||
      prev.title !== nextEntry.title ||
      prev.col !== nextEntry.col ||
      prev.sheetId !== nextEntry.sheetId
    ) {
      map[k] = nextEntry;
      changed = true;
    }
  }

  if (!changed) return;

  // จำกัดขนาดไม่เกิน ~120 แท็บล่าสุดเพื่อไม่ให้ Property โตเกินความจำเป็น
  const allKeys = Object.keys(map);
  if (allKeys.length > 120) {
    const sorted = sortSheetNamesDesc(allKeys);
    const keepSet = {};
    for (let i = 0; i < Math.min(sorted.length, 120); i++) {
      keepSet[sorted[i]] = true;
    }
    for (let i = 0; i < allKeys.length; i++) {
      if (!keepSet[allKeys[i]]) {
        delete map[allKeys[i]];
      }
    }
  }

  try {
    PropertiesService.getScriptProperties().setProperty("SHEET_PROD_META_PERM_V1", JSON.stringify(map));
  } catch (e) {
    Logger.log("mergePermanentProductsMetaMap write error: " + e.message);
  }
}

/**
 * อ่านเฉพาะแถวหัวตาราง C2:T3 ของแท็บที่ระบุด้วย Values.batchGet (เบากว่า Spreadsheets.get GridData และไม่ไล่สแกนแท็บอื่น)
 */
function fetchProductsColViaValuesApi(ssId, targetTrimmedNames, sheetIdsMap, scriptCache) {
  const resolved = {};
  if (!Array.isArray(targetTrimmedNames) || targetTrimmedNames.length === 0) {
    return resolved;
  }

  let activeIdsMap = sheetIdsMap || {};
  const needsIdsRefresh = targetTrimmedNames.some(n => !activeIdsMap[n] || !activeIdsMap[n].title);
  if (needsIdsRefresh) {
    try {
      fetchSheetNamesViaApiFast(ssId);
      const refreshedRaw = scriptCache.get("SHEET_IDS_V1");
      if (refreshedRaw) {
        activeIdsMap = JSON.parse(refreshedRaw) || activeIdsMap;
      }
    } catch (e) {
      Logger.log("fetchProductsColViaValuesApi refresh SHEET_IDS_V1 error: " + e.message);
    }
  }

  const validPairs = [];
  for (let i = 0; i < targetTrimmedNames.length; i++) {
    const trimmed = targetTrimmedNames[i];
    const idEntry = activeIdsMap[trimmed];
    if (idEntry && idEntry.title) {
      validPairs.push({ trimmed: trimmed, actualTitle: idEntry.title, sheetId: idEntry.sheetId });
    } else if (Object.keys(activeIdsMap).length === 0) {
      validPairs.push({ trimmed: trimmed, actualTitle: trimmed, sheetId: undefined });
    }
  }

  if (validPairs.length === 0) {
    return resolved;
  }

  const ranges = validPairs.map(p => `'${p.actualTitle.replace(/'/g, "''")}'!C2:T3`);
  let valueRanges = null;

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && Sheets.Spreadsheets.Values && typeof Sheets.Spreadsheets.Values.batchGet === "function") {
    try {
      const res = Sheets.Spreadsheets.Values.batchGet(ssId, {
        ranges: ranges,
        valueRenderOption: "FORMATTED_VALUE",
        fields: "valueRanges(values)"
      });
      if (res && Array.isArray(res.valueRanges)) {
        valueRanges = res.valueRanges;
      }
    } catch (eAdvMeta) {
      Logger.log("fetchProductsColViaValuesApi Advanced Service error: " + eAdvMeta.message);
    }
  }

  if (!valueRanges) {
    try {
      const token = getFastOAuthToken();
      const rangesParam = ranges.map(r => `ranges=${encodeURIComponent(r)}`).join("&");
      const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${ssId}/values:batchGet?${rangesParam}&valueRenderOption=FORMATTED_VALUE&fields=valueRanges(values)`;
      const res = UrlFetchApp.fetch(apiUrl, {
        method: "get",
        headers: { "Authorization": "Bearer " + token },
        muteHttpExceptions: true
      });
      if (res.getResponseCode() === 200) {
        const parsed = JSON.parse(res.getContentText());
        if (parsed && Array.isArray(parsed.valueRanges)) {
          valueRanges = parsed.valueRanges;
        }
      } else {
        Logger.log("fetchProductsColViaValuesApi UrlFetchApp (" + res.getResponseCode() + "): " + res.getContentText());
      }
    } catch (eRestMeta) {
      Logger.log("fetchProductsColViaValuesApi UrlFetchApp exception: " + eRestMeta.message);
    }
  }

  if (valueRanges && valueRanges.length === validPairs.length) {
    const metaToCache = {};
    const permUpdates = {};
    for (let i = 0; i < validPairs.length; i++) {
      const pair = validPairs[i];
      const headerRows = valueRanges[i] && Array.isArray(valueRanges[i].values) ? valueRanges[i].values : [];
      const colMap = detectSheetColumnMapFromRows(headerRows, 3);
      const productsCol = colMap.products && colMap.products > 0 ? colMap.products : 0;
      resolved[pair.trimmed] = {
        actualTitle: pair.actualTitle,
        sheetId: pair.sheetId,
        productsCol: productsCol,
      };
      if (productsCol > 0) {
        metaToCache["SHEET_PROD_META_V1_" + getSafeB64Key(pair.trimmed, 35)] = JSON.stringify(resolved[pair.trimmed]);
        permUpdates[pair.trimmed] = {
          title: pair.actualTitle,
          col: productsCol,
          ...(pair.sheetId !== undefined && pair.sheetId !== null ? { sheetId: pair.sheetId } : {}),
        };
      }
    }
    try {
      if (Object.keys(metaToCache).length > 0) {
        scriptCache.putAll(metaToCache, 21600);
      }
    } catch (e) {}
    try {
      if (Object.keys(permUpdates).length > 0) {
        mergePermanentProductsMetaMap(permUpdates);
      }
    } catch (e) {}
  }

  return resolved;
}

/**
 * ยิงเขียนค่าลงเซลล์ตามชื่อแท็บโดยตรง (เช่น '3 มค'!H58) ด้วย Values.batchUpdate รอบเดียว
 * ไม่ต้องหา sheetId และไม่แตะต้องฟอนต์/สี/กรอบ/Smart Chips เดิมของเซลล์
 */
function executeSheetsValuesBatchUpdateFast(ssId, valueRanges) {
  let lastError = "";
  const requestBody = {
    valueInputOption: "RAW",
    data: valueRanges,
  };

  if (typeof Sheets !== "undefined" && Sheets && Sheets.Spreadsheets && Sheets.Spreadsheets.Values && typeof Sheets.Spreadsheets.Values.batchUpdate === "function") {
    try {
      Sheets.Spreadsheets.Values.batchUpdate(requestBody, ssId);
      return { ok: true, error: "" };
    } catch (eAdvWrite) {
      lastError = "Sheets Values Advanced Service: " + eAdvWrite.message;
      Logger.log("executeSheetsValuesBatchUpdateFast Advanced Service error: " + eAdvWrite.message);
    }
  }

  try {
    const token = getFastOAuthToken();
    const writeRes = UrlFetchApp.fetch(`https://sheets.googleapis.com/v4/spreadsheets/${ssId}/values:batchUpdate`, {
      method: "post",
      contentType: "application/json",
      headers: { "Authorization": "Bearer " + token },
      payload: JSON.stringify(requestBody),
      muteHttpExceptions: true
    });
    if (writeRes.getResponseCode() === 200) {
      return { ok: true, error: "" };
    }
    lastError = `UrlFetchApp (${writeRes.getResponseCode()}): ${writeRes.getContentText()}`;
    Logger.log("executeSheetsValuesBatchUpdateFast " + lastError);
  } catch (eRestWrite) {
    lastError = eRestWrite.message;
    Logger.log("executeSheetsValuesBatchUpdateFast exception: " + eRestWrite.message);
  }

  return { ok: false, error: lastError };
}

/**
 * อัปเดตคอลัมน์ Products แบบยิงตรงตามชื่อแท็บ ('3 มค'!H58) ด้วย Sheets Values API v4 รอบเดียว
 * ใช้แคชถาวรใน PropertiesService + CacheService + Hint จากหน้าเว็บ เพื่อข้ามการอ่านหัวตารางซ้ำ
 * ไม่สร้างโฟลเดอร์ ไม่เปลี่ยนสถานะเป็นเสร็จสิ้น และไม่แก้ฟอนต์/สี/กรอบเซลล์เดิม
 */
function updateProductsBatch(payload) {
  const ssId = getFastSpreadsheetId();
  const scriptCache = CacheService.getScriptCache();
  const tasks = payload.tasks || [];
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error("ไม่มีรายการที่ต้องการอัปเดต Products");
  }

  // จัดกลุ่มและกรองแถวซ้ำในแผ่นงานเดียวกัน (ยึดค่าล่าสุด) พร้อมเก็บ hint sheetId/productsCol ถ้ามี
  const groupedByRow = {};
  const rawNameByTrimmed = {};
  const hintByTrimmed = {};

  for (let i = 0; i < tasks.length; i++) {
    const item = tasks[i];
    const rawName = (item.sheetName || "").toString();
    const sName = rawName.trim();
    const rowNum = parseInt(item.row, 10);
    if (!sName || isNaN(rowNum) || rowNum < CONFIG.DATA_START_ROW) continue;
    if (!groupedByRow[sName]) groupedByRow[sName] = {};
    if (!rawNameByTrimmed[sName]) rawNameByTrimmed[sName] = rawName;
    groupedByRow[sName][rowNum] = {
      row: rowNum,
      product: (item.product !== undefined && item.product !== null) ? item.product.toString().trim() : "",
    };

    const hintSheetId = typeof item.sheetId === "number" && isFinite(item.sheetId) && item.sheetId >= 0 ? Math.floor(item.sheetId) : null;
    const hintProductsCol = typeof item.productsCol === "number" && isFinite(item.productsCol) && item.productsCol > 0 && item.productsCol <= 100 ? Math.floor(item.productsCol) : null;
    if (hintSheetId !== null || hintProductsCol !== null) {
      if (!hintByTrimmed[sName]) hintByTrimmed[sName] = {};
      if (hintSheetId !== null) hintByTrimmed[sName].sheetId = hintSheetId;
      if (hintProductsCol !== null) hintByTrimmed[sName].productsCol = hintProductsCol;
    }
  }

  const grouped = {};
  const targetNames = Object.keys(groupedByRow);
  for (let i = 0; i < targetNames.length; i++) {
    const sName = targetNames[i];
    grouped[sName] = Object.keys(groupedByRow[sName]).map(rKey => groupedByRow[sName][rKey]);
  }

  if (targetNames.length === 0) {
    return {
      success: true,
      message: "ไม่มีรายการแถวที่ต้องอัปเดต",
      updatedTasks: [],
      skippedSheets: [],
    };
  }

  const nowVerStr = Date.now().toString();
  const verToPut = {};
  let fastWriteAttempted = false;

  // Fast Path: หาชื่อแท็บจริง + คอลัมน์ Products จาก CacheService -> PropertiesService (ถาวร) -> Client Hint
  // แล้วยิง Values.batchUpdate ตรงไปที่ '<ชื่อแท็บ>'!<คอลัมน์><แถว> รอบเดียว (0 การไล่สแกนชีต)
  try {
    const cacheKeys = ["SHEET_IDS_V1"];
    const metaKeyByTrimmed = {};
    for (let i = 0; i < targetNames.length; i++) {
      const sName = targetNames[i];
      const mKey = "SHEET_PROD_META_V1_" + getSafeB64Key(sName, 35);
      metaKeyByTrimmed[sName] = mKey;
      cacheKeys.push(mKey);
    }

    const cachedBatch = scriptCache.getAll(cacheKeys) || {};
    let sheetIdsMap = {};
    if (cachedBatch["SHEET_IDS_V1"]) {
      try {
        sheetIdsMap = JSON.parse(cachedBatch["SHEET_IDS_V1"]) || {};
      } catch (e) {}
    }

    const permMetaMap = getPermanentProductsMetaMap();
    const resolvedMeta = {};
    const missingMetaNames = [];
    const newlyLearnedFromHint = {};
    let usedCacheOrHint = false;

    for (let i = 0; i < targetNames.length; i++) {
      const sName = targetNames[i];

      // 1) CacheService (เร็วที่สุด)
      const rawMeta = cachedBatch[metaKeyByTrimmed[sName]];
      if (rawMeta) {
        try {
          const parsed = JSON.parse(rawMeta);
          if (parsed && parsed.actualTitle && parsed.productsCol > 0) {
            resolvedMeta[sName] = parsed;
            usedCacheOrHint = true;
            continue;
          }
        } catch (e) {}
      }

      // 2) PropertiesService ถาวร (ไม่หมดอายุหลัง 6 ชม. และอยู่ครบหลัง Deploy ใหม่)
      const permEntry = permMetaMap[sName];
      if (permEntry && permEntry.title && permEntry.col > 0) {
        resolvedMeta[sName] = {
          actualTitle: permEntry.title,
          productsCol: permEntry.col,
          sheetId: permEntry.sheetId,
        };
        usedCacheOrHint = true;
        continue;
      }

      // 3) Hint จากหน้าเว็บ (task.productsCol) — ใช้ชื่อแท็บตรงๆ ได้ทันทีไม่ต้องหา sheetId
      const hint = hintByTrimmed[sName];
      const idEntry = sheetIdsMap[sName];
      if (hint && hint.productsCol > 0) {
        const resolvedTitle = idEntry?.title || rawNameByTrimmed[sName] || sName;
        const resolvedId = (hint.sheetId !== undefined) ? hint.sheetId : idEntry?.sheetId;
        resolvedMeta[sName] = {
          actualTitle: resolvedTitle,
          productsCol: hint.productsCol,
          sheetId: resolvedId,
        };
        newlyLearnedFromHint[sName] = {
          title: resolvedTitle,
          col: hint.productsCol,
          ...(resolvedId !== undefined && resolvedId !== null ? { sheetId: resolvedId } : {}),
        };
        usedCacheOrHint = true;
        continue;
      }

      missingMetaNames.push(sName);
    }

    if (missingMetaNames.length > 0) {
      const fetchedMeta = fetchProductsColViaValuesApi(ssId, missingMetaNames, sheetIdsMap, scriptCache);
      for (const k in fetchedMeta) {
        resolvedMeta[k] = fetchedMeta[k];
      }
    }

    const buildValuesPayload = function(metaMap) {
      const valueRanges = [];
      const updatedTasks = [];
      const skippedSheets = [];
      const localVerToPut = {};

      for (let i = 0; i < targetNames.length; i++) {
        const sName = targetNames[i];
        const info = metaMap[sName];
        if (!info || !info.productsCol || info.productsCol <= 0) {
          skippedSheets.push(sName);
          continue;
        }
        const actualTitle = info.actualTitle || sName;
        const escapedTitle = actualTitle.replace(/'/g, "''");
        const colLetter = colNumberToLetter(info.productsCol);
        const sheetUpdates = grouped[sName];

        for (let j = 0; j < sheetUpdates.length; j++) {
          const u = sheetUpdates[j];
          valueRanges.push({
            range: `'${escapedTitle}'!${colLetter}${u.row}`,
            values: [[u.product]],
          });
          updatedTasks.push({
            sheetName: actualTitle,
            row: u.row,
            product: u.product,
          });
        }
        const b64Name = getSafeB64Key(actualTitle.trim(), 35);
        localVerToPut["SHEET_VER_" + b64Name] = nowVerStr;
      }

      return { valueRanges, updatedTasks, skippedSheets, localVerToPut };
    };

    let built = buildValuesPayload(resolvedMeta);

    if (built.valueRanges.length > 0) {
      fastWriteAttempted = true;
      let writeOutcome = executeSheetsValuesBatchUpdateFast(ssId, built.valueRanges);

      // หากยิงด้วยแคช/hint แล้วพัง (เช่น ชื่อแท็บมีช่องว่างท้ายหรือตำแหน่งคอลัมน์เปลี่ยน) ให้รีเฟรชหัวตารางสดใหม่ 1 ครั้งแล้วลองใหม่
      if (!writeOutcome.ok && usedCacheOrHint) {
        try {
          const staleKeys = targetNames.map(n => metaKeyByTrimmed[n]);
          scriptCache.removeAll(staleKeys);
        } catch (e) {}
        const freshMeta = fetchProductsColViaValuesApi(ssId, targetNames, {}, scriptCache);
        built = buildValuesPayload(freshMeta);
        if (built.valueRanges.length > 0) {
          writeOutcome = executeSheetsValuesBatchUpdateFast(ssId, built.valueRanges);
        }
      }

      if (writeOutcome.ok && built.updatedTasks.length > 0) {
        try {
          if (Object.keys(built.localVerToPut).length > 0) {
            scriptCache.putAll(built.localVerToPut, 21600);
          }
        } catch (e) {}
        try {
          if (Object.keys(newlyLearnedFromHint).length > 0) {
            mergePermanentProductsMetaMap(newlyLearnedFromHint);
            const hintCacheToPut = {};
            for (const hk in newlyLearnedFromHint) {
              const hInfo = newlyLearnedFromHint[hk];
              hintCacheToPut[metaKeyByTrimmed[hk]] = JSON.stringify({
                actualTitle: hInfo.title,
                productsCol: hInfo.col,
                sheetId: hInfo.sheetId,
              });
            }
            scriptCache.putAll(hintCacheToPut, 21600);
          }
        } catch (e) {}
        return {
          success: true,
          message: `บันทึกข้อมูล Products สำเร็จ ${built.updatedTasks.length} รายการ`,
          updatedTasks: built.updatedTasks,
          skippedSheets: built.skippedSheets,
        };
      }
    } else if (Object.keys(resolvedMeta).length > 0) {
      return {
        success: false,
        message: "ไม่พบคอลัมน์ Products ในแผ่นงานที่เลือก" + (built.skippedSheets.length > 0 ? ": " + built.skippedSheets.join(", ") : ""),
        updatedTasks: [],
        skippedSheets: built.skippedSheets,
      };
    }
  } catch (eFast) {
    Logger.log("updateProductsBatch fast REST fallback: " + eFast.message);
  }

  // Fallback: ใช้ SpreadsheetApp ตามปกติ (หลีกเลี่ยงการยิง REST ซ้ำอีกถ้า Fast Path ลองยิงไปแล้วไม่ผ่าน)
  const ss = getFastActiveSpreadsheet();
  const updatedTasks = [];
  const skippedSheets = [];
  const fallbackPermUpdates = {};
  let allSheetsCache = null;

  for (const sName in grouped) {
    let sheet = ss.getSheetByName(sName);
    if (!sheet) {
      if (!allSheetsCache) allSheetsCache = ss.getSheets();
      for (let k = 0; k < allSheetsCache.length; k++) {
        if (allSheetsCache[k].getName().trim() === sName) {
          sheet = allSheetsCache[k];
          break;
        }
      }
    }
    if (!sheet) {
      skippedSheets.push(sName);
      continue;
    }

    const colMap = getSheetColumnMap(sheet);
    if (!colMap.products || colMap.products <= 0) {
      skippedSheets.push(sName);
      continue;
    }

    const sheetUpdates = grouped[sName];
    if (sheetUpdates.length === 0) continue;

    if (fastWriteAttempted) {
      for (let i = 0; i < sheetUpdates.length; i++) {
        const u = sheetUpdates[i];
        const text = (u.product !== undefined && u.product !== null) ? u.product.toString().trim() : "";
        sheet.getRange(u.row, colMap.products).setValue(text);
      }
    } else {
      const writeRes = writeProductsBatchToSheet(ssId, sheet, sheetUpdates, colMap);
      if (!writeRes.success) {
        throw new Error(writeRes.error || `ไม่สามารถบันทึก Products ลงแผ่นงาน ${sName} ได้`);
      }
    }

    for (let i = 0; i < sheetUpdates.length; i++) {
      updatedTasks.push({
        sheetName: sheet.getName(),
        row: sheetUpdates[i].row,
        product: sheetUpdates[i].product,
      });
    }

    const actualName = sheet.getName();
    const sId = sheet.getSheetId();
    const b64Name = getSafeB64Key(actualName.trim(), 35);
    verToPut["SHEET_VER_" + b64Name] = nowVerStr;
    fallbackPermUpdates[actualName.trim()] = {
      title: actualName,
      col: colMap.products,
      sheetId: sId,
    };
    try {
      scriptCache.put(
        "SHEET_PROD_META_V1_" + b64Name,
        JSON.stringify({
          sheetId: sId,
          actualTitle: actualName,
          productsCol: colMap.products,
        }),
        21600
      );
    } catch (e) {}
  }

  try {
    if (Object.keys(fallbackPermUpdates).length > 0) {
      mergePermanentProductsMetaMap(fallbackPermUpdates);
    }
  } catch (e) {}

  try {
    if (Object.keys(verToPut).length > 0) {
      scriptCache.putAll(verToPut, 21600);
    }
  } catch (e) {}

  if (updatedTasks.length === 0 && skippedSheets.length > 0) {
    return {
      success: false,
      message: "ไม่พบคอลัมน์ Products หรือแผ่นงานที่เลือก: " + skippedSheets.join(", "),
      updatedTasks: [],
      skippedSheets: skippedSheets,
    };
  }

  return {
    success: true,
    message: `บันทึกข้อมูล Products สำเร็จ ${updatedTasks.length} รายการ`,
    updatedTasks: updatedTasks,
    skippedSheets: skippedSheets,
  };
}

function setSafeStatusCompleted(sheet, row, statusCol) {
  const targetCol = statusCol || getSheetColumnMap(sheet).status || CONFIG.COL_STATUS;
  const cellL = sheet.getRange(row, targetCol);
  try {
    cellL.setValue("เสร็จสิ้น ✅");
    return;
  } catch (e1) {}
  try {
    cellL.setValue("เสร็จสิ้น");
    return;
  } catch (e2) {}
  try {
    cellL.clearDataValidations();
    cellL.setValue("เสร็จสิ้น ✅");
  } catch (e3) {}
}

function convertSheetLinksToSmartChips(sheetName, specificRows) {
  const ss = getFastActiveSpreadsheet();
  const ssId = ss.getId();
  const sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getActiveSheet();
  if (!sheet) return { success: false, error: "ไม่พบแผ่นงาน: " + sheetName };

  const lastRow = sheet.getLastRow();
  if (lastRow < CONFIG.DATA_START_ROW) {
    return { success: true, message: "ไม่มีข้อมูลงานในแผ่นงานนี้", count: 0 };
  }

  const colMap = getSheetColumnMap(sheet);
  const numRows = lastRow - CONFIG.DATA_START_ROW + 1;
  const colFRange = sheet.getRange(CONFIG.DATA_START_ROW, colMap.upload, numRows, 1);
  const colFValues = colFRange.getValues();
  const colFNotes = colFRange.getNotes();
  const colFRichTexts = colFRange.getRichTextValues();
  const colFFormulas = colFRange.getFormulas();

  const updates = [];
  let rowsToCheck = [];
  if (specificRows && specificRows.length > 0) {
    rowsToCheck = specificRows;
  } else {
    for (let r = CONFIG.DATA_START_ROW; r <= lastRow; r++) {
      rowsToCheck.push(r);
    }
  }

  for (let i = 0; i < rowsToCheck.length; i++) {
    const r = rowsToCheck[i];
    if (r < CONFIG.DATA_START_ROW || r > lastRow) continue;

    const idx = r - CONFIG.DATA_START_ROW;
    const cellVal = (colFValues[idx][0] || "").toString().trim();
    const cellNote = colFNotes[idx][0] || "";
    const rich = colFRichTexts[idx][0];
    const formula = colFFormulas[idx][0];
    
    const extracted = extractCellLinkAndTitle(cellVal, rich, formula);
    const thUrl = extracted.link;

    if (thUrl && thUrl.includes("drive.google.com")) {
      const interNoteInfo = extractInterNoteInfo(cellNote);
      const isStaleSheetNote = !!(interNoteInfo.sheetName && interNoteInfo.sheetName !== sheet.getName().trim());
      const interUrl = isStaleSheetNote ? "" : interNoteInfo.interUrl;

      updates.push({
        row: r,
        sheetName: sheet.getName().trim(),
        taskName: cellVal || `งานแถวที่ ${r}`,
        thUrl: thUrl,
        interUrl: interUrl,
        clearNoteIfEmpty: isStaleSheetNote
      });
    }
  }

  let batchResult = null;
  if (updates.length > 0) {
    batchResult = writeSmartChipsBatchToSheet(ssId, sheet, updates, colMap);
    try {
      const scriptCache = CacheService.getScriptCache();
      const b64Name = getSafeB64Key(sheet.getName().trim(), 35);
      scriptCache.put("SHEET_VER_" + b64Name, Date.now().toString(), 21600);
    } catch (e) {}
  }

  return {
    success: batchResult ? batchResult.success : true,
    method: batchResult ? batchResult.method : "",
    error: batchResult ? batchResult.error : "",
    message: batchResult && !batchResult.success
      ? `ไม่สามารถเขียน Smart Chip ได้: ${batchResult.error}`
      : `แปลงลิงก์เป็น Smart Chip การ์ดสวยงามสำเร็จ ${updates.length} รายการ`,
    count: updates.length,
    rows: updates.map(function(u) { return u.row; })
  };
}

function createFoldersAndSyncBatch(payload) {
  const ss = getFastActiveSpreadsheet();
  const ssId = ss.getId();
  const scriptCache = CacheService.getScriptCache();
  const tasks = payload.tasks || [];
  if (tasks.length === 0) {
    throw new Error("ไม่มีรายการงานที่เลือก");
  }

  const grouped = {};
  for (let i = 0; i < tasks.length; i++) {
    const item = tasks[i];
    if (!grouped[item.sheetName]) {
      grouped[item.sheetName] = [];
    }
    grouped[item.sheetName].push(item);
  }

  const results = [];
  let lastBatchResult = null;
  const verToPut = {};
  const nowVerStr = Date.now().toString();
  let allSheetsCache = null;

  for (const sName in grouped) {
    let sheet = ss.getSheetByName(sName);
    if (!sheet) {
      if (!allSheetsCache) allSheetsCache = ss.getSheets();
      const targetTrimmed = sName.trim();
      for (let k = 0; k < allSheetsCache.length; k++) {
        if (allSheetsCache[k].getName().trim() === targetTrimmed) {
          sheet = allSheetsCache[k];
          break;
        }
      }
    }
    if (!sheet) continue;

    const colMap = getSheetColumnMap(sheet);
    const { thFolder, interFolder } = getMonthlyRootFolders(sheet);
    const dateInfo = parseDateFormats(sName);

    if (interFolder) {
      autoHealMisplacedDateFolders(thFolder, interFolder, dateInfo);
    }

    const thDateAliases = [
      sName,
      `${dateInfo.dayNumber} ${dateInfo.thMonth} ${dateInfo.thYear}`,
      `${dateInfo.padDay} ${dateInfo.thMonth} ${dateInfo.thYear}`,
      `${dateInfo.dayNumber} ${dateInfo.thMonth}`,
      `${dateInfo.padDay} ${dateInfo.thMonth}`
    ];
    const thDateFolder = getOrCreateFolderSmart(thFolder, dateInfo.thFolderName, thDateAliases, {
      isDate: true,
      dayNumber: dateInfo.dayNumber,
      monthKeywords: [dateInfo.thMonth, dateInfo.padMonth]
    });

    let interDateFolder = null;
    if (interFolder) {
      const interAliases = [
        `${dateInfo.interMonth} ${dateInfo.dayNumber},${dateInfo.engYear}`,
        `${dateInfo.padDay} ${dateInfo.interMonth} ${dateInfo.engYear}`,
        `${dateInfo.dayNumber} ${dateInfo.interMonth} ${dateInfo.engYear}`
      ];
      interDateFolder = getOrCreateFolderSmart(interFolder, dateInfo.interFolderName, interAliases, {
        isDate: true,
        dayNumber: dateInfo.dayNumber,
        monthKeywords: [dateInfo.interMonth, dateInfo.padMonth]
      });
    }

    const sheetTasks = grouped[sName];
    const sheetUpdates = [];
    const thCatFolderCache = {};
    const interCatFolderCache = {};

    const maxTaskRow = Math.max(...sheetTasks.map(t => t.row || CONFIG.DATA_START_ROW));
    let colFRange = null, colFValues = [], colFNotes = [], colFRichTexts = null;
    if (maxTaskRow >= CONFIG.DATA_START_ROW) {
      const numRows = maxTaskRow - CONFIG.DATA_START_ROW + 1;
      colFRange = sheet.getRange(CONFIG.DATA_START_ROW, colMap.upload, numRows, 1);
      colFValues = colFRange.getValues();
      colFNotes = colFRange.getNotes();
    }

    for (let t = 0; t < sheetTasks.length; t++) {
      const task = sheetTasks[t];
      const rawCategory = task.category || "ทั่วไป";
      const catInfo = getCategoryInfoSmart(rawCategory);
      const row = task.row;
      const rowOffset = row - CONFIG.DATA_START_ROW;

      const requestedName = (task.taskName || "").trim();
      const isRename = task.isRename === true;
      const isCustomName = task.isCustomName === true;
      const defaultName = `${task.no || 1}_${catInfo.thTarget}`;
      const searchName = requestedName || defaultName;

      let thCatFolder = thCatFolderCache[catInfo.thTarget];
      if (!thCatFolder) {
        thCatFolder = getOrCreateFolderSmart(thDateFolder, catInfo.thTarget, [rawCategory, catInfo.interTarget], {
          isCategory: true,
          keywords: catInfo.keywords
        });
        thCatFolderCache[catInfo.thTarget] = thCatFolder;
      }

      let interCatFolder = null;
      if (interDateFolder) {
        interCatFolder = interCatFolderCache[catInfo.interTarget];
        if (!interCatFolder) {
          interCatFolder = getOrCreateFolderSmart(interDateFolder, catInfo.interTarget, [catInfo.thTarget, rawCategory], {
            isCategory: true,
            keywords: catInfo.keywords
          });
          interCatFolderCache[catInfo.interTarget] = interCatFolder;
        }
      }

      let thTaskFolder = null;
      let currentThFolderName = "";
      let existingThFolderId = null;

      if (task.existingUrl) {
        existingThFolderId = extractFolderId(task.existingUrl);
      }
      if (!existingThFolderId && rowOffset >= 0 && rowOffset < colFValues.length) {
        const cellVal = colFValues[rowOffset][0];
        if (typeof cellVal === "string" && cellVal.includes("drive.google.com")) {
          existingThFolderId = extractFolderId(cellVal);
        } else if (cellVal) {
          try {
            if (!colFRichTexts && colFRange) {
              colFRichTexts = colFRange.getRichTextValues();
            }
            const singleRich = colFRichTexts ? colFRichTexts[rowOffset][0] : null;
            const extracted = extractCellLinkAndTitle(cellVal, singleRich, "");
            if (extracted.link) {
              existingThFolderId = extractFolderId(extracted.link);
            }
          } catch (eR) {}
        }
      }

      if (existingThFolderId && thCatFolder) {
        const thCatId = thCatFolder.getId();
        const thChildren = getCachedSubFoldersList(thCatFolder);
        let existingF = null;
        const cachedMatch = thChildren.find(item => item.id === existingThFolderId);
        if (cachedMatch) {
          existingF = cachedMatch.folder;
        } else {
          try {
            const candidateF = DriveApp.getFolderById(existingThFolderId);
            if (candidateF && !candidateF.isTrashed() && isFolderInsideAncestor(candidateF, thCatId, 2)) {
              existingF = candidateF;
            } else if (candidateF) {
              Logger.log(`[Guard-TH] ข้ามลิงก์ TH เดิม (${existingThFolderId}) ในแถว ${row} ชีต "${sName}" เพราะไม่ได้อยู่ในโฟลเดอร์หมวดหมู่ของวันนี้`);
            }
          } catch (e) {}
        }

        if (existingF) {
          thTaskFolder = existingF;
          currentThFolderName = thTaskFolder.getName();
          if (isRename && requestedName && currentThFolderName !== requestedName) {
            thTaskFolder.setName(requestedName);
            currentThFolderName = requestedName;
            updateCachedFolderName(thCatFolder, thTaskFolder.getId(), requestedName);
          }
        }
      }

      if (!thTaskFolder) {
        const thAliases = [
          `${task.no || 1}`,
          `${task.no || 1}_${catInfo.thTarget}`,
          `${task.no || 1} ${catInfo.thTarget}`,
        ];
        thTaskFolder = getOrCreateFolderSmart(thCatFolder, searchName, thAliases, {
          taskNo: task.no
        });
        if (thTaskFolder) {
          currentThFolderName = thTaskFolder.getName();
          if (isRename && requestedName && currentThFolderName !== requestedName) {
            try {
              thTaskFolder.setName(requestedName);
              currentThFolderName = requestedName;
              updateCachedFolderName(thCatFolder, thTaskFolder.getId(), requestedName);
            } catch (e) {}
          }
        }
      }

      let finalTaskName = "";
      if (isRename && requestedName) {
        finalTaskName = requestedName;
      } else if (isCustomName && requestedName) {
        finalTaskName = requestedName;
      } else if (currentThFolderName) {
        finalTaskName = currentThFolderName;
      } else {
        finalTaskName = searchName;
      }

      const thUrl = thTaskFolder ? thTaskFolder.getUrl() : "";
      const thFolderId = thTaskFolder ? thTaskFolder.getId() : "";

      let interUrl = "";
      let interFolderId = "";
      if (interCatFolder) {
        const interTaskName = `${task.no || 1} (${dateInfo.interDateSuffix})`.trim();
        const interTaskNameClean = normalizeStringFuzzy(interTaskName);
        const interAliases = [
          `${task.no || 1}`,
          `${task.no || 1} ${dateInfo.dayNumber}.${parseInt(dateInfo.padMonth, 10)}`,
          `${task.no || 1} ${dateInfo.interDateSuffix}`,
          `${task.no || 1} (${dateInfo.dayNumber}.${parseInt(dateInfo.padMonth, 10)})`,
          `${task.no || 1} (${parseInt(dateInfo.dayNumber, 10)}.${parseInt(dateInfo.padMonth, 10)})`,
        ];

        const taskNoStr = (task.no !== undefined && task.no !== null && task.no !== "")
          ? task.no.toString().trim()
          : "1";
        const interNoRegex = new RegExp(`^0*${escapeRegExp(taskNoStr)}([\\s_\\(\\.\\-]|$)`, "i");
        const interChildren = getCachedSubFoldersList(interCatFolder);

        let interTaskFolder = null;
        const cellNote = (rowOffset >= 0 && rowOffset < colFNotes.length) ? (colFNotes[rowOffset][0] || "") : "";
        const interNoteInfo = extractInterNoteInfo(cellNote);
        if (interNoteInfo.interUrl) {
          const existingInterId = extractFolderId(interNoteInfo.interUrl);
          if (existingInterId) {
            // ตรวจสอบอย่างเข้มงวดว่าโฟลเดอร์ INTER เดิมต้องอยู่ในโฟลเดอร์หมวดหมู่ของวันนี้จริง และตรงกับเลขงาน (No.) นี้เท่านั้น
            const matchedChild = interChildren.find(item => item.id === existingInterId);
            if (
              matchedChild &&
              (matchedChild.clean === interTaskNameClean || interNoRegex.test(matchedChild.clean))
            ) {
              interTaskFolder = matchedChild.folder;
              if (interTaskFolder.getName() !== interTaskName) {
                try {
                  interTaskFolder.setName(interTaskName);
                  updateCachedFolderName(interCatFolder, existingInterId, interTaskName);
                } catch (e) {}
              }
            } else {
              Logger.log(`[Guard-INTER] ข้ามลิงก์ INTER เดิม (${existingInterId}) ในแถว ${row} ชีต "${sName}" เพราะไม่ได้อยู่ในโฟลเดอร์ ${dateInfo.interFolderName}/${catInfo.interTarget} หรือไม่ตรงกับเลขงาน ${taskNoStr}`);
            }
          }
        }

        if (!interTaskFolder) {
          interTaskFolder = getOrCreateFolderSmart(interCatFolder, interTaskName, interAliases, {
            taskNo: task.no
          });
          if (interTaskFolder && interTaskFolder.getName() !== interTaskName) {
            try {
              interTaskFolder.setName(interTaskName);
              updateCachedFolderName(interCatFolder, interTaskFolder.getId(), interTaskName);
            } catch (e) {}
          }
        }
        interUrl = interTaskFolder ? interTaskFolder.getUrl() : "";
        interFolderId = interTaskFolder ? interTaskFolder.getId() : "";
      }

      const shouldUpdateProduct = task.updateProduct === true && !!(colMap.products && colMap.products > 0);
      const cleanProductVal = (task.product !== undefined && task.product !== null) ? task.product.toString().trim() : "";

      sheetUpdates.push({
        row: row,
        sheetName: sName,
        taskName: finalTaskName,
        thUrl: thUrl,
        interUrl: interUrl,
        clearNoteIfEmpty: true,
        updateProduct: shouldUpdateProduct,
        product: shouldUpdateProduct ? cleanProductVal : undefined,
      });

      const resultItem = {
        sheetName: sName,
        row: row,
        taskName: finalTaskName,
        thFolderUrl: thUrl,
        thFolderId: thFolderId,
        interFolderUrl: interUrl,
        interFolderId: interFolderId,
        status: "เสร็จสิ้น",
      };
      if (shouldUpdateProduct) {
        resultItem.product = cleanProductVal;
      }
      results.push(resultItem);
    }

    lastBatchResult = writeSmartChipsBatchToSheet(ssId, sheet, sheetUpdates, colMap);

    const b64Name = getSafeB64Key(sName.trim(), 35);
    verToPut["SHEET_VER_" + b64Name] = nowVerStr;
  }

  try {
    if (Object.keys(verToPut).length > 0) {
      scriptCache.putAll(verToPut, 21600);
    }
  } catch (e) {}

  return {
    success: true,
    smartChipResult: lastBatchResult,
    message: lastBatchResult && !lastBatchResult.success
      ? `สร้างโฟลเดอร์สำเร็จ แต่วางชิปไม่สำเร็จ: ${lastBatchResult.error}`
      : `สร้างโฟลเดอร์ TH & INTER และวาง Smart Chip สำเร็จ ${results.length} รายการ`,
    updatedTasks: results,
  };
}

function doGet(e) {
  try {
    const action = e.parameter.action || "getTasks";

    let data;
    if (action === "getMetadata") {
      const force = e.parameter.force === "true";
      data = getInitialMetadata(force);
    } else if (action === "getSheets") {
      const sheetNames = getSheetNamesFast(null);
      data = { success: true, sheets: sheetNames };
    } else if (action === "getMatchingSheets") {
      const assignee = e.parameter.assignee || "";
      const sheet = e.parameter.sheet || "";
      data = getMatchingSheetsForStaff(assignee, sheet);
    } else if (action === "getTasks") {
      const assignee = e.parameter.assignee || "";
      const sheet = e.parameter.sheet || "";
      const pendingOnly = e.parameter.pendingOnly === "true";
      const force = e.parameter.force === "true";
      const knownHashes = e.parameter.knownHashes || "";
      data = getStaffTasks(assignee, sheet, pendingOnly, force, knownHashes);
    } else if (action === "resolveBrief") {
      const title = e.parameter.title || "";
      const force = e.parameter.force === "true";
      const slideUrl = resolveBriefSlideUrl(title, force);
      data = { success: true, url: slideUrl };
    } else if (action === "fixSmartChips") {
      const sheetName = e.parameter.sheet || "";
      const rowsParam = e.parameter.rows || "";
      const rows = rowsParam ? rowsParam.split(",").map(Number).filter(Boolean) : [];
      data = convertSheetLinksToSmartChips(sheetName, rows);
    } else if (action === "repairLinks") {
      const sheetName = e.parameter.sheet || "";
      data = repairMissingThLinks(sheetName);
    } else {
      data = { success: false, error: "Invalid action" };
    }

    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ 
      success: false, 
      error: err.toString(),
      message: err.toString()
    }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function repairMissingThLinks(sheetName) {
  const ss = getFastActiveSpreadsheet();
  const sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getActiveSheet();
  if (!sheet) return { success: false, error: "ไม่พบแผ่นงาน: " + sheetName };

  const lastRow = sheet.getLastRow();
  if (lastRow < CONFIG.DATA_START_ROW) {
    return { success: true, count: 0, message: "ไม่มีข้อมูลงาน" };
  }

  const { thFolder } = getMonthlyRootFolders(sheet);
  const dateInfo = parseDateFormats(sheet.getName());
  const thDateAliases = [
    sheet.getName(),
    `${dateInfo.dayNumber} ${dateInfo.thMonth} ${dateInfo.thYear}`,
    `${dateInfo.padDay} ${dateInfo.thMonth} ${dateInfo.thYear}`,
    `${dateInfo.dayNumber} ${dateInfo.thMonth}`,
    `${dateInfo.padDay} ${dateInfo.thMonth}`
  ];
  const thDateFolder = getOrCreateFolderSmart(thFolder, dateInfo.thFolderName, thDateAliases, {
    isDate: true,
    dayNumber: dateInfo.dayNumber,
    monthKeywords: [dateInfo.thMonth, dateInfo.padMonth]
  });

  const colMap = getSheetColumnMap(sheet);
  const minCol = Math.min(colMap.category, colMap.no, colMap.upload);
  const maxCol = Math.max(colMap.category, colMap.no, colMap.upload);
  const catIdx = colMap.category - minCol;
  const noIdx = colMap.no - minCol;
  const uploadIdx = colMap.upload - minCol;

  const numRows = lastRow - CONFIG.DATA_START_ROW + 1;
  const batchRange = sheet.getRange(CONFIG.DATA_START_ROW, minCol, numRows, maxCol - minCol + 1);
  const batchValues = batchRange.getValues();
  const batchNotes = batchRange.getNotes();
  const batchRichTexts = batchRange.getRichTextValues();
  const batchFormulas = batchRange.getFormulas();

  const updates = [];
  const thCatCache = {};

  let currentCategory = "";
  for (let r = CONFIG.DATA_START_ROW; r <= lastRow; r++) {
    const idx = r - CONFIG.DATA_START_ROW;
    const catVal = batchValues[idx][catIdx];
    if (catVal && catVal.toString().trim() !== "") {
      currentCategory = catVal.toString().trim();
    }

    const noVal = batchValues[idx][noIdx] || "";
    const text = (batchValues[idx][uploadIdx] || "").toString().trim();
    const note = batchNotes[idx][uploadIdx] || "";
    const rich = batchRichTexts[idx][uploadIdx];
    const formula = batchFormulas[idx][uploadIdx];
    const hasLink = (rich && rich.getLinkUrl()) || (formula && formula.includes("HYPERLINK"));

    if (text && (!hasLink || !rich?.getLinkUrl())) {
      const catInfo = getCategoryInfoSmart(currentCategory || "ทั่วไป");
      let thCat = thCatCache[catInfo.thTarget];
      if (!thCat) {
        thCat = getOrCreateFolderSmart(thDateFolder, catInfo.thTarget, [currentCategory], { isCategory: true, keywords: catInfo.keywords });
        thCatCache[catInfo.thTarget] = thCat;
      }

      if (thCat) {
        const existingTaskF = getOrCreateFolderSmart(thCat, text, [text, `${noVal}`, `${noVal}_${catInfo.thTarget}`], { taskNo: noVal });
        if (existingTaskF) {
          const interNoteInfo = extractInterNoteInfo(note);
          const isStaleSheetNote = !!(interNoteInfo.sheetName && interNoteInfo.sheetName !== sheet.getName().trim());
          updates.push({
            row: r,
            sheetName: sheet.getName().trim(),
            taskName: existingTaskF.getName() || text,
            thUrl: existingTaskF.getUrl(),
            interUrl: isStaleSheetNote ? "" : interNoteInfo.interUrl,
            clearNoteIfEmpty: isStaleSheetNote
          });
        }
      }
    }
  }

  if (updates.length > 0) {
    writeSmartChipsBatchToSheet(ss.getId(), sheet, updates, colMap);
    try {
      const scriptCache = CacheService.getScriptCache();
      const b64Name = getSafeB64Key(sheet.getName().trim(), 35);
      scriptCache.put("SHEET_VER_" + b64Name, Date.now().toString(), 21600);
    } catch (e) {}
  }

  return {
    success: true,
    message: `ซ่อมแซมและกู้คืนลิงก์ TH สำเร็จ ${updates.length} รายการ`,
    count: updates.length,
    updates: updates
  };
}

function precreateFoldersBatch(payload) {
  const ss = getFastActiveSpreadsheet();
  const sName = payload.sheetName || "";
  const sheet = ss.getSheetByName(sName);
  if (!sheet) {
    throw new Error(`ไม่พบแผ่นงาน: ${sName}`);
  }

  const { thFolder, interFolder } = getMonthlyRootFolders(sheet);
  if (!thFolder) {
    throw new Error("ไม่พบโฟลเดอร์หลัก TH ในแถวที่ 3 (Col F)");
  }

  const baseDateInfo = parseDateFormats(sName);
  const monthStr = baseDateInfo.thMonth;
  const days = payload.days || [];
  if (!Array.isArray(days) || days.length === 0) {
    throw new Error("ไม่มีวันที่ที่ระบุ");
  }

  const DEFAULT_9_CATEGORIES = [
    "สล็อต",
    "คาสิโน",
    "บอล",
    "มวย",
    "ไก่ชน",
    "วัวชน",
    "กีฬาอื่นๆ",
    "หวย APB",
    "UFA NEWS",
  ];
  const targetCategories = (Array.isArray(payload.categories) && payload.categories.length > 0)
    ? payload.categories
    : DEFAULT_9_CATEGORIES;

  if (interFolder) {
    autoHealMisplacedDateFolders(thFolder, interFolder, null);
  }

  const createdSummary = [];

  for (let d = 0; d < days.length; d++) {
    const day = days[d];
    const dayDateInfo = parseDateFormats(`${day} ${monthStr} ${baseDateInfo.thYear}`);

    const thDateAliases = [
      `${day} ${monthStr}`,
      `${dayDateInfo.dayNumber} ${dayDateInfo.thMonth} ${dayDateInfo.thYear}`,
      `${dayDateInfo.padDay} ${dayDateInfo.thMonth} ${dayDateInfo.thYear}`,
      `${dayDateInfo.dayNumber} ${monthStr} ${dayDateInfo.thYear}`,
      `${dayDateInfo.padDay} ${monthStr} ${dayDateInfo.thYear}`,
      `${dayDateInfo.dayNumber} ${monthStr}`,
      `${dayDateInfo.padDay} ${monthStr}`,
    ];
    const thDateFolder = getOrCreateFolderSmart(thFolder, dayDateInfo.thFolderName, thDateAliases, {
      isDate: true,
      dayNumber: dayDateInfo.dayNumber,
      monthKeywords: [dayDateInfo.thMonth, monthStr, dayDateInfo.padMonth]
    });

    let interDateFolder = null;
    if (interFolder) {
      const interAliases = [
        `${dayDateInfo.interMonth} ${dayDateInfo.dayNumber},${dayDateInfo.engYear}`,
        `${dayDateInfo.interMonth} ${dayDateInfo.padDay},${dayDateInfo.engYear}`,
        `${dayDateInfo.padDay} ${dayDateInfo.interMonth} ${dayDateInfo.engYear}`,
        `${dayDateInfo.dayNumber} ${dayDateInfo.interMonth} ${dayDateInfo.engYear}`
      ];
      interDateFolder = getOrCreateFolderSmart(interFolder, dayDateInfo.interFolderName, interAliases, {
        isDate: true,
        dayNumber: dayDateInfo.dayNumber,
        monthKeywords: [dayDateInfo.interMonth, dayDateInfo.padMonth]
      });
    }

    for (let c = 0; c < targetCategories.length; c++) {
      const catKey = targetCategories[c];
      const catInfo = getCategoryInfoSmart(catKey);

      if (thDateFolder) {
        getOrCreateFolderSmart(thDateFolder, catInfo.thTarget, [catKey, catInfo.interTarget], {
          isCategory: true,
          keywords: catInfo.keywords
        });
      }

      if (interDateFolder) {
        getOrCreateFolderSmart(interDateFolder, catInfo.interTarget, [catInfo.thTarget, catKey], {
          isCategory: true,
          keywords: catInfo.keywords
        });
      }
    }

    createdSummary.push({
      day: day,
      thFolder: dayDateInfo.thFolderName,
      interFolder: dayDateInfo.interFolderName,
      categoriesCount: targetCategories.length
    });
  }

  return {
    success: true,
    message: `สร้างโครงสร้างโฟลเดอร์วันที่ (${days.join(", ")}) พร้อม ${targetCategories.length} หมวดหมู่เรียบร้อยแล้ว`,
    processedDays: days,
    count: createdSummary.length,
    summary: createdSummary
  };
}

/**
 * อ่านค่า Header แบบไม่สนตัวพิมพ์เล็ก-ใหญ่ (รองรับทั้ง getAllHeaders และ getHeaders)
 */
function getHeaderCaseInsensitive(headersObj, targetName) {
  if (!headersObj || !targetName) return "";
  const lowerTarget = targetName.toLowerCase();
  const keys = Object.keys(headersObj);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lowerTarget) {
      const val = headersObj[keys[i]];
      return Array.isArray(val) ? String(val[0] || "") : String(val || "");
    }
  }
  return "";
}

/**
 * ตรวจสอบว่า error จาก Google Drive API เป็นแบบชั่วคราว/Rate Limit ที่ควร Retry อัตโนมัติหรือไม่
 */
function isTransientDriveSessionError(statusCode, bodyText) {
  if (statusCode === 429 || statusCode === 500 || statusCode === 502 || statusCode === 503 || statusCode === 504) {
    return true;
  }
  if (statusCode !== 403) return false;
  const lower = String(bodyText || "").toLowerCase();
  if (lower.includes("storagequotaexceeded") || lower.includes("storage quota")) {
    return false;
  }
  return (
    lower.includes("ratelimitexceeded") ||
    lower.includes("userratelimitexceeded") ||
    lower.includes("sharingratelimitexceeded") ||
    lower.includes("quota exceeded for quota metric") ||
    lower.includes("rate limit")
  );
}

/**
 * แปลข้อความ Error จาก Google Drive API เป็นภาษาไทยที่เข้าใจง่าย
 */
function translateDriveUploadSessionError(statusCode, bodyText, isPatch) {
  let rawMessage = "";
  let reason = "";
  try {
    const parsed = JSON.parse(bodyText || "{}");
    if (parsed && parsed.error) {
      rawMessage = parsed.error.message || "";
      if (Array.isArray(parsed.error.errors) && parsed.error.errors.length > 0) {
        reason = parsed.error.errors[0].reason || "";
      }
    }
  } catch (e) {}

  const combined = `${reason} ${rawMessage} ${bodyText || ""}`.toLowerCase();
  if (
    statusCode === 429 ||
    combined.includes("ratelimitexceeded") ||
    combined.includes("userratelimitexceeded") ||
    combined.includes("sharingratelimitexceeded") ||
    combined.includes("quota exceeded for quota metric") ||
    combined.includes("rate limit")
  ) {
    return "Google Drive จำกัดความถี่ชั่วคราว (Rate Limit) ระบบจะลองใหม่อัตโนมัติหรือกรุณากดลองใหม่อีกครั้ง";
  }
  if (combined.includes("storagequotaexceeded") || combined.includes("storage quota")) {
    return "พื้นที่ Google Drive ของบัญชีที่ Deploy Apps Script เต็มแล้ว";
  }
  if (isPatch && (statusCode === 403 || combined.includes("insufficient"))) {
    return "ไม่มีสิทธิ์แก้ไขทับไฟล์เดิมใน Drive (ไฟล์นี้อาจเป็นของบัญชีอื่น) — ลองสลับเป็นโหมด 'แยกไฟล์ (_V2)' แทน";
  }
  if (statusCode === 403 || statusCode === 404 || combined.includes("notfound") || combined.includes("insufficient")) {
    return "ไม่มีสิทธิ์เข้าถึงหรือหาโฟลเดอร์ปลายทางไม่พบ";
  }
  if (statusCode === 401) {
    return "สิทธิ์ OAuth ของ Apps Script หมดอายุหรือไม่ครบ (กรุณาเปิดสิทธิ์ Drive ใหม่ใน Apps Script)";
  }
  if (rawMessage) {
    return `Google Drive แจ้งข้อผิดพลาด (${statusCode}): ${rawMessage}`;
  }
  return `ไม่สามารถสร้าง Upload Session ได้ (HTTP ${statusCode})`;
}

/**
 * ดึงรายชื่อไฟล์ที่มีอยู่แล้วในโฟลเดอร์ Google Drive (TH & INTER) พร้อมจำนวน Revision (V.1, V.2, ...)
 */
function listFolderFilesBatch(payload) {
  const folders = Array.isArray(payload && payload.folders) ? payload.folders : [];
  if (folders.length === 0) {
    return {
      success: false,
      error: "ไม่มีรายการโฟลเดอร์สำหรับตรวจสอบไฟล์",
      message: "ไม่มีรายการโฟลเดอร์สำหรับตรวจสอบไฟล์",
    };
  }

  const token = getFastOAuthToken();
  const out = {};
  const listRequests = [];
  const listMeta = [];

  for (let i = 0; i < folders.length; i++) {
    const item = folders[i] || {};
    const key = String(item.key || `folder_${i}`);
    const folderId = extractFolderId(String(item.folderId || item.folderUrl || ""));
    if (!folderId) {
      out[key] = { folderId: "", files: [], error: "Folder ID ไม่ถูกต้อง" };
      continue;
    }

    const q = `'${folderId}' in parents and trashed=false`;
    const url =
      "https://www.googleapis.com/drive/v3/files?q=" +
      encodeURIComponent(q) +
      "&fields=" +
      encodeURIComponent("files(id,name,size,modifiedTime,mimeType,capabilities(canEdit))") +
      "&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true";

    listRequests.push({
      url: url,
      method: "get",
      headers: { Authorization: "Bearer " + token },
      muteHttpExceptions: true,
    });
    listMeta.push({ key: key, folderId: folderId });
  }

  const revisionRequests = [];
  const revisionMeta = [];

  if (listRequests.length > 0) {
    const listResponses = UrlFetchApp.fetchAll(listRequests);
    for (let r = 0; r < listResponses.length; r++) {
      const meta = listMeta[r];
      const res = listResponses[r];
      const statusCode = res.getResponseCode();
      const bodyText = res.getContentText ? res.getContentText() : "";

      if (statusCode < 200 || statusCode >= 300) {
        out[meta.key] = {
          folderId: meta.folderId,
          files: [],
          error: translateDriveUploadSessionError(statusCode, bodyText, false),
        };
        continue;
      }

      let parsed = {};
      try {
        parsed = JSON.parse(bodyText || "{}");
      } catch (e) {}

      const rawFiles = Array.isArray(parsed.files) ? parsed.files : [];
      const cleanFiles = [];
      for (let f = 0; f < rawFiles.length; f++) {
        const rf = rawFiles[f];
        if (!rf || rf.mimeType === "application/vnd.google-apps.folder") continue;
        const fileObj = {
          id: String(rf.id || ""),
          name: String(rf.name || ""),
          size: parseInt(rf.size, 10) || 0,
          modifiedTime: String(rf.modifiedTime || ""),
          mimeType: String(rf.mimeType || ""),
          canEdit: Boolean(rf.capabilities && rf.capabilities.canEdit !== false),
          versionCount: 1,
        };
        cleanFiles.push(fileObj);

        // ดึงจำนวน Revision แบบขนาน (จำกัดไม่เกิน 30 ไฟล์ต่อโฟลเดอร์เพื่อความเร็ว)
        if (fileObj.id && cleanFiles.length <= 30) {
          revisionRequests.push({
            url:
              "https://www.googleapis.com/drive/v3/files/" +
              encodeURIComponent(fileObj.id) +
              "/revisions?fields=revisions(id)&pageSize=100",
            method: "get",
            headers: { Authorization: "Bearer " + token },
            muteHttpExceptions: true,
          });
          revisionMeta.push(fileObj);
        }
      }

      out[meta.key] = {
        folderId: meta.folderId,
        files: cleanFiles,
        error: "",
      };
    }
  }

  if (revisionRequests.length > 0) {
    try {
      const revResponses = UrlFetchApp.fetchAll(revisionRequests);
      for (let i = 0; i < revResponses.length; i++) {
        const res = revResponses[i];
        if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
          try {
            const parsed = JSON.parse(res.getContentText() || "{}");
            if (Array.isArray(parsed.revisions) && parsed.revisions.length > 0) {
              revisionMeta[i].versionCount = parsed.revisions.length;
            }
          } catch (e) {}
        }
      }
    } catch (eRev) {
      Logger.log("[listFolderFilesBatch] revision fetch fallback: " + eRev.message);
    }
  }

  return {
    success: true,
    folders: out,
  };
}

/**
 * สร้าง Google Drive Resumable Upload Session URL แบบขนาน (UrlFetchApp.fetchAll)
 * รองรับทั้งการอัปไฟล์ใหม่ (POST) และการอัปทับไฟล์เดิมเป็น Revision ใหม่ V.2/V.3/V.4 (PATCH)
 */
function createUploadSessionsBatch(payload) {
  const files = Array.isArray(payload && payload.files) ? payload.files : [];
  if (files.length === 0) {
    return {
      success: false,
      error: "ไม่มีรายการไฟล์สำหรับสร้าง Upload Session",
      message: "ไม่มีรายการไฟล์สำหรับสร้าง Upload Session",
    };
  }

  const origin = payload && typeof payload.origin === "string" ? payload.origin.trim() : "";
  const token = getFastOAuthToken();
  const createEndpoint = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true";

  const results = new Array(files.length);
  const fetchRequests = [];
  const fetchIndices = [];

  for (let i = 0; i < files.length; i++) {
    const item = files[i] || {};
    const clientId = String(item.clientId || `file_${i}`);
    const folderId = extractFolderId(String(item.folderId || item.folderUrl || ""));
    const replaceFileId = extractFolderId(String(item.replaceFileId || ""));
    const isPatch = Boolean(replaceFileId);
    const fileName = String(item.fileName || "").trim();
    const mimeType = String(item.mimeType || "application/octet-stream").trim() || "application/octet-stream";
    const fileSize = Math.max(0, parseInt(item.fileSize, 10) || 0);

    if (!isPatch && !folderId) {
      results[i] = {
        clientId: clientId,
        success: false,
        sessionUri: "",
        corsOriginEchoed: "",
        error: "ไม่พบ Folder ID ปลายทางที่ถูกต้อง",
      };
      continue;
    }

    if (!fileName) {
      results[i] = {
        clientId: clientId,
        success: false,
        sessionUri: "",
        corsOriginEchoed: "",
        error: "ชื่อไฟล์ว่างเปล่า",
      };
      continue;
    }

    const reqHeaders = {
      Authorization: "Bearer " + token,
      "X-Upload-Content-Type": mimeType,
      "X-Upload-Content-Length": String(fileSize),
    };
    if (origin) {
      reqHeaders["Origin"] = origin;
    }

    const endpoint = isPatch
      ? "https://www.googleapis.com/upload/drive/v3/files/" +
        encodeURIComponent(replaceFileId) +
        "?uploadType=resumable&supportsAllDrives=true"
      : createEndpoint;

    // PATCH ห้ามส่งฟิลด์ parents ใน payload (Drive API v3 ไม่อนุญาต)
    const metadataPayload = isPatch
      ? { name: fileName }
      : { name: fileName, parents: [folderId] };

    fetchRequests.push({
      url: endpoint,
      method: isPatch ? "patch" : "post",
      contentType: "application/json; charset=UTF-8",
      headers: reqHeaders,
      payload: JSON.stringify(metadataPayload),
      muteHttpExceptions: true,
    });
    fetchIndices.push({ index: i, clientId: clientId, isPatch: isPatch });
  }

  if (fetchRequests.length > 0) {
    let pendingIndices = [];
    for (let r = 0; r < fetchRequests.length; r++) {
      pendingIndices.push(r);
    }

    const MAX_SESSION_RETRY_ATTEMPTS = 2;
    for (let attempt = 0; attempt <= MAX_SESSION_RETRY_ATTEMPTS && pendingIndices.length > 0; attempt++) {
      if (attempt > 0) {
        Utilities.sleep(800 * attempt + Math.floor(Math.random() * 400));
      }

      const attemptRequests = pendingIndices.map((idx) => fetchRequests[idx]);
      const responses = UrlFetchApp.fetchAll(attemptRequests);
      const nextRetryIndices = [];

      for (let k = 0; k < responses.length; k++) {
        const reqIdx = pendingIndices[k];
        const meta = fetchIndices[reqIdx];
        const res = responses[k];
        const statusCode = res.getResponseCode();
        const resHeaders = res.getAllHeaders ? res.getAllHeaders() : res.getHeaders();
        const sessionUri = getHeaderCaseInsensitive(resHeaders, "location");
        const corsOriginEchoed = getHeaderCaseInsensitive(resHeaders, "access-control-allow-origin");

        if (statusCode >= 200 && statusCode < 300 && sessionUri) {
          results[meta.index] = {
            clientId: meta.clientId,
            success: true,
            sessionUri: sessionUri,
            corsOriginEchoed: corsOriginEchoed,
            error: "",
          };
        } else {
          const bodyText = res.getContentText ? res.getContentText() : "";
          if (attempt < MAX_SESSION_RETRY_ATTEMPTS && isTransientDriveSessionError(statusCode, bodyText)) {
            nextRetryIndices.push(reqIdx);
            continue;
          }
          results[meta.index] = {
            clientId: meta.clientId,
            success: false,
            sessionUri: "",
            corsOriginEchoed: corsOriginEchoed,
            error: translateDriveUploadSessionError(statusCode, bodyText, meta.isPatch),
          };
        }
      }

      pendingIndices = nextRetryIndices;
    }
  }

  return {
    success: true,
    sessions: results,
  };
}

function doPost(e) {
  try {
    const postData = JSON.parse(e.postData.contents);
    const action = postData.action || "createFolders";

    let data;
    if (action === "createFolders") {
      data = createFoldersAndSyncBatch(postData);
    } else if (action === "listFolderFiles") {
      data = listFolderFilesBatch(postData);
    } else if (action === "createUploadSessions") {
      data = createUploadSessionsBatch(postData);
    } else if (action === "updateProducts") {
      data = updateProductsBatch(postData);
    } else if (action === "precreateFoldersBatch") {
      data = precreateFoldersBatch(postData);
    } else if (action === "fixSmartChips") {
      data = convertSheetLinksToSmartChips(postData.sheetName, postData.rows);
    } else if (action === "repairLinks") {
      data = repairMissingThLinks(postData.sheetName);
    } else {
      data = { success: false, error: "Invalid POST action" };
    }

    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ 
      success: false, 
      error: err.toString(),
      message: err.toString()
    }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}