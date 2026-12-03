import { redirect } from "@principal/navigation";

// Folded into Admission Enquiry, whose tabs and stage filter cover this list; old links land there.
export default function Page() {
  redirect("/admissions/enquiry");
}
