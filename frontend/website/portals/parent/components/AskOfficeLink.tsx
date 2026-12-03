"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Loader2, Mail } from "lucide-react";
import Link from "@parent/link";
import { officeContact } from "@parent/lib/office-contact";

/**
 * "Ask the office to correct them", opening a conversation with the school
 * office (or the principal) rather than an empty Messages page (Parent BUG-117).
 * Messages starts the conversation from ?to=<user id>. A school with no such
 * contact gets told so instead of a link that leads nowhere.
 */
const REQUEST = "Please correct my details on the school record. What should change: ";

export function AskOfficeLink() {
  // The same query key as Messages, so opening it next reuses this list.
  const q = useQuery({ queryKey: ["msg-contacts"], queryFn: () => api.messageContacts() });
  const office = officeContact(q.data);

  if (q.isLoading) {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Finding the school office…
      </span>
    );
  }
  if (!office) {
    return (
      <span className="text-xs text-slate-500">
        The school has no office or principal you can message here yet. Please call or visit the school office.
      </span>
    );
  }
  return (
    <Link
      // The request is started for them, to finish and send (Parent BUG-117).
      href={`/messages?to=${encodeURIComponent(office.user_id)}&text=${encodeURIComponent(REQUEST)}`}
      title={`Message ${office.name} (${office.role})`}
      className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
    >
      <Mail className="h-3.5 w-3.5" /> Ask the office to correct them
    </Link>
  );
}
