import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/layout/app-header";
import { QuizWorkspace } from "@/components/course/quiz-workspace";
import { coursePoints } from "@/lib/domain/assessment";
import { getCourseRepository } from "@/lib/repository";

/** 练习入口不加载整套课堂到浏览器，只提取考点。 */
export default async function PracticePage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ focus?: string }>;
}) {
  const { courseId } = await params;
  const course = await getCourseRepository().get(courseId);
  if (!course || course.status !== "ready") notFound();
  const points = coursePoints(course.outlines);
  const { focus } = await searchParams;
  const ids =
    typeof focus === "string" ? focus.split(",").filter((id) => points.some((p) => p.id === id)) : [];
  return (
    <>
      <AppHeader />
      <main className="practice-page">
        <Link className="btn btn--ghost" href={`/classroom/${courseId}`}>
          ← 返回课堂
        </Link>
        <h1>{course.title}</h1>
        <QuizWorkspace key={ids.join(",")} courseId={courseId} points={points} focus={ids} />
      </main>
    </>
  );
}
