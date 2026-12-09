# Jimmy AI — Setup & Free Deployment Guide

## 1. Local Development

```powershell
cd web
npm install
npm run dev
```

Open `http://localhost:5173`.
- **Admin Panel**: Click **Admin** at the bottom of the sidebar (or visit `/#/admin`). Default PIN is `jimmy2026` (change it immediately inside the Admin Panel).

---

## 2. Google Cloud OAuth Client ID (For 1-Click Google Drive Sync)

Jimmy stores all chats and folders locally in **IndexedDB** and optionally backs them up to a `Jimmy_AI_Backups` folder in *each user's own* Google Drive using the privacy-first `drive.file` scope.

1. Go to [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (e.g., `Jimmy AI`).
3. Navigate to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.
4. Navigate to **APIs & Services → OAuth consent screen**:
   - Choose **External**, fill in App Name (`Jimmy AI`) and your support email.
   - Under **Scopes**, add `https://www.googleapis.com/auth/drive.file`.
   - Add your email under **Test users** (or publish the app for public users).
5. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins**:
     - `http://localhost:5173` (local dev)
     - `https://your-deployed-domain.vercel.app` (production)
   - Copy the generated **Client ID** (`*.apps.googleusercontent.com`).
6. Paste the Client ID into:
   - `.env` as `VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com` before building, **OR**
   - Directly inside the **Admin Panel** or **User Settings** in the live app.

---

## 3. Free Deployment Options

### Option A: Vercel (Recommended)
1. Push your repo to GitHub.
2. Import the repository in [Vercel](https://vercel.com/new).
3. Set **Root Directory** to `web`.
4. Build Command: `npm run build` | Output Directory: `dist`.
5. (Optional) Add environment variable `VITE_GOOGLE_CLIENT_ID`.
6. Deploy! Add a `vercel.json` rewrite if using `/admin` path directly, or use `/#/admin` which works out of the box.

### Option B: Netlify
1. Connect your GitHub repo in [Netlify](https://app.netlify.com/).
2. Base directory: `web` | Build command: `npm run build` | Publish directory: `web/dist`.
3. Deploy!

### Option C: GitHub Pages
1. In `web/vite.config.ts`, set `base: '/<your-repo-name>/'` if deploying to a project subpath.
2. Run `npm run build` and deploy `web/dist` via GitHub Actions or `gh-pages`.
