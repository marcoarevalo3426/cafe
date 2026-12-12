import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { MenuItem, Store, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const source = (await db.list<MenuItem>("menu"))[0];
  const item = await d.saveMenu(owner, {
    ...source,
    template: true,
    groups: [
      source.groups[0],
      {
        id: "extras",
        name: "Extras",
        allowMultiple: true,
        variations: [
          { id: "shot", name: "Extra shot", amount: 75 },
          { id: "hot", name: "Extra hot", amount: 0 },
        ],
      },
    ],
  });
  await d.saveMenu(owner, { ...item, template: true });
  const templates = await db.list<MenuItem>("templates");
  const template = templates[0];
  const ownerLogin = await d.testingLogin("owner");
  const customerLogin = await d.testingLogin("customer");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (
    body: unknown,
    token: string | undefined = ownerLogin.token,
    action = "rename",
  ) =>
    fetch(base + "/menu/group-template/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const body = {
    templateId: template.id,
    groupId: template.groups[0].id,
    name: "Cup sizes",
  };
  return { db, d, owner, item, template, templates, customerLogin, post, body };
}

test("renaming a group template persists its name without changing menu items, sibling groups, prices or copies", async (t) => {
  const { db, d, owner, item, template, templates, post, body } =
    await setup(t);
  const result = await post({ ...body, name: "  Cup sizes  " });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true });
  const saved = (await db.get<MenuItem>("templates", template.id))!;
  assert.equal(saved.groups[0].name, "Cup sizes");
  assert.equal(saved.subcategory, template.subcategory);
  assert.deepEqual(saved.groups[0].variations, template.groups[0].variations);
  assert.deepEqual(saved.groups[1], template.groups[1]);
  assert.deepEqual(await db.get<MenuItem>("menu", item.id), item);
  assert.deepEqual(
    await db.get<MenuItem>("templates", templates[1].id),
    templates[1],
  );
  assert.equal(
    (await d.bootstrap(owner)).templates.find(
      (entry) => entry.id === template.id,
    )!.groups[0].name,
    "Cup sizes",
  );
});

test("saving selected item groups creates templates only for checked groups and retains the complete menu", async (t) => {
  const { db, d, owner, item } = await setup(t);
  const before = await db.list<MenuItem>("templates");
  const selected = item.groups[1];
  const saved = await db.atomic(() =>
    d.saveMenu(owner, { ...item, templateGroupIds: [selected.id] }),
  );
  assert.deepEqual(saved.groups, item.groups);
  let templates = await db.list<MenuItem>("templates");
  assert.equal(templates.length, before.length + 1);
  const single = templates.find(
    (entry) => !before.some((previous) => previous.id === entry.id),
  )!;
  assert.deepEqual(single.groups, [selected]);
  assert.equal(single.storeId, owner.storeId);
  assert.equal(single.groups[0].allowMultiple, true);
  assert.deepEqual(
    (await db.get<MenuItem>("menu", item.id))!.groups,
    item.groups,
  );
  await db.atomic(() => d.saveMenu(owner, { ...item, templateGroupIds: [] }));
  assert.equal((await db.list<MenuItem>("templates")).length, templates.length);
  await db.atomic(() =>
    d.saveMenu(owner, {
      ...item,
      templateGroupIds: item.groups.map((group) => group.id),
    }),
  );
  const multiple = (await db.list<MenuItem>("templates")).find(
    (entry) => !templates.some((previous) => previous.id === entry.id),
  )!;
  assert.deepEqual(multiple.groups, item.groups);
});

test("invalid item group template selections do not update the menu or create templates", async (t) => {
  const { db, d, owner, item } = await setup(t);
  const before = await db.list<MenuItem>("templates");
  for (const templateGroupIds of [
    "all",
    {},
    ["missing"],
    [item.groups[0].id, item.groups[0].id],
    [123],
  ]) {
    await assert.rejects(
      db.atomic(() =>
        d.saveMenu(owner, {
          ...item,
          subcategory: "Changed name",
          templateGroupIds,
        }),
      ),
      /Select valid item groups/,
    );
    assert.deepEqual(await db.get<MenuItem>("menu", item.id), item);
    assert.deepEqual(await db.list<MenuItem>("templates"), before);
  }
});

test("group template rename and deletion require sign-in and access to the cafe", async (t) => {
  const { db, d, owner, template, post, body, customerLogin } = await setup(t);
  assert.equal((await post(body, "")).status, 401);
  assert.equal((await post(body, customerLogin.token)).status, 403);
  assert.equal((await post(body, "", "delete")).status, 401);
  assert.equal((await post(body, customerLogin.token, "delete")).status, 403);
  const other = {
    ...owner,
    id: "other-owner",
    email: "other-owner@cafe.test",
    storeId: "other-cafe",
  };
  const store = (await db.get<Store>("stores", owner.storeId!))!;
  await db.put("users", other);
  await db.put("stores", { ...store, id: other.storeId, ownerId: other.id });
  const code = await d.requestCode(other.email);
  const login = await d.verify(other.email, code.developmentCode);
  assert.equal((await post(body, login.token)).status, 404);
  assert.equal((await post(body, login.token, "delete")).status, 404);
  assert.deepEqual(await db.get<MenuItem>("templates", template.id), template);
});

test("deleting group templates preserves menu items and other copies, including concurrent edits and the last group", async (t) => {
  const { db, d, owner, item, template, templates, post, body } =
    await setup(t);
  assert.equal(
    (await post({ ...body, templateId: "missing" }, undefined, "delete"))
      .status,
    404,
  );
  assert.equal(
    (await post({ ...body, groupId: "missing" }, undefined, "delete")).status,
    404,
  );
  assert.deepEqual(await db.get<MenuItem>("templates", template.id), template);
  const responses = await Promise.all([
    post(body, undefined, "delete"),
    post({ ...body, groupId: template.groups[1].id, name: "Coffee extras" }),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status),
    [200, 200],
  );
  const saved = (await db.get<MenuItem>("templates", template.id))!;
  assert.deepEqual(saved.groups, [
    { ...template.groups[1], name: "Coffee extras" },
  ]);
  assert.deepEqual(await db.get<MenuItem>("menu", item.id), item);
  assert.deepEqual(
    await db.get<MenuItem>("templates", templates[1].id),
    templates[1],
  );
  assert.equal(
    (await post({ ...body, groupId: saved.groups[0].id }, undefined, "delete"))
      .status,
    200,
  );
  assert.equal(await db.get<MenuItem>("templates", template.id), undefined);
  assert.ok(
    !(await d.bootstrap(owner)).templates.some(
      (entry) => entry.id === template.id,
    ),
  );
  assert.deepEqual(await db.get<MenuItem>("menu", item.id), item);
  assert.deepEqual(
    await db.get<MenuItem>("templates", templates[1].id),
    templates[1],
  );
  assert.equal((await post(body, undefined, "delete")).status, 404);
});

test("rename validates names and targets, and simultaneous edits preserve both groups", async (t) => {
  const { db, template, post, body } = await setup(t);
  for (const name of ["", "   ", "x".repeat(81), 123, null]) {
    assert.equal((await post({ ...body, name })).status, 400);
  }
  assert.equal((await post({ ...body, templateId: "missing" })).status, 404);
  assert.equal((await post({ ...body, groupId: "missing" })).status, 404);
  assert.deepEqual(await db.get<MenuItem>("templates", template.id), template);
  const responses = await Promise.all([
    post(body),
    post({ ...body, groupId: template.groups[1].id, name: "Coffee extras" }),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status),
    [200, 200],
  );
  const saved = (await db.get<MenuItem>("templates", template.id))!;
  assert.deepEqual(
    saved.groups.map((group) => group.name),
    ["Cup sizes", "Coffee extras"],
  );
  assert.equal(saved.groups[1].allowMultiple, true);
  assert.deepEqual(saved.groups[1].variations, template.groups[1].variations);
});
