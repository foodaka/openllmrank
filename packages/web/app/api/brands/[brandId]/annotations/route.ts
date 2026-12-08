import { NextResponse } from "next/server";
import { z } from "zod";
import { serviceClient, userClient } from "../../../../../lib/supabase-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

const CreateAnnotationSchema = z.object({
  label: z.string().trim().min(1).max(200),
  note: z.string().trim().max(500).optional(),
  annotated_at: z.string().datetime().optional(),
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
  const parsed = CreateAnnotationSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid annotation" },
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

  const { data, error } = await serviceClient()
    .from("brand_annotations")
    .insert({
      user_id: brand.user_id,
      brand_id: brandId,
      label: parsed.data.label,
      note: parsed.data.note ?? null,
      annotated_at: parsed.data.annotated_at ?? new Date().toISOString(),
    })
    .select("id,label,note,annotated_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, annotation: data }, { status: 201 });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { brandId } = await ctx.params;
  const supabase = await userClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in" }, { status: 401 });

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const { data: brand } = await supabase
    .from("brands")
    .select("id,user_id")
    .eq("id", brandId)
    .maybeSingle();
  if (!brand) return NextResponse.json({ error: "Brand not found" }, { status: 404 });

  const { error } = await serviceClient()
    .from("brand_annotations")
    .delete()
    .eq("id", id)
    .eq("brand_id", brandId)
    .eq("user_id", brand.user_id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
