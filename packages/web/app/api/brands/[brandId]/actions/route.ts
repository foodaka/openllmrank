import { NextResponse } from "next/server";
import { z } from "zod";
import { serviceClient, userClient } from "../../../../../lib/supabase-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

const ActionStateSchema = z.object({
  action_key: z.string().trim().min(1).max(200),
  status: z.enum(["open", "shipped", "dismissed"]),
  log_annotation_label: z.string().trim().min(1).max(200).optional(),
});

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
  const parsed = ActionStateSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid action state" },
      { status: 400 },
    );
  }

  // RLS verifies the caller owns this brand OR is a shared member of its account.
  const { data: brand } = await supabase
    .from("brands")
    .select("id,user_id")
    .eq("id", brandId)
    .is("archived_at", null)
    .maybeSingle();
  if (!brand) return NextResponse.json({ error: "Brand not found" }, { status: 404 });

  const service = serviceClient();
  const now = new Date().toISOString();
  const { data: stateRow, error } = await service
    .from("brand_action_states")
    .upsert(
      {
        user_id: brand.user_id,
        brand_id: brandId,
        action_key: parsed.data.action_key,
        status: parsed.data.status,
        shipped_at: parsed.data.status === "shipped" ? now : null,
      },
      { onConflict: "brand_id,action_key" },
    )
    .select("action_key,status,shipped_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  type AnnotationRow = { id: string; label: string; note: string | null; annotated_at: string };
  let annotation: AnnotationRow | null = null;
  if (parsed.data.status === "shipped" && parsed.data.log_annotation_label) {
    const { data: ann } = await service
      .from("brand_annotations")
      .insert({
        user_id: brand.user_id,
        brand_id: brandId,
        label: parsed.data.log_annotation_label,
        annotated_at: now,
      })
      .select("id,label,note,annotated_at")
      .single();
    if (ann) annotation = ann as AnnotationRow;
  }

  return NextResponse.json({ ok: true, state: stateRow, annotation });
}
