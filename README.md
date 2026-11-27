# Solar File Tracker — Full-stack (Node.js + Express + SQLite)

Ek hi project me frontend aur backend dono. Alag se Supabase / database setup ki zaroorat nahi.

```
solar-fullstack/
  public/index.html    ← frontend (poori app)
  src/server.js        ← backend: login, files, updates, team, import, backup (REST API)
  src/stages.js        ← stages / delay reasons — yahin se badlo
  src/db.js            ← SQLite database (data/solar.db me save hota hai)
  test/api.test.js     ← automatic tests (npm test)
```

## 1. Apne computer par chalao

1. Node.js (version 18 ya naya) install karo: https://nodejs.org
2. Is folder me terminal kholo:
   ```
   npm install
   npm start
   ```
3. Browser me kholo: http://localhost:3000
4. **Pehli baar** "Setup" screen aayegi — apna naam, email, password daalo. Yeh account **admin** banega.
5. Upar **Team** tab se baaki 4-5 logon ke email + password banao.

Same Wi-Fi par kisi phone se kholna ho to computer ka IP chahiye, e.g. `http://192.168.1.10:3000`.

## 2. Team ke liye online (phone par kahin se) — hosting

Yeh app SQLite file me data rakhti hai, isliye hosting par **permanent disk (volume)** chahiye. Kai free hosts har restart par disk saaf kar dete hain — wahan data ud jayega, isliye unpar mat chalana.

Theek options:
- **Chhota VPS** (DigitalOcean / Hetzner / Contabo, ya India ka koi VPS) — sabse seedha.
- **Railway** ya **Fly.io** — dono me volume lagakar `DATA_DIR` us volume ke path par set karo.
- **Office ka ek computer jo hamesha on rahe** + Cloudflare Tunnel (free) se bahar se link.

VPS par (Ubuntu) kaam ke steps:
```
sudo apt install -y nodejs npm        # ya nodejs.org se Node 18+
cd solar-fullstack && npm install --omit=dev
sudo npm i -g pm2
PORT=3000 pm2 start src/server.js --name solar
pm2 save && pm2 startup               # restart par apne aap chalu
```
**HTTPS zaroor lagao** (passwords network par jate hain). Sabse aasaan Caddy hai — domain ko VPS ki IP par point karo aur Caddyfile me:
```
tracker.yourdomain.com {
    reverse_proxy localhost:3000
}
```
Caddy khud HTTPS certificate le leta hai.

## Settings (environment variables, sab optional)

| Variable | Matlab | Default |
|---|---|---|
| `PORT` | Server ka port | 3000 |
| `DATA_DIR` | Database kahan save ho | `./data` |
| `JWT_SECRET` | Login token ki chaabi | pehli baar apne aap ban kar `data/jwt.secret` me save hoti hai |
| `TZ_NAME` | Date ka timezone | Asia/Kolkata |

## Roles

- **Admin:** sab kuch + Team (member add / disable / password reset) + file delete + backup download.
- **Member:** files banana, update daalna, edit, CSV import, export.
- Kisi ko hatana ho to Team → Edit me **Active** band karo (turant logout ho jata hai, uski history safe rehti hai).
- Update log me kisne kab kya kiya — server login se pata karta hai, koi aur ke naam se nahi daal sakta.

## Backup (zaroori)

- **Team → Backup download** se poora database file (`.db`) mil jata hai. Hafte me ek baar le lo.
- Ya `data/solar.db` file ko hi copy karke rakh lo (server band karke, ya `npm start` ke chalte `solar.db`, `solar.db-wal`, `solar.db-shm` teeno saath copy karo).
- Restore: server band karo, `data/` me backup wali file `solar.db` naam se rakh do, server chalu karo.

## CSV import (purani Excel se files lana)

Overall page → **CSV import**. Excel me Save As → CSV. Pehli row me headers:
`name, phone, address, kw, type, bank, bank_contact, notes` — `type` me `loan` ya `cash`.
Import ki hui files sab stages me **Pending** se shuru hoti hain (stage-wise purana status import nahi hota — uske liye apni Excel ke columns bhejo to alag se bana denge).

## Stages badalna

`src/stages.js` kholo — naam, kram, naye stage add / hata sakte ho, delay reasons bhi. Server dobara chalao. Purani files ke stages purane hi rahenge, naye stages sirf nayi files me aayenge.

## Dhyan rakho

- Aadhaar / PAN / bank account ke number notes me mat likho. App sirf kaam ka status track karne ke liye hai.
- Login par galat password 10 baar ke baad 10 minute ke liye rok diya jata hai.
- Tests chalane ke liye: `npm test`.
