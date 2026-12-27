// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { databaseIsHealthy } from "./health.ts";

// A stand-in for the Supabase query builder: from().select().limit().abortSignal().
function fakeDb(run) {
  const calls = [];
  const db = {
    from(table) {
      calls.push(`from:${table}`);
      return {
        select(cols) {
          calls.push(`select:${cols}`);
          return {
            limit(n) {
              calls.push(`limit:${n}`);
              return { abortSignal: (signal) => run(signal) };
            },
          };
        },
      };
    },
  };
  return { db, calls };
}

test("healthy when the query succeeds", async () => {
  const { db, calls } = fakeDb(async () => ({ error: null }));
  assert.equal(await databaseIsHealthy(db), true);
  assert.deepEqual(calls, ["from:Property", "select:id", "limit:1"]);
});

test("unhealthy when the query returns an error", async () => {
  const { db } = fakeDb(async () => ({ error: { message: "boom" } }));
  assert.equal(await databaseIsHealthy(db), false);
});

test("unhealthy when the query throws", async () => {
  const { db } = fakeDb(async () => {
    throw new Error("network");
  });
  assert.equal(await databaseIsHealthy(db), false);
});

test("unhealthy and aborted when the query is too slow", async () => {
  let aborted = false;
  const { db } = fakeDb(
    (signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          resolve({ error: { message: "aborted" } });
        });
      })
  );
  assert.equal(await databaseIsHealthy(db, 20), false);
  assert.equal(aborted, true);
});
