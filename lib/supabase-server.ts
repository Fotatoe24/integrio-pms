import { createClient } from '@supabase/supabase-js'
import { lazyClient, requireEnv } from '@/lib/lazy-supabase'

// Server-only service-role client, created on first use.
export const supabaseAdmin = lazyClient(() =>
  createClient(
    requireEnv('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL),
    requireEnv('SUPABASE_SERVICE_ROLE_KEY', process.env.SUPABASE_SERVICE_ROLE_KEY),
    {
      global: {
        fetch: fetch,
      },
      db: {
        schema: 'public',
      },
      auth: {
        persistSession: false,
      },
    }
  )
)
