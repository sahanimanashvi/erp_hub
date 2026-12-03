"use client";

import { Container, Eyebrow, Reveal } from "@/components/ui/primitives";
import { RealLogin } from "@/components/RealLogin";

/**
 * /login — sign in with a real school account. The header's "Login Here"
 * comes here; /demo stays the no-credentials showroom. Same ground and card
 * shape as /demo, so the two read as one product.
 */
export default function LoginPage() {
  return (
    <section className="bg-haze py-16 sm:py-20">
      <Container>
        <Reveal className="text-center">
          <Eyebrow>Sign in</Eyebrow>
        </Reveal>
        <Reveal delay={0.06}>
          <div className="mt-4">
            <RealLogin />
          </div>
        </Reveal>
      </Container>
    </section>
  );
}
