"use client";

// Create a brand with Google Search data only (no AI tracking yet). The
// property is already chosen; all this asks for is what to call the brand.

import { useActionState } from "react";
import { createGoogleBrandAction, type BrandFormState } from "../brands/actions";

export function GoogleOnlyForm({
  defaultName,
  submitLabel,
  compact = false,
}: {
  defaultName: string;
  submitLabel: string;
  /** One line under another form, instead of a step of its own. */
  compact?: boolean;
}) {
  const [state, action, pending] = useActionState(createGoogleBrandAction, {} as BrandFormState);
  return (
    <form action={action} className={compact ? "google-only google-only-compact" : "brand-form google-only"}>
      {state.message && <p className="err" role="alert">{state.message}</p>}
      {compact ? (
        <input type="hidden" name="name" value="" />
      ) : (
        <div className="field">
          <label htmlFor="google-brand-name">Brand name</label>
          <input id="google-brand-name" name="name" type="text" defaultValue={defaultName} required maxLength={120} />
        </div>
      )}
      <button type="submit" className={compact ? "btn-text" : "btn-primary"} disabled={pending}>
        {pending ? "Creating…" : submitLabel}
      </button>
    </form>
  );
}
