import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy | Lead Reactivation",
  description: "How Lead Reactivation by RaynesWebSphere handles your chats and your data.",
};

const UPDATED = "2 December 2026";

const SECTIONS: { title: string; body: (string | string[])[] }[] = [
  {
    title: "The Short Version",
    body: [
      [
        "Your chat files are opened on your own device. The files are never uploaded, and we never save your conversations.",
        "When you press the button to let AI read your conversations, the quiet ones are sent through our server to our AI provider, Anthropic (Claude), to be read. We have them deleted there as soon as your results are in.",
        "We never sell, share or rent your leads, and we never contact them.",
        "You can delete everything, including your account, with one button at any time.",
      ],
    ],
  },
  {
    title: "Who We Are",
    body: [
      "Lead Reactivation is a tool made by RaynesWebSphere. It helps real estate professionals find past leads worth contacting again, using the chat history they choose to add.",
    ],
  },
  {
    title: "Your Chat Files",
    body: [
      "When you add exports from Instagram, Facebook, WhatsApp, LinkedIn, TikTok or Telegram, they are opened inside your browser on your device. The files themselves are never uploaded. Conversations leave your device only when you ask the AI to read them (see “The AI Read”), and we never store them. When you close the page, start a new import, sign out or press “Delete everything”, they are gone from the app.",
      "On your device we keep the small notes you make, such as “Contacted” or “Replied” next to a lead, and the AI's findings, so you do not have to pay for the same reading again on your next visit. These stay in your browser until you press “Delete everything”.",
    ],
  },
  {
    title: "The AI Read",
    body: [
      "Nothing is sent to AI until you press the button to ask for it. When you do, every conversation that has gone quiet and in which the other person wrote something (up to its latest 120 messages) is sent through our server to Anthropic, the maker of Claude, our AI provider. The AI tells you who is a real lead, how soon to contact them and why, with a summary, questions to think about and a starting message. Conversations that are still active, and large group chats, are not sent.",
      "The conversations are sent with Anthropic's batch service, which keeps them until the reading is done. As soon as your browser has the results, we delete the batch at Anthropic; if that ever fails, Anthropic removes it after 29 days. Our server does not store or log the conversations or the answers; it only records how many conversations were read and how much AI was used. Anthropic's terms for its business API say it does not use this data to train its models, and it may keep it for a limited time for safety and abuse checks.",
      "If you ask for an in-depth read of one person, that one conversation is sent the same way and is not stored by us. We will update this page if we change AI provider.",
    ],
  },
  {
    title: "Your Account",
    body: [
      "To use the app you sign in with Google or with a one-time code sent to your email. We store:",
      [
        "your email address (and, if you use Google, the account ID Google gives us, so you can sign in again)",
        "a sign-in session, stored only in a scrambled form, which ends after 30 days or when you sign out",
        "one-time email codes, stored only in a scrambled form, which expire after 10 minutes",
        "a count of how many AI reads you used, and for each AI reading batch: its reference, when it ran, how many conversations it held and how much AI it used (never the conversations themselves)",
      ],
      "We never store passwords, because there are none. If we later let you save your lead list across devices, it will be encrypted with a key that belongs to your account alone, and we will update this page first.",
    ],
  },
  {
    title: "Who Helps Us Run It",
    body: [
      [
        "Cloudflare hosts the app and its database.",
        "Anthropic (Claude) reads your conversations when you ask it to.",
        "Resend sends your sign-in code emails.",
        "Google handles “Continue with Google” sign-in if you choose it.",
      ],
      "Each gets only what it needs for that job. We do not use advertising or tracking tools in this app.",
    ],
  },
  {
    title: "Your Clients' Information",
    body: [
      "The conversations you add contain information about other people: your leads and clients. Please only add chats you are allowed to use for your work, and follow the rules that apply where you work, including on contacting people. The app never contacts anyone for you; you decide who to message and what to say.",
    ],
  },
  {
    title: "Deleting Your Data",
    body: [
      "Press “Delete everything” at the top of the app. It removes everything the app holds for you on your device and, when you are signed in, deletes any AI reading batches still at Anthropic, your account and all of its data from our database straight away. It cannot be undone. The export files on your own computer or phone are not touched.",
    ],
  },
  {
    title: "How We Protect It",
    body: [
      [
        "Every connection is encrypted (HTTPS).",
        "Strict browser security rules: only our own code runs on the page, and the page can only talk to our own server.",
        "Each agent's data is locked to their account, and saved data is encrypted with a key unique to that account. One agent can never see another's.",
        "Sign-in codes and sessions are stored only in scrambled form, and there are limits on attempts.",
        "The app is invite-only, and only signed-in agents can use the AI, with fair-use limits that stop misuse.",
      ],
      "No online service can promise it will never be attacked. We built this app so that as little as possible is kept, and what is kept is protected.",
    ],
  },
  {
    title: "Changes And Questions",
    body: [
      "If we change how we handle your data, we will update this page and the date below before the change takes effect. For any question about your data, contact RaynesWebSphere through rayneswebsphere.com.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="min-h-dvh w-full max-w-[1920px] mx-auto px-4 sm:px-10 lg:px-[50px] py-6 sm:py-10">
      <header className="flex items-center justify-between gap-4 mb-8">
        <Link href="/" className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
          <img src="/rws-logo.png" alt="RaynesWebSphere" width={130} height={114} className="h-14 w-auto object-contain" />
          <span className="text-label text-rws-gold hidden sm:inline">Lead Reactivation</span>
        </Link>
        <Link href="/" className="btn-outline">
          Back to the app
        </Link>
      </header>

      <section className="border border-rws-box-border rounded-3xl p-4 sm:p-5 lg:p-6">
        <div className="bg-rws-box-fill rounded-2xl px-6 py-5 sm:px-10 lg:px-14 mb-5">
          <h1 className="heading-section text-rws-text">Privacy Policy</h1>
          <p className="text-caption text-rws-text-secondary/60 mt-2">Last updated {UPDATED}</p>
        </div>
        <div className="px-2 sm:px-10 lg:px-14 pb-4 max-w-3xl flex flex-col gap-10">
          {SECTIONS.map((s, i) => (
            <div key={s.title} className="flex flex-col gap-4">
              {i > 0 && <div className="border-t border-rws-box-border mb-2" />}
              <h2 className="heading-h3 text-rws-text">{s.title}</h2>
              {s.body.map((b, j) =>
                Array.isArray(b) ? (
                  <ul key={j} className="flex flex-col gap-3">
                    {b.map((li) => (
                      <li key={li} className="flex gap-4 items-start">
                        <span aria-hidden="true" className="mt-2.5 w-1.5 h-1.5 rounded-full bg-rws-gold shrink-0" />
                        <span className="text-body-lg text-rws-text-secondary/80">{li}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p key={j} className="text-body-lg text-rws-text-secondary/80">
                    {b}
                  </p>
                ),
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
