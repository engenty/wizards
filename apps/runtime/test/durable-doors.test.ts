import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "wizards-durable-doors-"));
process.env.APP_URL = "http://localhost:5181";

describe("a write while a transaction is open", () => {
  it("waits for the transaction instead of failing with SQLITE_BUSY", async () => {
    const client = await import("../src/db/client");
    await client.migrateControlDb();
    const T = "tenant-durable-doors";
    const db = await client.tenantClient(T);
    await db.execute("CREATE TABLE IF NOT EXISTS gate_test (id INTEGER PRIMARY KEY, what TEXT)");
    const tx = await db.transaction("write");
    await tx.execute({ sql: "INSERT INTO gate_test (what) VALUES (?)", args: ["in the transaction"] });
    // The write comes while the transaction is open across an await, as Mastra's fenced writes.
    const started = Date.now();
    const write = db.execute({ sql: "INSERT INTO gate_test (what) VALUES (?)", args: ["after it"] });
    // A read does not wait.
    const read = await db.execute("SELECT count(*) AS n FROM gate_test");
    expect(Number(read.rows[0].n)).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    await tx.commit();
    await write;
    expect(Date.now() - started).toBeLessThan(2000);
    const rows = await db.execute("SELECT what FROM gate_test ORDER BY id");
    expect(rows.rows.map((r) => r.what)).toEqual(["in the transaction", "after it"]);
  });
});
