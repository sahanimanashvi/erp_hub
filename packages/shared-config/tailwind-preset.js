/**
 * Skolar Bot design tokens — shared Tailwind preset.
 *
 * ONE palette for the whole product: the marketing site's hero blue is the
 * brand, and the six portals, the shared UI package and the AI Tutor apps all
 * read it from here. It used to live only in the website's own config while the
 * portals shipped a deep indigo, so the site and the app a customer logged into
 * did not look like the same product.
 *
 * Primary Blue #0054F8 at 600 · Deep Blue #0036AA at 700 · Light Blue #E6F2FE
 * at 50 · Dark Navy #00062B anchors the ramp at 900.
 */
/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#E6F2FE",
          100: "#CCE2FD",
          200: "#99C4FB",
          300: "#66A6F9",
          400: "#3388F7",
          500: "#1A6CF8",
          600: "#0054F8",
          700: "#0036AA",
          800: "#002B87",
          900: "#00062B",
        },
        // Primary Orange #F85000 at 500 — the hero's CTA gradient and eyebrow
        // pills. Deliberately the only warm ramp, so it always reads as action.
        accent: {
          50: "#FFF1EB",
          100: "#FFDCCC",
          200: "#FEB999",
          300: "#FC9566",
          400: "#FA7233",
          500: "#F85000",
          600: "#C94100",
          700: "#9A3200",
        },
        // Heading ink. 900 is Dark Navy; 700 is the Gray-Blue used for secondary
        // copy against it.
        ink: {
          700: "#536588",
          800: "#0B1440",
          900: "#00062B",
        },
        // Status / category accents, kept out of both brand ramps so they never
        // read as a call to action.
        success: "#22C55E",
        feature: "#A855F7",
        // Page ground behind the cards.
        haze: "#F5F6FA",
      },
      spacing: {
        13: "3.25rem",
      },
      borderRadius: {
        xl: "1rem",
        "2xl": "1.5rem",
      },
      boxShadow: {
        // Tinted with the navy that anchors the brand ramp, not a neutral grey.
        soft: "0 4px 24px -8px rgba(0, 6, 43, 0.15)",
        glass: "0 8px 32px rgba(0, 54, 248, 0.12)",

        // A card that reads as a raised slab rather than a rectangle with a
        // blur behind it.
        //
        // Depth comes from LAYERS, not from one big shadow: a hairline contact
        // shadow keeps the card touching the page, a mid key shadow gives it
        // its body, and a wide ambient one is the light the room throws back.
        // A single large blur only reads as "further away", which is why
        // `soft` looks flat however much you increase it.
        //
        // Keep the negative spread on the widest layer modest: -40px or
        // more eats the very blur that does the work, which is the usual
        // reason a shadow looks weak however high its alpha goes.
        //
        // The two insets are the other half of it — a lit top edge and a
        // shaded bottom one, so the surface itself is angled towards the light
        // rather than being a flat fill with a shadow underneath.
        lift: [
          "inset 0 1px 0 rgba(255, 255, 255, 0.95)",
          "inset 0 -1px 0 rgba(0, 6, 43, 0.06)",
          "0 2px 4px rgba(0, 6, 43, 0.08)",
          "0 8px 16px -6px rgba(0, 6, 43, 0.18)",
          "0 24px 40px -14px rgba(0, 6, 43, 0.34)",
          "0 52px 84px -30px rgba(0, 6, 43, 0.42)",
        ].join(", "),

        // The same slab at chip scale. A pill 50px tall wearing `lift` gets a
        // shadow half its own height and reads as hovering rather than
        // raised, so the offsets and blurs come down with the element.
        "lift-sm": [
          "inset 0 1px 0 rgba(255, 255, 255, 0.95)",
          "inset 0 -1px 0 rgba(0, 6, 43, 0.05)",
          "0 1px 2px rgba(0, 6, 43, 0.07)",
          "0 4px 8px -3px rgba(0, 6, 43, 0.14)",
          "0 12px 20px -8px rgba(0, 6, 43, 0.22)",
          "0 24px 36px -16px rgba(0, 6, 43, 0.26)",
        ].join(", "),

        // The same slab, picked further up off the page — for the hover or
        // active state of anything using `lift`.
        "lift-lg": [
          "inset 0 1px 0 rgba(255, 255, 255, 0.95)",
          "inset 0 -1px 0 rgba(0, 6, 43, 0.06)",
          "0 2px 4px rgba(0, 6, 43, 0.08)",
          "0 12px 22px -8px rgba(0, 6, 43, 0.22)",
          "0 36px 56px -16px rgba(0, 6, 43, 0.40)",
          "0 80px 110px -34px rgba(0, 6, 43, 0.48)",
        ].join(", "),
      },
      backdropBlur: {
        xs: "2px",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        // Poppins — the design's display/button face. Every app sets
        // --font-display in its layout so this resolves everywhere.
        display: ["var(--font-display)", "var(--font-sans)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
