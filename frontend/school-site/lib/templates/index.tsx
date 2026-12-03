/**
 * The template registry.
 *
 * Keys MUST match TEMPLATES in backend/erp-service/app/site_templates.py — that
 * catalogue is what the gallery offers and what the editor builds its form from;
 * this map is what can actually render. A key offered there with no entry here
 * would let a principal choose a template that renders nothing, so
 * ``resolveTemplate`` falls back rather than failing: the school's content still
 * reaches its visitors, just in a different skin.
 *
 * Each template is transcribed from the designer's source in web-templates/,
 * with that file's CSS copied verbatim to templates/<key>.css.
 */

import { Boarding } from "./boarding";
import { EarlyYears } from "./earlyyears";
import { Heritage } from "./heritage";
import { Modern } from "./modern";
import { Results } from "./results";
import type { TemplateProps } from "./types";
import { Vidya } from "./vidya";

export type { TemplateProps };

const TEMPLATES: Record<string, (props: TemplateProps) => React.JSX.Element> = {
  heritage: Heritage,
  earlyyears: EarlyYears,
  modern: Modern,
  vidya: Vidya,
  boarding: Boarding,
  results: Results,
};

export const IMPLEMENTED = Object.keys(TEMPLATES);

export function resolveTemplate(key: string) {
  return TEMPLATES[key] ?? Heritage;
}
