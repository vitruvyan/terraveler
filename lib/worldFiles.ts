import { withPages, type AgentPage, type PaintedMap, type Staging, type Written } from "./paintedMap";
import infernoMap from "@/data/worlds/inferno/terraveler-map.json";
import infernoStaging from "@/data/worlds/inferno/staging.json";
import infernoWritten from "@/data/worlds/inferno/written.json";
import infernoPages from "@/data/worlds/inferno/pages.json";

/** The files of every painted world. Heavy (a whole canto is in there), so
 *  only the page of a world and the search route read them; lists read lib/worlds.ts. */
export const WORLD_FILES: Record<string, { map: PaintedMap; staging: Staging; written: Written }> = {
  inferno: {
    map: infernoMap as unknown as PaintedMap,
    staging: infernoStaging as unknown as Staging,
    written: withPages(infernoWritten as unknown as Written, infernoPages as unknown as Record<string, AgentPage>),
  },
};
