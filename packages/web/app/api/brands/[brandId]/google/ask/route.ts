import { z } from "zod";
import {
  askReport,
  buildChatContext,
  googleOnlyChatContext,
  reportChatModel,
  ReportChatError,
  type ChatContext,
} from "../../../../../../lib/report-chat";
import { trackedQuestionsFromRates } from "../../../../../../lib/google-chat";
import {
  authorizedBrand,
  crossSite,
  googleSearchAccess,
  loadGoogleChatData,
} from "../../../../../../lib/google-search";
import { loadReportData, loadRunMetrics } from "../../../../../../lib/report-data";
import { checkRateLimit } from "../../../../../../lib/rate-limit";
import { serviceClient, userClient } from "../../../../../../lib/supabase-server";

// POST /api/brands/<id>/google/ask — ask about this brand's Google Search
// Console data, joined with its latest AI report when there is one.
// Beta: 404 unless the google_search flag is on for the signed-in user.
// Streams the same NDJSON events as /api/reports/<id>/ask.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ brandId: string }> | { brandId: string } };

const AskInput = z.object({
  question: z.string().trim().min(1).max(1000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(6000) }))
    .max(12)
    .default([]),
});

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, ctx: Ctx): Promise<Response> {
  const { brandId } = await ctx.params;
  if (crossSite(req)) return json({ error: "Cross-site request refused" }, 403);
  const supabase = await userClient();
  const access = await googleSearchAccess(supabase);
  if (!access.userId) return json({ error: "Sign in" }, 401);
  if (!access.enabled) return json({ error: "Not found" }, 404);
  const brand = await authorizedBrand(supabase, brandId);
  if (!brand) return json({ error: "Brand not found" }, 404);

  let input: z.infer<typeof AskInput>;
  try {
    input = AskInput.parse(await req.json());
  } catch {
    return json({ error: "Send a question between 1 and 1000 characters." }, 400);
  }
  if (!process.env.OPENAI_API_KEY) return json({ error: "Questions are not available right now." }, 503);
  const rate = checkRateLimit(`google-ask:${access.userId}`, 8, 60_000);
  if (!rate.allowed) return json({ error: "Too many questions at once. Wait a minute and try again." }, 429);

  const service = serviceClient();
  let chat: ChatContext;
  try {
    const { data: job } = await service
      .from("jobs")
      .select("id,user_id,status,origin,config_jsonb,cli_run_id,failed_count")
      .eq("brand_id", brand.id)
      .eq("status", "completed")
      .neq("origin", "snapshot")
      .not("cli_run_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (job) {
      const data = await loadReportData(service, job as Parameters<typeof loadReportData>[1]);
      const metrics = await loadRunMetrics(service, (job as { id: string }).id);
      const report = buildChatContext({ data, metrics, failedCalls: (job as { failed_count: number | null }).failed_count ?? 0 });
      const google = await loadGoogleChatData({
        brandId: brand.id,
        brandName: brand.name,
        trackedQuestions: trackedQuestionsFromRates(data.rates, data.brandName),
      });
      if (!google) return json({ error: "Sync Search Console first." }, 409);
      chat = { ...report, google };
    } else {
      const google = await loadGoogleChatData({ brandId: brand.id, brandName: brand.name, trackedQuestions: [] });
      if (!google) return json({ error: "Sync Search Console first." }, 409);
      chat = googleOnlyChatContext(brand.name, google);
    }
  } catch (e) {
    console.error("[google-ask] context failed", { brand_id: brand.id, message: (e as Error).message });
    return json({ error: "We could not load your data." }, 500);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try {
        for await (const event of askReport({ ctx: chat, history: input.history, question: input.question, model: reportChatModel() })) {
          if (event.type === "delta") send(event);
          else send({ type: "done" });
        }
      } catch (e) {
        const message = e instanceof ReportChatError ? e.message : (e as Error).message;
        console.error("[google-ask] answer failed", { brand_id: brand.id, message });
        send({ type: "error", message: "The answer failed partway. Try asking again." });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
