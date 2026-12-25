import { z } from "zod";

export const getTasksQuerySchema = z.object({
  action: z.enum(["getTasks", "getMetadata", "fixSmartChips", "getMatchingSheets"]).default("getTasks"),
  sheet: z.string().optional(),
  assignee: z.string().optional(),
  pendingOnly: z.enum(["true", "false"]).optional(),
  force: z.enum(["true", "false"]).optional(),
  knownHashes: z.string().optional(),
});

export const batchTaskItemSchema = z.object({
  sheetName: z.string().min(1, "กรุณาระบุชื่อแผ่นงาน เช่น 7 พย"),
  row: z.number().int().positive("หมายเลขแถวต้องเป็นจำนวนเต็มบวก"),
  category: z.string().min(1, "หมวดหมู่งานต้องไม่ว่าง"),
  taskName: z.string().optional().default(""),
  no: z.union([z.number(), z.string()]).optional(),
  existingUrl: z.string().optional(),
  isRename: z.boolean().optional(),
  isCustomName: z.boolean().optional(),
  product: z.string().optional(),
  updateProduct: z.boolean().optional(),
});

export const syncFolderBatchRequestSchema = z.object({
  tasks: z.array(batchTaskItemSchema).min(1, "กรุณาเลือกงานอย่างน้อย 1 รายการเพื่อสร้างโฟลเดอร์"),
});

export const updateProductItemSchema = z.object({
  sheetName: z.string().min(1, "กรุณาระบุชื่อแผ่นงาน"),
  row: z.number().int().positive("หมายเลขแถวต้องเป็นจำนวนเต็มบวก"),
  product: z.string().max(500, "ชื่อโปรดักส์ยาวเกินไป").default(""),
  sheetId: z.number().int().nonnegative().optional(),
  productsCol: z.number().int().positive().max(100).optional(),
});

export const updateProductsBatchRequestSchema = z.object({
  tasks: z
    .array(updateProductItemSchema)
    .min(1, "กรุณาระบุรายการอย่างน้อย 1 แถว")
    .max(200, "ส่งบันทึก Products ได้สูงสุด 200 รายการต่อครั้ง"),
});

export const uploadSessionFileSchema = z.object({
  clientId: z.string().min(1, "กรุณาระบุ clientId"),
  folderId: z.string().min(1, "กรุณาระบุ folderId ปลายทาง"),
  replaceFileId: z.string().optional(),
  fileName: z.string().min(1, "กรุณาระบุชื่อไฟล์").max(255, "ชื่อไฟล์ยาวเกินไป"),
  mimeType: z.string().default("application/octet-stream"),
  fileSize: z.number().int().min(0, "ขนาดไฟล์ต้องไม่ติดลบ"),
});

export const createUploadSessionsRequestSchema = z.object({
  files: z
    .array(uploadSessionFileSchema)
    .min(1, "กรุณาระบุไฟล์อย่างน้อย 1 รายการ")
    .max(100, "ส่งคำขอสร้าง Upload Session ได้สูงสุด 100 ไฟล์ต่อครั้ง"),
  origin: z.string().url().optional(),
});

export const listFolderFilesRequestSchema = z.object({
  folders: z
    .array(
      z.object({
        key: z.string().min(1),
        folderId: z.string().min(1),
      })
    )
    .min(1, "กรุณาระบุโฟลเดอร์อย่างน้อย 1 รายการ")
    .max(10),
});

export type GetTasksQuery = z.infer<typeof getTasksQuerySchema>;
export type BatchTaskItem = z.infer<typeof batchTaskItemSchema>;
export type SyncFolderBatchRequest = z.infer<typeof syncFolderBatchRequestSchema>;
export type UpdateProductItem = z.infer<typeof updateProductItemSchema>;
export type UpdateProductsBatchRequest = z.infer<typeof updateProductsBatchRequestSchema>;
export type UploadSessionFileItem = z.infer<typeof uploadSessionFileSchema>;
export type CreateUploadSessionsRequest = z.infer<typeof createUploadSessionsRequestSchema>;
export type ListFolderFilesRequest = z.infer<typeof listFolderFilesRequestSchema>;
