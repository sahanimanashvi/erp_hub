/**
 * A preview link that did not render.
 *
 * It used to say one thing — "this preview has expired" — for every reason a
 * draft failed to load, and that cost real time: a portal pointed at a
 * different backend from this renderer produces a token this one cannot verify,
 * which is not expiry at all and looks exactly like it. The page now says which
 * of the two happened, because the person reading it can fix one of them and
 * not the other.
 */
export type PreviewFailure = "rejected" | "unreachable";

const COPY: Record<PreviewFailure, { title: string; body: string }> = {
  // A signature this renderer will not accept: expired, or minted by a
  // different backend than the one it checks against.
  rejected: {
    title: "This preview has expired",
    body:
      "Preview links last 30 minutes. Open the preview again from Website in your school portal. " +
      "If it expires immediately, the portal and this renderer are pointed at different backends.",
  },
  // The backend never answered. Nothing about the link is wrong.
  unreachable: {
    title: "The preview could not be loaded",
    body:
      "The school's content service did not answer. The preview link is fine — try again in a moment.",
  },
};

export function PreviewExpired({ reason = "rejected" }: { reason?: PreviewFailure }) {
  const { title, body } = COPY[reason];
  return (
    <main
      style={{
        display: "grid",
        placeItems: "center",
        minHeight: "100vh",
        padding: 24,
        textAlign: "center",
        font: "400 16px/1.6 ui-sans-serif, system-ui, sans-serif",
        color: "#0F172A",
        background: "#F8FAFC",
      }}
    >
      <div style={{ maxWidth: 420 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{title}</h1>
        <p style={{ marginTop: 12, color: "#64748B" }}>{body}</p>
      </div>
    </main>
  );
}
