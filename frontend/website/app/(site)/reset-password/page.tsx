"use client";

import { Container, Eyebrow, Reveal } from "@/components/ui/primitives";
import { ResetPasswordCard } from "@/components/PasswordReset";

/** /reset-password — same ground and card as /login (see components/PasswordReset). */
export default function Page() {
  return (
    <section className="bg-haze py-16 sm:py-20">
      <Container>
        <Reveal className="text-center">
          <Eyebrow>Account</Eyebrow>
        </Reveal>
        <Reveal delay={0.06}>
          <div className="mt-4">
            <ResetPasswordCard />
          </div>
        </Reveal>
      </Container>
    </section>
  );
}
