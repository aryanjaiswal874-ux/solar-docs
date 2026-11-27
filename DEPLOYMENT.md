# Solar File Tracker - Free Deployment Guide

## Architecture
```
┌─────────────┐     HTTPS      ┌─────────────┐     TCP      ┌─────────────┐
│   Vercel    │ ◄─────────────► │   Render    │ ◄──────────► │    Neon     │
│  (Frontend) │   API Calls    │  (Backend)  │   PostgreSQL │  (Database) │
└─────────────┘                └─────────────┘              └─────────────┘
     Free                          Free                        Free
```

---

## Step 1: Neon Database (2 minutes)

1. Go to **[neon.tech](https://neon.tech)** → Sign up with GitHub
2. Click **"Create Project"**
   - Name: `solar-tracker`
   - Region: **Asia Pacific (Singapore)** or closest to you
   - PostgreSQL version: 16 (default)
3. Copy the **connection string** (looks like):
   ```
   postgresql://user:pass@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```
4. Save this — you'll need it for Render

---

## Step 2: Render Backend (5 minutes)

### Option A: Using render.yaml (Recommended)

1. Push your code to GitHub:
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git remote add origin https://github.com/YOUR_USERNAME/solar-fullstack.git
   git push -u origin main
   ```

2. Go to **[dashboard.render.com](https://dashboard.render.com)** → **"New +"** → **"Blueprint"**
3. Connect your GitHub repo
4. Render will detect `render.yaml` and show the service
5. **Before deploying**, add environment variables:
   - `DATABASE_URL` → Paste your Neon connection string
   - `CORS_ORIGIN` → `https://YOUR-FRONTEND.vercel.app` (update after Vercel deploy)
6. Click **"Apply"** → Deploy starts automatically

### Option B: Manual Service Creation

1. Render Dashboard → **"New +"** → **"Web Service"**
2. Connect GitHub repo
3. Settings:
   - **Name**: `solar-tracker-api`
   - **Runtime**: `Node`
   - **Build Command**: `npm install --omit=dev`
   - **Start Command**: `node src/server.js`
   - **Plan**: `Free`
   - **Region**: `Singapore` (or closest)
4. Add Environment Variables:
   ```
   NODE_ENV=production
   DATABASE_URL=your_neon_connection_string
   JWT_SECRET= (click "Generate" button)
   CSRF_SECRET= (click "Generate" button)
   CORS_ORIGIN=https://your-frontend.vercel.app
   TZ_NAME=Asia/Kolkata
   LOG_LEVEL=info
   ```
5. **Advanced** → Health Check Path: `/health/live`
6. Create Web Service

**Wait for deploy** (2-3 min). Your API will be at:
`https://solar-tracker-api.onrender.com`

---

## Step 3: Vercel Frontend (3 minutes)

1. Go to **[vercel.com](https://vercel.com)** → Sign up with GitHub
2. **"Add New..."** → **"Project"** → Import your GitHub repo
3. Settings:
   - **Framework Preset**: `Other` (or Vite)
   - **Root Directory**: `./` (repo root)
   - **Build Command**: `echo 'No build needed'`
   - **Output Directory**: `public`
4. **Environment Variables** (optional):
   - `VITE_API_URL` = `https://solar-tracker-api.onrender.com` (your Render URL)
5. Deploy!

**Your frontend will be at**: `https://solar-fullstack.vercel.app` (or similar)

---

## Step 4: Connect Frontend to Backend

### Update Render CORS

1. Go to Render Dashboard → Your service → **Environment**
2. Update `CORS_ORIGIN` to your actual Vercel URL:
   ```
   https://solar-fullstack.vercel.app
   ```
   (Add multiple comma-separated if needed)
3. Save → Auto-redeploy

### Update Frontend API Base URL

Edit `public/index.html` — find the API calls and update base URL, OR use the `VITE_API_URL` env var.

The current frontend uses relative paths `/api/...` which won't work cross-origin. You have two options:

#### Option A: Proxy via Vercel Rewrites (Easiest)

Add to `vercel.json`:
```json
{
  "rewrites": [
    {
      "source": "/api/(.*)",
      "destination": "https://solar-tracker-api.onrender.com/api/$1"
    }
  ]
}
```

#### Option B: Update Frontend to Use Absolute URL

In your frontend JS, set:
```javascript
const API_BASE = 'https://solar-tracker-api.onrender.com/api';
// Then use: fetch(`${API_BASE}/files`, ...)
```

---

## Step 5: First Login & Setup

1. Open your Vercel URL
2. **Setup screen appears** → Create admin account
3. Go to **Team** tab → Add 4-5 team members
4. Start tracking!

---

## Important Notes

### ⚠️ Render Free Tier Limitations
- **Spins down after 15 min inactivity** → First request takes 30-60s to wake up
- **No persistent disk** → File uploads (attachments) will be lost on redeploy
- **750 hours/month** → Enough for 24/7 if single service

### For Production (Attachments Persist)
Use **Railway ($5/mo)** or **Fly.io (~$5/mo)** instead of Render — they include persistent volumes.

### Neon Free Tier
- **0.5 GB storage** → Plenty for thousands of files
- **Auto-suspends** after 5 min inactivity (wakes in ~1s)
- **Branch endpoints** for preview deploys

### Custom Domain (Free)
- **Vercel**: Add domain in Project Settings → Domains
- **Render**: Add custom domain in Service Settings → Custom Domains

---

## Environment Variables Summary

### Render (Backend)
| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | ✅ | Neon connection string |
| `JWT_SECRET` | ✅ | Auto-generate in Render |
| `CSRF_SECRET` | ✅ | Auto-generate in Render |
| `CORS_ORIGIN` | ✅ | Your Vercel URL(s) |
| `NODE_ENV` | | `production` |
| `TZ_NAME` | | `Asia/Kolkata` |

### Vercel (Frontend)
| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | | Render API URL (if using absolute URLs) |

---

## Troubleshooting

### "CORS error" in browser console
- Check Render `CORS_ORIGIN` matches Vercel URL exactly (including `https://`)
- No trailing slashes

### "Database connection failed"
- Verify Neon connection string is correct
- Check Neon project is not suspended (auto-wakes on connection)

### "CSRF token missing"
- Ensure frontend sends `x-csrf-token` header on POST/PATCH/DELETE
- Token is in `x-csrf-token` response header from login

### Files not uploading (attachments)
- Render free tier has no persistent disk
- Use Railway/Fly.io for production file uploads

---

## Local Development

```bash
# 1. Copy env example
cp .env.example .env

# 2. Edit .env with your Neon DATABASE_URL

# 3. Install deps
npm install

# 4. Run dev (with file watching)
npm run dev

# 5. Open http://localhost:3000
```

---

## Useful Commands

```bash
# Run migrations manually
npm run migrate

# View Render logs
# Dashboard → Service → Logs

# View Neon query stats
# Neon Dashboard → Monitoring

# Test API health
curl https://solar-tracker-api.onrender.com/health/live

# Check CORS
curl -H "Origin: https://your-frontend.vercel.app" \
     -H "Access-Control-Request-Method: POST" \
     -X OPTIONS https://solar-tracker-api.onrender.com/api/files
```