"use client";

import type { ReactElement } from "react";
import { BrandedHallTicket } from "./branded";
import { ClassicHallTicket } from "./classic";
import type { TicketTemplateProps } from "./shared";

export type { TicketTemplateProps } from "./shared";

/**
 * The hall-ticket designs the print screen can choose between. Adding another is
 * a new file plus one entry here — the page needs no change.
 */
export const HALL_TICKET_TEMPLATES = [
  {
    id: "branded",
    name: "Branded (with letterhead)",
    Component: BrandedHallTicket,
  },
  {
    id: "classic",
    name: "Classic (plain)",
    Component: ClassicHallTicket,
  },
] as const;

export type HallTicketTemplateId = (typeof HALL_TICKET_TEMPLATES)[number]["id"];

export function templateById(id: string): (p: TicketTemplateProps) => ReactElement {
  const found = HALL_TICKET_TEMPLATES.find((t) => t.id === id);
  return (found ?? HALL_TICKET_TEMPLATES[0]).Component;
}
