# AskJimmy

A bring-your-own-key (BYOK) multi-model AI web workspace built with React 19, Vite 6, Tailwind 4, a Cloudflare Worker API proxy, and optional Kaggle Dual-T4 GPU serving — live at [askjimmy.me](https://askjimmy.me).

![AskJimmy Workspace](./assets/askjimmy-hero.png)

## Walkthrough

![AskJimmy Demo](./assets/askjimmy-demo.gif)

<table>
  <tr>
    <td width="50%"><img src="./assets/askjimmy-structured-output.png" width="100%" alt="Structured code and table output" /></td>
    <td width="50%"><img src="./assets/askjimmy-actions-export.png" width="100%" alt="Actions and export controls" /></td>
  </tr>
</table>

## What It Actually Solves

- **Clean multi-provider chat UI** — Syntax-highlighted code (`highlight.js` / `rehype-highlight`), LaTeX math (`katex`), GitHub-flavored tables (`remark-gfm`), and sanitized markdown rendering.
- **Document & PDF export workflows** — Client-side PDF reading (`pdfjs-dist`) and export (`jspdf`) directly in the browser without leaking prompts to third-party renderers.
- **Separated proxy & GPU backend** — API proxy logic lives cleanly in a Wrangler 4 Cloudflare Worker while optional self-hosted inference scripts sit in `kaggle/jimmy-uncensored-gpu/`.

## Architecture

```text
jimmy-website-chatbot/
├── web/                          # React 19 + TypeScript + Vite 6 + Tailwind 4 UI
├── workers/jimmy-api-proxy/      # Cloudflare Worker (Wrangler 4) API proxy
├── kaggle/jimmy-uncensored-gpu/  # Dual-T4 GPU backend scripts
└── .github/workflows/deploy.yml  # CI deploy pipeline
```

## Quickstart

### Web app (`web/`)

```powershell
cd web
npm install
npm run dev      # Local dev server
npm run test     # Vitest unit tests
npm run build    # Type-check & production build
npm run preview  # Preview built app
```

### Cloudflare Worker (`workers/jimmy-api-proxy/`)

```powershell
cd workers/jimmy-api-proxy
npm install
npm run typecheck
npx wrangler deploy --dry-run
```

> Secrets belong in `web/.env.local` and `workers/jimmy-api-proxy/.dev.vars` (both git-ignored).

---

<p align="center">
  <sub>Part of <a href="https://github.com/anishpandey595">Anish Kumar Pandey's</a> workshop · Also see:
  <a href="https://github.com/anishpandey595/jimmy-website-chatbot">AskJimmy</a> ·
  <a href="https://github.com/anishpandey595/expenseflow-slm-finetune">ExpenseFlow SLM</a> ·
  <a href="https://github.com/anishpandey595/hybrid-abstention-rag">Hybrid Abstention RAG</a> ·
  <a href="https://github.com/anishpandey595/career-autopilot-jobscraper">Career Autopilot</a> ·
  <a href="https://github.com/anishpandey595/quick-shot">QuickShot</a></sub>
</p>
