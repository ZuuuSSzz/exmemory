/**
 * Advisory lock for the indexer.
 *
 * Writes to findings/ are collision-free by construction — every push creates a
 * uniquely named file. The indexer is the one place that is NOT safe to run
 * concurrently: it wipes and rewrites all of Class B, so two overlapping runs
 * can interleave and leave a half-written index.
 *
 * With one analyst this never fires. With ten it fires the first week.
 *
 * Uses O_EXCL create, which is atomic on POSIX and on NFS v3+. No dependencies,
 * no daemon, no lockfile library.
 */

import { openSync, closeSync, writeSync, readFileSync, rmSync, existsSync, statSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const STALE_MS = 60_000;   // a run that takes over a minute is presumed dead
const POLL_MS = 100;

function sleep(ms) {
  // Synchronous — the CLI is a short-lived process and callers are sequential.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Acquire the lock, run fn, always release.
 * @param {string} lockPath
 * @param {() => T} fn
 * @param {{timeoutMs?: number, label?: string}} opts
 * @returns {T}
 */
export function withLock(lockPath, fn, { timeoutMs = 30_000, label = "" } = {}) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let fd = null;

  for (;;) {
    try {
      fd = openSync(lockPath, "wx");                 // atomic: fails if exists
      writeSync(fd, `${process.pid}\n${new Date().toISOString()}\n${label}\n`);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;

      // Break a stale lock — a crashed run must not wedge the store forever.
      try {
        const age = Date.now() - statSync(lockPath).mtimeMs;
        if (age > STALE_MS) {
          const who = readFileSync(lockPath, "utf8").split("\n")[0];
          process.emitWarning(
            `breaking stale exmem lock (pid ${who}, ${Math.round(age / 1000)}s old)`);
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch { /* lock vanished between checks — just retry */ }

      if (Date.now() > deadline) {
        const holder = existsSync(lockPath)
          ? readFileSync(lockPath, "utf8").split("\n").slice(0, 2).join(" ")
          : "unknown";
        throw new Error(
          `could not acquire ${lockPath} within ${timeoutMs}ms (held by ${holder})`);
      }
      sleep(POLL_MS);
    }
  }

  try {
    return fn();
  } finally {
    try { closeSync(fd); } catch {}
    rmSync(lockPath, { force: true });
  }
}
