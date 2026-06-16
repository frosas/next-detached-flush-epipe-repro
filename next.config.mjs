const isDetachedFlush = process.argv.some((arg) =>
  arg.includes("next/dist/telemetry/detached-flush"),
);

if (isDetachedFlush) {
  process.on("uncaughtException", (error) => {
    console.error("[repro] uncaughtException handler logging", error);
  });

  setInterval(() => {
    console.info("[repro] next.config log from detached-flush", Date.now());
  }, 10);

  await new Promise((resolve) => setTimeout(resolve, 1_500));
}

console.info("[repro] next.config evaluated", {
  pid: process.pid,
  isDetachedFlush,
  argv: process.argv,
});

export default {};
