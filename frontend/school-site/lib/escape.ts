/**
 * Putting values into markup that React does not escape.
 *
 * `dangerouslySetInnerHTML` is how a written page, its stylesheet and its
 * script reach the browser (components/CustomPage.tsx), and React writes those
 * strings out as they are. Anything this app adds to them — or anything that
 * must not be able to leave the element it was put in — is made safe here.
 */

/** A value for inside a quoted HTML attribute: `&`, quotes and angle brackets escaped. */
export function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * A stylesheet that cannot close its own `<style>` element.
 *
 * The HTML parser ends a `<style>` at the first `</style`, whatever the CSS
 * around it means, so a site stylesheet of `</style><script>…</script>` was a
 * script on the school's address. `<` has no meaning in CSS outside strings,
 * comments and `url()`, and in strings and `url()` the CSS escape `\3C ` (the
 * space ends the escape and is consumed by it) still means `<` — so an SVG data
 * URI keeps working, while the HTML parser never sees a `<` to end the element on.
 */
export function styleText(css: string): string {
  return css.replace(/</g, "\\3C ");
}
