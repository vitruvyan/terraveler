import localFont from "next/font/local";

/* The fourth face, allowed inside a speech balloon and nowhere else
   (.claude/skills/terraveler-design/SKILL.md). Declared here and not in the
   root layout, so that a page without a balloon never downloads it. */
const balloon = localFont({
  src: "../../app/fonts/shantell-balloon.woff2",
  weight: "480",
  variable: "--font-balloon",
  display: "swap",
  adjustFontFallback: false,
});

/** Whatever stands in here may show balloons. */
export default function BalloonFace({ children }: { children: React.ReactNode }) {
  return <div className={balloon.variable}>{children}</div>;
}
