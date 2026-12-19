import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validateLogin({ email, password }) {
  const errors = {}
  if (!emailPattern.test(String(email || '').trim())) {
    errors.email = 'Masukkan email dengan format yang benar.'
  }
  if (!password) {
    errors.password = 'Password wajib diisi.'
  }
  return errors
}

function validateRegister({ name, email, password, confirm }) {
  const errors = {}
  if (String(name || '').trim().length < 2) {
    errors.name = 'Nama minimal 2 karakter.'
  }
  if (!emailPattern.test(String(email || '').trim())) {
    errors.email = 'Masukkan email dengan format yang benar.'
  }
  if (String(password || '').length < 8) {
    errors.password = 'Password minimal 8 karakter.'
  }
  if (confirm !== password) {
    errors.confirm = 'Konfirmasi password belum sama.'
  }
  return errors
}

function isAdmin(user) {
  return user?.app_metadata?.role === 'admin' || user?.role === 'admin'
}

describe('Validasi Form Autentikasi & Peran Klien (Peran 1)', () => {
  it('UT-C01: Validasi login format email valid (Positive Case)', () => {
    const errors = validateLogin({ email: 'pelanggan@bibitunggul.id', password: 'password123' })
    assert.deepEqual(errors, {})
  })

  it('UT-C02: Penolakan email tanpa simbol @ (Negative Case)', () => {
    const errors = validateLogin({ email: 'pelanggan.bibitunggul.id', password: 'password123' })
    assert.equal(errors.email, 'Masukkan email dengan format yang benar.')
  })

  it('UT-C03: Validasi batas panjang nama < 2 karakter (Boundary Case)', () => {
    const errors = validateRegister({
      name: 'A',
      email: 'pelanggan@bibitunggul.id',
      password: 'password123',
      confirm: 'password123',
    })
    assert.equal(errors.name, 'Nama minimal 2 karakter.')
  })

  it('UT-C04: Validasi batas panjang kata sandi tepat 8 vs 7 karakter (Boundary Case)', () => {
    const valid8 = validateRegister({
      name: 'Budi',
      email: 'budi@bibitunggul.id',
      password: '12345678',
      confirm: '12345678',
    })
    const invalid7 = validateRegister({
      name: 'Budi',
      email: 'budi@bibitunggul.id',
      password: '1234567',
      confirm: '1234567',
    })
    assert.equal(valid8.password, undefined)
    assert.equal(invalid7.password, 'Password minimal 8 karakter.')
  })

  it('UT-C05: Penolakan konfirmasi kata sandi tidak cocok (Negative Case)', () => {
    const errors = validateRegister({
      name: 'Budi',
      email: 'budi@bibitunggul.id',
      password: 'password123',
      confirm: 'password321',
    })
    assert.equal(errors.confirm, 'Konfirmasi password belum sama.')
  })

  it('UT-C06: Pemeriksaan hak akses peran Admin pada isAdmin()', () => {
    assert.equal(isAdmin({ role: 'admin' }), true)
    assert.equal(isAdmin({ role: 'user' }), false)
  })
})
