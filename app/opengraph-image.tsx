import { ImageResponse } from "next/og";
import { MARK_DISPLAY, MARK_SUN } from "@/components/markPaths";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Terraveler — an atlas of geo-history, written in tandem";

/** Default OG/Twitter card for the site and any page without its own. Pure
 *  ImageResponse (no external fonts/images) so it never depends on remote
 *  fetches at build or request time. */
export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#f2e6cf",
          fontFamily: "Georgia, serif",
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 28,
            right: 28,
            bottom: 28,
            left: 28,
            border: "2px solid #2b2117",
          }}
        />
        {/* Sun Rose, the mark: the display cut in the brass the site prints marks in. */}
        <svg width="132" height="132" viewBox="0 0 256 256" style={{ marginBottom: 14 }}>
          <circle cx={MARK_SUN.cx} cy={MARK_SUN.cy} r={MARK_SUN.r} fill="#a9772f" />
          <path d={MARK_DISPLAY} fill="#a9772f" />
        </svg>
        <div style={{ fontSize: 76, color: "#2b2117", letterSpacing: 2, fontWeight: 700 }}>
          TERRAVELER
        </div>
        <div style={{ fontSize: 30, color: "#5a4a34", marginTop: 14, fontStyle: "italic" }}>
          An atlas of geo-history, written in tandem
        </div>
      </div>
    ),
    { ...size }
  );
}
