# Dokumentasi Backend - bibitunggul.id (Pertemuan 11)

Dokumentasi ini mencakup endpoint CRUD lengkap, dukungan kueri dinamis (`ILIKE`, filter rentang, sorting), paginasi (`LIMIT`/`OFFSET`), metadata paginasi JSON, dan standardisasi skema database Supabase.

---

## 1. Menjalankan Server & Testing

```bash
# Masuk ke direktori backend
cd backend

# Menjalankan unit & integration test
npm test

# Menjalankan server development
npm run dev
```

---

## 2. Standardisasi Database Supabase (9 Tabel)

Seluruh tabel telah distandardisasi menggunakan `id SERIAL PRIMARY KEY`, `TIMESTAMPTZ`, index Foreign Key, trigger `updated_at`, dan Row Level Security (RLS):
1. `users` (id SERIAL PK, email UNIQUE, role customer/admin)
2. `categories` (id SERIAL PK, slug UNIQUE)
3. `addresses` (id SERIAL PK, user_id FK users)
4. `products` (id SERIAL PK, category_id FK categories, slug UNIQUE, price, stock)
5. `carts` (id SERIAL PK, user_id FK users UNIQUE)
6. `cart_items` (id SERIAL PK, cart_id FK carts, product_id FK products)
7. `orders` (id SERIAL PK, user_id FK users, address_id FK addresses, order_number UNIQUE)
8. `order_items` (id SERIAL PK, order_id FK orders, product_id FK products)
9. `reviews` (id SERIAL PK, product_id FK products, user_id FK users)

File skema & migrasi:
- `erd_database/supabase_schema.sql` (Skema DDL lengkap)
- `erd_database/fix_primary_keys_supabase.sql` (Script migrasi penyesuaian PK)

---

## 3. Spesifikasi Endpoint & Kueri Dinamis

### A. Products CRUD

| Method | Endpoint | Deskripsi | Akses |
|---|---|---|---|
| `GET` | `/api/products` | Mendapatkan daftar produk (filter, search, paginasi) | Public |
| `GET` | `/api/products/:id` | Mendapatkan detail produk berdasarkan ID | Public |
| `POST` | `/api/products` | Menambahkan produk baru | Admin |
| `PUT` | `/api/products/:id` | Memperbarui seluruh/sebagian data produk | Admin |
| `PATCH`| `/api/products/:id` | Memperbarui sebagian data produk | Admin |
| `DELETE`| `/api/products/:id`| Menghapus produk berdasarkan ID | Admin |

#### Query Parameters Dinamis `GET /api/products`:
- `search` / `q` : Pencarian berbasis teks dinamis dengan PostgreSQL `ILIKE` pada `name` dan `description`.
- `category` : Filter kategori tanaman berbasis `ILIKE`.
- `minPrice` : Filter batas bawah harga (`gte`).
- `maxPrice` : Filter batas atas harga (`lte`).
- `inStock=true` : Hanya menampilkan produk dengan stok > 0.
- `sortBy` : Kolom sorting (`id`, `name`, `price`, `stock`, `created_at`). Default: `id`.
- `sortOrder` : Urutan (`asc` atau `desc`). Default: `desc`.
- `page` & `limit` : Paginasi berbasis nomor halaman (misal `page=2&limit=10`).
- `offset` & `limit` : Paginasi langsung berbasis `LIMIT/OFFSET` (misal `limit=10&offset=20`).

#### Format Respons JSON & Metadata Paginasi:
```json
{
  "success": true,
  "message": "Berhasil mengambil data produk",
  "data": [
    {
      "id": 1,
      "name": "Bibit Jeruk Santang Madu",
      "category": "Buah",
      "price": 25000,
      "stock": 20
    }
  ],
  "pagination": {
    "total": 45,
    "limit": 10,
    "offset": 0,
    "page": 1,
    "totalPages": 5,
    "hasNextPage": true,
    "hasPrevPage": false
  }
}
```

---

### B. Orders CRUD

| Method | Endpoint | Deskripsi | Akses |
|---|---|---|---|
| `GET` | `/api/orders` | Mengambil daftar pesanan (dengan paginasi & filter) | Customer / Admin |
| `GET` | `/api/orders/:id` | Mengambil detail order (ID atau order_number) | Customer / Admin |
| `POST` | `/api/orders` | Membuat pesanan baru | Public / Auth |
| `PUT` | `/api/orders/:id` | Memperbarui status / metode bayar pesanan | Admin |
| `PATCH`| `/api/orders/:id` | Memperbarui sebagian atribut pesanan | Admin |
| `DELETE`| `/api/orders/:id`| Menghapus data pesanan | Admin |

#### Query Parameters `GET /api/orders`:
- `status` : Filter status pesanan menggunakan `ILIKE` (`pending`, `paid`, `processing`, dll).
- `search` : Filter pencarian nomor order (`order_number`) menggunakan `ILIKE`.
- `email` : Filter pesanan milik user tertentu.
- `page`, `limit`, `offset` : Paginasi dengan metadata JSON lengkap.

---

### C. Dashboard Statistik (`COUNT` & `SUM`)

| Method | Endpoint | Deskripsi | Akses |
|---|---|---|---|
| `GET` | `/api/dashboard/stats` | Agregasi statistik produk (`COUNT`, `SUM` stok & nilai inventaris), pesanan (`COUNT`, `SUM` omzet), item terjual, dan jumlah user | Admin |

#### Query Parameters Opsional:
- `startDate` & `endDate` : Filter rentang tanggal pesanan (`created_at`).

---

## 4. Keamanan: Sanitasi Input & Pengaturan CORS

- **Sanitasi Input (`middlewares/sanitizeMiddleware.js`, `utils/sanitize.js`):** Membersihkan `req.body`, `req.query`, dan `req.params` dari tag HTML/script (XSS), null bytes, karakter kontrol berbahaya, protokol `javascript:`, serta key prototype pollution (`__proto__`, `constructor`, `prototype`), sambil menjaga field password tetap utuh.
- **Pengaturan CORS (`config/corsConfig.js`):** Whitelist origin berbasis environment variable `CORS_ORIGINS` (dan origin dev lokal saat non-production), mendukung `credentials: true`, preflight caching (`maxAge: 86400`), dan menolak origin tidak terdaftar dengan status `403`.

---

## 5. Verifikasi Stabilitas Koneksi Database Pool Cloud (Pertemuan 13)

- **Konfigurasi Pool Produksi (`config/dbPool.js`):** Mengelola `pg.Pool` untuk PostgreSQL / Supabase Connection Pooler (`DATABASE_URL`) dengan SSL cloud otomatis, `keepAlive`, batas koneksi (`DB_POOL_MAX`, `DB_IDLE_TIMEOUT_MS`, `DB_CONNECTION_TIMEOUT_MS`), handler idle-client error, mekanisme `queryWithRetry` untuk error jaringan sementara, serta graceful shutdown (`SIGINT`/`SIGTERM`).
- **Endpoint Health & Pool Readiness:**
  - `GET /api/health` — Liveness probe server (tambahkan `?check=db` untuk pengecekan database langsung).
  - `GET /api/health/db` — Readiness probe yang memverifikasi koneksi `pg.Pool` dan Supabase Cloud REST serta mengembalikan metrik pool (`totalCount`, `idleCount`, `waitingCount`, `latencyMs`).
  - `GET /api/health/db/stability` *(Admin)* — Menjalankan uji beban konkuren (`concurrency`, `rounds`) pada database pool dan mengembalikan statistik latensi (`minMs`, `avgMs`, `p95Ms`, `maxMs`).
- **Skrip Verifikasi CLI:**
  ```bash
  # Verifikasi pool database lokal/cloud dari .env
  npm run verify:db-pool

  # Verifikasi langsung terhadap server produksi cloud
  node scripts/verifyDbPoolStability.js --url https://domain-cloud-anda.com --concurrency 15 --rounds 3
  ```

---

## 6. Hardening Keamanan Produksi & Optimasi Kueri

- **HTTP Security Headers (`helmet` di `app.js`):** Menonaktifkan header `X-Powered-By`, menerapkan `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy: no-referrer`, serta `HSTS` pada lingkungan `production`.
- **Kebijakan CORS Ketat (`config/corsConfig.js`):** Menolak wildcard (`*`) dan tidak melakukan fallback ke origin `localhost` saat `NODE_ENV=production`, sehingga hanya origin produksi resmi pada `CORS_ORIGINS` / `FRONTEND_URL` yang diizinkan.
- **Audit Dependensi & Validasi Input:** Menjalankan `npm audit fix` (0 kerentanan Critical/High), memperkuat `sanitizeString` terhadap fragmen tag/event handler, memvalidasi parameter ID numerik, format email, dan panjang password pada endpoint auth, serta menyanitasi filter query pada `productService` dan `orderService`.
- **Optimasi Kueri PostgreSQL Cloud:** Menambahkan agregasi SQL langsung (`COUNT`/`SUM`/`GROUP BY` berparameter) di `dashboardService.js` saat `pg.Pool` aktif serta indeks tabel (`erd_database/optimize_cloud_indexes.sql`) pada kolom `orders(created_at, status)` dan `products(is_active, price, created_at)`.
