import type { Config } from "tailwindcss";
import preset from "@skolar/config/tailwind";

const config: Config = {
  presets: [preset],
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
    "../../packages/shared-ui/src/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ["var(--font-display)", "ui-serif", "Georgia", "serif"],
      },
      // A school's palette comes from its own theme settings at runtime, injected
      // as CSS custom properties (see app/layout.tsx). Tailwind cannot know those
      // values at build time, so the template classes read the variables instead
      // of hard-coded colour steps.
      colors: {
        site: {
          accent: "rgb(var(--site-accent) / <alpha-value>)",
          ink: "rgb(var(--site-ink) / <alpha-value>)",
          surface: "rgb(var(--site-surface) / <alpha-value>)",
        },
      },
    },
  },
};

export default config;
