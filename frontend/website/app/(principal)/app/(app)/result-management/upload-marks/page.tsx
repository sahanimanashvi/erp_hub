import { redirect } from "@principal/navigation";

/**
 * Upload Marks from Excel is part of Manage All Exam Result now (Download
 * template / Upload Excel above the sheet; Principal BUG-107), so old links and
 * bookmarks land there.
 */
export default function UploadMarksRedirect() {
  redirect("/result-management/manage-all-exam-result");
}
