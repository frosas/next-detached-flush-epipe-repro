# Next detached-flush EPIPE repro

This minimal app attempts to reproduce a detached Next telemetry child that reloads `next.config.mjs`, writes to inherited stdio after its parent exits, and spins when a userland `uncaughtException` handler logs without exiting.

It targets `next@15.5.19`, the latest published stable `15.x` release at the time this repro was prepared. Next `15.x` is currently Maintenance LTS according to the official Next.js support policy.

## Reproduce the issue

```sh
npm install
npm run repro
```

Expected result with unpatched Next:

```txt
[repro] detached-flush process(es) still alive:
... node .../node_modules/next/dist/telemetry/detached-flush.js dev .../next-detached-flush-epipe-repro
[repro] cleaned up reproduced detached-flush process(es)
```

The runner kills the reproduced high-CPU process after printing it so the machine is not left burning CPU. Set `KEEP_REPRO_PROCESS=1` if you want to inspect it manually.

## Verify the proposed fix

Run the same repro flow with `FIX_NEXT_STDIO_ISSUE=1`:

```sh
FIX_NEXT_STDIO_ISSUE=1 npm run repro
```

or:

```sh
npm run repro:fixed
```

Expected result:

```txt
[repro] FIX_NEXT_STDIO_ISSUE=1
[repro] no detached-flush process found for this project
```

`FIX_NEXT_STDIO_ISSUE=1` temporarily patches Next's non-debug `flushDetached` spawn options in `node_modules/next/dist/telemetry/storage.js` to pass `stdio: "ignore"`, runs the repro, and restores the original file before exiting.

## Why this matters

`next dev` spawns a detached telemetry flush process during shutdown. That process reloads the user's `next.config.mjs`. If user config or config-loaded packages write to inherited stdio after the parent process exits, Node can raise `EPIPE`. A userland `uncaughtException` handler that logs and does not exit can then recursively fail on the same broken stdio and spin at high CPU.

This repro intentionally includes that bad handler so the detached child remains observable. The proposed Next-side mitigation is to detach stdio for the hidden telemetry child when telemetry debug mode is not enabled.
