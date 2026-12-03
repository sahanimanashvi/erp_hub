import { ResetPasswordCard } from "@/components/PasswordReset";

/** /reset-password on a school's own address; see ../school-forgot-password. */
export default function SchoolResetPasswordPage() {
  return (
    <main className="min-h-screen bg-haze px-4 py-14 sm:py-20">
      <ResetPasswordCard />
    </main>
  );
}
