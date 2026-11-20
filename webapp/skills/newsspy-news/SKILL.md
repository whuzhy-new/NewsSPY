---
name: newsspy-news
description: Search and cite NewsSPY news and event developments from the past seven days through the connected NewsSPY MCP server.
---

Use the connected `newsspy` MCP server at `https://newsspy.octoai.cc/mcp` with Streamable HTTP. If the tools are missing and the user has asked to connect NewsSPY, add the server through the current client's MCP settings. Reuse any existing connection to this URL. Start OAuth from the client on the device where it runs, and ask the user to approve in the browser opened by that client. The client receives the callback and stores credentials. If client settings require user interaction, guide the user to that step or to the [NewsSPY setup prompt](https://newsspy.octoai.cc/open-platform).

1. Use `search_events` for developments across reports. Use `search_news` for individual articles or for filtering by publisher. Pass only the filters that match the request. The category keys are `global`, `china`, `taiwan`, `finance`, and `ai`. Pass ISO 8601 timestamps in `from` and `to` when the user specifies a time range.
2. Read more with `nextCursor` as `cursor`, keeping the other filters. Use `get_event` or `get_news` with a returned `id` when details are needed.
3. Summarize relevant facts. Cite an event’s NewsSPY link and the relevant original report links. Identify the publisher and use `progressAt` for event timing and `publishedAt` for an article. If there are no matches, report the search scope. The server covers a rolling seven-day window.
