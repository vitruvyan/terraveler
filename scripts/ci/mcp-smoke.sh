#!/bin/sh
# Start the production build and check that the one MCP server refuses anonymous callers.
# Same checks as the "Modern MCP smoke" stage of the Jenkinsfile.
set -eu
mkdir -p reports
npm start -- -p 3000 >reports/next.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
ready=0
for attempt in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:3000/connect >/dev/null; then
        ready=1
        break
    fi
    sleep 1
done
if [ "$ready" -ne 1 ]; then
    cat reports/next.log
    exit 1
fi
# The one MCP server needs a sign-in from the very first request: without a bearer every
# method (initialize, tools/list, server/discover) is a 401 whose WWW-Authenticate names the
# protected-resource metadata. No credential is used or stored here.
mcp() {
    method="$1"; body="$2"; shift 2
    status=$(curl -sS -o "reports/$method.json" -D "reports/$method.headers" -w '%{http_code}' \
        -X POST http://127.0.0.1:3000/api/mcp -H 'Content-Type: application/json' "$@" -d "$body")
    test "$status" = '401'
    grep -qi '^www-authenticate:.*Bearer.*resource_metadata=' "reports/$method.headers"
    grep -q 'oauth-protected-resource/api/mcp' "reports/$method.headers"
}
mcp initialize '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"ci","version":"1"}}}'
mcp tools-list '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
mcp server-discover '{"jsonrpc":"2.0","id":3,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}' \
    -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: server/discover'
# The protected-resource metadata the challenge points at names the one resource.
curl -fsS http://127.0.0.1:3000/.well-known/oauth-protected-resource/api/mcp >reports/resource.json
grep -q '"resource":"https://www.terraveler.com/api/mcp"' reports/resource.json
grep -qF '"scopes_supported":["contribute","appeal"]' reports/resource.json
# No browser GET stream: anything but a browser gets 405.
test "$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/mcp)" = '405'
