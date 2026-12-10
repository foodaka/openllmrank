import type { SupabaseClient } from "@supabase/supabase-js";
import {
  HOSTED_CAPS,
  HOSTED_REPORT_PROVIDERS,
  HostedConfigSchema,
  type HostedConfig,
} from "@openllmrank/shared/config";
import {
  DEFAULT_WEEKLY_MAX_BRANDS,
  effectiveCadence,
  positiveIntEnv,
} from "@openllmrank/shared/cadence";
import { sharedAccountOwner } from "./account";

// Brand writes for the dashboard (E5). Two clients are involved on purpose:
//
//   user client (RLS)      proves the caller owns the brand, or is a member of
//                          the account that does, and that it has a subscription
//   service client         performs the write, because migration 0010 keeps
//                          config_jsonb, cadence, and next_run_at out of the
//                          authenticated role's reach
//
// Nothing here trusts a user id from the request; it always comes from the
// session the caller already resolved. A member's writes land on the account
// owner's rows: the brand's own user_id, or sharedAccountOwner() for a new brand.

export type BrandFormInput = {
  name: string;
  website: string;
  category: string;
  aliases: string;      // comma-separated
  competitors: string;  // one per line: "Name" or "Name | alias, alias"
  prompts: string;      // one per line
};

export type BrandFormErrors = Partial<Record<keyof BrandFormInput, string>>;

export type ParsedBrandForm =
  | { ok: true; config: HostedConfig; website: string; category: string }
  | { ok: false; errors: BrandFormErrors };

function normalizeWebsite(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function splitList(raw: string, sep: RegExp): string[] {
  return raw
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function weeklyMaxBrands(): number {
  return positiveIntEnv(process.env.SCHEDULER_WEEKLY_MAX_BRANDS, DEFAULT_WEEKLY_MAX_BRANDS);
}

/** Turn the form's free text into a validated HostedConfig. */
export function parseBrandForm(input: BrandFormInput): ParsedBrandForm {
  const errors: BrandFormErrors = {};
  const name = input.name.trim();
  if (!name) errors.name = "Brand name is required.";

  const website = normalizeWebsite(input.website);
  if (!website) errors.website = "Enter a valid website, such as acme.com.";

  const category = input.category.trim();
  if (category.length < 2) {
    errors.category = "Tell us the category buyers put you in, in a few words.";
  } else if (category.length > 120) {
    errors.category = "Keep the category under 120 characters.";
  }

  const aliases = splitList(input.aliases, /,/);

  const competitors = splitList(input.competitors, /\r?\n/).map((line) => {
    const [cname, calias] = line.split("|").map((s) => s.trim());
    return { name: cname ?? "", aliases: calias ? splitList(calias, /,/) : [] };
  }).filter((c) => c.name);
  if (competitors.length === 0) {
    errors.competitors = "Add at least one competitor, one per line.";
  } else if (competitors.length > 10) {
    errors.competitors = "At most 10 competitors.";
  }

  const prompts = splitList(input.prompts, /\r?\n/);
  if (prompts.length === 0) {
    errors.prompts = "Add at least one question, one per line.";
  } else if (prompts.length > HOSTED_CAPS.max_prompts) {
    errors.prompts = `At most ${HOSTED_CAPS.max_prompts} questions.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const parsed = HostedConfigSchema.safeParse({
    brand: { name, aliases, website: website!, category },
    competitors,
    prompts,
    // The provider lineup is a product decision, never a form field.
    providers: HOSTED_REPORT_PROVIDERS.map((p) => ({ ...p })),
    samples_per_prompt: 3,
    concurrency_per_provider: 4,
  });
  if (!parsed.success) {
    return { ok: false, errors: { name: parsed.error.issues[0]?.message ?? "Invalid input." } };
  }
  return { ok: true, config: parsed.data, website: website!, category };
}

/** Prefill values for the form from a stored config. */
export function brandFormFromConfig(
  brand: { name: string; website: string | null; category: string | null },
  config: HostedConfig | null,
): BrandFormInput {
  return {
    name: brand.name,
    website: brand.website ?? config?.brand.website ?? "",
    category: brand.category ?? config?.brand.category ?? "",
    aliases: (config?.brand.aliases ?? []).join(", "),
    competitors: (config?.competitors ?? [])
      .map((c) => (c.aliases.length ? `${c.name} | ${c.aliases.join(", ")}` : c.name))
      .join("\n"),
    prompts: (config?.prompts ?? []).join("\n"),
  };
}

export type BrandWriteResult =
  | { ok: true; brandId: string }
  | { ok: false; status: number; code: string; message: string };

export async function hasActiveSubscription(
  user: SupabaseClient,
  accountId: string,
): Promise<boolean> {
  const { data } = await user
    .from("subscriptions")
    .select("id")
    .eq("user_id", accountId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  return Boolean(data);
}

/** D12 for the whole account: every active brand carries the same cadence. */
export async function recomputeAccountCadence(
  service: SupabaseClient,
  userId: string,
): Promise<"weekly" | "monthly"> {
  // Like the scheduler: paused brands (billing on hold, or a Google-only
  // brand with no AI tracking yet) don't count toward the weekly limit.
  const { count } = await service
    .from("brands")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("archived_at", null)
    .neq("cadence", "paused");
  const cadence = effectiveCadence(count ?? 0, weeklyMaxBrands());
  const { error } = await service
    .from("brands")
    .update({ cadence })
    .eq("user_id", userId)
    .is("archived_at", null)
    .neq("cadence", "paused");
  if (error) throw new Error(`cadence update: ${error.message}`);
  return cadence;
}

export async function createBrand(args: {
  user: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  input: BrandFormInput;
}): Promise<BrandWriteResult | { ok: false; status: 400; code: "invalid"; errors: BrandFormErrors }> {
  const accountId = (await sharedAccountOwner(args.user)) ?? args.userId;
  if (!(await hasActiveSubscription(args.user, accountId))) {
    return { ok: false, status: 402, code: "no_subscription", message: "Adding a brand needs an active subscription." };
  }
  const parsed = parseBrandForm(args.input);
  if (!parsed.ok) return { ok: false, status: 400, code: "invalid", errors: parsed.errors };

  const { data, error } = await args.service
    .from("brands")
    .insert({
      user_id: accountId,
      name: parsed.config.brand.name,
      aliases: parsed.config.brand.aliases,
      website: parsed.website,
      category: parsed.category,
      config_jsonb: parsed.config,
      cadence: "weekly",
      // Due immediately: the scheduler queues the first run on its next tick.
      next_run_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) {
    return { ok: false, status: 500, code: "db", message: error?.message ?? "insert failed" };
  }
  await recomputeAccountCadence(args.service, accountId);
  return { ok: true, brandId: data.id as string };
}

/** Free Google-only brands an account without a subscription can hold. */
export const FREE_GOOGLE_BRANDS = 3;

/** "sc-domain:acme-labs.com" → "Acme Labs": a starting name the owner can change. */
export function brandNameFromWord(word: string): string {
  return word
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * A brand with Google Search data only: no questions, no competitors, no
 * runs, and no subscription needed. It costs us nothing to keep (cadence
 * stays 'paused', config_jsonb null, so the scheduler never sees it) and
 * becomes a tracked brand when its settings form is filled in.
 * The caller attaches the Search Console connection.
 */
export async function createGoogleBrand(args: {
  user: SupabaseClient;
  service: SupabaseClient;
  userId: string;
  name: string;
  website: string;
}): Promise<BrandWriteResult> {
  const accountId = (await sharedAccountOwner(args.user)) ?? args.userId;
  const name = args.name.trim().replace(/\s+/g, " ").slice(0, 120);
  const website = normalizeWebsite(args.website);
  if (!name || !website) {
    return { ok: false, status: 400, code: "invalid", message: "A brand needs a name and a website." };
  }
  if (!(await hasActiveSubscription(args.user, accountId))) {
    const { count } = await args.service
      .from("brands")
      .select("id", { count: "exact", head: true })
      .eq("user_id", accountId)
      .is("archived_at", null)
      .is("config_jsonb", null);
    if ((count ?? 0) >= FREE_GOOGLE_BRANDS) {
      return {
        ok: false,
        status: 402,
        code: "free_limit",
        message: `The free plan covers ${FREE_GOOGLE_BRANDS} Google-only brands. Subscribe to add more.`,
      };
    }
  }
  const { data, error } = await args.service
    .from("brands")
    .insert({ user_id: accountId, name, website })
    .select("id")
    .single();
  if (error || !data) {
    return { ok: false, status: 500, code: "db", message: error?.message ?? "insert failed" };
  }
  return { ok: true, brandId: data.id as string };
}

export async function updateBrand(args: {
  user: SupabaseClient;
  service: SupabaseClient;
  brandId: string;
  input: BrandFormInput;
}): Promise<
  | { ok: true; brandId: string; tracking: "unchanged" | "started" | "needs_subscription" }
  | Extract<BrandWriteResult, { ok: false }>
  | { ok: false; status: 400; code: "invalid"; errors: BrandFormErrors }
> {
  // RLS: a brand outside the caller's accounts reads as absent.
  const { data: owned } = await args.user
    .from("brands")
    .select("id,user_id,archived_at,cadence,config_jsonb")
    .eq("id", args.brandId)
    .maybeSingle();
  if (!owned || owned.archived_at) {
    return { ok: false, status: 404, code: "not_found", message: "Brand not found." };
  }
  const parsed = parseBrandForm(args.input);
  if (!parsed.ok) return { ok: false, status: 400, code: "invalid", errors: parsed.errors };

  const { error } = await args.service
    .from("brands")
    .update({
      name: parsed.config.brand.name,
      aliases: parsed.config.brand.aliases,
      website: parsed.website,
      category: parsed.category,
      config_jsonb: parsed.config,
    })
    .eq("id", args.brandId)
    .eq("user_id", owned.user_id);
  if (error) return { ok: false, status: 500, code: "db", message: error.message };

  // First tracking setup for a brand that had none (a Google-only brand):
  // with a subscription the first run is due now; without one the saved
  // setup waits, and the Stripe webhook starts it when they subscribe.
  if (owned.config_jsonb !== null || owned.cadence !== "paused") {
    return { ok: true, brandId: args.brandId, tracking: "unchanged" };
  }
  if (!(await hasActiveSubscription(args.user, owned.user_id as string))) {
    return { ok: true, brandId: args.brandId, tracking: "needs_subscription" };
  }
  const { error: startError } = await args.service
    .from("brands")
    .update({ cadence: "weekly", next_run_at: new Date().toISOString() })
    .eq("id", args.brandId)
    .eq("user_id", owned.user_id);
  if (startError) return { ok: false, status: 500, code: "db", message: startError.message };
  await recomputeAccountCadence(args.service, owned.user_id as string);
  return { ok: true, brandId: args.brandId, tracking: "started" };
}

export async function archiveBrand(args: {
  user: SupabaseClient;
  service: SupabaseClient;
  brandId: string;
}): Promise<BrandWriteResult> {
  const { data: owned } = await args.user
    .from("brands")
    .select("id,user_id")
    .eq("id", args.brandId)
    .maybeSingle();
  if (!owned) return { ok: false, status: 404, code: "not_found", message: "Brand not found." };

  const { error } = await args.service
    .from("brands")
    .update({ archived_at: new Date().toISOString(), cadence: "paused", next_run_at: null })
    .eq("id", args.brandId)
    .eq("user_id", owned.user_id);
  if (error) return { ok: false, status: 500, code: "db", message: error.message };
  await recomputeAccountCadence(args.service, owned.user_id as string);
  return { ok: true, brandId: args.brandId };
}

export type TrackPromptResult =
  | { ok: true; prompts: string[]; added: boolean }
  | { ok: false; status: 400 | 404 | 409 | 500; code: "not_found" | "invalid" | "full" | "no_config" | "db"; message: string };

/** Append one buyer question to a brand's tracked prompts (question
 * research's "Track this"). Idempotent: an already-tracked question is a
 * no-op success. Applies from the brand's next run, like any prompt edit. */
export async function trackPrompt(args: {
  user: SupabaseClient;
  service: SupabaseClient;
  brandId: string;
  question: string;
}): Promise<TrackPromptResult> {
  const question = args.question.trim().replace(/\s+/g, " ");
  if (question.length < 10 || question.length > 300) {
    return { ok: false, status: 400, code: "invalid", message: "Questions must be 10-300 characters." };
  }

  // RLS: a brand outside the caller's accounts reads as absent.
  const { data: owned } = await args.user
    .from("brands")
    .select("id,user_id,archived_at")
    .eq("id", args.brandId)
    .maybeSingle();
  if (!owned || owned.archived_at) {
    return { ok: false, status: 404, code: "not_found", message: "Brand not found." };
  }

  const { data: row } = await args.service
    .from("brands")
    .select("config_jsonb")
    .eq("id", args.brandId)
    .eq("user_id", owned.user_id)
    .maybeSingle();
  const parsed = HostedConfigSchema.safeParse(row?.config_jsonb);
  if (!parsed.success) {
    return {
      ok: false,
      status: 409,
      code: "no_config",
      message: "Open Brand settings and save this brand once before adding questions.",
    };
  }
  const config = parsed.data;
  if (config.prompts.some((p) => p.trim().toLowerCase() === question.toLowerCase())) {
    return { ok: true, prompts: config.prompts, added: false };
  }
  if (config.prompts.length >= HOSTED_CAPS.max_prompts) {
    return {
      ok: false,
      status: 409,
      code: "full",
      message: `This brand already tracks ${HOSTED_CAPS.max_prompts} questions. Remove one in Brand settings first.`,
    };
  }

  const next = HostedConfigSchema.safeParse({ ...config, prompts: [...config.prompts, question] });
  if (!next.success) {
    return { ok: false, status: 400, code: "invalid", message: next.error.issues[0]?.message ?? "Invalid question." };
  }
  const { error } = await args.service
    .from("brands")
    .update({ config_jsonb: next.data })
    .eq("id", args.brandId)
    .eq("user_id", owned.user_id);
  if (error) return { ok: false, status: 500, code: "db", message: error.message };
  return { ok: true, prompts: next.data.prompts, added: true };
}
