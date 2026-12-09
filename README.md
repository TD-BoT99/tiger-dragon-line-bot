# เสือมังกร LINE Bot — Cloudflare + Supabase + GitHub

ระบบบอทเดิมพันเสือมังกร ย้ายจาก Google Apps Script + Sheets  
**ต้นทางความจริง = Supabase (Postgres)** · Runtime = **Cloudflare Workers**

---

## สิ่งที่มีใน repo นี้

| ส่วน | รายละเอียด |
|------|------------|
| Webhook | ตรวจ signature LINE + รับข้อความ |
| สมาชิก | แทง / ช / ย |
| แอดมิน | O X A ใส่ผล Y Cc เติม/ลบ |
| Flex | Member card ดำ–ทอง, O/X, A, Y |
| SQL | schema พร้อมรันใน Supabase |

---

## ขั้นตอนติดตั้ง

### 1) Supabase

1. สร้างโปรเจกต์ที่ [supabase.com](https://supabase.com)
2. เปิด **SQL Editor** → วางไฟล์ `sql/001_schema.sql` → Run
3. เก็บค่า:
   - Project URL → `SUPABASE_URL`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY`

เพิ่มสมาชิกทดสอบ:

```sql
insert into members (member_id, line_user_id, display_name, credit)
values ('001', 'U_YOUR_LINE_USER_ID', 'ทดสอบ', 100000);
```

### 2) Cloudflare Workers

```bash
npm install
npx wrangler login
```

ตั้ง secrets:

```bash
npx wrangler secret put LINE_CHANNEL_SECRET
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put ADMIN_LINE_USER_IDS
# ตัวอย่างค่า: Uxxxx,Uyyyy

npx wrangler secret put ALLOWED_GROUP_IDS
# ว่างได้ถ้ายังไม่ล็อกกลุ่ม
```

Deploy:

```bash
npm run deploy
```

คัดลอก URL ที่ได้ เช่น `https://tiger-dragon-bot.xxx.workers.dev`

### 3) LINE Developers

1. Messaging API → Webhook URL = URL ของ Worker
2. เปิด Use webhook
3. ปิด Auto-reply / Greeting ถ้าต้องการ
4. ใส่บอทในกลุ่ม

### 4) GitHub (optional CI)

Repo นี้พร้อม push  
Deploy มือด้วย `npm run deploy` หรือต่อ GitHub Actions ภายหลัง

---

## คำสั่ง

**สมาชิก**

- `ส/100` `ม/200` `ค/50` `เสมอ/10` — แทง (หลายบรรทัดได้)
- `ช` — ข้อมูลสมาชิก
- `ย` — ยกเลิกเดิมพันรอบเปิด

**แอดมิน**

- `O` เปิดรอบ · `X` ปิดรับ · `A` รายการแทง
- `12,64` ใส่ผล · `Y` สรุปผล
- `Cc11` ย้อน settlement รอบ 11
- `เติม 001/1000` · `ลบ 001/500`

---

## กติกาหลัก (คงเดิม)

- เสือ/มังกร จ่าย 1 · คู่ 10 · เสมอ 30 (กำไรต่อหน่วยทุน)
- ห้ามถือเสือ+มังกรในรอบเดียวกัน
- แทงได้เฉพาะ `OPEN` · สรุปได้เมื่อ `EDITING` มีผลแล้ว
- ตัดเครดิตสำเร็จก่อน แล้วค่อยตอบ Flex

---

## โครงสร้างโฟลเดอร์

```
src/
  index.js          Worker entry
  router.js         สั่งงานคำสั่ง
  commands/parse.js
  services/         bets, rounds, members, settlement
  flex/             member + admin cards
  line/             signature + API client
  db/supabase.js
  lib/config.js
sql/001_schema.sql
wrangler.toml
```

---

## หมายเหตุ

- ผลไพ่ (`12,64`) ใช้ logic แปลงแบบย่อ — ถ้าต้องตรง 1:1 กับ `08_Result.gs` เดิม ปรับใน `src/services/rounds.js` → `resolveResultType`
- Credit ใช้ optimistic lock (`update … where credit = before`) — ชนกันแล้ว error ให้ลองใหม่
- Production แนะนำเพิ่ม Postgres RPC ครอบแทงทั้งก้อนเป็น transaction เดียว

---

## ลิขสิทธิ์ / การใช้งาน

โค้ดนี้สร้างสำหรับโปรเจกต์บอทเสือมังกรของคุณ  
กติกาธุรกิจคงตามระบบเดิมบน Google Apps Script
