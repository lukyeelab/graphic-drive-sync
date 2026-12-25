import { NextRequest, NextResponse } from "next/server";
import { updateProductsBatchRequestSchema } from "@/lib/validations/task";
import { invalidateServerTasksCache } from "@/lib/serverTasksCache";

export const maxDuration = 120;

const GAS_PRODUCTS_TIMEOUT_MS = 115_000;

interface GasProductsResponse {
  success?: boolean;
  message?: string;
  error?: string;
  updatedTasks?: Array<{
    sheetName: string;
    row: number;
    product: string;
  }>;
  skippedSheets?: string[];
}

export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json();

    const validation = updateProductsBatchRequestSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: "ข้อมูล Products ไม่ถูกต้องตามรูปแบบ",
          errors: validation.error.flatten(),
        },
        { status: 400 }
      );
    }

    const payload = validation.data;
    const gasUrl = process.env.GAS_API_URL;

    if (!gasUrl || gasUrl.trim() === "") {
      return NextResponse.json(
        {
          success: false,
          message: "ยังไม่ได้ระบุ GAS_API_URL ในไฟล์ .env.local",
        },
        { status: 500 }
      );
    }

    const res = await fetch(gasUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: JSON.stringify({
        action: "updateProducts",
        tasks: payload.tasks,
      }),
      redirect: "follow",
      signal: AbortSignal.timeout(GAS_PRODUCTS_TIMEOUT_MS),
    });

    const responseText = await res.text();

    try {
      const data = JSON.parse(responseText) as GasProductsResponse;
      if (data && !data.success) {
        const rawErr = data.error || data.message || "";
        if (rawErr.includes("Invalid POST action")) {
          return NextResponse.json(
            {
              success: false,
              message:
                "Google Apps Script ยังเป็นเวอร์ชันเก่า (ยังไม่รองรับ updateProducts) กรุณาคัดลอก Code.gs ล่าสุดแล้วกด Deploy > Manage deployments > Edit > New version",
            },
            { status: 502 }
          );
        }
        if (data.error && !data.message) {
          data.message = data.error;
        }
      } else if (data && data.success === true) {
        invalidateServerTasksCache(payload.tasks.map((t) => t.sheetName));
      }
      return NextResponse.json(data);
    } catch {
      if (
        responseText.includes("ต้องมีสิทธิ์เข้าถึง") ||
        responseText.includes("Sign in")
      ) {
        return NextResponse.json(
          {
            success: false,
            message:
              "Google Apps Script แจ้งเตือน: 'ต้องมีสิทธิ์เข้าถึง' (โปรดตั้งค่า Deploy: 'Who has access' ให้เป็น 'Anyone')",
          },
          { status: 403 }
        );
      }

      if (responseText.includes("ppConfig") || responseText.includes("<!DOCTYPE html>")) {
        const bodyMatch = responseText.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        let detailError = "";
        if (bodyMatch && bodyMatch[1]) {
          const stripped = bodyMatch[1]
            .replace(/<script[\s\S]*?<\/script>/gi, "")
            .replace(/<style[\s\S]*?<\/style>/gi, "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (
            stripped &&
            (stripped.includes("ข้อมูลที่ป้อน") ||
              stripped.includes("ข้อผิดพลาด") ||
              stripped.includes("Exception"))
          ) {
            detailError = stripped;
          }
        }

        return NextResponse.json(
          {
            success: false,
            message: detailError
              ? `ข้อผิดพลาดจาก Google Sheets: ${detailError}`
              : "Google Apps Script ใช้เวลาประมวลผลนานเกินกำหนด (Timeout) หรือโค้ดใน Apps Script ยังเป็นเวอร์ชันเก่า กรุณาคัดลอก Code.gs ล่าสุดแล้วกด Deploy > Manage deployments > Edit > New version",
          },
          { status: 502 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          message: `Google Apps Script ตอบกลับไม่ใช่ JSON: ${responseText.slice(0, 200)}`,
        },
        { status: 502 }
      );
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      return NextResponse.json(
        {
          success: false,
          message:
            "หมดเวลารอการตอบกลับจาก Google Sheets (115 วินาที) ข้อมูลอาจถูกบันทึกไปแล้ว กรุณากดรีเฟรชเพื่อตรวจสอบ",
        },
        { status: 504 }
      );
    }

    const message =
      error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการบันทึก Products";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
