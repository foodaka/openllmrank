"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { sharedAccountOwner } from "@/lib/account";
import { attachOnboarding, firstSync, getOnboarding } from "@/lib/google-onboarding";
import { brandWordFromSiteUrl, websiteFromSiteUrl } from "@openllmrank/shared/gsc";
import { googleSearchAccess } from "@/lib/google-search";
import { serviceClient, userClient } from "@/lib/supabase-server";
import {
  archiveBrand,
  brandNameFromWord,
  createBrand,
  createGoogleBrand,
  updateBrand,
  type BrandFormErrors,
  type BrandFormInput,
} from "@/lib/brand-writes";

// Server actions behind the add-brand and settings forms. The same library
// backs /api/brands for tests and integrations; these actions exist so the
// form can keep the customer's ten questions on screen when one field fails.

export type BrandFormState = {
  errors?: BrandFormErrors;
  message?: string;
};

function readInput(formData: FormData): BrandFormInput {
  const text = (key: string) => {
    const v = formData.get(key);
    return typeof v === "string" ? v : "";
  };
  return {
    name: text("name"),
    website: text("website"),
    category: text("category"),
    aliases: text("aliases"),
    competitors: text("competitors"),
    prompts: text("prompts"),
  };
}

async function session() {
  const user = await userClient();
  const {
    data: { user: u },
  } = await user.auth.getUser();
  if (!u) redirect("/login?next=/dashboard");
  return { user, userId: u.id };
}

export async function createBrandAction(
  _prev: BrandFormState,
  formData: FormData,
): Promise<BrandFormState> {
  const { user, userId } = await session();
  const result = await createBrand({
    user,
    service: serviceClient(),
    userId,
    input: readInput(formData),
  });
  if (!result.ok) {
    if ("errors" in result) return { errors: result.errors };
    return { message: result.message };
  }

  // Started from Google: the Search Console connection made on the form now
  // belongs to this brand. A failure here never costs the customer the brand.
  const gscSite = formData.get("gsc_site");
  let fromGoogle = false;
  if (typeof gscSite === "string" && gscSite) {
    try {
      const access = await googleSearchAccess(user);
      if (access.enabled) {
        fromGoogle = await attachOnboarding({
          userId,
          brandId: result.brandId,
          brandOwnerId: (await sharedAccountOwner(user)) ?? userId,
          siteUrl: gscSite,
        });
      }
    } catch (e) {
      console.error("[brands] attaching Search Console failed", { brand_id: result.brandId, message: (e as Error).message });
    }
  }
  if (fromGoogle) {
    const brandId = result.brandId;
    // The 16-month import takes about a minute; don't hold the redirect for it.
    after(() => firstSync(brandId));
    redirect(`/dashboard/${brandId}/google`);
  }
  redirect(`/dashboard/${result.brandId}`);
}

export async function updateBrandAction(
  brandId: string,
  _prev: BrandFormState,
  formData: FormData,
): Promise<BrandFormState> {
  const { user } = await session();
  const result = await updateBrand({
    user,
    service: serviceClient(),
    brandId,
    input: readInput(formData),
  });
  if (!result.ok) {
    if ("errors" in result) return { errors: result.errors };
    return { message: result.message };
  }
  // A Google-only brand's first setup, saved before subscribing: the setup
  // is kept, and tracking starts when the subscription does.
  if (result.tracking === "needs_subscription") redirect(`/dashboard/billing?setup=${brandId}`);
  redirect(`/dashboard/${brandId}?saved=1`);
}

/**
 * Create a brand from the Search Console property chosen on the add-brand
 * page, with Google data only: no questions, no runs, no subscription. The
 * property comes from the server-side onboarding row, never from the form.
 */
export async function createGoogleBrandAction(
  _prev: BrandFormState,
  formData: FormData,
): Promise<BrandFormState> {
  const { user, userId } = await session();
  const access = await googleSearchAccess(user);
  if (!access.enabled) return { message: "Google Search isn't available on this account yet." };
  const onboarding = await getOnboarding(userId);
  const website = onboarding?.site_url ? websiteFromSiteUrl(onboarding.site_url) : null;
  if (!onboarding?.site_url || !website) {
    return { message: "Connect Search Console and pick a site first." };
  }
  const typed = formData.get("name");
  const name =
    (typeof typed === "string" && typed.trim()) || brandNameFromWord(brandWordFromSiteUrl(onboarding.site_url));

  const result = await createGoogleBrand({ user, service: serviceClient(), userId, name, website });
  if (!result.ok) return { message: result.message };

  try {
    const attached = await attachOnboarding({
      userId,
      brandId: result.brandId,
      brandOwnerId: (await sharedAccountOwner(user)) ?? userId,
      siteUrl: onboarding.site_url,
    });
    if (attached) {
      const brandId = result.brandId;
      after(() => firstSync(brandId));
    }
  } catch (e) {
    console.error("[brands] attaching Search Console failed", { brand_id: result.brandId, message: (e as Error).message });
  }
  redirect(`/dashboard/${result.brandId}/google`);
}

export async function archiveBrandAction(formData: FormData): Promise<void> {
  const brandId = formData.get("brand_id");
  if (typeof brandId !== "string") redirect("/dashboard");
  const { user } = await session();
  const result = await archiveBrand({ user, service: serviceClient(), brandId });
  if (!result.ok) redirect(`/dashboard/${brandId}/settings?error=${result.code}`);
  redirect("/dashboard?archived=1");
}
