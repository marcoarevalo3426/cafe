import { assert, id, type Domain } from "./domain";
import type { SavedCard, User } from "../src/types";

export async function saveTestingCard(domain: Domain, user: User, body: any) {
  await domain.requireCardPayments(user);
  assert(
    Object.keys(body).every((key) =>
      ["name", "brand", "exp_month", "exp_year", "consent"].includes(key),
    ),
    "Use the provided test-card options. Do not enter real card numbers or security codes.",
  );
  assert(body.consent === true, "Confirm you want to save this test card.");
  assert(
    typeof body.name === "string" &&
      body.name.trim().length > 0 &&
      body.name.trim().length <= 120,
    "Enter the name on the card.",
  );
  assert(["visa", "mastercard"].includes(body.brand), "Choose a test card.");
  assert(
    Number.isInteger(body.exp_month) &&
      body.exp_month >= 1 &&
      body.exp_month <= 12 &&
      Number.isInteger(body.exp_year) &&
      body.exp_year <= new Date().getFullYear() + 15 &&
      (body.exp_year > new Date().getFullYear() ||
        (body.exp_year === new Date().getFullYear() &&
          body.exp_month >= new Date().getMonth() + 1)),
    "Choose a future expiry date.",
  );
  const card: SavedCard & { userId: string } = {
    id: `test-${id()}`,
    userId: user.id,
    provider: "testing",
    usable: true,
    name: body.name.trim(),
    brand: body.brand,
    last4: body.brand === "visa" ? "4242" : "4444",
    exp_month: body.exp_month,
    exp_year: body.exp_year,
  };
  await domain.db.put("testingCards", card);
  const { userId, ...safe } = card;
  return safe;
}
export async function testingCards(domain: Domain, user: User) {
  return (await domain.db.list<SavedCard & { userId: string }>("testingCards"))
    .filter((card) => card.userId === user.id)
    .map(({ userId, ...card }) => card);
}
