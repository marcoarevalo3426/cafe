import mysql from "mysql2/promise";
import assert from "node:assert/strict";

// No external mysqldump installation is required. Generated columns are recreated
// from SHOW CREATE TABLE and omitted from INSERTs so unique indexes rebuild.
export async function exportLocalMySQL(env) {
  assert(
    env.MYSQL_DATABASE && env.MYSQL_USER,
    "Missing local MySQL configuration.",
  );
  assert(
    env.MYSQL_SOCKET ||
      ["localhost", "127.0.0.1", "::1"].includes(env.MYSQL_HOST),
    "The supplemental MySQL export accepts only a local database.",
  );
  const connection = await mysql.createConnection({
    host: env.MYSQL_HOST,
    port: Number(env.MYSQL_PORT ?? 3306),
    ...(env.MYSQL_SOCKET ? { socketPath: env.MYSQL_SOCKET } : {}),
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database: env.MYSQL_DATABASE,
    charset: "utf8mb4",
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: true,
    typeCast: (field, next) =>
      field.type === "JSON" ? field.string("utf8") : next(),
  });
  const quote = (name) => "`" + String(name).replaceAll("`", "``") + "`";
  const tables = {};
  const sql = [
    "-- NEP Cafe local MySQL snapshot. Import into a new empty database.",
    "SET NAMES utf8mb4;",
    "SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';",
    "SET time_zone='+00:00';",
    "SET FOREIGN_KEY_CHECKS=0;",
  ];
  try {
    await connection.query("SET time_zone='+00:00'");
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query(
      "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY",
    );
    const [names] = await connection.query(
      "SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'",
    );
    for (const entry of names) {
      const name = Object.values(entry)[0];
      const [create] = await connection.query(
        `SHOW CREATE TABLE ${quote(name)}`,
      );
      const schema = create[0]["Create Table"];
      const [fields] = await connection.query(
        `SHOW COLUMNS FROM ${quote(name)}`,
      );
      const columns = fields
        .filter((field) => !/GENERATED/.test(field.Extra))
        .map((field) => field.Field);
      const [rows] = await connection.query(
        `SELECT ${columns.map(quote).join(",")} FROM ${quote(name)}${columns.includes("sequence_id") ? " ORDER BY sequence_id" : ""}`,
      );
      tables[name] = { schema, columns, rows };
      sql.push(schema + ";");
      for (const row of rows)
        sql.push(
          `INSERT INTO ${quote(name)} (${columns.map(quote).join(",")}) VALUES (${columns.map((column) => mysql.escape(row[column])).join(",")});`,
        );
    }
    await connection.commit();
    sql.push("SET FOREIGN_KEY_CHECKS=1;", "");
    return { sql: sql.join("\n"), database: env.MYSQL_DATABASE, tables };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.end();
  }
}
