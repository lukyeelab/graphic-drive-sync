import { NextRequest, NextResponse } from "next/server";
import { listFolderFilesRequestSchema } from "@/lib/validations/task";

interface GasListFolderFilesResponse {
  success?: boolean;
  message?: string;
  error?: string;
  folders?: Record<
    string,
    {
      folderId: string;
      files: Array<{
        id: string;
        name: string;
        size: number;
        modifiedTime?: string;
        mimeType?: string;
        canEdit: boolean;
        versionCount: number;
      }>;
      error?: string;
    }
  >;
}

export async function POST(req: NextRequest) {
  try {
    const body: unknown = await req.json();

    const validation = listFolderFilesRequestSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: "ข้อมูลโฟลเดอร์สำหรับตรวจสอบไฟล์ไม่ถูกต้อง",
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
        action: "listFolderFiles",
        folders: payload.folders,
      }),
      redirect: "follow",
    });

    const responseText = await res.text();

    try {
      const data = JSON.parse(responseText) as GasListFolderFilesResponse;
      if (data && !data.success) {
        const rawErr = data.error || data.message || "";
        if (rawErr.includes("Invalid POST action")) {
          return NextResponse.json(
            {
              success: false,
              message:
                "Google Apps Script ยังเป็นเวอร์ชันเก่า (ยังไม่รองรับ listFolderFiles) กรุณาคัดลอก Code.gs ล่าสุดแล้วกด Deploy > Manage deployments > Edit > New version",
            },
            { status: 502 }
          );
        }
        if (data.error && !data.message) {
          data.message = data.error;
        }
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
        return NextResponse.json(
          {
            success: false,
            message:
              "Google Apps Script ตอบกลับเป็นหน้า HTML หรือยังเป็นเวอร์ชันเก่า กรุณาคัดลอก Code.gs ล่าสุดแล้วกด Deploy > Manage deployments > Edit > New version",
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
    const message =
      error instanceof Error ? error.message : "เกิดข้อผิดพลาดในการตรวจสอบไฟล์ใน Drive";
    return NextResponse.json(
      { success: false, message },
      { status: 500 }
    );
  }
}
