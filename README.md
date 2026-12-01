# Travel Z Office Inventory — Deploy Package (Muse-independent)

Ei package ta diye Travel Z Inventory jekono device theke, jekono jayga theke, sudhu email + password diye login kore use kora jabe — Muse er upor dependent na.

## Ki ache ei folder-e

| File | Kaj |
|---|---|
| `server.js` | Node + Express + SQLite backend. Login/session, stock CRUD, transfer, receive/issue, requisition approve/reject, history, backup/restore, CSV. Role check server-e hoy. |
| `public/index.html` | Server version-er frontend. Login screen + 7 tab (Guide, Stock, Individual Inventory, Transfer, Receive/Issue, Requisitions, History, Backup, Admin Team). |
| `data/seed.json` | Original 377 ta item + 16 ta category. Server prothom bar cholle ei data diye DB toiri hobe. |
| `data/inventory.db` | SQLite database — server cholle auto toiri hobe. Eita backup-e rakhben. |
| `standalone.html` | **Per-device version** (immediate use). Jekono browser-e khula jabe, kintu data shudhu oi device-e thakbe. Shared data chai na — eta shudhu temporary. |
| `package.json` | Dependencies: express, bcryptjs. Node 22+ lagbe. |
| `Dockerfile` | VPS / Docker deploy-er jonno. |
| `.env.example` | `.env` bananor sample. |

## Admin (3 jon)

| Email | Name | Role |
|---|---|---|
| travelz.asif@gmail.com | Mr Asif | Owner — sob pare (delete, Restore, admin add/change, password reset) |
| travelz.zahid@gmail.com | Mr Zahid | Manager — requisition Approve/Reject |
| travelz.acc@gmail.com | Accounts | Staff — daily Receive/Issue/Transfer |

**Password:** Kono password age theke set kora NAI, ar ami kono password banai nai. Prottek admin prothom bar app khule nijer account beche **"Set password & login"** chap diye nijer password nije set korbe (minimum 6 character). Password server-e bcrypt hash kore rakha hoy — keu dekhte pare na, ami-o na. Password chat-e / kauke pathaben na.

Login chara kono entry/change hobe na. Prottek transaction History-te kon admin koreche, nam soho thakbe.

## Local-e chalano (test korar jonno)

```bash
cd travel-z-inventory-deploy
npm install
npm start
# Browser-e khulun: http://localhost:3000
```

## Option A — Render-e deploy (sobcheye shohoj, free tier-e hoy)

1. GitHub-e ekta repository banan, ei folder-er sob file upload korun.
   (`.env` upload korben NA, sudhu `.env.example`.)
2. [render.com](https://render.com) e giye **New → Web Service** → GitHub repo select korun.
3. Settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Environment variable:** `DB_PATH` = `/data/inventory.db` (Persistent Disk use korle)
4. **Persistent Disk** add korun (Render dashboard → service → Disks → Add Disk, Mount Path: `/data`, Size: 1 GB). Disk na dile server restart hole data harate pare.
5. Deploy sesh hole Render je URL dibe (jemon `https://travel-z-inventory-xxxx.onrender.com`) — oitai apnar permanent link. Oi link 3 jon admin ke pathiye din.
6. Prottek admin link khule nijer email beche Set password korbe.

## Option B — VPS-e deploy (Ubuntu, Docker)

```bash
# VPS-e (Ubuntu 22.04+):
sudo apt update && sudo apt install -y docker.io
# Folder ta VPS-e copy korun (scp / git clone), tarpor:
cd travel-z-inventory-deploy
docker build -t travel-z-inventory .
docker run -d --name travel-z -p 3000:3000 \
  -v /opt/travel-z-data:/app/data \
  --restart unless-stopped travel-z-inventory
# Browser-e: http://<VPS-IP>:3000
# Domain + HTTPS chai hole Nginx reverse proxy + Let's Encrypt (certbot) use korun.
```

Docker chara, direct Node diye:

```bash
sudo apt install -y nodejs npm
cd travel-z-inventory-deploy
npm install
cp .env.example .env
# .env-e DB_PATH thik korun, tarpor:
nohup node server.js &
```

## Option C — Shudhu file hishebe (temporary, shared NA)

`standalone.html` jekono browser-e khula jabe, kintu data shudhu oi device-e thakbe. Eta diye 3 jon eki data dekhte parbe NA. Shared data lagle Option A ba B kortei hobe.

## Backup niyom (khub dorkari)

- Soptahe ekbar: Login (Owner) → **Backup** tab → **Export backup (JSON)** download kore safe jaygay rakhen.
- Computer/server change korle: **Restore** diye JSON file upload korlei sob data fire asbe.
- `data/inventory.db` file-tao backup-e rakhen (server bondho thaka obosthay copy korun).

## Prothom din-er checklist (Guide tab-eo ache)

1. Login kore 3 jon password set korun.
2. Stock tab-e 6 ta **VERIFY** item gune ashol qty boshan.
3. Low stock 278 ta item Receive korun.
4. Ekta test transfer ar ekta test requisition Approve kore dekhun.
5. Backup export kore rakhen.
6. Ekhon theke purono HTML file-e entry diben NA — eitai main software.

## Security note

- Password minimum 6 character, karo sathe share korben na.
- Owner chara keu item Delete, Restore, ba admin change korte parbe na — eta server-e check hoy, sudhu button lukano na.
- Server-er URL-ta sudhu 3 jon admin-ke din. Public-e post korben na.
