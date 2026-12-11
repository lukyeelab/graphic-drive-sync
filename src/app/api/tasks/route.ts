import { NextRequest, NextResponse } from "next/server";
import { getTasksQuerySchema } from "@/lib/validations/task";

interface CacheEntry {
  data: any;
  timestamp: number;
}

const serverTasksCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 15000; // แคชฝั่งเซิร์ฟเวอร์ 15 วินาทีเพื่อป้องกันยิงซ้ำติดๆ กัน แต่รับประกันความสดใหม่ Realtime

// ฟังก์ชันจัดเรียงแท็บวันที่ (เช่น 15 พย -> 1 พย -> 31 ตค -> 1 ตค)
function sortThaiDateSheets(sheets: string[]): string[] {
  const monthWeights: Record<string, number> = {
    ธค: 12, ธันวา: 12, ธันวาคม: 12,
    พย: 11, พฤศจิกา: 11, พฤศจิกายน: 11,
    ตค: 10, ตุลา: 10, ตุลาคม: 10,
    กย: 9, กันยา: 9, กันยายน: 9,
    สค: 8, สิงหา: 8, สิงหาคม: 8,
    กค: 7, กรกฎา: 7, กรกฎาคม: 7,
    มิย: 6, มิถุนา: 6, มิถุนายน: 6,
    พค: 5, พฤษภา: 5, พฤษภาคม: 5,
    เมย: 4, เมษา: 4, เมษายน: 4,
    มีค: 3, มีนา: 3, มีนาคม: 3,
    กพ: 2, กุมภา: 2, กุมภาพันธ์: 2,
    มค: 1, มกรา: 1, มกราคม: 1,
  };

  const now = new Date();
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;

  const resolveYear = (rawYrStr?: string, monthWeight?: number): number => {
    if (rawYrStr) {
      let yr = parseInt(rawYrStr, 10);
      if (yr > 2500) yr -= 543;
      else if (yr < 100) yr = yr > 50 ? 2500 + yr - 543 : 2000 + yr;
      return yr;
    }
    if (!monthWeight) return 0;
    // ตรวจจับข้ามปีอัตโนมัติกรณีไม่ได้เขียนปีในชื่อแท็บ (เช่น ปลายปีมีแท็บ ม.ค. หรือ ต้นปีมีแท็บ ธ.ค.)
    if (nowMonth >= 10 && monthWeight <= 3) return nowYear + 1;
    if (nowMonth <= 3 && monthWeight >= 10) return nowYear - 1;
    return nowYear;
  };

  return [...sheets].sort((a, b) => {
    const parse = (str: string) => {
      const clean = str.trim();
      const slashMatch = clean.match(/^(\d{1,2})[\/\-\.](\d{1,2})(?:[\/\-\.](\d{2,4}))?/);
      if (slashMatch) {
        const day = parseInt(slashMatch[1], 10);
        const monthWeight = parseInt(slashMatch[2], 10);
        const year = resolveYear(slashMatch[3], monthWeight);
        return { day, monthWeight, year, raw: str };
      }

      const match = clean.match(/^(\d+)\s*([^\d\s]+)?(?:\s*(\d{2,4}))?/);
      if (!match) return { day: 0, monthWeight: 0, year: 0, raw: str };
      const day = parseInt(match[1], 10);
      const mStr = (match[2] || "").replace(/\./g, "").trim();
      const monthWeight = monthWeights[mStr] || 0;
      const year = resolveYear(match[3], monthWeight);
      return { day, monthWeight, year, raw: str };
    };

    const pA = parse(a);
    const pB = parse(b);

    if (pA.year !== pB.year && pA.year > 0 && pB.year > 0) {
      return pB.year - pA.year; // ปีล่าสุดขึ้นก่อน (2570 > 2569)
    }
    if (pA.monthWeight !== pB.monthWeight) {
      return pB.monthWeight - pA.monthWeight; // เดือนล่าสุดขึ้นก่อน (พย > ตค)
    }
    return pB.day - pA.day; // วันที่ล่าสุดขึ้นก่อน (15 > 1)
  });
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "getTasks";
    const sheet = searchParams.get("sheet") || "ALL";
    const assignee = searchParams.get("assignee") || "";
    const pendingOnly = searchParams.get("pendingOnly") || "true";

    const validation = getTasksQuerySchema.safeParse({
      action,
      sheet,
      assignee,
      pendingOnly,
    });

    if (!validation.success) {
      return NextResponse.json(
        { success: false, errors: validation.error.flatten() },
        { status: 400 }
      );
    }

    const gasUrl = process.env.GAS_API_URL;
    if (!gasUrl || gasUrl.trim() === "") {
      return NextResponse.json(
        {
          success: false,
          error: "ยังไม่ได้ระบุ GAS_API_URL ในไฟล์ .env.local",
        },
        { status: 500 }
      );
    }

    // กรณีขอ Metadata (รายชื่อแผ่นงาน + รายชื่อพนักงาน)
    if (action === "getMetadata") {
      const force = searchParams.get("force") === "true";
      // 1. ลองเรียก action=getMetadata จาก GAS
      let targetUrl = new URL(gasUrl);
      targetUrl.searchParams.set("action", "getMetadata");
      if (force) {
        targetUrl.searchParams.set("force", "true");
      }

      let res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
      });

      let jsonText = await res.text();
      let metadataResult: any = null;
      try {
        metadataResult = JSON.parse(jsonText);
      } catch {
        // fallback
      }

      // ถ้า GAS รองรับ getMetadata สำเร็จ
      if (metadataResult && metadataResult.success && metadataResult.sheetNames) {
        metadataResult.sheetNames = sortThaiDateSheets(metadataResult.sheetNames);
        return NextResponse.json(metadataResult);
      }

      // 2. Fallback: ถ้า GAS ยังเป็นเวอร์ชันเดิมที่รองรับแค่ action=getSheets
      targetUrl = new URL(gasUrl);
      targetUrl.searchParams.set("action", "getSheets");

      res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
      });

      jsonText = await res.text();
      let sheetsData: any = {};
      try {
        sheetsData = JSON.parse(jsonText);
      } catch (err) {
        return NextResponse.json(
          { success: false, error: "ไม่สามารถดึงข้อมูลแผ่นงานจาก Google Sheets ได้" },
          { status: 502 }
        );
      }

      const rawSheets: string[] = (sheetsData.sheets || []).filter((s: string) => s !== "TEM");
      const sortedSheets = sortThaiDateSheets(rawSheets);

      // ดึงรายชื่อพนักงานจากแผ่นงานล่าสุด
      const sampleSheet = sortedSheets[0] || "";
      let staffList: string[] = [
        "ลูกหยี", "บอย", "วิน", "ปั้ม", "แม็กซ์", "เจมมี่", "เบียร์",
        "อีฟ", "เอิร์น", "ปอ", "พรีม", "แบงค์", "ปอนด์", "จ๊อบ",
        "แพท", "กิ๊ก", "ภา", "เค้ก", "พี่นาย", "เม่น", "นิว", "มายด์", "เอ้"
      ];

      if (sampleSheet) {
        try {
          const taskUrl = new URL(gasUrl);
          taskUrl.searchParams.set("action", "getTasks");
          taskUrl.searchParams.set("sheet", sampleSheet);
          const taskRes = await fetch(taskUrl.toString(), { redirect: "follow", cache: "no-store" });
          const taskJson = await taskRes.json();
          if (taskJson.tasks && Array.isArray(taskJson.tasks)) {
            const foundAssignees = taskJson.tasks
              .map((t: any) => t.assignee?.trim())
              .filter((name: string) => name && name !== "-" && name !== "ผู้รับงาน");
            const merged = Array.from(new Set(["ลูกหยี", ...staffList, ...foundAssignees])).sort();
            staffList = merged;
          }
        } catch {
          // ใช้ default
        }
      }

      return NextResponse.json({
        success: true,
        sheetNames: sortedSheets,
        staffList: staffList,
      });
    }

    // กรณีแปลงลิงก์ในชีตให้เป็น Smart Chip (action=fixSmartChips)
    if (action === "fixSmartChips") {
      const rowsParam = searchParams.get("rows") || "";
      const targetUrl = new URL(gasUrl);
      targetUrl.searchParams.set("action", "fixSmartChips");
      targetUrl.searchParams.set("sheet", sheet);
      if (rowsParam) targetUrl.searchParams.set("rows", rowsParam);

      const res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
      });

      const responseText = await res.text();
      try {
        const data = JSON.parse(responseText);
        return NextResponse.json(data);
      } catch {
        return NextResponse.json(
          { success: false, error: "Google Apps Script ตอบกลับไม่ใช่ JSON: " + responseText.slice(0, 200) },
          { status: 502 }
        );
      }
    }

    // กรณีค้นหาแผ่นงานที่มีงานของพนักงานคนนั้น (action=getMatchingSheets)
    if (action === "getMatchingSheets") {
      const targetUrl = new URL(gasUrl);
      targetUrl.searchParams.set("action", "getMatchingSheets");
      targetUrl.searchParams.set("assignee", assignee);
      targetUrl.searchParams.set("sheet", sheet);

      const res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
      });

      const responseText = await res.text();
      try {
        const data = JSON.parse(responseText);
        return NextResponse.json(data);
      } catch {
        return NextResponse.json(
          { success: false, error: "Google Apps Script ตอบกลับไม่ใช่ JSON: " + responseText.slice(0, 200) },
          { status: 502 }
        );
      }
    }

    // กรณีดึงรายการงาน (action=getTasks)
    const isForce = searchParams.get("force") === "true";
    const knownHashes = searchParams.get("knownHashes") || "";
    if (isForce) {
      serverTasksCache.clear();
    }

    const sheetParam = sheet || "ALL";
    const requestedSheets = sheetParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    // หากมี knownHashes ให้ส่งไปตรวจสอบที่ GAS ตรงๆ โดยไม่ใช้ serverTasksCache เพื่อทำ Delta Sync ที่แม่นยำ
    const cacheKey = `tasks_${[...requestedSheets].sort().join(",")}_${assignee || "ALL"}_${pendingOnly}`;
    const cachedEntry = serverTasksCache.get(cacheKey);

    if (!isForce && !knownHashes && cachedEntry && Date.now() - cachedEntry.timestamp < CACHE_TTL_MS) {
      return NextResponse.json(cachedEntry.data);
    }

    let allRawTasks: any[] = [];
    let responseUnchangedSheets: string[] = [];
    let responseChecksums: Record<string, string> = {};
    let isSuccess = false;

    // 1. กรณีเลือก "ALL" หรือไม่ได้ระบุ
    if (requestedSheets.includes("ALL") || requestedSheets.length === 0) {
      console.log(`[API /tasks] Calling GAS for sheet=ALL, assignee=${assignee}...`);
      const t0 = Date.now();
      const targetUrl = new URL(gasUrl);
      targetUrl.searchParams.set("action", action);
      targetUrl.searchParams.set("sheet", "ALL");
      targetUrl.searchParams.set("assignee", assignee);
      targetUrl.searchParams.set("pendingOnly", "false");
      if (isForce) targetUrl.searchParams.set("force", "true");
      if (!isForce && knownHashes) targetUrl.searchParams.set("knownHashes", knownHashes);

      const res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
      });

      console.log(`[API /tasks] GAS fetch finished in ${Date.now() - t0}ms, status=${res.status}`);
      const responseText = await res.text();
      try {
        const data = JSON.parse(responseText);
        if (data && data.success) {
          if (Array.isArray(data.tasks)) allRawTasks = data.tasks;
          if (Array.isArray(data.unchangedSheets)) responseUnchangedSheets = data.unchangedSheets;
          if (data.checksums && typeof data.checksums === "object") responseChecksums = data.checksums;
          isSuccess = true;
        }
      } catch (e: any) {
        console.error("[API /tasks] JSON parse error:", e);
      }
    } 
    // 2. กรณีเลือกแผ่นงานเดียว หรือส่งหลายแผ่นงานพร้อมกัน (รวมถึง Delta Sync)
    else {
      // หากมี knownHashes หรือ Force ให้ยิงรวมชุดเดียวไปที่ GAS เลย
      const targetUrl = new URL(gasUrl);
      targetUrl.searchParams.set("action", action);
      targetUrl.searchParams.set("sheet", requestedSheets.join(","));
      targetUrl.searchParams.set("assignee", assignee);
      targetUrl.searchParams.set("pendingOnly", "false");
      if (isForce) targetUrl.searchParams.set("force", "true");
      if (!isForce && knownHashes) targetUrl.searchParams.set("knownHashes", knownHashes);

      const res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
      });

      const responseText = await res.text();
      try {
        const data = JSON.parse(responseText);
        if (data && data.success) {
          if (Array.isArray(data.tasks)) allRawTasks = data.tasks;
          if (Array.isArray(data.unchangedSheets)) responseUnchangedSheets = data.unchangedSheets;
          if (data.checksums && typeof data.checksums === "object") responseChecksums = data.checksums;
          isSuccess = true;
        }
      } catch (e) {
        console.error("[API /tasks] JSON parse error:", e);
      }
    }

    if (isSuccess) {
      // กรองความซ้ำซ้อนของงานตาม sheetName และ row
      const seenKeys = new Set<string>();
      let tasks = allRawTasks.filter((t: any) => {
        const key = `${t.sheetName}_${t.row}`;
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        return true;
      });

      // จัดการลิงก์ใบบรีฟ โดยคง URL ต้นฉบับทุกชนิด (Slides #slide=, .pptx, Docs, Sheets, PDF, Drive Folder, Canva)
      // และไม่สร้างปุ่ม "ใบบรีฟ" ปลอมเมื่อแถวไม่มีลิงก์/ชื่อบรีฟจริง
      const isGenericBriefLabel = (val: string) => {
        const c = val.trim().toLowerCase();
        return !c || c === "-" || c === "–" || c === "—" || c === "ใบบรีฟ" || c === "บรีฟ" || c === "brief";
      };

      tasks = tasks.map((t: any) => {
        let briefLink = (t.briefLink || "").trim();
        let briefTitle = (t.briefTitle || "").trim();

        if (briefLink === "-" || briefLink === "–" || briefLink === "—") {
          briefLink = "";
        }
        if (briefLink.startsWith("docs.google.com/") || briefLink.startsWith("drive.google.com/")) {
          briefLink = "https://" + briefLink;
        }

        const hasDirectUrl =
          briefLink.startsWith("http://") || briefLink.startsWith("https://");

        // หากไม่มีลิงก์ตรงๆ แต่ briefTitle เองเป็น URL ให้ใช้ URL นั้นตรงๆ
        if (!hasDirectUrl) {
          if (briefTitle.startsWith("http://") || briefTitle.startsWith("https://")) {
            briefLink = briefTitle;
          } else if (briefTitle.startsWith("docs.google.com/") || briefTitle.startsWith("drive.google.com/")) {
            briefLink = "https://" + briefTitle;
          } else if (!isGenericBriefLabel(briefTitle)) {
            briefLink = `/api/brief?title=${encodeURIComponent(briefTitle)}&category=${encodeURIComponent(
              t.category || ""
            )}`;
          } else if (!isGenericBriefLabel(briefLink)) {
            briefTitle = briefLink;
            briefLink = `/api/brief?title=${encodeURIComponent(briefTitle)}&category=${encodeURIComponent(
              t.category || ""
            )}`;
          } else {
            briefLink = "";
            briefTitle = "";
          }
        }

        // ตั้งชื่อปุ่มให้กระชับ: ใช้ "ใบบรีฟ" เฉพาะกรณีที่มีลิงก์จริงแต่ชื่อว่างหรือเป็น URL ยาวเท่านั้น
        let displayTitle = briefTitle;
        if (!briefLink) {
          displayTitle = "";
        } else if (
          !displayTitle ||
          displayTitle === "-" ||
          displayTitle.startsWith("http://") ||
          displayTitle.startsWith("https://")
        ) {
          displayTitle = "ใบบรีฟ";
        }

        return {
          ...t,
          briefLink,
          briefTitle: displayTitle,
        };
      });

      // จัดเรียงตามลำดับแถวบนชีตจริงจากบนลงล่างเสมอ (Row 2, 3, 4, 5...)
      // เพื่อให้เลขลำดับงาน (No.) และแถว เรียงถูกต้องเหมือนบนชีต ไม่กลับหัว
      tasks.sort((a: any, b: any) => {
        return (a.row || 0) - (b.row || 0);
      });

      const responsePayload = {
        success: true,
        tasks: tasks,
        totalFound: tasks.length,
        unchangedSheets: responseUnchangedSheets,
        checksums: responseChecksums,
      };

      // บันทึกเข้า Memory Cache เฉพาะผลเต็ม (ห้ามแคชผล Delta Sync ที่มี knownHashes / unchangedSheets เพื่อป้องกันแคชปนเปื้อน)
      if (!knownHashes && responseUnchangedSheets.length === 0) {
        serverTasksCache.set(cacheKey, {
          data: responsePayload,
          timestamp: Date.now(),
        });
      }

      return NextResponse.json(responsePayload);
    }

    return NextResponse.json(
      {
        success: false,
        error: "ไม่สามารถดึงข้อมูลรายการงานจาก Google Sheets ได้ กรุณาลองใหม่อีกครั้ง",
      },
      { status: 502 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 500 }
    );
  }
}
