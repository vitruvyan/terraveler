"use client";
import type { ReactNode } from "react";
import DeskRail, { placeOf, type DeskPlace } from "./DeskRail";

/* The desk had two indexes: seventeen links here and five places on the home.
   There is one now. This shell keeps its name and props so the pages that
   wear it did not have to change; it only says which page is being shown. */
export type AdminArea = "dashboard" | "projects" | "team" | "workspace" | "administration";
const AREA: Record<Exclude<AdminArea, "administration">, { place: DeskPlace; href: string }> = {
  dashboard: { place: "desk", href: "/desk/home" },
  workspace: { place: "desk", href: "/desk?tab=workspace" },
  projects: { place: "content", href: "/desk/projects" },
  team: { place: "crew", href: "/desk/team" },
};

export function AdminShell({ active, currentHref, children }: { active: AdminArea; currentHref?: string; children: ReactNode }) {
  const known = active === "administration" ? null : AREA[active];
  const current = currentHref ?? known?.href;
  return <DeskRail active={known?.place ?? placeOf(current ?? "")} current={current}>{children}</DeskRail>;
}
