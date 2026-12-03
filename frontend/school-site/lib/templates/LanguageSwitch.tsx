"use client";

import { useEffect, useState } from "react";

/**
 * The Hindi/English switch for the Vidya template.
 *
 * The stylesheet hides the inactive language with `body[data-lang="hi"] .only-en`,
 * so the switch has to set the attribute on `document.body` — which the server
 * cannot do. This is the one client component in the renderer.
 *
 * The default comes from the CMS (`site.languages.default`) and is applied on
 * mount rather than rendered into the markup, so the server output stays
 * identical for both languages and can be cached as one page.
 */
export function LanguageSwitch({ defaultLang }: { defaultLang: string }) {
  const [lang, setLang] = useState(defaultLang === "en" ? "en" : "hi");

  useEffect(() => {
    document.body.dataset.lang = lang;
  }, [lang]);

  return (
    <div className="langbtn">
      <button className={lang === "hi" ? "on" : undefined} onClick={() => setLang("hi")}>
        हिंदी
      </button>
      <button className={lang === "en" ? "on" : undefined} onClick={() => setLang("en")}>
        English
      </button>
    </div>
  );
}
