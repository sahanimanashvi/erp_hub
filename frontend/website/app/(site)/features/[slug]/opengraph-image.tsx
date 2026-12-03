import { ImageResponse } from "next/og";
import { featureMeta } from "@/seo/feature-meta";

/**
 * Per-feature link preview: the feature's search name over the brand ground,
 * so a shared /features/lms link shows "School LMS Software", not the generic
 * homepage card. Static for every slug the page pre-renders.
 *
 * Satori rules (each learned from a failed build): every multi-child box is
 * display:flex, no <br>, linear gradients only. Relative import on purpose —
 * the standalone render test cannot resolve the "@/" alias.
 */
export const runtime = "nodejs";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

function titleFor(slug: string): string {
  const seo = featureMeta[slug];
  if (seo) return seo.seoName;
  return slug
    .split("-")
    .map((w) => (w === "and" ? "&" : w === "ai" ? "AI" : w === "lms" ? "LMS" : w === "erp" ? "ERP" : w === "sms" ? "SMS" : w === "hr" ? "HR" : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export default async function OpenGraphImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const title = titleFor(slug);
  const big = title.length > 34;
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
            <div style={{ display: "flex", fontSize: 14, fontWeight: 700, letterSpacing: 4, color: "rgba(255,255,255,.6)" }}>SCHOOL ERP · FEATURE</div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", fontSize: big ? 56 : 68, fontWeight: 800, lineHeight: 1.05, letterSpacing: -2, maxWidth: 1000 }}>
            {title}
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,.78)", maxWidth: 900 }}>
            One connected platform for principals, teachers, students and parents.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: 10 }}>
            {[["#1D6FE8", "ERP"], ["#7C3AED", "AI Tutor"], ["#16A34A", "LMS"]].map(([c, l]) => (
              <div key={l} style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 18px", borderRadius: 999, background: "rgba(255,255,255,.08)", border: "1px solid rgba(255,255,255,.16)", fontSize: 20, fontWeight: 700 }}>
                <div style={{ width: 12, height: 12, borderRadius: 999, background: c, display: "flex" }} />
                <span>{l}</span>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", fontSize: 22, fontWeight: 700, color: "#F98A2B" }}>skolarbot.com/features</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
