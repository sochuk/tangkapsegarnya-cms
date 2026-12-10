# CMS Mini Game

Panel admin untuk mengatur game [Tangkap Segarnya!](../tangkapsegarnya) tanpa mengubah kode: gambar item, latar, keranjang, suara, teks, poin, peluang muncul, dan aturan ronde. Bisa memuat banyak **tema**, dan setiap tema bisa dibagikan lewat **link billboard** ke beberapa perusahaan.

Database: **PostgreSQL** kalau variabel `DATABASE_URL` diisi (di VPS: container `minigame-db`), selain itu SQLite lokal `data/cms.db` (untuk coba-coba di laptop tanpa Postgres). Isinya tema (dengan riwayat 50 versi terakhir per tema), link billboard, semua file yang diunggah, dan **riwayat leaderboard** (setiap skor per link, game, dan hari WIB).

Saat pertama kali jalan di PostgreSQL yang masih kosong, isi `data/cms.db` lama otomatis disalin ke PostgreSQL (id sama, jadi link dan alamat `/uploads/` tetap). File SQLite-nya dibiarkan sebagai cadangan.

Tab **Leaderboard**: pilih link billboard, game, dan tanggal (atau rentang tanggal) untuk melihat peringkat dan semua skor, lalu **Unduh CSV**. Server game mengirim skor ke `POST /api/scores` dengan header `X-Score-Key` (sama dengan `SCORE_KEY` di CMS).

Hanya Anda (pemegang password admin) yang masuk ke CMS. Perusahaan billboard tidak perlu akun; mereka cukup menerima link.

## Menjalankan

Butuh Node.js 22.5 atau lebih baru.

```
npm start
```

Buka `http://localhost:4000`. Saat pertama kali jalan tanpa `CMS_PASSWORD`, password admin dibuat acak dan ditulis ke `data/admin-password.txt`.

Database dari versi sebelumnya (satu config) otomatis dipindahkan menjadi tema pertama.

Jalankan juga game-nya (folder `tangkapsegarnya`, `npm start`). Game mengambil config dari CMS di `http://localhost:4000` secara default.

## Deploy

Sekarang berjalan di https://cms.139-190-100-174.sslip.io/ (container `minigame-cms`, database `minigame-db`) di server 139.190.100.174. Jenkins (job `minigame-cms`) mendeploy otomatis setiap ada push ke `main` memakai `Jenkinsfile` di repo ini. Password admin: `docker exec minigame-cms cat /app/data/admin-password.txt` di server. Penjelasan lengkap ada di README repo game ([tangkapsegarnya-fe](https://github.com/sochuk/tangkapsegarnya-fe)).

## Variabel lingkungan

| Variabel | Default | Fungsi |
| --- | --- | --- |
| `PORT` | `4000` | Port CMS |
| `CMS_PASSWORD` | (acak, lihat `data/admin-password.txt`) | Password admin |
| `BASE_PATH` | (kosong) | Sub-path kalau CMS dilayani di belakang reverse proxy, misalnya `/minigame-cms` |
| `GAME_URL` | `http://localhost:3000` | Alamat publik game. Dipakai untuk membuat link billboard, tombol "Buka game", dan pratinjau gambar bawaan. **Wajib diisi dengan domain asli saat deploy.** |

Di sisi game, set `CMS_URL` ke alamat CMS (default `http://localhost:4000`). Kosongkan (`CMS_URL=`) untuk mematikan CMS.

## Beberapa game

CMS ini mengelola beberapa game: **Tangkap Segarnya!** dan **Tebas Segar!**. Setiap tema milik satu game (dipilih saat **Tema baru**; **Duplikat** tetap di game yang sama). Pemilih tema dikelompokkan per game, dan tab isian mengikuti game-nya:

- **Tangkap Segarnya!**: Item jatuh, Tampilan & teks, Suara, Aturan.
- **Tebas Segar!**: Teks & mode (judul, tagline, petunjuk, mode 2 Pemain / Lawan CPU / Online) dan Aturan (durasi, poin buah/botol/Botol Rasa/landak, peluang muncul, kecepatan tebas minimal, lama layar hasil). Benda di game ini digambar 3D dari kode, jadi tidak ada gambar yang diunggah.

Link billboard, riwayat, dan file berlaku sama untuk semua game. Config bawaan tiap game: `defaults.json` (Tangkap) dan `defaults-tebas.json` (Tebas; samakan dengan `public/tebas/js/net.js` di repo game). Game yang dibuka tanpa link memakai tema pertama game itu, atau config bawaan kalau belum ada temanya.

## Template AQUA Fruity Fresho

**Tema baru → Isi awal: AQUA Fruity Fresho** mengisi tema sesuai proposal: judul (Catch-A-Fruit / Fresho Slash), gaya Tunnel Neon, item leci, persik, jeruk nipis, botol Lime Mint dan Lychee Peach, serta teks hadiah. Semua tetap bisa diubah.

Gambar Fresho (latar landscape & portrait, leci, persik, jeruk nipis, dua botol, landak laut) dan suara Fresho (tebas, pecah botol, kena landak, combo, skill, tangkap, bonus, bom, musik latar; dibuat dengan `node seed/make-sounds.js`) ada di tab **File** dengan nama "Fresho · …". File ini otomatis ditambahkan saat CMS menyala (sumber: `seed/fresho/`, diekspor dari `sprites.js` di repo game), dan template Fresho langsung memakainya. Bisa diganti dengan unggahan lain kapan saja.

Pengaturan per tema yang berkaitan:
- **Gaya tampilan** (Langit / Tunnel Neon untuk Catch-A-Fruit; Taman jus / Tunnel Neon untuk Fresho Slash).
- **Teks hadiah** (kartu/pita 🎁) dan **Logo brand**.
- **Leaderboard hari ini** (tab Aturan).
- Fresho Slash punya tab **Gambar & suara**: latar, logo, gambar per benda (kosong = model 3D), dan suara (kosong = bunyi bawaan).

## Menu game: satu link, beberapa game

Di tab **Link billboard**, setiap link punya pilihan **+ (game lain)**: pilih tema game lain untuk ikut di link itu. Link dengan lebih dari satu game membuka **menu pilih game** di billboard: pengunjung scan QR, memilih game di HP, lalu memilih main berdua atau sendiri. Menonaktifkan link menghentikan semua game di link itu.

## Tema dan link billboard

```
Tema (aset, teks, suara, aturan)  ──<  Link billboard (per perusahaan)  ──<  Layar billboard (ruang + QR sendiri)
```

- **Tema**: pilih di bagian atas CMS. **Tema baru** dimulai dari config bawaan, **Duplikat** menyalin tema yang sedang dibuka (tanpa link-nya). Halaman game tanpa link (`/`) memakai tema pertama.
- **Link billboard** (tab di setiap tema): isi nama perusahaan, dan masa berlaku kalau perlu, lalu **Buat link**. Link langsung tersalin. Kirim ke perusahaan billboard, dan mereka membukanya di semua layar mereka.
- **Nonaktifkan** atau **hapus** link hanya menghentikan billboard yang memakai link itu. Masa berlaku dihitung sampai akhir tanggal yang dipilih (jam server).
- Mengubah tema langsung berlaku untuk semua link dan billboard tema itu.
- Token link acak (12 karakter), jadi tidak bisa ditebak. Kalau sebuah link bocor, nonaktifkan lalu buat link baru.

## Cara kerja

- **Simpan & terapkan** menyimpan versi config baru. Layar besar mengecek config setiap 15 detik dan setiap kali kembali ke lobi, jadi perubahan muncul tanpa reload dan tidak pernah di tengah ronde. HP pemain memakai config terbaru saat halaman dibuka.
- Server game meneruskan config dan file dari CMS, lalu menyimpan salinannya di `tangkapsegarnya/.cms-cache/`. Kalau CMS mati saat acara, game tetap jalan dengan config dan gambar terakhir.
- HP pemain dan billboard hanya perlu menjangkau server game, bukan CMS. Saat deploy, CMS cukup bisa dijangkau oleh server game (misalnya di server yang sama), sedangkan halaman adminnya boleh dibuka hanya untuk Anda.
- **Riwayat** menyimpan 50 versi terakhir per tema. "Kembalikan" membuat versi baru dari versi lama.
- **File**: unggahan dipakai bersama oleh semua tema dan disimpan di database dengan nama berdasarkan isi file. File yang masih dipakai tema mana pun tidak bisa dihapus.

## Item

Setiap item punya:

- **Jenis**: *Biasa*, *Bonus* (menyala dan jatuh lebih cepat), atau *Bom* (pemain pusing sebentar, peluangnya naik sampai 1,4× menjelang akhir ronde).
- **Grup hasil**: item dengan grup yang sama digabung jadi satu baris di layar hasil (misalnya semua buah jadi "Buah").
- **Poin**, **Peluang muncul** (bobot relatif, 0 = nonaktif), **Ukuran**, dan **Warna percikan**.
- **Gambar**: unggahan (PNG/WEBP transparan, persegi), atau gambar bawaan game sebagai cadangan.

## Backup

PostgreSQL (VPS):

```sh
docker exec minigame-db pg_dump -U minigame -Fc minigame > ~/minigame/backups/minigame-$(date +%Y%m%d-%H%M).dump
```

Pulihkan dengan `pg_restore -U minigame -d minigame --clean` di container yang sama. Folder `data/` (password admin, `cms.db` lama) tetap perlu ikut dibackup.

SQLite (lokal): salin folder `data/` (`cms.db` beserta file `-wal`/`-shm` kalau ada), sebaiknya saat CMS sedang mati.
