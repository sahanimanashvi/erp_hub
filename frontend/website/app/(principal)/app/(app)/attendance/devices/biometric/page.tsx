import { redirect } from "@principal/navigation";

/**
 * There is one Biometric Devices list, and it lives at /app/biometric - the
 * page the sidebar opens and the School Setup checklist walks through. This
 * route used to be a second Biometric Devices page with its own records module
 * ("attendance-biometric-devices"), so a device registered from the sidebar was
 * invisible to anyone who arrived from the Attendance Overview quick action,
 * and vice versa. The quick action now links straight to /app/biometric; this
 * redirect keeps old links and bookmarks working.
 */
export default function BiometricDevicesRedirect() {
  redirect("/biometric");
}
