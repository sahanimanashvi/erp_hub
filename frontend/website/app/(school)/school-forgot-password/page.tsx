import { ForgotPasswordCard } from "@/components/PasswordReset";

/**
 * /forgot-password on a school's own address (and the administrators'), in this
 * address's plain layout — middleware.ts rewrites it here. The reset link the
 * email carries opens on the same address (auth-service forgot-password).
 */
export default function SchoolForgotPasswordPage() {
  return (
    <main className="min-h-screen bg-haze px-4 py-14 sm:py-20">
      <ForgotPasswordCard />
    </main>
  );
}
