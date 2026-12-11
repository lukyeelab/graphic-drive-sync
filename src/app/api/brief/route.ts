import { NextRequest, NextResponse } from "next/server";

interface CacheEntry {
  url: string;
  timestamp: number;
}

// แคชหน่วยความจำระดับ Process (2 ชั่วโมง) แยกคีย์ตาม category + title เพื่อป้องกันชนกันข้ามหมวด
const briefCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

function isGenericPlaceholderTitle(val: string): boolean {
  const c = val.trim().toLowerCase();
  return !c || c === "-" || c === "–" || c === "—" || c === "ใบบรีฟ" || c === "บรีฟ" || c === "brief";
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const title = (searchParams.get("title") || "").trim();
    const category = (searchParams.get("category") || "").trim();
    const force = searchParams.get("force") === "true";

    if (force) {
      briefCache.clear();
    }

    if (isGenericPlaceholderTitle(title)) {
      return NextResponse.redirect("https://docs.google.com/presentation/", 307);
    }

    // 0. ถ้า title เป็น URL อยู่แล้ว ให้ redirect ตรงตาม URL เดิม (ไม่แปลงชนิดไฟล์มั่ว)
    if (title.startsWith("http://") || title.startsWith("https://")) {
      return NextResponse.redirect(title, 307);
    }
    if (title.startsWith("docs.google.com/") || title.startsWith("drive.google.com/")) {
      return NextResponse.redirect(`https://${title}`, 307);
    }

    // ทำความสะอาดชื่อคำค้นหา: ลบ extension, emoji (รวม \uFE0F และ \u200D), คำนำหน้า
    const cleanSearch = title
      .replace(/\.(pptx?|pdf|docx?|xlsx?)$/i, "")
      .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, "")
      .replace(/^(ใบบรีฟ|บรีฟ)\s*[:\-–—]?\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();

    if (isGenericPlaceholderTitle(cleanSearch)) {
      return NextResponse.redirect("https://docs.google.com/presentation/", 307);
    }

    const cacheKey = `${category.toLowerCase()}::${cleanSearch.toLowerCase()}`;

    // 1. ตรวจสอบ In-Memory Cache ก่อนเสมอ (0ms Redirect) หากไม่ได้ระบุ force
    if (!force) {
      const cached = briefCache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return NextResponse.redirect(cached.url, 307);
      }
    }

    // 2. เรียก Apps Script action=resolveBrief เพื่อค้นหาไฟล์จริงใน Drive (รองรับทั้ง Slides, .pptx, Docs, Sheets, PDF)
    const gasUrl = process.env.GAS_API_URL;
    if (gasUrl) {
      try {
        const targetUrl = new URL(gasUrl);
        targetUrl.searchParams.set("action", "resolveBrief");
        targetUrl.searchParams.set("title", cleanSearch);
        if (category) targetUrl.searchParams.set("category", category);
        if (force) targetUrl.searchParams.set("force", "true");

        const res = await fetch(targetUrl.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
          redirect: "follow",
          cache: "no-store",
        });

        if (res.ok) {
          const data = (await res.json()) as { success?: boolean; url?: string };
          if (data && data.success && typeof data.url === "string" && data.url.trim()) {
            const resolvedUrl = data.url.trim();
            if (resolvedUrl.startsWith("http://") || resolvedUrl.startsWith("https://")) {
              briefCache.set(cacheKey, { url: resolvedUrl, timestamp: Date.now() });
              return NextResponse.redirect(resolvedUrl, 307);
            }
          }
        }
      } catch (err) {
        console.error("Brief resolver GAS fetch error:", err);
      }
    }

    // 3. Fallback: เปิดการค้นหาใน Google Drive/Slides (ไม่ล็อก /u/0/ เผื่อใช้บัญชีอื่น)
    const query = cleanSearch || category;
    const slidesSearchUrl = `https://docs.google.com/presentation/?q=${encodeURIComponent(query)}`;
    return NextResponse.redirect(slidesSearchUrl, 307);
  } catch (error: unknown) {
    const errObj = error as { digest?: string } | null;
    if (errObj?.digest === "NEXT_PRERENDER_INTERRUPTED" || errObj?.digest?.startsWith("NEXT_")) {
      throw error;
    }
    console.error("Brief API route error:", error);
    return NextResponse.redirect("https://docs.google.com/presentation/", 307);
  }
}
