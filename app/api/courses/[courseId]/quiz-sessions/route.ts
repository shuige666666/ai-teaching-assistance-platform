import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { SessionAction, studentSheet, SheetError } from "@/lib/domain/quiz-session";
import { readSheets } from "@/lib/repository/quiz-sessions";
import { runAction } from "@/lib/application/quiz-session-service";

type Context = { params: Promise<{ courseId: string }> };

/** 匿名进度只跟随当前浏览器，档案登录后可替换此归属。 */
async function visitor() {
  const jar = await cookies();
  const key = "quiz-visitor";
  const existing = jar.get(key)?.value;
  if (existing) return existing;
  const id = randomUUID();
  jar.set(key, id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 31536000 });
  return id;
}

/** 仅读取本课自己的答卷，禁止缓存个性化结果。 */
export async function GET(_: Request, context: Context) {
  const { courseId } = await context.params;
  const rows = await readSheets(await visitor(), courseId);
  return Response.json(rows.map(studentSheet), { headers: { "Cache-Control": "private, no-store" } });
}

/** 所有写动作统一校验并裁剪响应，标准答案不由浏览器提交。 */
export async function POST(request: Request, context: Context) {
  const { courseId } = await context.params;
  const action = SessionAction.safeParse(await request.json().catch(() => null));
  if (!action.success) return Response.json({ error: "答卷参数无效" }, { status: 400 });
  try {
    const sheet = await runAction(await visitor(), courseId, action.data, request.signal);
    return Response.json(studentSheet(sheet));
  } catch (e) {
    if (e instanceof SheetError) return Response.json({ error: e.message }, { status: 409 });
    return Response.json({ error: "无法保存答卷，请确认数据库迁移已完成并重试" }, { status: 500 });
  }
}
