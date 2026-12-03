import { useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueries } from "@tanstack/react-query";
import type { Exam, ExamResult } from "@skolar/api";
import { endpoints } from "../../src/api/endpoints";
import { keys, useExams, useMyStudentRecord } from "../../src/queries/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";

interface Row {
  exam: Exam;
  result: ExamResult;
  pct: number | null;
}

export default function StudentGrades() {
  const student = useMyStudentRecord();
  const exams = useExams();

  const examList = useMemo(() => exams.data?.items ?? [], [exams.data]);

  /**
   * There is no "results for this student" endpoint — /api/lms/exams/{id}/results
   * returns every student's row. So we fan out per exam and filter locally.
   * Bounded by the exams page size (100), and each query caches independently.
   */
  const resultQueries = useQueries({
    queries: examList.map((e) => ({
      queryKey: keys.examResults(e.id),
      queryFn: () => endpoints.examResults(e.id),
      enabled: Boolean(student.data?.id),
    })),
  });

  const rows = useMemo<Row[]>(() => {
    const studentId = student.data?.id;
    if (!studentId) return [];

    const out: Row[] = [];
    resultQueries.forEach((q, i) => {
      const exam = examList[i];
      if (!exam || !q.data) return;
      const mine = q.data.items.find((r) => r.student_id === studentId);
      if (!mine) return;

      // marks_obtained is a STRING in the API — parse before any arithmetic.
      const marks = Number.parseFloat(mine.marks_obtained);
      const pct =
        Number.isFinite(marks) && exam.max_marks > 0
          ? Math.round((marks / exam.max_marks) * 100)
          : null;

      out.push({ exam, result: mine, pct });
    });

    return out.sort((a, b) => (b.exam.exam_date ?? "").localeCompare(a.exam.exam_date ?? ""));
  }, [resultQueries, examList, student.data]);

  const loadingResults = resultQueries.some((q) => q.isLoading);

  if (student.isLoading || exams.isLoading) return <Spinner label="Loading grades…" />;
  if (exams.isError) return <ErrorState error={exams.error} onRetry={() => exams.refetch()} />;

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader title="Grades" />
      <ScrollView contentContainerClassName="gap-3 px-4 pb-8">
        {loadingResults && rows.length === 0 ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No results yet"
            message="Your grades appear here once exam results are published."
          />
        ) : (
          rows.map(({ exam, result, pct }) => (
            <Card key={result.id}>
              <View className="flex-row items-start justify-between gap-3">
                <View className="flex-1">
                  <Text className="font-semibold text-slate-900">{exam.title}</Text>
                  <Text className="mt-0.5 text-xs capitalize text-slate-500">
                    {exam.exam_type}
                    {exam.exam_date ? ` · ${exam.exam_date}` : ""}
                  </Text>
                </View>
                {result.grade_letter ? (
                  <Badge
                    label={result.grade_letter}
                    tone={pct !== null && pct >= 40 ? "success" : "warning"}
                  />
                ) : null}
              </View>

              <View className="mt-3 flex-row items-baseline gap-2">
                <Text className="text-xl font-bold text-slate-900">{result.marks_obtained}</Text>
                <Text className="text-sm text-slate-500">/ {exam.max_marks}</Text>
                {pct !== null ? (
                  <Text className="ml-auto text-sm font-medium text-slate-600">{pct}%</Text>
                ) : null}
              </View>

              {result.remarks ? (
                <Text className="mt-2 text-sm text-slate-600">{result.remarks}</Text>
              ) : null}
            </Card>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
