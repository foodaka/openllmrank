#!/usr/bin/env bun
/**
 * Give a second person access to a customer's account, or take it away.
 * There is no invite UI yet; this is the operator path.
 *
 *   bun --env-file=<env file> scripts/account-member.ts \
 *     --owner owner@customer.com --member colleague@customer.com [--remove] [--dry-run]
 *
 * Creates the member's login if there is none. Sends no email: tell them to
 * sign in with the magic link on /login using that address. --remove ends the
 * access and keeps the login.
 *
 * Run it only after migration 0015 is applied AND the web tier that came with
 * it is deployed. Before that deploy, a member can open the owner's Stripe
 * portal.
 */

import { parseArgs } from "node:util";
import { z } from "zod";
import { findOrCreateAuthUser } from "../lib/report-provisioning";
import { serviceClient } from "../lib/supabase-server";

const { values } = parseArgs({
  options: {
    owner: { type: "string" },
    member: { type: "string" },
    remove: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});
const email = (raw: string | undefined) => z.string().email().parse(raw?.trim().toLowerCase());
const ownerEmail = email(values.owner);
const memberEmail = email(values.member);
const supabase = serviceClient();

async function findUser(address: string): Promise<string | null> {
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Could not list users: ${error.message}`);
    const match = data.users.find((u) => u.email?.toLowerCase() === address);
    if (match) return match.id;
    if (data.users.length < 200) return null;
  }
}

async function count(table: string, column: string, value: string): Promise<number> {
  const { count: n, error } = await supabase
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(column, value);
  if (error) throw new Error(`Could not read ${table}: ${error.message}`);
  return n ?? 0;
}

const ownerId = await findUser(ownerEmail);
if (!ownerId) throw new Error(`No account for owner ${ownerEmail}`);
const existingMemberId = await findUser(memberEmail);

console.log(`Supabase  ${process.env.NEXT_PUBLIC_SUPABASE_URL}`);
console.log(`Owner     ${ownerEmail} (${await count("brands", "user_id", ownerId)} brands)`);
console.log(`Member    ${memberEmail} (${existingMemberId ? "has a login" : "no login yet"})`);

if (values.remove) {
  if (!existingMemberId) throw new Error(`No login for ${memberEmail}`);
  if (values["dry-run"]) {
    console.log("\nDry run: would remove the access.");
  } else {
    const { data, error } = await supabase
      .from("account_members")
      .delete()
      .eq("owner_user_id", ownerId)
      .eq("member_user_id", existingMemberId)
      .select("member_user_id");
    if (error) throw new Error(`Could not remove: ${error.message}`);
    console.log(data?.length ? "\nRemoved." : "\nNothing to remove: they were not a member.");
  }
} else {
  if (await count("account_members", "member_user_id", ownerId)) {
    throw new Error(`${ownerEmail} is a member of another account, not an owner`);
  }
  // A login with its own brands would see two accounts mixed on one dashboard.
  if (
    existingMemberId &&
    ((await count("brands", "user_id", existingMemberId)) ||
      (await count("subscriptions", "user_id", existingMemberId)))
  ) {
    throw new Error(`${memberEmail} already has its own brands or subscription; use another address`);
  }
  if (values["dry-run"]) {
    console.log("\nDry run: would add the access.");
  } else {
    const member = await findOrCreateAuthUser(supabase, memberEmail);
    if (!member.ok) throw new Error(`Could not create the login: ${member.detail}`);
    const { error } = await supabase
      .from("account_members")
      .insert({ owner_user_id: ownerId, member_user_id: member.userId });
    if (error) throw new Error(`Could not add (already a member?): ${error.message}`);
    console.log(`\nAdded. ${memberEmail} can sign in with the magic link on /login.`);
  }
}
