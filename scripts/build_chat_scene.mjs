/* Builds the card that a chat shows under claim_task (components/chatScene) into
 * public/chat-scene, before Next.js looks at public/. The chat keeps the card in
 * a sandbox of its own, so it is not a page of the site but plain files:
 * card.js and card.css under fixed names, which lib/mcp/chatScene.ts writes into
 * its page, and whatever they load under names that change with the content. */
import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = `${root}public/chat-scene`;
rmSync(out, { recursive: true, force: true });

/** The site's tokens, for the sheet alone (components/chatScene/card.css says why). */
const tokens = {
  name: "terraveler-tokens",
  setup(b) {
    b.onResolve({ filter: /^terraveler:tokens$/ }, () => ({ path: "tokens", namespace: "tokens" }));
    b.onLoad({ filter: /.*/, namespace: "tokens" }, () => {
      const block = /^:root \{\n([\s\S]*?)^\}/m.exec(readFileSync(`${root}app/globals.css`, "utf8"));
      if (!block) throw new Error("app/globals.css no longer opens with a :root block of tokens");
      return { contents: `.orr {\n${block[1]}}`, loader: "css" };
    });
  },
};

await build({
  entryPoints: { card: `${root}components/chatScene/main.tsx` },
  outdir: out,
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  minify: true,
  jsx: "automatic",
  alias: { "@": root.replace(/\/$/, "") },
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".woff2": "file" },
  external: ["/orrery/*"], // painted.css: the stylesheet is served from this site, so these addresses hold there too
  chunkNames: "parts/[name]-[hash]",
  assetNames: "parts/[name]-[hash]",
  plugins: [tokens],
  logLevel: "warning",
});
