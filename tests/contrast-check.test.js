// tests/contrast-check.test.js — run with: node tests/contrast-check.test.js
// (or automatically via tests/run-all.js, which discovers every *.test.js)
//
// Independently verifies the WCAG 2.1 AA contrast claims made in the
// styles.css comment header, using the real W3C relative-luminance
// formula — not just trusting the comment. This mirrors exactly the
// same check performed on the desktop (Tkinter) app's theme palettes
// earlier in this project, applied here to the PWA's CSS custom
// properties.
//
// Colour values are hand-copied from css/styles.css. If you change a
// theme's colours, update the corresponding entry below — this file
// deliberately does NOT parse the CSS itself (no CSS parser dependency
// for a project with zero runtime dependencies), so keeping the two in
// sync is a manual but simple step, flagged here explicitly.

import assert from "node:assert/strict";

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
}

const THEMES = {
  light: {
    bg: "#f7f8fb", surface: "#ffffff",
    textPrimary: "#17202b", textSecondary: "#4b5563", textMuted: "#6b7280",
    accent: "#0067c0", accentText: "#ffffff",
    success: "#146c2e", successBg: "#e6f4ea",
    warning: "#8a5300", warningBg: "#fff4d9",
    danger: "#b3261e", dangerBg: "#fce8e6",
  },
  dark: {
    bg: "#14161a", surface: "#1e2128",
    textPrimary: "#f2f4f8", textSecondary: "#c2c8d2", textMuted: "#9aa2af",
    accent: "#6fc0ff", accentText: "#00233d",
    success: "#7fe0a0", successBg: "#123722",
    warning: "#ffcf70", warningBg: "#3a2c05",
    danger: "#ff9a90", dangerBg: "#3a1613",
  },
  "high-contrast": {
    bg: "#000000", surface: "#000000",
    textPrimary: "#ffffff", textSecondary: "#ffffff", textMuted: "#e0e0e0",
    accent: "#ffff00", accentText: "#000000",
    success: "#00ff66", successBg: "#003311",
    warning: "#ffcc00", warningBg: "#332900",
    danger: "#ff5555", dangerBg: "#330000",
  },
};

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function relativeLuminance([r, g, b]) {
  const chan = (c) => {
    c = c / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hexToRgb(hex1));
  const l2 = relativeLuminance(hexToRgb(hex2));
  const [lighter, darker] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (lighter + 0.05) / (darker + 0.05);
}

const WCAG_AA_NORMAL = 4.5;

for (const [themeName, c] of Object.entries(THEMES)) {
  const checks = [
    ["text-primary on bg", c.textPrimary, c.bg],
    ["text-secondary on bg", c.textSecondary, c.bg],
    ["text-primary on surface", c.textPrimary, c.surface],
    ["accent-text on accent", c.accentText, c.accent],
    ["success on success-bg", c.success, c.successBg],
    ["warning on warning-bg", c.warning, c.warningBg],
    ["danger on danger-bg", c.danger, c.dangerBg],
  ];
  for (const [label, fg, bg] of checks) {
    test(`[${themeName}] ${label} meets WCAG AA (≥4.5:1)`, () => {
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= WCAG_AA_NORMAL,
        `${fg} on ${bg} = ${ratio.toFixed(2)}:1, needs ≥${WCAG_AA_NORMAL}:1`
      );
    });
  }
}

console.log(`\n${passed} contrast check(s) passed across ${Object.keys(THEMES).length} themes.`);
