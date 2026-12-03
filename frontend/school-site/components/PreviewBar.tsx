/**
 * The band that marks a page as a draft.
 *
 * A preview looks exactly like the live site — that is the point — which makes
 * it genuinely easy to mistake one for the other and conclude you have published
 * when you have not. The bar is fixed, unmissable, and says which template is
 * being shown, because the gallery preview renders a template the school has not
 * chosen yet.
 *
 * Suppressed with ?bare=1 when the gallery embeds this in a small frame, where
 * it would cover most of the viewport.
 */
export function PreviewBar({ template }: { template: string }) {
  return (
    <div
      style={{
        position: "fixed",
        insetInline: 0,
        bottom: 0,
        zIndex: 2147483000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        padding: "10px 16px",
        background: "#101114",
        color: "#fff",
        font: "500 13px/1.4 ui-sans-serif, system-ui, sans-serif",
      }}
    >
      <span
        style={{
          background: "#F59E0B",
          color: "#1A1206",
          fontWeight: 700,
          fontSize: 11,
          letterSpacing: ".08em",
          textTransform: "uppercase",
          borderRadius: 999,
          padding: "3px 9px",
        }}
      >
        Preview
      </span>
      <span style={{ opacity: 0.8 }}>
        Draft — not visible to the public. Template: <b style={{ opacity: 1 }}>{template}</b>
      </span>
    </div>
  );
}
