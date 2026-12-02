# Lead Reactivation (working name)

A private RaynesWebSphere project: an app that helps real estate agents find **dead leads** (people who were interested and went quiet), explains **why** each one is worth contacting again, and drafts the message. The agent stays in control and sends it themselves.

Inputs:
- **CRM connection** (first: CINC, Commissions Inc)
- **Chat exports** dropped into the app: Instagram, Facebook Messenger, WhatsApp, LinkedIn, CSV

Status: chat readers, dead-lead rules, the app screens and the AI read are built and tested. Not deployed yet. See `docs/plan.md`.

```
npm install
npm run dev         # http://localhost:3000
npm run typecheck
npm run lint
npm test            # readers, rules and AI safety rules, on made-up chats
npm run test:scale  # 1,000,000 messages / 5,000 conversations
```

Local development: `npm run db:migrate:local` once, then `npm run dev`. Secrets for local testing go in `.dev.vars` (git-ignored). For production, follow `docs/go-live.md`: you type the secrets into Cloudflare yourself. Without keys the app still runs and says honestly which part is not switched on.

### Wording written by the AI (needs founder OK)
All on-screen text was written by the AI: page titles ("Find The Leads Worth Contacting Again", "How To Export Your Chats", "Which One Is You?", "Your Dead Leads", "Reading your conversations"), buttons ("Choose files", "Find dead leads", "Read top 20 with AI", "Read this lead", "Copy", "Open in WhatsApp", "New import", "Continue", "Show more"), the outcome labels (Contacted, Replied, Viewing booked, Closed, Not interested), the stat labels, the "not read" reasons (for example "They never sent anything, so there is nothing to read"), the privacy lines ("Your chats are read on this device…"), the export guide steps, the dashboard headline and tier names ("Contact today", "This week", "When you have time" and their one-line explanations), the three "how to use" steps, the AI-reading lines (the "Let AI read all … conversations" button and its explanation, the progress and error lines, "Not leads, says the AI", "Not read", the category names such as "Friends, family or small talk", "Read in more depth", the invite-only message), the "Money left on the table" line and its explanation ("… told you a budget in their own words. That is what they said they would spend, added up."), "Chance they reply and act", the delete dialog ("Delete Everything?", "Keep my data", "Yes, delete everything"), the sign-in screen ("Sign In", "Continue with Google", "Email me a code", the error messages), and the whole privacy policy at `/privacy`. The product name "Lead Reactivation" is a placeholder.

Never put real chat exports in this repo.

| File | What it is |
|---|---|
| `docs/plan.md` | The approved plan: how the app works, stack, phases |
| `docs/research.md` | What each platform and CINC allow, with sources |
| `docs/export-guides.md` | How an agent exports chats from each platform |
| `docs/cinc-api-request.md` | Draft email to CINC to request API access |
| `docs/export-formats.md` | What every platform's export looks like, sizes and quirks |
| `docs/go-live.md` | Founder's steps: database, secrets, Google sign-in, deploy, rate limits |
| `docs/security.md` | Security and privacy: what is protected, what must happen before launch |
| `docs/case-study-video.md` | What we learned from the YouTube case study |
