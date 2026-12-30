import { createRoot } from "react-dom/client";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import Card from "./Card";
import "./card.css";

/* The entry of the card (scripts/build_chat_scene.mjs). The page around it, with
 * the atlas in it, is written by lib/mcp/chatScene.ts. */

const atlas = JSON.parse(document.getElementById("atlas")!.textContent!) as OrreryAtlas;
createRoot(document.getElementById("card")!).render(<Card atlas={atlas} />);
// The engraver's tools are fetched while the agent is still asking, so that the scene opens with its first line.
void import("@/components/orrery/theatre").catch(() => {});
