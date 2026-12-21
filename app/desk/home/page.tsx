import { redirect } from "next/navigation";
import { deskHref } from "@/lib/deskPlaces";

/* The Desk's home is Today. The old address still arrives. */
export default function DeskHomeRedirect() {
  redirect(deskHref("today"));
}
