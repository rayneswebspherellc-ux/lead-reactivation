# Going live: steps for the founder

You type every secret yourself, straight into Cloudflare. Nobody else (including the AI) ever needs to see them. Each step says where to click or what to type in a terminal inside the `lead-reactivation` folder.

## 1. Create the database (once). **Done 21 Oct 2026; `scans` table (migration 0003) added 2 Dec 2026** (D1 `lead-reactivation`, id `ceb7b349-939d-4daa-81bc-19262990a660`, both migrations applied)
```
npx wrangler login
npx wrangler d1 create lead-reactivation
```
Copy the `database_id` it prints into `wrangler.jsonc` (replacing the zeros), then create the tables:
```
npm run db:migrate:remote
```

## 2. Add the secrets (Cloudflare dashboard → Workers & Pages → `lead-reactivation` → Settings → Variables and Secrets → Add → type **Secret**)
You paste each value there yourself. Never in a chat. After adding them, redeploy (Deployments → latest → Retry, or push to `main`).

| Secret | Where to get it | Needed for |
|---|---|---|
| `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` | Step 3 below. Free. | "Continue with Google" |
| `RESEND_API_KEY` | resend.com → API Keys (rayneswebsphere.com is already verified). | Emailed sign-in codes |
| `ANTHROPIC_API_KEY` | platform.claude.com → API keys. Make a key just for this app. Billing → set a **monthly spend limit**. | AI reading every chat (Claude) |
| `DATA_ENCRYPTION_SECRET` | Run `openssl rand -base64 48` and paste the result. Keep a private copy; never change it. | Saved leads (later) |

**Invite list (type Text): `ALLOWED_EMAILS`** = the emails allowed in, separated by commas (yours plus the 5 partners). Only these can sign in; removing an email ends that person's access at once. If it is not set, anyone can sign in.

Optional plain variables (type **Text**):
- `SCAN_MODEL`: the AI that reads **every** quiet chat. Not set = **Claude Haiku 5.5** (`claude-haiku-5-5`) through Anthropic's Batch API at half price: about **$0.15 to $0.20 per 1,000 quiet chats**. `claude-sonnet-5-5` reads more carefully for about **$3 per 1,000**; `claude-opus-5-5` about **$6 to $7 per 1,000**.
- `ANTHROPIC_MODEL`: the "Read in more depth" button on one lead. Not set = **Claude Opus 5.5**, about 4 US cents per lead.
`OPENAI_API_KEY` is only used for the in-depth read if no Anthropic key is set.

### What it costs (5 agents)
An agent with 5 to 10 years of chats might have 1,000 to 5,000 quiet conversations. For 5 agents with about 3,000 each (15,000 chats):
- Haiku reads everything: about **$2.50 to $3** in all.
- Sonnet reads everything: about **$45**. Opus reads everything: about **$100**.
- Each "Read in more depth" (Opus): about $0.04.
The Batch API usually finishes within the hour (always within 24 hours). Token use per batch is recorded in the `scans` table, so actual costs can be checked.

## 3. Google sign-in (free, about 10 minutes)
1. console.cloud.google.com → top bar → New project → name it "RWS Lead Revive".
2. Menu → **Google Auth Platform** → Get started.
   - Branding: app name "RWS Lead Revive", your support email, home page `https://rwsleadrevive.com`, privacy policy `https://rwsleadrevive.com/privacy`, authorised domain `rwsleadrevive.com`.
   - Audience: **External**.
   - Data access: add the scopes `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` (all three are "non-sensitive", so Google does not need to review the app).
3. **Clients → Create client → Web application** (name "Website").
   - Authorised JavaScript origins: `https://rwsleadrevive.com`
   - Authorised redirect URIs: `https://rwsleadrevive.com/api/auth/google/callback` (exactly this; no `www`, no slash at the end)
   - Create, then copy the **Client ID** and **Client secret** into the two secrets in step 2.
4. Audience → **Publish app** (from "Testing" to "In production"). In Testing only listed test users can sign in. With only the three basic scopes, publishing is immediate.
5. Redeploy, open `https://rwsleadrevive.com`, press "Continue with Google".

The app has one public address: `https://rwsleadrevive.com` (`APP_URL` in `wrangler.jsonc`). `www.rwsleadrevive.com` and the old workers.dev address forward there automatically, so Google sign-in works whichever one a visitor types.

## 4. Deploy
Pushing to `main` redeploys if Cloudflare is connected to the GitHub repo (Settings → Build). Otherwise, from the folder: `npm run deploy`.

## 5. Abuse protection
Built into the app (nothing to set): invite-only sign-in (`ALLOWED_EMAILS`); up to 60,000 conversations a day per agent for the full reading; in-depth reads up to 300 an hour and 2,000 a day per agent, and 600 a day for the whole app; sign-in codes are limited to 5 per email per hour and 300 per hour for the whole app; each code allows 5 tries, counted safely even when guesses arrive at once.

Optional Cloudflare rule (Security → WAF → Rate limiting), gentle enough for a whole office on one connection:
- URI path equals `/api/read-lead`: **30 requests per 10 seconds per IP**, block for 10 seconds.
Do not add long blocks; a brokerage onboarding together shares one IP.

## 6. Before inviting agents
- Test sign-in with Google and with an email code on a real phone.
- Press "Delete everything" on a test account and check that it can no longer sign in to the old data.
- Run an independent security test (see `docs/security.md`).
