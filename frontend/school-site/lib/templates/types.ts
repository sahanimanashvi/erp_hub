import type { Section } from "@/lib/sections";
import type { NavItem, Page, Site } from "@/lib/site";
import type { Href } from "./links";

/**
 * What every template receives.
 *
 * ``nav`` is passed separately from ``site`` because a template decides how deep
 * a menu it can show — Heritage renders a single flat bar, Modern a dropdown —
 * and that is a layout decision, not a content one.
 */
export type TemplateProps = {
  site: Site;
  page: Page;
  nav: NavItem[];
  /**
   * Replaces the page body, keeping the template's header, hero and footer.
   * The builder passes its live canvas here so a school composes inside its own
   * chrome rather than against a blank rectangle.
   */
  slot?: React.ReactNode;
  /**
   * The page's hero block, if it has one.
   *
   * The banner is page data now, not template chrome — see `heroView`, which
   * turns this into the one decision a template has to make. `null` means the
   * page has no hero, and the template draws its own band around the page title.
   */
  hero?: Section | null;
  /**
   * Turns a nav path into the address a link should go to. Defaults to the
   * published site's; a preview passes one that stays inside its proxy.
   */
  href?: Href;
};
