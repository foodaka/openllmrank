// Shared account access (migration 0015), against local Supabase with real
// sessions: what a member, a stranger, and a removed member can read and do.
// Skips cleanly without local Supabase.

import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { SQL } from "bun";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54331";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PG_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54332/postgres";

async function pgReachable(): Promise<boolean> {
  try {
    const probe = new SQL(PG_URL);
    await probe`select 1 from public.account_members limit 1`; // needs migration 0015
    await probe.end();
    return true;
  } catch {
    return false;
  }
}

const enabled = Boolean(ANON_KEY && SERVICE_KEY && (await pgReachable()));
const describePg = enabled ? describe : describe.skip;
if (!enabled) {
  console.warn("[account-members.test] Skipping: local Supabase (migration 0015) and auth keys are required.");
}
process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
process.env.STRIPE_MODE = "local_stub";
process.env.MANUAL_RERUNS_PER_MONTH = "2";
process.env.DATAFORSEO_API_KEY = "test";
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "test";

type Cookie = { name: string; value: string };
let jar: Cookie[] = [];
mock.module("next/headers", () => ({
  cookies: async () => ({
    getAll: () => jar.map((c) => ({ ...c })),
    set: (name: string, value: string) => {
      jar = jar.filter((c) => c.name !== name).concat({ name, value });
    },
  }),
}));

const TENANT_TABLES = [
  "brands",
  "jobs",
  "runs",
  "prompts",
  "calls",
  "citations",
  "subscriptions",
  "run_metrics",
] as const;

const config = {
  brand: { name: "SharedCo", aliases: [], website: "https://shared.example/", category: "shared tools" },
  competitors: [{ name: "RivalCo", aliases: [] }],
  prompts: ["best shared tool for tests"],
  providers: [{ id: "openai", model: "gpt-4o-mini" }],
  samples_per_prompt: 3,
  concurrency_per_provider: 4,
};
const form = {
  name: "SharedCo",
  website: "shared.example",
  category: "shared tools",
  aliases: "",
  competitors: "RivalCo",
  prompts: "best shared tool for tests",
};

type User = { id: string; email: string; password: string };
const users: User[] = [];
let sql: SQL;
const admin = enabled
  ? createClient(SUPABASE_URL, SERVICE_KEY!, { auth: { persistSession: false } })
  : null;

async function makeUser(label: string): Promise<User> {
  const email = `members-${label}-${crypto.randomUUID()}@example.com`;
  const password = "members-test-password-1";
  const { data, error } = await admin!.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  const u = { id: data.user.id, email, password };
  users.push(u);
  return u;
}

async function signIn(u: User): Promise<void> {
  const { createServerClient } = await import("@supabase/ssr");
  jar = [];
  const client = createServerClient(SUPABASE_URL, ANON_KEY!, {
    cookies: {
      getAll: () => jar.map((c) => ({ ...c })),
      setAll: (set) => {
        for (const { name, value } of set) jar = jar.filter((c) => c.name !== name).concat({ name, value });
      },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email: u.email, password: u.password });
  if (error) throw error;
}

/** A browser-style client: anon key plus this user's session. */
async function browser(u: User): Promise<SupabaseClient> {
  const client = createClient(SUPABASE_URL, ANON_KEY!, { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email: u.email, password: u.password });
  if (error) throw error;
  return client;
}

async function addMember(owner: User, member: User): Promise<void> {
  const { error } = await admin!
    .from("account_members")
    .insert({ owner_user_id: owner.id, member_user_id: member.id });
  if (error) throw error;
}

async function removeMember(member: User): Promise<void> {
  const { error } = await admin!.from("account_members").delete().eq("member_user_id", member.id);
  if (error) throw error;
}

/** One row in every tenant table, with an active subscription. */
async function seedAccount(u: User): Promise<{ brandId: string; jobId: string }> {
  await sql`
    insert into public.subscriptions (user_id, stripe_subscription_id, stripe_customer_id, status)
    values (${u.id}, ${`sub_members_${crypto.randomUUID()}`}, ${`cus_${u.id}`}, 'active')
  `;
  const [brand] = (await sql`
    insert into public.brands (user_id, name, cadence, config_jsonb)
    values (${u.id}, 'SharedCo', 'weekly', ${config}) returning id
  `) as { id: string }[];
  const brandId = brand!.id;
  const cliRunId = `run_${crypto.randomUUID()}`;
  const [job] = (await sql`
    insert into public.jobs (user_id, brand_id, status, config_jsonb, amount_cents, email_to,
                             cli_run_id, succeeded_at, succeeded_count, failed_count)
    values (${u.id}, ${brandId}, 'completed', ${config}, 0, ${u.email}, ${cliRunId}, now(), 1, 0)
    returning id
  `) as { id: string }[];
  const jobId = job!.id;
  const [run] = (await sql`
    insert into public.runs (job_id, user_id, brand_id, cli_run_id, started_at, config_hash)
    values (${jobId}, ${u.id}, ${brandId}, ${cliRunId}, now(), 'h') returning id
  `) as { id: string }[];
  const promptId = `p_${crypto.randomUUID()}`;
  await sql`
    insert into public.prompts (prompt_id, user_id, prompt_text, model, provider, config_blob)
    values (${promptId}, ${u.id}, 'q', 'm', 'openai', '{}')
  `;
  const [call] = (await sql`
    insert into public.calls (run_id, user_id, brand_id, prompt_id, sample_index, ts)
    values (${run!.id}, ${u.id}, ${brandId}, ${promptId}, 0, now()) returning id
  `) as { id: string }[];
  await sql`
    insert into public.citations (call_id, run_id, user_id, brand_id, brand, matched_text, kind)
    values (${call!.id}, ${run!.id}, ${u.id}, ${brandId}, 'SharedCo', 'SharedCo', 'mention')
  `;
  await sql`
    insert into public.run_metrics (run_id, user_id, brand_id, job_id, own_citation_rate, share_of_voice, samples_total)
    values (${run!.id}, ${u.id}, ${brandId}, ${jobId}, 0.5, 0.5, 1)
  `;
  return { brandId, jobId };
}

/** Which of these owners' rows each tenant table shows this client. */
async function visibleOwners(client: SupabaseClient): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of TENANT_TABLES) {
    const { data, error } = await client.from(table).select("user_id");
    if (error) throw new Error(`${table}: ${error.message}`);
    out[table] = [...new Set((data ?? []).map((r) => r.user_id as string))].sort();
  }
  return out;
}

const everywhere = (ids: string[]) => Object.fromEntries(TENANT_TABLES.map((t) => [t, [...ids].sort()]));

function jsonRequest(path: string, method: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
}

let runs: typeof import("../app/api/runs/route");
let brands: typeof import("../app/api/brands/route");
let brandById: typeof import("../app/api/brands/[brandId]/route");
let brandPrompts: typeof import("../app/api/brands/[brandId]/prompts/route");
let brandQuestions: typeof import("../app/api/brands/[brandId]/questions/route");
let report: typeof import("../app/reports/[id]/route");
let portal: typeof import("../app/api/billing/portal/route");
let checkout: typeof import("../app/api/billing/checkout/route");
let research: typeof import("../lib/question-research");

const rerun = (brandId: string) => runs.POST(jsonRequest("/api/runs", "POST", { brand_id: brandId }));
const openReport = (jobId: string) =>
  report.GET(new Request(`http://localhost/reports/${jobId}`), { params: { id: jobId } } as never);
const openPortal = () => portal.POST(new Request("http://localhost/api/billing/portal", { method: "POST" }));
const openCheckout = () => checkout.POST(new Request("http://localhost/api/billing/checkout", { method: "POST" }));

let owner: User;
let member: User;
let stranger: User;
let brandId: string;
let jobId: string;

beforeAll(async () => {
  if (!enabled) return;
  sql = new SQL(PG_URL);
  runs = await import("../app/api/runs/route");
  brands = await import("../app/api/brands/route");
  brandById = await import("../app/api/brands/[brandId]/route");
  brandPrompts = await import("../app/api/brands/[brandId]/prompts/route");
  brandQuestions = await import("../app/api/brands/[brandId]/questions/route");
  report = await import("../app/reports/[id]/route");
  portal = await import("../app/api/billing/portal/route");
  checkout = await import("../app/api/billing/checkout/route");
  research = await import("../lib/question-research");
});

beforeEach(async () => {
  if (!enabled) return;
  owner = await makeUser("owner");
  member = await makeUser("member");
  stranger = await makeUser("stranger");
  ({ brandId, jobId } = await seedAccount(owner));
  await seedAccount(stranger);
  await addMember(owner, member);
});

afterAll(async () => {
  if (!enabled) return;
  for (const u of users) await sql`delete from auth.users where id = ${u.id}`;
  await sql.end();
});

describePg("shared access: RLS", () => {
  test("a member reads the owner's rows in every tenant table, and nobody else's", async () => {
    expect(await visibleOwners(await browser(member))).toEqual(everywhere([owner.id]));
  });

  test("the owner and a stranger still see only their own", async () => {
    expect(await visibleOwners(await browser(owner))).toEqual(everywhere([owner.id]));
    expect(await visibleOwners(await browser(stranger))).toEqual(everywhere([stranger.id]));
  });

  test("access does not run backwards: the owner does not see a member's own rows", async () => {
    await seedAccount(member);
    expect(await visibleOwners(await browser(owner))).toEqual(everywhere([owner.id]));
    expect(await visibleOwners(await browser(member))).toEqual(everywhere([owner.id, member.id]));
  });

  test("access does not chain through a member", async () => {
    const third = await makeUser("third");
    await addMember(member, third);
    expect(await visibleOwners(await browser(third))).toEqual(everywhere([]));
  });

  test("a removed member loses access on the session they already have", async () => {
    const client = await browser(member);
    expect(await visibleOwners(client)).toEqual(everywhere([owner.id]));
    await removeMember(member);
    expect(await visibleOwners(client)).toEqual(everywhere([]));
  });

  test("signed out reads nothing, without an error", async () => {
    const anon = createClient(SUPABASE_URL, ANON_KEY!, { auth: { persistSession: false } });
    expect(await visibleOwners(anon)).toEqual(everywhere([]));
  });

  test("nobody but the service role can write memberships, and a login sees only its own", async () => {
    for (const u of [owner, member, stranger]) {
      const client = await browser(u);
      const insert = await client
        .from("account_members")
        .insert({ owner_user_id: owner.id, member_user_id: stranger.id });
      expect(insert.error?.code).toBe("42501");
      const update = await client
        .from("account_members")
        .update({ owner_user_id: stranger.id })
        .eq("member_user_id", member.id);
      expect(update.error?.code).toBe("42501");
      const del = await client.from("account_members").delete().eq("member_user_id", member.id);
      expect(del.error?.code).toBe("42501");
      const { data } = await client.from("account_members").select("member_user_id");
      expect(data ?? []).toEqual(u === member ? [{ member_user_id: member.id }] : []);
    }
    const [grants] = (await sql`
      select has_table_privilege('authenticated', 'public.account_members', 'truncate') as auth,
             has_table_privilege('anon', 'public.account_members', 'select, insert, update, delete, truncate') as anon
    `) as { auth: boolean; anon: boolean }[];
    expect(grants).toEqual({ auth: false, anon: false });
  });

  test("a member cannot write the owner's brand from the browser", async () => {
    const client = await browser(member);
    await client.from("brands").update({ name: "Hijacked" }).eq("id", brandId);
    await client.from("brands").delete().eq("id", brandId);
    const insert = await client.from("brands").insert({ user_id: owner.id, name: "Planted" });
    expect(insert.error).not.toBeNull();
    const rows = await sql`select name from public.brands where user_id = ${owner.id}`;
    expect([...rows]).toEqual([{ name: "SharedCo" }]);
  });
});

describePg("shared access: reports", () => {
  test("a member's session opens the owner's report; a stranger's and a removed member's do not", async () => {
    await signIn(member);
    expect((await openReport(jobId)).status).toBe(200);
    await signIn(stranger);
    expect((await openReport(jobId)).status).toBe(401);
    await signIn(member);
    await removeMember(member);
    expect((await openReport(jobId)).status).toBe(401);
  });
});

describePg("shared access: writes land on the owner", () => {
  test("a member's re-run is the owner's job, on the owner's subscription, and shares the quota", async () => {
    await signIn(member);
    const first = await rerun(brandId);
    expect(first.status).toBe(201);
    const { job_id } = (await first.json()) as { job_id: string };
    const [job] = await sql`
      select j.user_id, j.email_to, s.user_id as subscriber
      from public.jobs j join public.subscriptions s on s.id = j.subscription_id where j.id = ${job_id}
    `;
    expect(job).toEqual({ user_id: owner.id, email_to: member.email, subscriber: owner.id });
    await sql`update public.jobs set status = 'completed' where id = ${job_id}`;

    await signIn(owner);
    const second = await rerun(brandId);
    expect(second.status).toBe(201);
    const secondId = ((await second.json()) as { job_id: string }).job_id;
    await sql`update public.jobs set status = 'completed' where id = ${secondId}`;

    expect((await rerun(brandId)).status).toBe(429);
    await signIn(member);
    expect((await rerun(brandId)).status).toBe(429);
  });

  test("strangers and removed members cannot re-run", async () => {
    await signIn(stranger);
    expect((await rerun(brandId)).status).toBe(404);
    await removeMember(member);
    await signIn(member);
    expect((await rerun(brandId)).status).toBe(404);
  });

  test("a brand added by a member belongs to the owner", async () => {
    await signIn(member);
    const res = await brands.POST(jsonRequest("/api/brands", "POST", { ...form, name: "Second" }));
    expect(res.status).toBe(201);
    const { brand_id } = (await res.json()) as { brand_id: string };
    const [row] = await sql`select user_id from public.brands where id = ${brand_id}`;
    expect(row.user_id).toBe(owner.id);
  });

  test("a member whose owner has no subscription cannot add a brand", async () => {
    await sql`update public.subscriptions set status = 'canceled' where user_id = ${owner.id}`;
    await signIn(member);
    expect((await brands.POST(jsonRequest("/api/brands", "POST", form))).status).toBe(402);
  });

  test("a member can edit, add a question to, and archive the owner's brand", async () => {
    await signIn(member);
    const ctx = { params: { brandId } };
    const edit = await brandById.PATCH(jsonRequest(`/api/brands/${brandId}`, "PATCH", { ...form, name: "Renamed" }), ctx);
    expect(edit.status).toBe(200);
    const track = await brandPrompts.POST(
      jsonRequest(`/api/brands/${brandId}/prompts`, "POST", { question: "Which shared tool is best?" }),
      ctx,
    );
    expect(track.status).toBe(200);
    const archive = await brandById.DELETE(jsonRequest(`/api/brands/${brandId}`, "DELETE", {}), ctx);
    expect(archive.status).toBe(200);

    const [row] = await sql`select user_id, name, cadence, archived_at, config_jsonb from public.brands where id = ${brandId}`;
    expect(row).toMatchObject({ user_id: owner.id, name: "Renamed", cadence: "paused" });
    expect(row.archived_at).not.toBeNull();
    expect(row.config_jsonb.prompts).toContain("Which shared tool is best?");
  });

  test("a member's question research is recorded against the owner", async () => {
    const saved = research.researchRuntime.deps;
    const empty = async () => ({ items: [], costUsd: 0 });
    research.researchRuntime.deps = {
      related: empty,
      suggestions: empty,
      aiVolume: empty,
      group: async () => ({ questions: [] }),
    };
    try {
      await signIn(member);
      const res = await brandQuestions.POST(
        jsonRequest(`/api/brands/${brandId}/questions`, "POST", {
          topic: `shared ${crypto.randomUUID().slice(0, 8)}`,
          location_code: 2840,
        }),
        { params: { brandId } },
      );
      expect(res.status).toBe(200);
    } finally {
      research.researchRuntime.deps = saved;
    }
    const rows = await sql`select user_id from public.question_research where brand_id = ${brandId}`;
    expect([...rows]).toEqual([{ user_id: owner.id }]);
  });
});

describePg("shared access: billing is owner-only", () => {
  test("a member gets neither the portal nor a checkout", async () => {
    await signIn(member);
    expect((await openPortal()).status).toBe(403);
    expect((await openCheckout()).status).toBe(403);
    // Still refused when the owner has nothing live, which is when a checkout
    // would otherwise open.
    await sql`update public.subscriptions set status = 'canceled' where user_id = ${owner.id}`;
    expect((await openCheckout()).status).toBe(403);
  });

  test("the owner and an unrelated subscriber reach the portal as before", async () => {
    for (const u of [owner, stranger]) {
      await signIn(u);
      const res = await openPortal();
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toContain("portal=stub");
    }
  });

  test("someone with no account at all can still check out", async () => {
    await signIn(await makeUser("new"));
    expect((await openCheckout()).status).toBe(303);
  });
});
