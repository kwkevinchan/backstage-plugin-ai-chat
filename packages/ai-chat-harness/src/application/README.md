# `application`

The loop itself: it runs one step after the other and reaches the outside only through `ports/`. It imports `domain` and `application`, never a `@backstage/*` package, the file system, or the network.
