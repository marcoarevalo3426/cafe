import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { Database } from "../server/db";
import { exportLocalMySQL } from "../scripts/export-local-mysql.mjs";

test(
  "local SQL export restores schema, generated columns, Unicode, voucher balances and row order into an empty MySQL database",
  { skip: process.env.MYSQL_INTEGRATION !== "1" },
  async () => {
    const sourceName = `cafe_export_${randomBytes(10).toString("hex")}`;
    const targetName = `cafe_restore_${randomBytes(10).toString("hex")}`;
    const env = {
      MYSQL_HOST: "127.0.0.1",
      MYSQL_SOCKET: process.env.MYSQL_TEST_SOCKET,
      MYSQL_PORT: process.env.MYSQL_TEST_PORT ?? "3306",
      MYSQL_USER: process.env.MYSQL_TEST_USER ?? "root",
      MYSQL_PASSWORD: process.env.MYSQL_TEST_PASSWORD ?? "",
      MYSQL_DATABASE: sourceName,
    };
    const options = {
      host: env.MYSQL_HOST,
      port: Number(env.MYSQL_PORT),
      user: env.MYSQL_USER,
      password: env.MYSQL_PASSWORD,
      ...(env.MYSQL_SOCKET ? { socketPath: env.MYSQL_SOCKET } : {}),
    };
    const admin = await mysql.createConnection(options);
    let source: Database | undefined, target: Database | undefined;
    try {
      await admin.query(
        `CREATE DATABASE \`${sourceName}\` CHARACTER SET utf8mb4`,
      );
      await admin.query(
        `CREATE DATABASE \`${targetName}\` CHARACTER SET utf8mb4`,
      );
      source = new Database({ ...options, database: sourceName });
      await source.initialize();
      await source.put("users", {
        id: "u1",
        email: "customer@example.invalid",
        name: "Café ' Émilie\\\n☕",
        phone: "0400000000",
      });
      await source.put("users", {
        id: "u2",
        email: "owner@example.invalid",
        role: "owner",
      });
      await source.put("vouchers", {
        id: "v1",
        code: "abc123",
        balance: 1234,
        userId: "u1",
      });
      const exported = await exportLocalMySQL(env);
      assert(exported.tables.cafe_records.schema.includes("GENERATED ALWAYS"));
      assert(!exported.tables.cafe_records.columns.includes("user_email"));
      const importer = await mysql.createConnection({
        ...options,
        database: targetName,
        multipleStatements: true,
      });
      try {
        await importer.query(exported.sql);
      } finally {
        await importer.end();
      }
      target = new Database({ ...options, database: targetName });
      assert.deepEqual(await target.list("users"), await source.list("users"));
      assert.deepEqual(
        await target.list("vouchers"),
        await source.list("vouchers"),
      );
      await assert.rejects(
        target.put("users", {
          id: "duplicate",
          email: "customer@example.invalid",
        }),
      );
    } finally {
      await source?.close();
      await target?.close();
      await admin.query(`DROP DATABASE IF EXISTS \`${sourceName}\``);
      await admin.query(`DROP DATABASE IF EXISTS \`${targetName}\``);
      await admin.end();
    }
  },
);
