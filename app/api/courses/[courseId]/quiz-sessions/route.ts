import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { runAction } from "@/lib/application/quiz-session-service";
import { SessionAction, SheetError, studentSheet } from "@/lib/domain/quiz-session";
import { getQuizSessionRepository } from "@/lib/repository";

type Context = { params: Promise<{ courseId: string }> };

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const;

/** 匿名进度只跟随当前浏览器，并校验 Cookie 格式防止非 UUID 值注入。 */
async function visitor() {
  const jar = await cookies();
  const key = "quiz-visitor";
  const existing = jar.get(key)?.value;
  if (existing && z.uuid().safeParse(existing).success) return existing;
  const id = randomUUID();
  jar.set(key, id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 31536000 });
  return id;
}

/** 仅读取本课自己的答卷，禁止缓存个性化结果。 */
export async function GET(_: Request, context: Context) {
  const { courseId } = await context.params;
  const rows = await getQuizSessionRepository().readSheets(await visitor(), courseId);
  return Response.json(rows.map(studentSheet), { headers: NO_STORE_HEADERS });
}

/** 所有写动作统一校验并裁剪响应，标准答案不由浏览器提交。 */
export async function POST(request: Request, context: Context) {
  const { courseId } = await context.params;
  const action = SessionAction.safeParse(await request.json().catch(() => null));
  if (!action.success) return Response.json({ error: "答卷参数无效" }, { status: 400, headers: NO_STORE_HEADERS });
  try {
    const sheet = await runAction(await visitor(), courseId, action.data, request.signal);
    return Response.json(studentSheet(sheet), { headers: NO_STORE_HEADERS });
  } catch (e) {
    if (e instanceof SheetError) return Response.json({ error: e.message }, { status: 409, headers: NO_STORE_HEADERS });
    return Response.json(
      { error: "无法保存答卷，请确认数据库迁移已完成并重试" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
