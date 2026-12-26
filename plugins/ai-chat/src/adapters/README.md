# `adapters`

The connection to the outside: the HTTP client, the stream, the page read from the DOM, the portal read from the new frontend system's app tree (not the DOM), the Excalidraw layout and loaders (`mermaid` is loaded lazily by `ui/`), and assistant-ui (only in `assistantUi/`). It may import `application`, `domain`, and `api`, not `ui`.
