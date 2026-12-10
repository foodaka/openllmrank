import { draftQueriesFor } from "../../../../lib/google-onboarding";
import { googleSearchAccess } from "../../../../lib/google-search";
import { userClient } from "../../../../lib/supabase-server";
import { suggestFromWebsite } from "../../../../lib/website-suggestions";
import { handleWizardSuggest } from "../../../../lib/wizard-suggest-handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

export async function POST(req: Request) {
  return handleWizardSuggest(req, {
    userId: async () => {
      const client = await userClient();
      const { data: { user }, error } = await client.auth.getUser();
      return error ? null : user?.id ?? null;
    },
    configured: () => Boolean(process.env.OPENAI_API_KEY),
    // Someone who started the brand from Search Console gets questions built
    // on their real searches. Looked up server-side, never sent by the browser.
    suggest: async (website) => {
      const access = await googleSearchAccess();
      const googleQueries = access.userId && access.enabled ? await draftQueriesFor(access.userId, website) : [];
      return suggestFromWebsite(website, undefined, { googleQueries });
    },
  });
}
