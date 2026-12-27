import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-server'
import { verifyPassword, createToken } from '@/lib/auth'
import { clearAttempts, clientIp, overLimit, recordAttempt } from '@/lib/rate-limit'

const WINDOW = 15 * 60 * 1000
const TOO_MANY = 'Too many sign-in attempts. Wait 15 minutes and try again, or reset your password.'

export async function POST(req: NextRequest) {
  try {
    const { email, password } = await req.json()

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 })
    }

    // Accept either an email or a username in the same field, since
    // Evangelina logs in by username and Integrio historically used email.
    // Two plain lookups: user input never goes into a PostgREST filter string.
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 254) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
    }
    const identifier = email.toLowerCase().trim()
    const ipKey = `login:ip:${clientIp(req)}`
    const idKey = `login:id:${identifier}`
    if (await overLimit([{ key: ipKey, max: 30, windowMs: WINDOW }, { key: idKey, max: 10, windowMs: WINDOW }])) {
      return NextResponse.json({ error: TOO_MANY }, { status: 429 })
    }
    // Older rows may hold mixed-case emails, so match the email case-insensitively
    // (with LIKE's wildcards escaped, so it's still an exact match).
    const pattern = identifier.replace(/[\\%_]/g, (c: string) => `\\${c}`)
    let { data: user, error } = await supabaseAdmin
      .from('User')
      .select('*')
      .ilike('email', pattern)
      .limit(1)
      .maybeSingle()
    if (!error && !user) {
      ;({ data: user, error } = await supabaseAdmin
        .from('User')
        .select('*')
        .eq('username', identifier)
        .limit(1)
        .maybeSingle())
    }

    if (error || !user) {
      await recordAttempt(ipKey, idKey)
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
    }

    // "revoked" is set by owners on staff; "suspended" by platform admins.
    if (user.active === false || user.status === 'revoked' || user.status === 'suspended') {
      return NextResponse.json({ error: 'This account has been deactivated' }, { status: 403 })
    }

    // Staff can't sign in while the owner account they belong to is suspended.
    if (user.owner_id && user.owner_id !== user.id) {
      const { data: owner } = await supabaseAdmin
        .from('User')
        .select('status')
        .eq('id', user.owner_id)
        .maybeSingle()
      if (owner?.status === 'suspended') {
        return NextResponse.json(
          { error: 'This business account is suspended. Contact support.' },
          { status: 403 }
        )
      }
    }

    const isValid = await verifyPassword(password, user.password)
    if (!isValid) {
      await recordAttempt(ipKey, idKey)
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
    }
    await clearAttempts(idKey)

    const token = await createToken({
      id: user.id,
      email: user.email,
      username: user.username ?? null,
      name: user.name,
      role: user.role,
      avatarColor: user.avatarColor,
      mustChangePassword: !!user.mustChangePassword,
    })

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.name,
        role: user.role,
        avatarColor: user.avatarColor,
        avatarUrl: user.avatar_url ?? null,
        mustChangePassword: !!user.mustChangePassword,
      },
    })

    response.cookies.set('auth-token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 7,
      path: '/',
    })

    return response
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
