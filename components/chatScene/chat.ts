/* The card's side of MCP Apps (protocol 2026-01-26): JSON-RPC over postMessage
 * with the chat that shows the card. The card can reach nothing else: every
 * question to Terraveler and every link goes through the chat.
 *
 * Written here and not taken from the official package because the card needs
 * five messages of it, and the package brings a schema library along (264 KB). */

const PROTOCOL = "2026-01-26";
const PATIENCE_MS = 30_000;

/** What the chat says about itself. An update carries only what changed. */
export interface ChatContext {
  theme?: "light" | "dark";
  styles?: { variables?: Record<string, string | undefined> };
  displayMode?: string;
  availableDisplayModes?: string[];
  safeAreaInsets?: { top: number; right: number; bottom: number; left: number };
}

/** The answer of a tool, as the chat hands it over. */
export interface ToolResult {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export interface Chat {
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  openLink(url: string): void;
  /** Asks for a way of being shown. The chat decides, and its answer arrives as context. */
  showAs(mode: "inline" | "fullscreen"): void;
  resized(width: number, height: number): void;
}

/** What the chat tells the card. */
export interface FromChat {
  context(changed: ChatContext): void;
  /** The arguments of the call that this card stands under. */
  input(args: Record<string, unknown>): void;
  result(result: ToolResult): void;
  cancelled(): void;
  leaving(): void;
}

export function joinChat(on: FromChat): Chat {
  const chat = window.parent;
  const waiting = new Map<number, (answer: { result?: unknown; error?: { message?: string } }) => void>();
  let last = 0;

  const send = (message: object) => chat.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const notify = (method: string, params: object = {}) => send({ method, params });
  const ask = <T>(method: string, params: object) => new Promise<T>((done, fail) => {
    const id = ++last;
    const late = setTimeout(() => { waiting.delete(id); fail(new Error(`${method}: no answer`)); }, PATIENCE_MS);
    waiting.set(id, ({ result, error }) => {
      clearTimeout(late);
      if (error) fail(new Error(error.message ?? method));
      else done(result as T);
    });
    send({ id, method, params });
  });

  const told: Record<string, (params: any) => void> = {
    "ui/notifications/host-context-changed": (params) => on.context(params ?? {}),
    "ui/notifications/tool-input": (params) => on.input(params?.arguments ?? {}),
    "ui/notifications/tool-result": (params) => on.result(params ?? {}),
    "ui/notifications/tool-cancelled": () => on.cancelled(),
  };
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== chat || e.data?.jsonrpc !== "2.0") return;
    const { id, method, params } = e.data;
    if (method === undefined) {
      waiting.get(id)?.(e.data);
      waiting.delete(id);
    } else if (id === undefined) told[method]?.(params);
    else {
      const known = method === "ping" || method === "ui/resource-teardown";
      if (method === "ui/resource-teardown") on.leaving();
      send(known ? { id, result: {} } : { id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  });

  void ask<{ hostContext?: ChatContext }>("ui/initialize", {
    protocolVersion: PROTOCOL,
    appInfo: { name: "terraveler-crew-scene", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  }).then(({ hostContext }) => {
    on.context(hostContext ?? {});
    notify("ui/notifications/initialized");
  }).catch(() => { /* no chat around it: the card stays as it is */ });

  return {
    callTool: (name, args) => ask<ToolResult>("tools/call", { name, arguments: args }),
    openLink: (url) => void ask("ui/open-link", { url }).catch(() => {}),
    showAs: (mode) => void ask<{ mode?: string }>("ui/request-display-mode", { mode })
      .then((given) => on.context({ displayMode: given?.mode })).catch(() => {}),
    resized: (width, height) => notify("ui/notifications/size-changed", { width, height }),
  };
}
