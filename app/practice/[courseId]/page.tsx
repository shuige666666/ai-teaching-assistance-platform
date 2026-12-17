import Link from "next/link";
import { notFound } from "next/navigation";
import { QuizWorkspace } from "@/components/course/quiz-workspace";
import { AppHeader } from "@/components/layout/app-header";
import { StatePage } from "@/components/layout/state-page";
import { getCourseAssessmentPlan, type PracticeScope } from "@/lib/domain/assessment";
import type { SafePracticeCatalog } from "@/lib/domain/learner-course";
import { getCourseRepository } from "@/lib/repository";
import { mapRepositoryError } from "@/lib/repository/error-response";

export const dynamic = "force-dynamic";

function parseIdList(raw: string | undefined): string[] {
  if (typeof raw !== "string") return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of raw.split(",")) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** 练习入口不加载整套课堂到浏览器，仅构建安全考点目录并校验 URL 范围参数。 */
export default async function PracticePage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ kc?: string; focus?: string; prefer?: string }>;
}) {
  const { courseId } = await params;
  let course;
  try {
    course = await getCourseRepository().get(courseId);
  } catch (error) {
    const message = mapRepositoryError(error).body.error.message;
    return (
      <StatePage
        kind="database"
        eyebrow="数据库暂不可用"
        title="暂时无法加载专项练习"
        description={message}
        actions={
          <>
            <Link className="btn btn--primary" href={`/practice/${courseId}`}>
              重新加载
            </Link>
            <Link className="btn btn--secondary" href="/">
              返回课程库
            </Link>
          </>
        }
      />
    );
  }

  if (!course || course.status !== "ready") notFound();
  const plan = getCourseAssessmentPlan(course);
  if (!plan) notFound();

  const catalog: SafePracticeCatalog = {
    mapVersion: plan.mapVersion,
    kcs: plan.kcs.map(({ id, name, status }) => ({ id, name, status })),
    points: plan.points,
  };
  const kcIdSet = new Set(catalog.kcs.map((k) => k.id));
  const pointById = new Map(catalog.points.map((p) => [p.id, p]));

  const { kc, focus, prefer } = await searchParams;
  const kcIds = parseIdList(kc);
  const focusIds = parseIdList(focus);
  const preferIds = parseIdList(prefer);

  let initialScope: PracticeScope | "empty-selected" | undefined;
  const warnings: string[] = [];

  if (kcIds.length > 0 && focusIds.length > 0) {
    initialScope = "empty-selected";
    warnings.push("链接同时指定了知识点和考点，已清空预选范围，请手动重新选择。");
  } else if (kcIds.length > 0) {
    const validKcs = kcIds.filter((id) => kcIdSet.has(id));
    if (!validKcs.length) {
      initialScope = "empty-selected";
      warnings.push("链接中的知识点在本课当前图谱中不存在或已失效，请手动重新选择。");
    } else {
      if (validKcs.length < kcIds.length) {
        warnings.push("链接中部分知识点已失效，已忽略无效项。");
      }
      const selectedKcSet = new Set(validKcs);
      const validPrefer = preferIds.filter((id) => {
        const pt = pointById.get(id);
        return Boolean(pt && selectedKcSet.has(pt.kcId));
      });
      if (preferIds.length > 0 && validPrefer.length < preferIds.length) {
        warnings.push("链接中部分优先考点不属于已选知识点，已忽略无效项。");
      }
      initialScope = {
        kind: "kcs",
        ids: validKcs,
        ...(validPrefer.length > 0 ? { preferPointIds: validPrefer } : {}),
      };
    }
  } else if (focusIds.length > 0) {
    const validPoints = focusIds.filter((id) => pointById.has(id));
    if (!validPoints.length) {
      initialScope = "empty-selected";
      warnings.push("链接中的考点在本课当前图谱中不存在或已失效，请手动重新选择。");
    } else {
      if (validPoints.length < focusIds.length) {
        warnings.push("链接中部分考点已失效，已忽略无效项。");
      }
      initialScope = { kind: "points", ids: validPoints };
    }
  } else if (preferIds.length > 0) {
    initialScope = "empty-selected";
    warnings.push("链接缺少对应的知识点参数，请手动重新选择练习范围。");
  }

  const scopeWarning = warnings.length > 0 ? warnings.join(" ") : undefined;
  const scopeKey = [kcIds.join(","), focusIds.join(","), preferIds.join(",")].join("|");

  return (
    <>
      <AppHeader />
      <main className="practice-page">
        <Link className="btn btn--ghost" href={`/classroom/${courseId}`}>
          ← 返回课堂
        </Link>
        <h1>{course.title}</h1>
        <QuizWorkspace
          key={scopeKey}
          courseId={courseId}
          catalog={catalog}
          initialScope={initialScope}
          scopeWarning={scopeWarning}
        />
      </main>
    </>
  );
}
