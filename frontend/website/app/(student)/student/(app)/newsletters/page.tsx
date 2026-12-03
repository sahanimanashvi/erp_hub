"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { NewsletterFeed } from "@skolar/ui";
import { PageHeader } from "@student/components/ui";

/** The school's newsletters, as the principal publishes them (sheet round 11, BUG-162). */
export default function NewslettersPage() {
  const q = useQuery({ queryKey: ["newsletters"], queryFn: () => api.newsletters() });
  return (
    <div className="space-y-6">
      <PageHeader title="Newsletter" subtitle="Newsletters from your school, newest first." />
      <NewsletterFeed items={q.data ?? []} loading={q.isLoading} error={q.isError} />
    </div>
  );
}
