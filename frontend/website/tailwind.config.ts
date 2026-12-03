import type { Config } from "tailwindcss";
import preset from "@skolar/config/tailwind";

// Palette and fonts come from the shared preset — the same tokens the six
// portals and the AI Tutor apps read, so the marketing site and the product a
// customer logs into are one brand. Only the content globs are local.
//
// The 2026 marketing redesign adds a `site` palette on top. It is deliberately
// LOCAL rather than pushed into the shared preset: the redesign gives each of
// the five products its own accent (ERP blue, AI Tutor purple, Live green, Kids
// orange, AI Lab teal), which is a story the marketing pages tell and the
// portals do not. Putting it in the preset would hand six portals a palette
// none of them asked for. `site.blue`/`site.orange` sit a shade off brand-600 /
// accent-500 because the design specifies those exact values.
const config: Config = {
  presets: [preset],
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
    // The ERP portals, served from this app (app/(student) etc. are under ./app).
    "./portals/**/*.{ts,tsx}",
    "../../packages/shared-ui/src/**/*.{ts,tsx}",
    "../../packages/classroom/src/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        site: {
          navy: "#0B1B3A",
          dark: "#050E22",
          tint: "#F6F8FC",
          blue: "#1D6FE8",
          "blue-light": "#5B9BFF",
          "blue-tint": "#EAF1FD",
          purple: "#7C3AED",
          "purple-light": "#A78BFA",
          "purple-tint": "#F3EEFD",
          green: "#16A34A",
          "green-light": "#4ADE80",
          "green-tint": "#E9F8EF",
          orange: "#F26A21",
          "orange-light": "#F98A2B",
          "orange-tint": "#FFF1E8",
          "orange-dark": "#C6480F",
          teal: "#0891B2",
          "teal-light": "#22D3EE",
          "teal-tint": "#E0F7FA",
          pink: "#EC4899",
        },
      },
      backgroundImage: {
        // The five product colours in order, used for the spinning core ring
        // and every gradient divider.
        "site-rainbow":
          "conic-gradient(#1D6FE8,#7C3AED,#16A34A,#F26A21,#0891B2,#1D6FE8)",
        "site-cta": "linear-gradient(135deg,#F26A21,#F98A2B)",
      },
      boxShadow: {
        "site-card": "0 20px 60px rgba(11,27,58,.08)",
      },
      maxWidth: {
        // The handoff draws on a 1440 canvas and caps content at 1240px. That
        // leaves ~300px of dead margin each side on the 1850px+ screens this is
        // actually being reviewed on, which reads as a narrow column floating in
        // space rather than a designed page. 1560 fills the width without
        // letting body copy run past a comfortable measure — the inner blocks
        // (headings, form, hero copy) keep their own max-widths, widened to
        // match — a wide container with narrow blocks inside still reads as
        // a centred column, which is the actual complaint.
        site: "1800px",
        // The same frame one level in: max-w-site less the `lg` gutters
        // (48px each side). A section that carries `px-4 sm:px-8 lg:px-12`
        // itself and caps its content at max-w-site ends up 48px WIDER than
        // one that caps first and pads inside — which is what the nav bar
        // does, so its wordmark sat 48px inside the band below it on any
        // screen over ~1900px. Capping at this instead makes the two boxes
        // identical at every width.
        "site-inner": "1704px",
      },
    },
  },
};

export default config;
