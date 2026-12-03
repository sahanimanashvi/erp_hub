/**
 * Design tokens mirrored from packages/shared-config/tailwind-preset.js.
 *
 * NativeWind covers the class-based cases; this file exists for the places RN
 * needs real values — shadow objects, StatusBar colors, chart fills, anything
 * passed as a prop rather than a className.
 */

export const brand = {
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
} as const;

/**
 * Primary Orange — the action colour, not the brand.
 *
 * The marketing site and the portals reserve this for the one thing a screen
 * wants you to do ("Explore Modules", Save, Submit) and keep `brand` blue for
 * identity and navigation. The app follows the same split.
 */
export const action = {
  50: "#FFF1EB",
  100: "#FFDCCC",
  200: "#FEB999",
  300: "#FC9566",
  400: "#FA7233",
  500: "#F85000",
  600: "#C94100",
  700: "#9A3200",
} as const;

/** Heading ink — Dark Navy, with the Gray-Blue used for secondary copy. */
export const ink = {
  700: "#536588",
  800: "#0B1440",
  900: "#00062B",
} as const;

/** Slate ramp — the portals' neutral scale (Tailwind default slate). */
export const slate = {
  50: "#f8fafc",
  100: "#f1f5f9",
  200: "#e2e8f0",
  300: "#cbd5e1",
  400: "#94a3b8",
  500: "#64748b",
  600: "#475569",
  700: "#334155",
  800: "#1e293b",
  900: "#0f172a",
} as const;

/** Status accents, matching the portals' emerald/amber/rose usage. */
export const accent = {
  success: "#10b981",
  warning: "#f59e0b",
  danger: "#e11d48",
  info: "#0ea5e9",
} as const;

export const radius = {
  md: 8,
  lg: 12,
  xl: 16, // preset xl: 1rem
  "2xl": 24, // preset 2xl: 1.5rem
  full: 9999,
} as const;

/**
 * The web preset's `boxShadow.soft` — "0 4px 24px -8px rgba(30,27,75,0.15)" —
 * expressed for RN. iOS reads the shadow* keys; Android only honours elevation.
 */
export const shadow = {
  soft: {
    shadowColor: "#1e1b4b",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 3,
  },
} as const;

export const colors = { brand, slate, accent } as const;
