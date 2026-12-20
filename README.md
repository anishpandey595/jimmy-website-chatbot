# AskJimmy

AI chatbot web app live at https://askjimmy.me.

## Structure

```text
jimmy-ai/
├── web/                          # React 19 + Vite 6 + Tailwind 4 frontend
├── workers/jimmy-api-proxy/      # Cloudflare Worker (Wrangler 4) API proxy
├── kaggle/jimmy-uncensored-gpu/  # Dual-T4 GPU server scripts
└── .github/workflows/deploy.yml  # CI deploy
```

## Web app (`web/`)

```powershell
cd web
npm install
npm run dev      # Local dev server
npm run build    # Production build
npm run preview  # Preview production build
```

## Worker (`workers/jimmy-api-proxy/`)

```powershell
cd workers/jimmy-api-proxy
npm install
npm run typecheck
npx wrangler deploy --dry-run
```

Secrets live in `web/.env.local` and `workers/jimmy-api-proxy/.dev.vars` (git-ignored).
