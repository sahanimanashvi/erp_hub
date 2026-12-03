"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, hasTokenPermission, type StudentRecord } from "@skolar/api";
import { useAuth } from "@student/lib/auth";
import { STUDENT_ME_KEY, fetchMyStudentRecord } from "@student/lib/hooks";

// Who this portal is showing data for.
//
// This used to open with GET /api/erp/students?limit=100 on EVERY page load and
// fall back to the self-service route only once that failed. The roster route
// needs `student:read`, which no student holds, so a real pupil paid a
// guaranteed 403 — and a "Failed to load resource: 403" in the console — on
// every single screen in the portal, just to reach the record they could have
// asked for directly.
//
// The self-service route comes first now. The roster is consulted only when the
// caller actually holds the permission (a staff/demo login), which is the only
// case where more than one profile is selectable. The choice is held as the
// full record and persisted (rehydrated by id) across navigation.
const LS_SELECTED = "skolar.student.selectedId";

type StudentContextValue = {
  students: StudentRecord[];
  selected: StudentRecord | null;
  setSelected: (s: StudentRecord) => void;
  isLoading: boolean;
};

const StudentContext = createContext<StudentContextValue | null>(null);

export function StudentProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const authed = status === "authenticated";
  // What a student *is* allowed to read: their own record, through the
  // user-scoped endpoint the ERP provides for exactly this. Shares its query
  // key with useStudent() in lib/hooks, so the two never fetch it twice.
  const meQ = useQuery({
    queryKey: STUDENT_ME_KEY,
    queryFn: fetchMyStudentRecord,
    enabled: authed,
    retry: false,
  });

  // Only a login that can genuinely switch between pupils asks for the roster.
  // `student:read` is a staff permission, so for a real student this stays
  // disabled and the 403 never happens.
  const canBrowseRoster = hasTokenPermission("student:read");
  const rosterQ = useQuery({
    queryKey: ["students-roster"],
    queryFn: () => api.students(),
    enabled: authed && canBrowseRoster,
    retry: false,
  });

  const roster = useMemo(() => {
    const items = rosterQ.data?.items;
    if (items?.length) return items;
    return meQ.data ? [meQ.data] : [];
  }, [rosterQ.data, meQ.data]);
  const [selected, setSelectedState] = useState<StudentRecord | null>(null);

  // Resolve the current student once: the saved one (from the roster or fetched
  // by id), else the first of the roster.
  useEffect(() => {
    if (selected || !authed) return;
    const savedId = typeof window !== "undefined" ? localStorage.getItem(LS_SELECTED) : null;
    if (savedId) {
      const inRoster = roster.find((s) => s.id === savedId);
      if (inRoster) return setSelectedState(inRoster);
      api.student(savedId).then(setSelectedState).catch(() => roster[0] && setSelectedState(roster[0]));
      return;
    }
    if (roster[0]) setSelectedState(roster[0]);
  }, [authed, roster, selected]);

  function setSelected(s: StudentRecord) {
    setSelectedState(s);
    localStorage.setItem(LS_SELECTED, s.id);
  }

  return (
    <StudentContext.Provider value={{ students: roster, selected, setSelected, isLoading: meQ.isLoading || (canBrowseRoster && rosterQ.isLoading) }}>
      {children}
    </StudentContext.Provider>
  );
}

export function useStudents(): StudentContextValue {
  const ctx = useContext(StudentContext);
  if (!ctx) throw new Error("useStudents must be used within StudentProvider");
  return ctx;
}
