import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";

const projectDir = process.cwd();
const shouldPatchNextStdio = process.env.FIX_NEXT_STDIO_ISSUE === "1";
const keepReproProcess = process.env.KEEP_REPRO_PROCESS === "1";
const require = createRequire(import.meta.url);

const patchTarget = `...this.NEXT_TELEMETRY_DEBUG ? {
                    stdio: 'inherit'
                } : {}`;
const patchReplacement = `...this.NEXT_TELEMETRY_DEBUG ? {
                    stdio: 'inherit'
                } : {
                    stdio: 'ignore'
                }`;

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: projectDir,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      ...options,
    });

    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("close", (code, signal) => {
      resolve({ code, signal, stdout, stderr });
    });
  });
}

async function listDetachedFlushProcesses() {
  const { stdout } = await run("ps", ["-axo", "pid,ppid,pgid,state,pcpu,etime,command"]);
  return stdout
    .split("\n")
    .filter(
      (line) =>
        line.includes("next/dist/telemetry/detached-flush") &&
        line.includes(projectDir),
    );
}

function getPid(processLine) {
  return Number(processLine.trim().split(/\s+/, 1)[0]);
}

async function patchNextStdio() {
  const storagePath = require.resolve("next/dist/telemetry/storage.js");
  const originalSource = await readFile(storagePath, "utf8");

  if (originalSource.includes(patchReplacement)) {
    return { storagePath, originalSource, changed: false };
  }

  if (!originalSource.includes(patchTarget)) {
    throw new Error(`Could not find expected spawn options in ${storagePath}`);
  }

  await writeFile(storagePath, originalSource.replace(patchTarget, patchReplacement));
  return { storagePath, originalSource, changed: true };
}

async function restoreNextStdio(patch) {
  if (!patch?.changed) {
    return;
  }

  await writeFile(patch.storagePath, patch.originalSource);
}

async function main() {
  console.log(`[repro] project: ${projectDir}`);
  console.log(`[repro] FIX_NEXT_STDIO_ISSUE=${shouldPatchNextStdio ? "1" : "0"}`);
  console.log("[repro] starting next dev with stdout/stderr piped to this wrapper");

  const nextDev = spawn("npm", ["run", "dev"], {
    cwd: projectDir,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    detached: true,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "0",
    },
  });

  let output = "";
  nextDev.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  nextDev.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });

  const deadline = Date.now() + 30_000;
  while (!output.includes("Ready") && !output.includes("Local:") && Date.now() < deadline) {
    await wait(100);
  }

  console.log("[repro] requesting the dev server once");
  try {
    await fetch("http://127.0.0.1:3999/");
  } catch (error) {
    console.log(`[repro] request failed before shutdown: ${error.message}`);
  }

  await wait(1_000);

  console.log("[repro] next dev reached startup output; stopping parent");
  process.kill(-nextDev.pid, "SIGINT");

  await wait(50);
  nextDev.stdout.destroy();
  nextDev.stderr.destroy();

  await wait(2_000);

  try {
    process.kill(-nextDev.pid, 0);
    process.kill(-nextDev.pid, "SIGTERM");
  } catch {
    // The process group already exited.
  }

  const matches = await listDetachedFlushProcesses();
  if (matches.length === 0) {
    console.log("[repro] no detached-flush process found for this project");
    return;
  }

  console.log("[repro] detached-flush process(es) still alive:");
  for (const line of matches) {
    console.log(line);
  }

  if (keepReproProcess) {
    console.log("[repro] leaving process alive because KEEP_REPRO_PROCESS=1");
    return;
  }

  for (const line of matches) {
    const pid = getPid(line);
    if (Number.isInteger(pid)) {
      process.kill(pid, "SIGKILL");
    }
  }
  console.log("[repro] cleaned up reproduced detached-flush process(es)");
}

const patch = shouldPatchNextStdio ? await patchNextStdio() : undefined;
try {
  await main();
} finally {
  await restoreNextStdio(patch);
}
