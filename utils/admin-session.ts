import { cookies } from 'next/headers'
import { createHash, createHmac, timingSafeEqual } from 'crypto'
import { createClient } from '@/utils/supabase/server'

const COOKIE = 'admn_admin'
const TTL_SECONDS = 20 * 60

function sign(payload: string) {
  return createHmac('sha256', process.env.ADMIN_SESSION_SECRET!).update(payload).digest('hex')
}

function safeEqual(a: string, b: string) {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export function isAdminConfigured() {
  return Boolean(
    process.env.ADMIN_PASSPHRASE &&
      process.env.ADMIN_SESSION_SECRET &&
      process.env.ADMIN_SESSION_SECRET.length >= 32 &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  )
}

// Optional: ADMIN_EMAILS="a@x.com,b@y.com" restricts which logins may even try.
function emailAllowed(email: string | undefined) {
  const list = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  if (list.length === 0) return true
  return Boolean(email && list.includes(email.toLowerCase()))
}

export function checkPassphrase(input: string) {
  const expected = process.env.ADMIN_PASSPHRASE
  if (!expected) return false
  return safeEqual(input, expected)
}

export async function startAdminSession(user: { id: string; email?: string }) {
  if (!isAdminConfigured() || !emailAllowed(user.email)) return false
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS
  const payload = `${user.id}.${exp}`
  const store = await cookies()
  store.set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: TTL_SECONDS,
  })
  return true
}

export async function endAdminSession() {
  const store = await cookies()
  store.delete(COOKIE)
}

// Returns the signed-in user only if: Supabase session is valid AND the
// admin cookie is correctly signed, unexpired, and belongs to that same user.
// Call this at the top of EVERY admin page and server action.
export async function getAdminUser(): Promise<{ id: string; email?: string } | null> {
  if (!isAdminConfigured()) return null
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !emailAllowed(user.email)) return null

  const store = await cookies()
  const raw = store.get(COOKIE)?.value
  if (!raw) return null
  const [uid, expStr, sig] = raw.split('.')
  if (!uid || !expStr || !sig) return null
  if (!safeEqual(sig, sign(`${uid}.${expStr}`))) return null
  if (uid !== user.id) return null
  if (Number(expStr) < Math.floor(Date.now() / 1000)) return null
  return { id: user.id, email: user.email }
}
