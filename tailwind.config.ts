import type { Config } from "tailwindcss";

const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        paper: v("paper"),
        surface: v("surface"),
        "surface-2": v("surface-2"),
        line: v("line"),
        ink: v("ink"),
        muted: v("muted"),
        coral: v("coral"),
        "coral-strong": v("coral-strong"),
        "coral-soft": v("coral-soft"),
        "on-coral": v("on-coral"),
        sage: v("sage"),
        "sage-soft": v("sage-soft"),
        protein: v("protein"),
        "protein-soft": v("protein-soft"),
        carbs: v("carbs"),
        "carbs-soft": v("carbs-soft"),
        fat: v("fat"),
        "fat-soft": v("fat-soft"),
        good: v("sage"),
        warn: v("warn"),
        bad: v("bad"),
        // 1.x names kept so nothing that still references them breaks
        bg: v("paper"),
        border: v("line"),
        text: v("ink"),
        accent: v("coral"),
        "accent-strong": v("coral-strong"),
        calories: v("coral"),
      },
      fontFamily: {
        sans: ["Rubik", "system-ui", "sans-serif"],
        display: ["Karantina", "Rubik", "system-ui", "sans-serif"],
      },
      borderRadius: {
        card: "20px",
        hero: "28px",
        pill: "999px",
      },
      boxShadow: {
        lift: "0 1px 0 rgb(var(--line)), 0 8px 24px -16px rgb(var(--ink) / 0.25)",
        nav: "0 -8px 24px -18px rgb(var(--ink) / 0.35)",
      },
      keyframes: {
        pop: { "0%": { transform: "scale(.92)", opacity: "0" }, "100%": { transform: "scale(1)", opacity: "1" } },
        rise: { "0%": { transform: "translateY(8px)", opacity: "0" }, "100%": { transform: "translateY(0)", opacity: "1" } },
        sheet: { "0%": { transform: "translateY(100%)" }, "100%": { transform: "translateY(0)" } },
        draw: { "0%": { strokeDashoffset: "var(--from)" }, "100%": { strokeDashoffset: "var(--to)" } },
      },
      animation: {
        pop: "pop .22s cubic-bezier(.2,.9,.3,1.2) both",
        rise: "rise .28s ease-out both",
        sheet: "sheet .28s cubic-bezier(.2,.8,.2,1) both",
      },
    },
  },
  plugins: [],
};

export default config;
