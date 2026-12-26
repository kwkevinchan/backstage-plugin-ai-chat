# `wiring`

The plain functions that `plugin.ts` calls at startup, in order: each one builds one part (models, stores, tools, delegation, schedules) from the settings and the services it is given. It may import every other folder, and only `plugin.ts` and `host.ts` import it.
