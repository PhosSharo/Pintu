import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAdminPinState,
  isAdminPinSet,
  resolveAdminPinGateAction,
  resolveAdminPinToggleAction,
  setAdminPin,
  setAdminPinEnabled,
} from './adminPin'

type RpcHandler = (
  fnName: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: null | { message: string } }>

let mockRpc: RpcHandler | null = null

vi.mock('./supabase', () => ({
  SUPABASE_URL: 'https://test.supabase.local',
  SUPABASE_ANON_KEY: 'test-anon-key',
  isSupabaseConfigured: true,
  getSupabase: () => ({
    rpc: (fnName: string, args?: Record<string, unknown>) => {
      if (!mockRpc) return Promise.resolve({ data: null, error: { message: 'mock belum disetel' } })
      return mockRpc(fnName, args)
    },
    auth: {
      getSession: async () => ({ data: { session: null } }),
    },
  }),
}))

describe('perilaku saklar On/Off PIN Admin & tampilan PIN', () => {
  beforeEach(() => {
    mockRpc = null
  })

  it('langsung melewati gerbang PIN saat PIN belum dibuat atau saklar dalam keadaan Nonaktif (OFF)', () => {
    expect(resolveAdminPinGateAction(null)).toBe('direct_access')
    expect(resolveAdminPinGateAction({ hasPin: false, enabled: false })).toBe('direct_access')
    expect(resolveAdminPinGateAction({ hasPin: true, enabled: false })).toBe('direct_access')
    expect(resolveAdminPinGateAction({ hasPin: true, enabled: true })).toBe('prompt_pin')
  })

  it('meminta pembuatan PIN bila menyalakan saklar saat PIN belum ada, dan langsung toggle bila PIN sudah ada', () => {
    expect(resolveAdminPinToggleAction({ hasPin: false, enabled: false }, true)).toBe('setup_required')
    expect(resolveAdminPinToggleAction({ hasPin: true, enabled: false }, true)).toBe('toggle')
    expect(resolveAdminPinToggleAction({ hasPin: true, enabled: true }, false)).toBe('toggle')
  })

  it('membaca state PIN Admin, menyalakan/mematikan tanpa menghapus PIN, dan menyinkronkan isAdminPinSet', async () => {
    let row: { pinDisplay: string | null; enabled: boolean } | null = null

    mockRpc = async (fnName, args) => {
      if (fnName === 'admin_pin_is_set') {
        return { data: Boolean(row && row.enabled), error: null }
      }
      if (fnName === 'get_admin_pin_state') {
        return {
          data: row
            ? { has_pin: true, enabled: row.enabled, pin_display: row.pinDisplay }
            : { has_pin: false, enabled: false, pin_display: null },
          error: null,
        }
      }
      if (fnName === 'set_admin_pin') {
        row = { pinDisplay: String(args?.p_pin ?? ''), enabled: true }
        return {
          data: { is_set: true, has_pin: true, enabled: true, pin_display: row.pinDisplay },
          error: null,
        }
      }
      if (fnName === 'set_admin_pin_enabled') {
        if (!row) return { data: null, error: { message: 'PIN Admin belum dibuat.' } }
        row.enabled = Boolean(args?.p_enabled)
        return {
          data: { has_pin: true, enabled: row.enabled, pin_display: row.pinDisplay },
          error: null,
        }
      }
      return { data: null, error: { message: `Unexpected RPC ${fnName}` } }
    }

    // Awal: belum ada PIN -> nonaktif
    expect(await isAdminPinSet()).toBe(false)
    expect(await getAdminPinState()).toEqual({ hasPin: false, enabled: false, pinDisplay: null })

    // Buat PIN 6 angka -> otomatis aktif & pinDisplay tersimpan
    const saved = await setAdminPin('246810')
    expect(saved).toEqual({
      ok: true,
      state: { hasPin: true, enabled: true, pinDisplay: '246810' },
    })
    expect(await isAdminPinSet()).toBe(true)

    // Matikan saklar -> isAdminPinSet() menjadi false, tetapi PIN tetap tersimpan
    const turnedOff = await setAdminPinEnabled(false)
    expect(turnedOff).toEqual({
      ok: true,
      state: { hasPin: true, enabled: false, pinDisplay: '246810' },
    })
    expect(await isAdminPinSet()).toBe(false)

    // Nyalakan kembali -> langsung aktif dengan PIN yang sama
    const turnedOn = await setAdminPinEnabled(true)
    expect(turnedOn).toEqual({
      ok: true,
      state: { hasPin: true, enabled: true, pinDisplay: '246810' },
    })
    expect(await isAdminPinSet()).toBe(true)
  })
})
