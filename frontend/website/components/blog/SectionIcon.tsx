import {
  BookOpen, Brain, Building2, GraduationCap, Layers, LayoutGrid, Megaphone, Sparkles, Users, type LucideIcon,
} from "lucide-react";

/**
 * An icon for a blog section, chosen from its name. Sections are written by the
 * blog's writers, so there is no fixed list to map; the words a section's name
 * uses say what it is about well enough, and anything unrecognised gets a book.
 */
const RULES: [RegExp, LucideIcon][] = [
  [/product|update|release|launch|news|announce/i, Megaphone],
  [/teach|classroom|lesson|tip/i, GraduationCap],
  [/school|management|admin|erp|principal|operation/i, Building2],
  [/parent|family|community/i, Users],
  [/\bai\b|artificial|education|learning/i, Layers],
  [/research|insight|science|lab/i, Brain],
  [/story|stories|case/i, Sparkles],
];

export function sectionIcon(name: string): LucideIcon {
  return RULES.find(([re]) => re.test(name))?.[1] ?? BookOpen;
}

export const AllArticlesIcon = LayoutGrid;
