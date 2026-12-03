/**
 * The tutor's maths, as a Class 5 pupil can read it.
 *
 * The model writes its working in LaTeX — "$$\frac{6}{8} + \frac{1}{8} =
 * \frac{7}{8}$$" — and the tutor printed that as it came, so a child asking
 * what 3/4 + 1/8 is got a screen of backslashes and braces around a correct
 * answer (SAI-020). This turns the LaTeX a school answer actually uses into
 * plain text: fractions as 7/8, operators as their signs, delimiters dropped.
 * Anything it does not know is left as written rather than guessed at.
 *
 * Every assistant writes maths this way, not just the tutor: the teacher's
 * "three exit-ticket questions on fractions" came back as "\( \frac{18}{24} \)"
 * (TAI-027). So the chat bubble's Markdown renderer runs every answer through
 * this, and no page has to remember to.
 *
 * Plain text, not rendered maths: the bubble builds React nodes from text, so
 * nothing the model writes can become markup.
 */

const SYMBOLS: Record<string, string> = {
  times: "×", div: "÷", cdot: "·", pm: "±", mp: "∓",
  leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈",
  infty: "∞", pi: "π", theta: "θ", alpha: "α", beta: "β", degree: "°", circ: "°",
  rightarrow: "→", to: "→", Rightarrow: "⇒", implies: "⇒", therefore: "∴",
  ldots: "…", dots: "…", cdots: "…",
};

const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
};

/** A fraction's part, bracketed when it is more than one term: (6+1)/8, not 6+1/8. */
function part(s: string): string {
  const t = s.trim();
  return /^[\w.]+$/.test(t) ? t : `(${t})`;
}

/** One maths expression, delimiters already removed. */
function expression(src: string): string {
  let s = src;
  // Innermost first, so \frac{\frac{1}{2}}{3} unwinds from the inside out.
  const frac = /\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/;
  const sqrt = /\\sqrt\s*\{([^{}]*)\}/;
  const wrap = /\\(?:text|mathrm|mathbf|textbf|boxed|operatorname|mbox)\s*\{([^{}]*)\}/;
  for (let guard = 0; guard < 50; guard++) {
    const before = s;
    s = s.replace(frac, (_, a: string, b: string) => `${part(a)}/${part(b)}`)
      .replace(sqrt, (_, a: string) => `√${part(a)}`)
      .replace(wrap, (_, a: string) => a);
    if (s === before) break;
  }
  s = s
    .replace(/\\left\s*([()[\]|])/g, "$1").replace(/\\right\s*([()[\]|])/g, "$1")
    .replace(/\\[{}]/g, (m) => m.slice(1))
    .replace(/\\%/g, "%")
    .replace(/\\(?:quad|qquad|[,;: !])/g, " ")
    .replace(/\\([A-Za-z]+)/g, (m, name: string) => SYMBOLS[name] ?? m)
    .replace(/\^\{?([0-9])\}?/g, (_, d: string) => SUPERSCRIPT[d] ?? `^${d}`)
    .replace(/[ \t]{2,}/g, " ");
  return s.trim();
}

/** Every maths span in an answer, rewritten in place; the prose around it is untouched. */
export function plainMath(text: string): string {
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, m: string) => expression(m))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => expression(m))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => expression(m))
    // Single dollars only around something that looks like maths, so "₹5 and $3"
    // in an ordinary sentence is not swallowed.
    .replace(/\$([^$\n]*[\\^_{}=+\-/][^$\n]*)\$/g, (_, m: string) => expression(m))
    // Bare commands outside any delimiter — "\frac{1}{2}" in running prose.
    .replace(/\\(?:[dt]?frac|sqrt|times|div|cdot|boxed|text)\b[^\n]*/g, (m) => expression(m));
}
