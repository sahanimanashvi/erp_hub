import { redirect } from "@staff/navigation";

/**
 * The module root is a group label in the rail, not a screen. Anyone arriving
 * here — an old link, a typed URL — lands on the page they meant.
 */
export default function OnlineClassIndex() {
  redirect("/online-class/schedule");
}
