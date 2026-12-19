import { createClient } from '@supabase/supabase-js'
import { lazyClient, requireEnv } from '@/lib/lazy-supabase'

// Browser client, created on first use.
export const supabase = lazyClient(() =>
  createClient(
    requireEnv('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL),
    requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    {
      auth: {
        persistSession: true,
      },
    }
  )
)
