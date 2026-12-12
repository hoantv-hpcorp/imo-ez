# IMO thật dễ application

## Windows setup

Use Node.js 24 and npm. If the NVM for Windows shim cannot find Node, run the following in PowerShell from the workspace root. Adjust the version directory to match the installed Node.js version if necessary.

From the workspace root, enter `app/` to install from the lockfile, run the checks and build the application.

```powershell
Set-Location app
npm ci
npm run check
npm run build
```

`npm run check` runs ESLint, checks TypeScript and Next.js route types, and validates the Prisma schema. The production build generates Prisma Client before building Next.js. Both commands run without database credentials.

Use a dedicated hosted Supabase project for development. Follow the environment guide to configure its database, Auth and private media bucket. From `app/`, run either server command and open `http://localhost:3000`. [Development setup](../docs/environments.md#set-up-local-development-on-windows)

| Command | Server |
| --- | --- |
| `npm run dev` | Development with live updates |
| `npm start` | Production after `npm run build` |

## Review the F3 interface locally

From `app/`, start the development server on loopback. The preview uses sample data and needs no Supabase configuration.

```powershell
npm run dev -- --hostname 127.0.0.1
```

Open [the learner picker](http://127.0.0.1:3000/family), select **Na**, and choose **Mở đề mẫu** to open the [Practice shell](http://127.0.0.1:3000/attempts/sample-qualifier). Choose **VI** or **EN** in the header to change the interface language. The **VI** question control only changes the visibility of the Vietnamese translation. The [Mock Exam shell](http://127.0.0.1:3000/attempts/sample-qualifier?mode=mock) shows the same sample paper with its mode-specific controls.

Use the attempt link with `?state=offline`, `?state=failed`, `?state=stale`, or `?state=missing-figure` to see the recovery states. Reloading clears sample profiles and answer edits. The built application uses hosted sign-in and learner profiles when Auth is configured. The sample attempt is available in local review mode.

For live sign-in from the local development server, set `IMO_UI_PREVIEW=0` and open `/login`. Follow the environment guide to configure the Google callback, email-code template and SMTP delivery. [Sign-in setup](../docs/environments.md#configure-sign-in)

Lexend and Baloo 2 are bundled locally under the SIL Open Font License. [Lexend license](public/font-licenses/lexend-ofl.txt) · [Baloo 2 license](public/font-licenses/baloo-2-ofl.txt)

## Environment variables

From `app/`, copy the template when you have environment values to configure.

```powershell
Copy-Item .env.example .env.local
```

| Variable | Intended use |
| --- | --- |
| `DATABASE_URL` | Server-only pooled connection for the restricted application role. |
| `DATABASE_SSL_CA` | Server-only Supabase CA certificate in PEM format. When set, omit SSL query options from `DATABASE_URL`. |
| `DIRECT_DATABASE_URL` | Direct or session-mode connection for Prisma migrations as `imo_migrator`. Use it in the migration shell or job. |
| `SHADOW_DATABASE_URL` | Optional loopback `imo_prisma_shadow` connection for `prisma migrate dev`. Leave it unset for hosted development. |
| `NEXT_PUBLIC_SUPABASE_URL` | Public Supabase project URL for Auth. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public Supabase publishable key for Auth. |
| `SUPABASE_STORAGE_SECRET_KEY` | Server-only Supabase secret key for authorized `/api/media/[id]` reads from private `exam-media` Storage. |
| `WORKER_DATABASE_URL` | Server-only pooled connection for `imo_worker`, used by the internal jobs. |
| `INTERNAL_JOB_SECRET` | Server-only bearer secret for `/api/internal/jobs/*`. |
| `DELETION_LEDGER_SUPABASE_URL` | Server-only URL of the separate Supabase project that keeps deletion records for restores. |
| `DELETION_LEDGER_SUPABASE_KEY` | Server-only secret key for that project. [Retention and restore](../docs/environments.md#schedule-the-retention-job-and-restore-a-backup) |
| `OPENAI_API_KEY` | Server-only OpenAI key for question explanations and AI solutions. |
| `OPENAI_MODEL` | OpenAI model with image input and structured output. |

Use the values for the relevant environment and keep filled-in `.env.local` files out of version control. Follow the environment guide to set up Supabase, run migrations and verify database and Storage access. [Environment setup](../docs/environments.md)

## Vercel

In the shared Vercel project, set **Root Directory** to `app` and **Node.js Version** to `24.x`. Vercel reads `app/vercel.json` and runs `npm ci` and `npm run build` from that directory. Deploy staging through Preview with Tokyo functions and production through Production with Singapore functions. Scope the runtime settings to the matching Supabase project and Vercel environment. [Staging setup](../docs/environments.md#set-up-and-verify-staging) · [Protected production](../docs/environments.md#set-up-protected-production) · [Vercel build settings](https://vercel.com/docs/builds/configure-a-build#root-directory)
