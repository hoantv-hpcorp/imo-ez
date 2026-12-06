# IMO thật dễ application

## Windows setup

Use Node.js 24 and npm. If the NVM for Windows shim cannot find Node, run the following in PowerShell from the workspace root. Adjust the version directory to match the installed Node.js version if necessary.

```powershell
$env:Path = "C:\Users\hoant\AppData\Local\Author Software\nvm\installs\v24.22.2;$env:Path"
node -v
npm -v
```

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

Use the values for the relevant environment and keep filled-in `.env.local` files out of version control. Follow the environment guide to set up Supabase, run migrations and verify database and Storage access. [Environment setup](../docs/environments.md)

## Vercel

In the shared Vercel project, set **Root Directory** to `app` and **Node.js Version** to `24.x`. Vercel reads `app/vercel.json` and runs `npm ci` and `npm run build` from that directory. Deploy staging through Preview with Tokyo functions and production through Production with Singapore functions. Scope the runtime settings to the matching Supabase project and Vercel environment. [Staging setup](../docs/environments.md#set-up-and-verify-staging) · [Protected production](../docs/environments.md#set-up-protected-production) · [Vercel build settings](https://vercel.com/docs/builds/configure-a-build#root-directory)
