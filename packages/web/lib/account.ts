import type { SupabaseClient } from "@supabase/supabase-js";

// Shared accounts (migration 0015). A login is either an owner, whose rows
// carry its own user_id, or a member of exactly one other owner's account.

/** The owner of the account this session is a member of, or null when it is
 * not a member of one. `user` must be the RLS-scoped client: RLS shows a login
 * only its own membership row, which is why this takes no user id. */
export async function sharedAccountOwner(user: SupabaseClient): Promise<string | null> {
  const { data, error } = await user
    .from("account_members")
    .select("owner_user_id")
    .maybeSingle();
  if (error) throw new Error(`account_members: ${error.message}`);
  return (data?.owner_user_id as string | undefined) ?? null;
}
