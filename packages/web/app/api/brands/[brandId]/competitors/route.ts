import { NextResponse } from "next/server";
import { z } from "zod";
import { HostedConfigSchema } from "@openllmrank/shared/config";
import { serviceClient, userClient } from "../../../../../lib/supabase-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

const AddCompetitorSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

/**
 * POST /api/brands/<id>/competitors
 * One-click "Track competitor" from the Untracked Competitors widget.
 * Verifies ownership via RLS (userClient), then updates config_jsonb via
 * serviceClient (migration 0010 keeps config_jsonb service-only).
 */
export async function POST(req: Request, ctx: Ctx) {
  const { brandId } = await ctx.params;
  const supabase = await userClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in" }, { status: 401 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsedInput = AddCompetitorSchema.safeParse(raw);
  if (!parsedInput.success) {
    return NextResponse.json(
      { error: parsedInput.error.issues[0]?.message ?? "Invalid competitor name" },
      { status: 400 },
    );
  }

  const { data: brand } = await supabase
    .from("brands")
    .select("id,user_id,config_jsonb")
    .eq("id", brandId)
    .is("archived_at", null)
    .maybeSingle();
  if (!brand) return NextResponse.json({ error: "Brand not found" }, { status: 404 });

  let configJson: unknown = brand.config_jsonb;
  if (!configJson) {
    const { data: latestJob } = await supabase
      .from("jobs")
      .select("config_jsonb")
      .eq("brand_id", brandId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    configJson = latestJob?.config_jsonb;
  }

  const parsedConfig = HostedConfigSchema.safeParse(configJson);
  if (!parsedConfig.success) {
    return NextResponse.json(
      { error: "Brand has no tracking configuration yet. Configure it in Brand settings." },
      { status: 400 },
    );
  }

  const cfg = parsedConfig.data;
  const name = parsedInput.data.name;
  if (
    cfg.brand.name.toLowerCase() === name.toLowerCase() ||
    cfg.competitors.some((c) => c.name.toLowerCase() === name.toLowerCase())
  ) {
    return NextResponse.json({ ok: true, already_tracked: true, name });
  }
  if (cfg.competitors.length >= 10) {
    return NextResponse.json(
      { error: "You are already tracking the maximum of 10 competitors. Edit them in Brand settings." },
      { status: 400 },
    );
  }

  const nextConfig = {
    ...cfg,
    competitors: [...cfg.competitors, { name, aliases: [] }],
  };

  const { error } = await serviceClient()
    .from("brands")
    .update({ config_jsonb: nextConfig })
    .eq("id", brandId)
    .eq("user_id", brand.user_id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, name, competitors_count: nextConfig.competitors.length });
}
