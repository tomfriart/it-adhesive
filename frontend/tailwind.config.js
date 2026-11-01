/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["selector", '[data-mode="dark"]'],
  theme: {
    extend: {
      colors: {
        primary: {
          50: "var(--accent-50)",
          100: "var(--accent-100)",
          200: "var(--accent-200)",
          300: "var(--accent-300)",
          400: "var(--accent-400)",
          500: "var(--accent-500)",
          600: "var(--accent-600)",
          700: "var(--accent-700)",
          800: "var(--accent-800)",
          900: "var(--accent-900)",
        },
        surface: {
          DEFAULT: "var(--surface)",
          muted: "var(--surface-muted)",
          sunken: "var(--surface-sunken)",
          border: "var(--surface-border)",
          hover: "var(--surface-hover)",
        },
        ink: {
          DEFAULT: "var(--ink)",
          muted: "var(--ink-muted)",
          faint: "var(--ink-faint)",
        },
        success: {
          bg: "var(--success-bg)",
          fg: "var(--success-fg)",
        },
        neutralbadge: {
          bg: "var(--neutral-bg)",
          fg: "var(--neutral-fg)",
        },
        warning: {
          bg: "var(--warning-bg)",
          fg: "var(--warning-fg)",
        },
        danger: {
          bg: "var(--danger-bg)",
          fg: "var(--danger-fg)",
        },
        code: {
          DEFAULT: "var(--code-bg)",
          fg: "var(--code-fg)",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      boxShadow: {
        popover: "0 8px 24px rgb(var(--shadow-color) / 0.18)",
      },
    },
  },
  plugins: [],
};
