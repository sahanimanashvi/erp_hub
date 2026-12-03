"use client";

import { createContext, useContext } from "react";
import { Menu } from "lucide-react";
import { shellIconBtn } from "@skolar/ui";

export type NavControls = {
  /** Below lg: open the off-canvas drawer. */
  openDrawer: () => void;
  /** lg+: the sidebar is a narrow icon rail. */
  collapsed: boolean;
  toggleCollapsed: () => void;
};

/** For a header the layout does not render itself (School Setup's), to reach the layout's sidebar. */
export const NavControlsContext = createContext<NavControls | null>(null);
export const useNavControls = () => useContext(NavControlsContext);

/**
 * The menu button at the left of the top bar. Below lg the sidebar is a drawer
 * and this is the only way to reach navigation; on lg+ it narrows the sidebar
 * to its icons and widens it again.
 */
export function NavMenuButtons({ openDrawer, collapsed, toggleCollapsed }: NavControls) {
  return (
    <>
      <button onClick={openDrawer} aria-label="Open navigation" className={`-ml-1 ${shellIconBtn} lg:hidden`}>
        <Menu className="h-5 w-5" />
      </button>
      <button
        onClick={toggleCollapsed}
        aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
        aria-expanded={!collapsed}
        title={collapsed ? "Expand navigation" : "Collapse navigation"}
        className={`-ml-2 ${shellIconBtn} max-lg:hidden`}
      >
        <Menu className="h-5 w-5" />
      </button>
    </>
  );
}
