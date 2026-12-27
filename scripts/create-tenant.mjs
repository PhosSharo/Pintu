#!/usr/bin/env node
/**
 * Membuat instansi (tenant) baru lalu mencetak SATU kode aktivasi sekali pakai.
 *
 * Kunci `service_role` dibaca HANYA dari lingkungan shell dan tidak pernah
 * disimpan di repo. Hasilnya hanya ditampilkan sekali di terminal ini; di
 * database yang tersimpan hanyalah hash SHA-256 dari kode tersebut.
 *
 * Pemakaian:
 *   SUPABASE_URL=http://127.0.0.1:54321 \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/create-tenant.mjs --name "Contoh EO" --max-events 3 --valid-days 365
 */

import { randomBytes, createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import { createClient } from '@supabase/supabase-js'

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    'max-events': { type: 'string', default: '1' },
    'valid-days': { type: 'string', default: '365' },
    label: { type: 'string', default: 'Kode aktivasi awal' },
  },
})

const name = (values.name ?? '').trim()
if (!name) {
  console.error('Nama instansi wajib diisi: --name "Nama EO"')
  process.exit(1)
}

const url = process.env.SUPABASE_URL?.trim()
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
if (!url || !serviceKey) {
  console.error(
    'Isi SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY pada lingkungan shell (jangan di berkas yang di-commit).',
  )
  process.exit(1)
}
/** Tolak kunci publik agar skrip tidak pernah dipakai dengan kunci yang salah. */
function looksLikeServiceRole(key) {
  if (key.startsWith('sb_secret_')) return true
  const parts = key.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return payload.role === 'service_role'
  } catch {
    return false
  }
}

if (!looksLikeServiceRole(serviceKey)) {
  console.error('Kunci yang diberikan bukan service_role. Skrip ini menolak berjalan dengan kunci publik.')
  process.exit(1)
}

/** Kode 8 karakter (XXXX-XXXX) tanpa huruf mirip (0/O, 1/I/L) agar mudah dibaca. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function generateActivationCode() {
  const bytes = randomBytes(8)
  let out = ''
  for (let i = 0; i < 8; i++) out += ALPHABET[bytes[i] % ALPHABET.length]
  return out
}

/** Kelompokkan kode menjadi blok 4 karakter agar mudah dibaca di layar. */
export function formatCode(code) {
  return code.match(/.{1,4}/g)?.join('-') ?? code
}

const hashCode = (code) => createHash('sha256').update(code.toUpperCase()).digest('hex')

const maxEvents = Math.max(0, Number.parseInt(values['max-events'], 10) || 1)
const validDays = Math.max(1, Number.parseInt(values['valid-days'], 10) || 365)
const validUntil = new Date(Date.now() + validDays * 86_400_000).toISOString()

const supabase = createClient(url, serviceKey, { auth: { persistSession: false } })

const { data: tenant, error: tenantError } = await supabase
  .from('tenants')
  .insert({ name, status: 'active', max_events: maxEvents, valid_until: validUntil })
  .select('id, name, max_events, valid_until')
  .single()

if (tenantError) {
  console.error('Gagal membuat instansi:', tenantError.message)
  process.exit(1)
}

const code = generateActivationCode()
const displayCode = formatCode(code)
const { error: codeError } = await supabase.from('activation_codes').insert({
  tenant_id: tenant.id,
  code_hash: hashCode(code),
  code_display: displayCode,
  label: values.label,
  max_redemptions: 1,
  expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
})

if (codeError) {
  console.error('Gagal membuat kode aktivasi:', codeError.message)
  process.exit(1)
}

console.log('')
console.log('Instansi dibuat')
console.log('  Nama       :', tenant.name)
console.log('  ID         :', tenant.id)
console.log('  Kuota acara:', tenant.max_events)
console.log('  Aktif s.d. :', tenant.valid_until)
console.log('')
console.log('KODE AKTIVASI (tampil sekali, berikan ke pelanggan):')
console.log('  ' + formatCode(code))
console.log('')
console.log('Kode ini hanya dapat dipakai satu kali dan kedaluwarsa dalam 30 hari.')
