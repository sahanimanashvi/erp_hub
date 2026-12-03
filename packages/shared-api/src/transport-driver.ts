/** Transport drivers who sign in, their trips, and "bus is near" alerts. */

export interface DriverBoard {
  routes: Array<{ route_id: string; name: string; vehicle_no: string | null; driver_name: string | null; driver_phone: string | null; driver_staff_id: string | null; driver_login: string | null; stops: number; stops_located: number; trip_running: boolean }>;
  /** Staff who have a login, and so can be a route's driver. */
  staff: Array<{ staff_id: string; name: string; designation: string | null; phone: string | null }>;
  alerts: { enabled: boolean; near_metres: number };
}

export interface DriverRoute {
  route_id: string;
  name: string;
  vehicle_no: string | null;
  stops: Array<{ name: string; time: string | null; located: boolean; students: Array<{ student_id: string; name: string; class: string }> }>;
  unassigned_stop: Array<{ student_id: string; name: string }>;
  riders: number;
  trip: { id: string; direction: "pickup" | "drop"; started_at: string } | null;
  last: { lat: number; lng: number; last_stop: string | null; at: string } | null;
}

export interface DriverPingResult {
  recorded_at: string;
  last_stop: string | null;
  alerts: Array<{ stop: string; distance_m: number; families: number }>;
}

export interface BusAlert {
  route: string;
  stop: string;
  direction: "pickup" | "drop";
  distance_m: number | null;
  recipients: number;
  sent_at: string;
}
