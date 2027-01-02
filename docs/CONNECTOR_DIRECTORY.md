# Terraveler in Claude's directory of connectors

What Anthropic asks of a connector, read on 2 January 2027, and where this repository answers it. The pages change:
read them again before a new submission.

- Requirements and the portal's steps: https://claude.com/docs/connectors/building/submission
- What reviewers check: https://claude.com/docs/connectors/building/review-criteria
- Policy: https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy
- The portal: https://claude.ai/directory/manage (any paid plan; choose "MCP connector")

A submission is scanned and, by default, listed as **Community**. **Verified** has no application: Anthropic picks the
listing, and only then asks by email for a test account. Credentials never go in the portal.

| They ask | We answer |
| - | - |
| A remote server over HTTPS, Streamable HTTP | `lib/mcp/server.ts` |
| OAuth 2.0, a 401 that names the metadata, PKCE S256, CIMD or DCR | `app/.well-known/`, `app/api/oauth/` |
| `title` and `readOnlyHint` or `destructiveHint` on every tool | `TITLES` in `lib/mcp/catalogue.ts`; held by `test/mcp-server.test.ts` |
| Descriptions that say what a tool does and do not steer the assistant | the same test refuses the phrases we had |
| Reading and writing in separate tools | the catalogue |
| Public documentation, with at least three examples | `/connector` |
| A privacy policy | `/privacy`, "Terraveler inside an AI assistant" |
| 3 to 5 PNG pictures of the card, at least 1000 px wide, without the prompt | taken from the real card with a stand-in chat |
| Links the card opens, on our own domain | `https://www.terraveler.com` |

Two things to keep in mind when the catalogue changes:

- a new tool needs a title, or the server does not start;
- `fetch_source_text` and the other reads of a source are declared read-only although they leave a receipt. The receipt
  is our own record of the reading, the tool's description says so, and nothing the person owns changes.

A material change to the tools, to what they collect or to the address has to be told to Anthropic (policy 3.H).
