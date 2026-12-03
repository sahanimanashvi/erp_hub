"use client";

import { Container, Eyebrow, Reveal } from "@/components/ui/primitives";
import { ForgotPasswordCard } from "@/components/PasswordReset";

/** /forgot-password — same ground and card as /login (see components/PasswordReset). */
export default function Page() {
  return (
    <section className="bg-haze py-16 sm:py-20">
      <Container>
        <Reveal className="text-center">
          <Eyebrow>Account</Eyebrow>
        </Reveal>
        <Reveal delay={0.06}>
          <div className="mt-4">
            <ForgotPasswordCard />
          </div>
        </Reveal>
      </Container>
    </section>
  );
}
