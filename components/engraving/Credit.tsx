import { PLATES } from "@/lib/plates";

/** The line under an antique map: whose it is, when it was made, whether it is free, and where it comes from. */
export default function Credit({ of }: { of: keyof typeof PLATES }) {
  const { credit, date, license, source_url } = PLATES[of];
  return <p className="eng-credit">{credit}, {date} · {license} · <a href={source_url}>Wikimedia Commons</a></p>;
}
