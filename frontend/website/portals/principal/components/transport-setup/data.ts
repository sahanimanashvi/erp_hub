"use client";

/**
 * Everything Transport setup reads, from the same stores the Transport screens
 * use: buses, drivers and stops in the record store (transport-vehicle,
 * -driver, -stoppage — the shapes those screens write), routes and assignments
 * in their own tables. Writing through here keeps both views of the data the
 * same data.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, type StudentRecord, type TransportRoute } from "@skolar/api";
import { useModuleRecords } from "@principal/lib/records";

export type VehicleData = { name: string; number: string; model: string; gpsId: string; seats: number; enabled: boolean; attendantName?: string; attendantPhone?: string };
export type DriverData = { name: string; license: string; phone: string; email: string; age: string; address?: string; aadhaar?: string };
export type StoppageData = { name: string; lat: string; lng: string; enabled: boolean };
export type Assignment = { student_id: string; route_id: string; stop_name?: string | null; drop_stop_name?: string | null; student_name?: string; admission_no?: string };

/** "N/A" is how those screens store an empty optional field. */
export const blank = (v: unknown) => {
  const s = String(v ?? "").trim();
  return s === "N/A" ? "" : s;
};

export function useTransportData() {
  const vehicles = useModuleRecords<VehicleData>("transport-vehicle");
  const drivers = useModuleRecords<DriverData>("transport-driver");
  const stoppages = useModuleRecords<StoppageData>("transport-stoppage");
  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const assignQ = useQuery({ queryKey: ["transport-assign"], queryFn: () => api.transportAssignments() });

  const routes: TransportRoute[] = useMemo(() => routesQ.data ?? [], [routesQ.data]);
  const assignments = useMemo(() => (assignQ.data ?? []) as unknown as Assignment[], [assignQ.data]);

  return {
    vehicles,
    drivers,
    stoppages,
    routes,
    assignments,
    loading: vehicles.isLoading || drivers.isLoading || stoppages.isLoading || routesQ.isLoading || assignQ.isLoading,
    error: vehicles.isError || drivers.isError || stoppages.isError || routesQ.isError || assignQ.isError,
  };
}

export function useAllStudents() {
  const q = useQuery({ queryKey: ["transport-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const students: StudentRecord[] = useMemo(() => q.data?.items ?? [], [q.data]);
  return { students, loading: q.isLoading };
}

export type TransportData = ReturnType<typeof useTransportData>;
