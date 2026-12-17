import type { Question, Sheet } from "@/lib/domain/quiz-session";

export type RetiredFinalQuestion = {
  id: string;
  prompt: string;
  pointName?: string;
  updatedAt: number;
};

export interface QuizSessionRepository {
  readSheets(owner: string, courseId: string, id?: string): Promise<Sheet[]>;
  createSheet(owner: string, requestId: string, sheet: Sheet): Promise<Sheet>;
  commitSheet(
    owner: string,
    sheet: Sheet,
    added?: Question[],
    options?: { rejectWithdrawn?: boolean },
  ): Promise<Sheet | "withdrawn" | null>;
  listRetiredFinalQuestions(courseId: string, activeQuestionIds: readonly string[]): Promise<RetiredFinalQuestion[]>;
  hasQuestionInHistory(courseId: string, questionId: string): Promise<boolean>;
}
