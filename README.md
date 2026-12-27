<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/header-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/header-light.svg" />
  <img alt="AskJimmy — Multi-Model AI Workspace" src="./assets/header-light.svg" width="100%" />
</picture>

A fast, bring-your-own-key AI chat workspace live at **[askjimmy.me](https://askjimmy.me)** — built for developers and students who want clean code rendering, math support, PDF exports, and optional self-hosted open-weight GPU models without paying for another wrapper.

![AskJimmy Workspace](./assets/askjimmy-hero.png)

<!-- MP4_SLOT -->
![AskJimmy Demo](./assets/askjimmy-demo.gif)

<table>
  <tr>
    <td width="50%"><img src="./assets/askjimmy-structured-output.png" width="100%" alt="Structured SQL and code output" /></td>
    <td width="50%"><img src="./assets/askjimmy-actions-export.png" width="100%" alt="Actions and PDF export" /></td>
  </tr>
</table>

## Why I Built This

- **One clean workspace instead of five browser tabs** — Switch between cloud providers or a self-hosted Kaggle Dual-T4 GPU server without changing your workflow.
- **Readable technical output** — First-class syntax highlighting (`highlight.js`), LaTeX math (`katex`), GitHub-flavored tables (`remark-gfm`), and client-side PDF reading/export (`pdfjs-dist` + `jspdf`).
- **Your keys stay yours** — Local-first browser settings with secrets kept strictly in git-ignored `.env.local` and `.dev.vars` files.

## How It Works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/arch-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/arch-light.svg" />
  <img alt="AskJimmy Architecture Flow" src="./assets/arch-light.svg" width="100%" />
</picture>

```text
jimmy-website-chatbot/
├── web/                          # React 19 + TypeScript + Vite 6 + Tailwind 4 UI
├── workers/jimmy-api-proxy/      # Cloudflare Worker (Wrangler 4) API proxy
├── kaggle/jimmy-uncensored-gpu/  # Dual-T4 GPU backend scripts
└── .github/workflows/deploy.yml  # CI deploy pipeline
```

## Quickstart

### Web App (`web/`)

```powershell
cd web
npm install
npm run dev      # Local dev server
npm run test     # Vitest unit checks
npm run build    # Type-check & production build
```

### Cloudflare Worker (`workers/jimmy-api-proxy/`)

```powershell
cd workers/jimmy-api-proxy
npm install
npm run typecheck
npx wrangler deploy --dry-run
```

## Tradeoffs & Current Limits

- **BYOK required:** You bring your own provider keys or Kaggle GPU session—there is no hosted paid billing layer.
- **Kaggle T4 sessions are ephemeral:** The self-hosted GPU backend runs on free Kaggle Dual-T4 notebooks, so sessions need a quick restart after idle timeout.

---

<p align="center">
  <sub>Built by <a href="https://github.com/anishpandey595">Anish Kumar Pandey</a> ·
  <a href="https://github.com/anishpandey595/jimmy-website-chatbot">AskJimmy</a> ·
  <a href="https://github.com/anishpandey595/mia-desktop">Mia Desktop</a> ·
  <a href="https://github.com/anishpandey595/hybrid-abstention-rag">Hybrid Abstention RAG</a> ·
  <a href="https://github.com/anishpandey595/expenseflow-slm-finetune">ExpenseFlow SLM</a> ·
  <a href="https://github.com/anishpandey595/career-autopilot-jobscraper">Career Autopilot</a> ·
  <a href="https://github.com/anishpandey595/quick-shot">QuickShot</a></sub>
</p>
