import { createClient } from '@supabase/supabase-js'

// Service-role client: bypasses RLS and can run the locked RPCs.
// Only import this from server code that has already passed getAdminUser().
// The key must NOT have a NEXT_PUBLIC_ prefix.
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Admin client is not configured')
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
