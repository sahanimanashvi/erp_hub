import { ImageResponse } from "next/og";

/**
 * The link preview — what WhatsApp, LinkedIn and X show when skolarbot.com is
 * shared. Generated, not a PNG in the repo, so the wording can change with the
 * site. 1200×630 is the size every network agrees on.
 *
 * Satori (next/og) renders a CSS subset: every <div> with more than one child
 * must say display:flex, there is no <br>, and gradients are linear only.
 * Each of those took a failed build to learn, so every box below is a flex box.
 */
export const runtime = "nodejs";
export const alt = "Skolar Bot — AI-powered School Management Software & ERP";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const PILLS: [string, string][] = [["#1D6FE8", "ERP"], ["#7C3AED", "AI Tutor"], ["#16A34A", "Live"], ["#F26A21", "Kids"], ["#0891B2", "AI Lab"]];

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between",
          padding: "64px 72px", background: "linear-gradient(135deg,#050E22 0%,#0B1B3A 55%,#12306B 100%)", color: "#fff",
          fontFamily: "system-ui, Segoe UI, Roboto, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div style={{ width: 56, height: 56, borderRadius: 999, background: "linear-gradient(135deg,#1D6FE8 0%,#7C3AED 35%,#16A34A 60%,#F26A21 80%,#0891B2 100%)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ width: 40, height: 40, borderRadius: 999, background: "#050E22", display: "flex" }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>
              <span>Skolar&nbsp;</span>
              <span style={{ color: "#5B9BFF" }}>Bot</span>
            </div>
            <div style={{ display: "flex", fontSize: 14, fontWeight: 700, letterSpacing: 4, color: "rgba(255,255,255,.6)" }}>AI-POWERED SCHOOL ECOSYSTEM</div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 66, fontWeight: 800, lineHeight: 1.02, letterSpacing: -2 }}>
            <span>AI-first education</span>
            <span>for schools.</span>
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,.78)", maxWidth: 900 }}>
            School ERP · AI Tutor · Live Learning Workspace · Kids Learning · AI Lab — one platform.
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {PILLS.map(([c, l]) => (
            <div key={l} style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 18px", borderRadius: 999, background: "rgba(255,255,255,.08)", border: "1px solid rgba(255,255,255,.16)", fontSize: 20, fontWeight: 700 }}>
              <div style={{ width: 12, height: 12, borderRadius: 999, background: c, display: "flex" }} />
              <span>{l}</span>
            </div>
          ))}
          <div style={{ display: "flex", marginLeft: "auto", fontSize: 22, fontWeight: 700, color: "#F98A2B" }}>skolarbot.com</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
