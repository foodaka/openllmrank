import Link from "next/link";
import { getBrands, getSubscription, isSharedAccess, longDate } from "@/lib/dashboard-data";
import { weeklyMaxBrands } from "@/lib/brand-writes";

// Billing (E6). Read-only by design: Stripe is the source of truth and the
// Billing Portal owns cancel / update-card / invoice history. Rebuilding
// those flows here would mean keeping two states in sync for no gain.

const STATUS_COPY: Record<string, string> = {
  active: "Active",
  past_due: "Payment failed",
  incomplete: "Awaiting first payment",
  canceled: "Canceled",
};

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>;
}) {
  const { setup } = await searchParams;
  if (await isSharedAccess()) {
    return (
      <>
        <span className="kicker">Billing</span>
        <h1 className="standfirst">The account owner manages billing.</h1>
        <p className="sub">
          You have shared access to this account. Ask its owner to change the
          plan or the card.
        </p>
        <p>
          <Link href="/dashboard">Back to dashboard</Link>
        </p>
      </>
    );
  }

  const [subscription, brands] = await Promise.all([getSubscription(), getBrands()]);

  if (!subscription || subscription.status === "canceled") {
    const canceled = subscription?.status === "canceled";
    // Arriving from a Google-only brand's first tracking setup.
    const setupBrand = setup ? (brands.find((b) => b.id === setup) ?? null) : null;
    return (
      <>
        <span className="kicker">Billing</span>
        <h1 className="standfirst">
          {canceled
            ? "Your subscription has ended."
            : setupBrand
              ? `${setupBrand.name} is ready to track.`
              : "Track your brands in AI answers, every week."}
        </h1>
        <p className="sub">
          {canceled
            ? "Your previous reports remain readable. Restart your subscription whenever you want to keep tracking changes over time."
            : setupBrand
              ? "Your competitors and questions are saved. Subscribe and the first run starts within a minute; the report lands in about fifteen."
              : "A subscription asks five AI assistants your buyers' questions on a schedule, so you can see who they cite and whether your changes moved anything."}
        </p>
        <p className="sub">
          <strong>$49 a month.</strong> Unlimited brands, weekly tracking on up
          to three, monthly beyond that, plus two manual re-runs a month.
        </p>
        <form action="/api/billing/checkout" method="post">
          <button className="btn-primary" type="submit">
            {canceled ? "Restart tracking — $49/month" : "Subscribe — $49/month"}
          </button>
        </form>
      </>
    );
  }

  const maxWeekly = weeklyMaxBrands();
  const throttled = brands.length > maxWeekly;

  return (
    <>
      <span className="kicker">Billing</span>
      <h1 className="standfirst">
        {STATUS_COPY[subscription.status] ?? "Subscription"}.
      </h1>

      <p className="sub">
        <strong>$49 per month.</strong> Unlimited brands, weekly tracking on up
        to three, monthly beyond that. {brands.length} brand
        {brands.length === 1 ? "" : "s"} tracked.
        {subscription.current_period_end
          ? subscription.cancel_at_period_end
            ? ` Ends ${longDate(subscription.current_period_end)}.`
            : ` Next charge ${longDate(subscription.current_period_end)}.`
          : ""}
      </p>

      <p className="note">
        {throttled
          ? `Weekly runs cover up to ${maxWeekly} brands. You track ${brands.length}, so runs are scheduled monthly. Drop to ${maxWeekly} brands or fewer and weekly resumes automatically.`
          : `Your brands run weekly. Past ${maxWeekly} brands, runs move to monthly.`}
      </p>

      {subscription.status === "past_due" && (
        <p className="note">
          Scheduled runs are paused until payment succeeds. Every report you have
          already run stays readable.
        </p>
      )}

      <hr className="rule" />
      <form action="/api/billing/portal" method="post">
        <button className="btn-primary" type="submit">
          Manage billing in Stripe
        </button>
      </form>
      <p>
        <Link href="/dashboard">Back to dashboard</Link>
      </p>
    </>
  );
}
