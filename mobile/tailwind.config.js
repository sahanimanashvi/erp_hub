/**
 * Mirrors packages/shared-config/tailwind-preset.js — colors, spacing and radii
 * only. The web preset's other keys do not survive the platform change:
 *
 *   - tailwindcss-animate      → not RN-compatible
 *   - backdropBlur             → needs expo-blur, no CSS equivalent
 *   - boxShadow (soft/glass)   → RN shadowColor/shadowOffset/elevation, see theme/tokens.ts
 *   - fontFamily var(--font-sans) → a real font load via expo-font
 *
 * So we restate the tokens rather than `presets: [preset]` wholesale.
 */
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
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
        // Primary Orange — the action colour. Blue stays the brand; this is
        // reserved for a screen's main action, as on the site and the portals.
        action: {
          50: "#FFF1EB",
          100: "#FFDCCC",
          200: "#FEB999",
          300: "#FC9566",
          400: "#FA7233",
          500: "#F85000",
          600: "#C94100",
          700: "#9A3200",
        },
      },
      spacing: {
        13: "3.25rem",
      },
      borderRadius: {
        xl: "1rem",
        "2xl": "1.5rem",
      },
    },
  },
  plugins: [],
};
