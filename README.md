# DM Autopilot + LinkedIn Autopilot

One self-hosted platform, one login, one deploy:

- **Instagram** (`/`): DM automation, flows, inbox, content calendar and insights for **your own** Instagram professional
  account, using only the official Instagram API with Unified Login (Meta's current setup).
- **LinkedIn** (`/linkedin/`): schedule text, image, video and poll posts to LinkedIn profiles and company pages through
  LinkedIn's official Posts API, with a queue, analytics, team members and optional AI-written drafts.
  See [LinkedIn scheduler](#linkedin-scheduler).
- **WhatsApp** (`/whatsapp/`): auto-replies with quick-reply buttons, a shared inbox, template broadcasts with delivery
  stats, STOP/START opt-out, and n8n in both directions, through Meta's official WhatsApp Cloud API.
  See [WhatsApp automation](#whatsapp-automation).
- **Facebook Pages** (`/facebook/`) and **Reddit** (`/reddit/`): schedule posts next to everything else.
  See [Facebook and Reddit schedulers](#facebook-and-reddit-schedulers).

Sign in once with `ADMIN_PASSWORD` on the **home page** (`/`). **Overview** shows your automation
apps, workspace activity (what needs attention, upcoming posts) and your schedulers with live numbers. **Apps** lists every
app and **Calendar** holds the content calendar for all schedulers. **Reports** shows orders, order value, most ordered items, best customers, what people ask about and reply times for 7, 30 or 90 days (`src/report.ts`; amounts are the totals written on orders, not payments). You also get **Tools** (reminders, LeadFinder); clients get
**Billing** (their trial or plan, and what they can add). Team, Clients and Sign out are in the account menu. Pages are light unless you switch to dark:

| Mini app | Address | What's in it |
|---|---|---|
| Instagram DM Automation | `/dm/` | Overview, automations, flows, inbox, insights, activity, settings |
| Instagram Scheduler | `/scheduler/` | Instagram content calendar and insights |
| LinkedIn Scheduler | `/linkedin/` | Schedule, queue, analytics, accounts, auto content, settings |
| WhatsApp Automation | `/whatsapp/` | Overview, inbox, auto-replies, broadcasts, templates, activity, settings |
| Facebook Scheduler | `/facebook/` | New post with a live preview, posts, settings |
| Reddit Scheduler | `/reddit/` | New post with a live preview, posts, settings |

**Tools** has **Reminders**: connect your own Telegram bot there and reminders, failed posts, expiring LinkedIn
connections and sign-in alerts are sent to it. The same bot is used by the Lead Router.

Every mini app has **All apps** to go back home. Old links such as `/#inbox` still work and open the right mini app.

## Quick start (one command)

```bash
node scripts/setup.mjs         # makes your secrets and prints exactly what to paste into Nimbuz and Meta
node scripts/setup.mjs check   # after deploying: tests the live app and lists what is still missing
```

The Meta dashboard steps (create the app, the login configuration, accept the tester invite, switch to Live)
cannot be automated: Meta only allows them by hand. The script tells you every value to paste.

## What it does

- **DM automations** – reply when a message contains a keyword, is an exact phrase, or is anything at all.
- **Comment → DM** – when someone comments a keyword on a post, send them one private DM and (optionally) a public reply.
- **Story replies and story mentions** – trigger a DM.
- **Welcome message** – greet someone the first time they ever message you.
- **Link buttons and quick replies** in DMs, `{{first_name}}` / `{{username}}` placeholders.
- **Visual flow builder** – drag-and-drop multi-step conversations on a canvas (see [Flows](#flows)).
- **Inbox** – opens on **Important**: chats about prices, orders, bookings, payments, problems or dates, or with a phone number or email, in English, Hinglish and Hindi (`src/smart.ts`; plain word rules on your server, so mark or unmark a chat when they get it wrong). Other tabs: To reply, Follow-ups, All. Each chat has private notes, a follow-up date with a reminder (email or Telegram), and the dates and numbers found in it. Reply by hand, pause automation per person.
- **Orders** – an order writes itself when a customer asks for something (item, date, phone, address, total). Writing "cake ready hai" or "dispatch kar diya" to them in Instagram moves it on; the buttons do the same and send the customer a message you can edit. Outside Instagram's 24-hour window the message is offered for WhatsApp or copying (`src/orders.ts`).
- **Human takeover** – if you answer from the Instagram app, automation goes quiet in that chat for a while.
- **Content calendar** – plan photos, carousels, reels and stories on a monthly calendar; drag a post to another day to move it.
- **Insights** – conversation and automation metrics, best time to post, follower growth and post performance.
- **Safety** – 24-hour window enforced, hourly send cap, per-person cooldowns, de-duplication, retry with backoff.

## Rules Meta enforces (and this app respects)

| Rule | What it means |
|---|---|
| Professional account | The Instagram account must be Business or Creator. |
| 24-hour window | You can DM someone only within 24 hours of their last message to you. |
| One DM per comment | A comment allows a single private reply, within 7 days. Further DMs need the person to reply. |
| No cold outreach | There is no way to message people who have not contacted you, and no broadcasts. |

---

## Setup

You need: a server with Docker, the domain `insta.zealcoder.in` pointing at it, and a Meta developer account.

### 1. Point the domain at the server

Add a DNS **A record**: `insta` → your Oracle server's public IP.

### 2. Open ports 80 and 443 on Oracle Cloud

Oracle blocks these in two places:

1. **Cloud console:** Networking → your VCN → Security List (or NSG) → add Ingress Rules for TCP **80** and **443** from `0.0.0.0/0`.
2. **On the server** (Oracle's Ubuntu images ship with iptables rules):

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
```

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
```

```bash
sudo netfilter-persistent save
```

### 3. Create the Meta app (Instagram API with Unified Login)

Meta's current setup is **Unified Login**; newly created apps can no longer use the older "Instagram Login".
Menu names in the Meta dashboard change from time to time; the items to find are the same.

Before you start, you need:

- A **business portfolio** at <https://business.facebook.com> (free). The app must be owned by one, and your
  Instagram professional account must belong to one. Without it the *API setup with Unified login* tab does not appear.
- Your Instagram account switched to **Business** or **Creator**.

Then:

1. Go to <https://developers.facebook.com/apps> → **Create app** → use case **Manage messaging & content on Instagram**,
   and attach it to your business portfolio.
2. Open **Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login**.
3. **Configure your app → Create new configuration.** Keep these permissions: `instagram_basic`,
   `instagram_manage_messages`, `instagram_manage_comments`, `instagram_content_publish`, and add
   `instagram_manage_insights` (for reach and views on the Insights page) with **Edit permissions**
   (you can remove the two ads permissions). Choose a token that **never expires** if offered.
   Select **Use this configuration**.
4. Under **Redirect URL** enter `https://insta.zealcoder.in/auth/instagram/callback` and save.
5. Copy the **configuration ID** (the `config_id` value inside the Login URL) → `META_CONFIG_ID` in `.env`.
6. **App settings → Basic:** copy **App ID** and **App secret** → `META_APP_ID` and `META_APP_SECRET`.
   Set the Privacy Policy URL to `https://insta.zealcoder.in/privacy`.
7. **Generate access tokens → Add account:** invite your Instagram account as an **Instagram Tester**, then accept in
   Instagram on the web (Settings → Website permissions → Apps and websites → Tester Invites).

Leave the webhook step until the app is running (step 5 below), because Meta checks the URL immediately.

### 4. Deploy

Copy this folder to the server, then:

```bash
cp .env.example .env
```

Edit `.env`: set `ADMIN_PASSWORD`, `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`, and two random strings for
`SESSION_SECRET` and `WEBHOOK_VERIFY_TOKEN` (generate each one with):

```bash
openssl rand -hex 32
```

Start it:

```bash
docker compose up -d --build
```

Caddy fetches the HTTPS certificate automatically. Open <https://insta.zealcoder.in> and sign in with your `ADMIN_PASSWORD`.

### 5. Connect webhooks and your account

1. Meta dashboard → **API setup with Unified login → Configure webhooks** (this is the **Instagram** object under
   your Meta app's Webhooks):
   - Callback URL: `https://insta.zealcoder.in/webhook`
   - Verify token: the `WEBHOOK_VERIFY_TOKEN` value from `.env`
   - Subscribe to **messages**, **messaging_postbacks** and **comments**.
2. Switch the app to **Live** mode (top of the Meta dashboard). Webhooks are not delivered in Development mode.
3. In the DM Autopilot dashboard, click **Connect Instagram account**. Sign in with Instagram or Facebook, choose your
   business portfolio, tick your Instagram account, and approve the permissions.
   (Alternative: paste the token from *Generate access tokens* into the dashboard.)
   The app then subscribes your account to webhooks by itself. It re-checks with Meta every 30 minutes and re-subscribes
   automatically if Meta ever drops it, so there is nothing to click. Only step 1 has to be done by hand: Meta allows
   the callback URL to be set only in its dashboard. The checklist reads those settings back and tells you if anything there is wrong.
4. If you signed in with Facebook, turn on **Allow access to messages** in the Instagram app:
   Settings → Messages and story replies → Message controls → Connected tools. (Signing in with Instagram asks for this during login.)
5. Send your account a DM from a different account. Open the Setup checklist on Overview: "Webhooks set up in Meta" turns green and Recent Activity lists the DM.

### About comment triggers and App Review

Meta delivers **comment webhooks** only to apps with *Advanced Access*, which requires App Review.
You do not need it: DM Autopilot also checks for new comments through the API (allowed for your own account),
every 2 minutes by default. Comment-to-DM therefore works without review, with a delay of up to the check interval.
If you later obtain Advanced Access, comment webhooks start arriving and replies become instant; nothing needs changing.

DM, story reply and story mention triggers arrive by webhook and are instant.

### Clients on their own subdomains (one command each)

To run DM Autopilot for clients, each client gets a separate instance (own container, own SQLite data, own login,
own HTTPS subdomain) next to yours. On the server, in the app folder:

```bash
scripts/client.sh add kalyanakuri kalyanakuri.in   # -> https://kalyanakuri.zealcoder.in + a generated password
scripts/client.sh list
scripts/client.sh password kalyanakuri
scripts/client.sh remove kalyanakuri [--purge]
```

Once, before the first client: add a wildcard DNS record `*.zealcoder.in` (A record) pointing at the server. The
root domain is taken from `BASE_URL` (`insta.zealcoder.in` -> `zealcoder.in`); set `CLIENT_ROOT_DOMAIN` in `.env` to
override it.

How it fits together:

- Meta sends every account's webhooks to the one callback URL of the Meta app, so the Meta dashboard keeps pointing
  at the main instance. The main instance verifies the signature and passes the raw webhook on, unchanged, to the
  client instances (`clients/shared/forward.json`). Each client checks the signature again and acts only on its own
  account; an instance with no account connected stores nothing.
- Each client instance is locked to one Instagram account (`IG_ACCOUNT_LOCK`), so a system user token that can reach
  several clients' accounts still only ever shows that client's account there.
- Connecting a client without App Review: the client shares their Instagram account with your business portfolio
  (Meta Business Settings -> Partners), you assign it to your system user and connect it in the client's dashboard.
  Serving accounts you do not manage through a self-serve login needs Advanced Access (App Review and Business
  Verification).
- Generated files (`docker-compose.clients.yml`, `clients/`) stay on the server and out of git. The deploy workflow
  starts the client instances too, with the same image.

### Free trials

1. At `https://insta.zealcoder.in/register` a person gives their name and email and gets a link by email. `/trial` itself
   opens only after registering; that browser then stays signed in for 60 days, and "Sign in" emails a new link.
   With Google sign-in set up, **Continue with Google** does both in one step, also from your own login page: an address
   that is not in `GOOGLE_ALLOWED_EMAILS` goes to its trial, and never into your dashboard. Throwaway
   addresses, typos and domains without email are refused.
2. The link proves the address. On the next page they pick their Instagram account: by sending a code as a DM to your
   connected account (this tells the app their username), or by typing it. The WhatsApp number is optional; with a real
   number connected under WhatsApp, they confirm it by sending the same code, which needs no paid OTP.
3. The trial starts by itself while fewer than `TRIAL_MAX_ACTIVE` (5) trial instances exist. After that, or with
   `TRIAL_AUTO=0`, it waits for **Approve** on the **Clients** page. When it is ready, one button opens their dashboard.

Email (Resend) has to be set up, otherwise the form is closed. "Confirmed by DM" is offered only when DMs have reached
this server in the last 30 days (`TRIAL_IG_CODE` forces it on or off).

| When | What happens |
|---|---|
| It starts | The server creates their own instance and emails them the address and password. You get an alert |
| 2 days before the end | They get an email, you get an alert |
| Trial over (14 days) | Every tool locks and automatic replies stop. Nothing is deleted. Both of you are told |

On the Clients page, **Extend** adds days (also after the end) and **Make permanent** removes the end date. A trial
includes Instagram DM automation only; the other tools show as Locked until you switch them on. The Anthropic key is not
copied to trial instances.

Once, on the server: `scripts/client.sh trials --install`. It adds a cron line that creates approved trials within a
minute; the web app itself never gets access to Docker. Without it, run `scripts/client.sh trials` after approving. By
hand: `scripts/client.sh add <name> <instagram> --trial 14 --email them@example.com`.

To start a trial people tick a box for the Terms (`/terms`) and Refund Policy (`/refund`). The time and version are kept in
`trial_requests` (`terms_at`, `terms_version`). When you change either page, update its date and `TERMS_VERSION` in
`src/trials.ts`.

Settings (`TRIAL_DAYS`, `TRIAL_APPS`, `TRIAL_REMIND_DAYS`, `TRIAL_CONTACT`) are in `.env.example`; `TRIAL_DAYS=0` closes
the form. An ended trial keeps running (locked) until you remove it with `scripts/client.sh remove <name> --purge`; the
privacy policy promises deletion within 30 days after someone stops.

The Instagram login of every client instance comes back to the main address (`https://insta.zealcoder.in/auth/instagram/callback`),
which passes it on, so only that one address has to be registered with Meta.

Connecting Instagram works as for any client (see above): until Meta App Review is done, the person shares their account
with your business portfolio first.

**Account page.** A client or trial user finds their details under **Account** in the account menu and can delete the account there (they type DELETE). Everything stops at once; for 7 days they can sign in and keep it. After that the `scripts/client.sh trials` cron job removes the container and its data volume, forgets the registration and emails both of you. The Clients page shows accounts that are waiting to be deleted. The **How-to guide** button at the top opens the steps in `public/guide.js`.

**Two accounts, one person.** Someone with their own workspace who is also on your team (same email) finds both in the account menu and moves between them without signing in again (`src/workspaces.ts`). After Google sign-in they are asked which one to open.

Client and trial instances do not show or answer the owner's tooling: reminders and Telegram alerts, LeadFinder, the n8n
setup and webhooks, email settings, and the Meta app part of the setup checklist. Those exist on your own instance only.

### Choosing tools per client (Clients page)

On your main dashboard, **Clients** (top right of the home page, at `/clients`) lists every client with a switch for
each tool: Instagram DMs, Instagram Scheduler, LinkedIn, WhatsApp, Facebook and Reddit. A tool
added by an update starts locked for clients whose switches you have already changed. A switch takes effect at once, without a restart.

- A switched-off tool stays on the client's home page under **Explore more apps** with a lock and **View plans**. Without any scheduler, their Calendar shows the month and how to unlock it. The
  message and contact on that page (a WhatsApp number opens a chat, an email opens a mail, or a link) are set once
  at the top of the Clients page for all clients.
- Locked means locked: its pages show the unlock screen, its API answers 403, and its background work (auto-replies,
  publishing, broadcasts) pauses. Meta's webhooks keep getting a normal answer so the subscription stays healthy.
- The client's own login cannot change this. The main instance talks to each client over the private Docker network
  with a per-client control key that `scripts/client.sh` creates (`CONTROL_SECRET` in the client's `.env`, listed in
  `clients/shared/clients.json`); Caddy answers `/internal/*` with 404, so it is never reachable from the internet.
- Clients created before this existed get a control key with `scripts/client.sh sync`.
- Creating and removing clients stays a server command (`scripts/client.sh add/remove`): doing it from the dashboard
  would mean giving the web app control of Docker.
- WhatsApp webhooks are passed on to client instances like Instagram's, so a client's WhatsApp number can live in your
  Meta app. New clients also get your LinkedIn app and Anthropic key from `.env` (they can set their own in LinkedIn
  settings); add `https://<client>.<domain>/linkedin/auth/linkedin/callback` to the LinkedIn app's redirect URLs.

### One-click n8n setup

Settings → **One-click n8n setup** builds the n8n side for you: paste the n8n address, an n8n API key and a Google Sheet
link, press **Connect n8n**. The app then, through n8n's public API:

1. checks the key, and finds the Google Sheets credential in n8n (`GET /api/v1/credentials`);
2. creates the **DM Autopilot → Leads Sheet** workflow (Webhook → only new DMs/comments → append to the `Leads` tab), or
   updates the same one on later runs, with a random webhook path so nobody can guess the URL;
3. publishes it (`POST /api/v1/workflows/{id}/activate`), saves its Production URL as the outgoing webhook and sends a
   test event.

Once per n8n, by hand: create the API key (n8n → Settings → n8n API) and connect Google (n8n → Credentials → Google
Sheets OAuth2; self-hosted n8n needs an OAuth client from Google Cloud with the Sheets and Drive APIs enabled and
`https://<your-n8n>/rest/oauth2-credential/callback` as redirect URI). If no Google credential exists yet, the workflow is
created unpublished and the card says so; press **Update n8n setup** after connecting Google. The API key is stored
encrypted and never sent back to the browser.

### Send events to n8n (outgoing webhook)

DM Autopilot does the Instagram side (rules, flows, replies). To send leads on to Google Sheets, a CRM, WhatsApp or
anything else, let it tell n8n what happens:

1. In n8n add a **Webhook** node: method `POST`, respond *Immediately*. Activate the workflow and copy its **Production URL**.
2. In DM Autopilot → **Settings → Send events to n8n**, paste the URL, pick the events and **Save webhook**, then
   **Send test event**. The card shows the last delivery and whether n8n accepted it.

Events: `message.received` (DM, story reply or mention), `comment.received`, `reply.sent` (automated or manual) and
`reply.failed`. Each is one JSON POST (Zapier and Make work the same way):

```json
{
  "event": "message.received",
  "delivery": "2f1c…",
  "created_at": "2026-11-27T06:45:00.000Z",
  "account": { "id": "1784…", "username": "myshop" },
  "data": {
    "kind": "dm", "text": "price please", "mid": "aWdf…", "attachments": [], "quick_reply": null, "first_message": true,
    "contact": { "igsid": "1234…", "username": "asha", "name": "Asha Rao", "is_new": true }
  }
}
```

`comment.received` has `text`, `comment_id`, `media_id`, `parent_id` and `contact`. `reply.sent` / `reply.failed` have
`kind` (`dm`, `private_reply`, `comment_reply`), `text`, `source` (`auto` or `manual`), `rule`, `flow`, `contact`, and
`message_id` or `error`. In n8n the payload is under `body`, e.g. `{{ $json.body.data.contact.username }}`.

Headers: `X-Autopilot-Event`, `X-Autopilot-Delivery` (same id on retries, use it to de-duplicate) and
`X-Autopilot-Signature: sha256=<HMAC-SHA256 of the raw body with the signing secret>`. Delivery runs in the background
and never slows replies; network errors and 5xx answers are retried after 5 s and 30 s, and a failure is logged in
Activity at most once an hour.

---

### Your team (Team page)

On your own dashboard, open **Team** in the top bar and press **Add team member**. For each person choose:

- **Posting**, per app (Instagram, Facebook, LinkedIn, Reddit): *No access*, *Needs my approval* (posts wait on the Team page until you approve them or send them back with a note) or *Can publish*.
- **Also allow**: change other people's posts, the Instagram inbox, Instagram automations, Instagram insights.

They get a one-time link by email (7 days), and can later sign in with Google using the same address, or ask for a new link on the sign-in page. There is no password. Connected accounts, settings, clients, trials, reminders, WhatsApp and the Team page always stay with the owner. Changes apply at once, and pausing or removing someone signs them out. In code everything is closed to members unless `allowed()` in `src/team.ts` lists it, so a new route is owner-only by default. Client and trial instances do not have this page.

### Post from Telegram

Connect your bot under **Tools → Reminders → Telegram**, then switch on **Team → Post from Telegram**. Send the bot a photo or video with a caption; put the time on its own line:

```
New chocolate cake 🎂
#cake #jalandhar
kal 6 pm
```

It understands `kal 6 pm`, `3 jan 18:30`, `monday 10 am`, `aaj shaam 7 baje`, `in 2 hours` and `now`, and asks for whatever is missing. Posts go to Instagram unless that line names `facebook` or `linkedin`; The type can be on the same line or on its own: `reel kal 6 pm`, `story kal 6 pm`, `post`, `carousel`. Without it a photo becomes a post, a video a reel and several files a carousel. When the files do not suit the type (a photo for a reel) the bot asks for the right file or offers what fits. Stories are Instagram only and carry no caption. Each reply has **Make it a story** (or back), **Change time** and **Cancel post**; `/posts` lists what is scheduled. The bot tells the sender when a post is out, failed, approved or sent back.

For a team member switch on **Telegram bot** in their access and send them the one-time **Telegram link** (or they use *Connect Telegram* in their account menu). Their posting levels apply, so posts that need approval wait on the Team page. Nobody else gets an answer from the bot. Telegram gives bots files up to 20 MB. The bot is read with `getUpdates`, so a bot that another service already reads (a Telegram Trigger in n8n) cannot be used here; make a second one.

### Sign in with Google (optional)

Lets you (and anyone you allow) sign in with a Google account instead of typing `ADMIN_PASSWORD`.

1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials) → **Create credentials → OAuth client ID** → type **Web application**. If asked, set up the consent screen first (External, your email as support contact; publishing it is not needed for the basic `openid email profile` scopes).
2. **Authorized redirect URIs**: `https://insta.zealcoder.in/auth/google/callback` (your `BASE_URL` + `/auth/google/callback`). For a client instance add `https://<client>.zealcoder.in/auth/google/callback` to the same OAuth client.
3. In `.env`:
   ```
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_ALLOWED_EMAILS=you@gmail.com,@zealcoder.in   # addresses and/or whole @domains
   # GOOGLE_ONLY=true   # optional: hide the password form, Google only
   ```
4. Restart. The login page shows **Continue with Google**. Anyone not on the list is turned away (and you get an email about it, if email is set up). `ADMIN_PASSWORD` is still required: changing it signs everyone out, Google sessions included.

### Email alerts with Resend (optional)

1. On [resend.com](https://resend.com) add and verify your domain (DNS records), then create an API key.
2. In `.env`:
   ```
   RESEND_API_KEY=re_...
   MAIL_FROM=Autopilot <alerts@zealcoder.in>   # must be on the verified domain
   ALERT_EMAIL=you@gmail.com                   # defaults to GOOGLE_ALLOWED_EMAILS
   # SIGNIN_ALERTS=false                       # optional: no "new sign-in" emails
   ```
3. Restart and press **Settings → Email alerts → Send test email** in the DM app.

What gets emailed: every new dashboard sign-in (method, IP, browser), 8 wrong passwords in a row, refused Google sign-ins, LinkedIn connection reminders and AI-content alerts (in addition to the chat webhook, or instead of it), and LinkedIn team invites (sent to the new member with the sign-in link and temporary password).

## Calendar and Insights

**Calendar** on the home page is the shared content calendar: every scheduler together, with a switch per platform. Drag any scheduled post to another day to move it. **+** on a day asks which
platform; Instagram posts open in the Instagram Scheduler's form, LinkedIn posts in the LinkedIn composer. The LinkedIn
app's **Calendar** tab opens it filtered to LinkedIn (`/#calendar/linkedin`).

The **Instagram Scheduler**'s own calendar shows Instagram posts only:

- Click **+** on a day (or a day, then *Schedule on this day*) to schedule a post for it.
- Drag a scheduled post to another day to move it; it keeps its time of day.
- Posts published directly in the Instagram app appear too, with likes and comments.
- Failed posts are marked in red; open one to see Instagram's error and retry. The **List** tab shows every post in a table.

**Insights** covers the last 7, 30 or 90 days:

- **Conversations:** DMs and comments received, replies sent (and how many were automated), median time to first reply, new contacts, delivery rate, and a daily chart.
- **When people message you:** a weekday × hour heatmap with the busiest window, a good guide for posting times.
- **Top automations, flows and delivery:** which rules and flows send the most, flow completion, and why messages were skipped or failed.
- **Instagram:** followers over time (the app records the count every hour, so the chart starts the day you install it), average likes and comments, engagement rate, and your recent posts ranked.
- **Reach and views** need the `instagram_manage_insights` permission. Without it the page explains how to add it; everything else works regardless.

Instagram data is cached for 15 minutes (per-post insights for an hour) to stay well inside Meta's rate limits.

## Performance

The **Performance** tab on the home page (`/#performance`) shows Instagram, the Facebook Page and the LinkedIn profile side
by side for 7, 30 or 90 days: followers, views, engagements, engagement rate and the best posts.

- **Instagram** uses the same connection as Insights. Views need `instagram_manage_insights`.
- **Facebook Page** uses the Facebook Scheduler's connection. Views need `read_insights` in its login configuration, and
  Meta only gives Page insights for Pages with 100 or more likes. Without them, followers and engagement on posts still show.
- **LinkedIn profile**: LinkedIn gives a personal profile's analytics only to apps approved for its Community Management API.
  Instead, press Export in LinkedIn's own analytics and choose the `.xlsx` file here. Importing again updates known days.

## Flows

**Flows** (in the sidebar) is a visual builder for conversations with more than one step. Pick a template or start
blank, drag steps from the left onto the canvas, and pull a wire from a step's dot to the step that should come next.
Dropping a wire on empty space opens a menu to create and connect a new step there.

| Step | What it does |
|---|---|
| Trigger | What starts the flow: a DM keyword, a comment, a story reply or mention, or someone's first message. |
| Send message | Text with `{{first_name}}`, saved answers like `{{email}}`, up to 3 buttons (open a link, or continue the flow) or up to 13 quick replies. Every button and quick reply gets its own output, plus "Any other reply". |
| Send image | An uploaded image or video. |
| Wait for reply | Pauses until they answer, saves the answer, optionally checks it is an email, phone number or number, and can give up after a while. |
| Condition | Goes "Yes" or "No" based on their last message, a saved answer, or a tag. |
| Delay | Waits up to 23 hours before the next step. |
| A/B split | Sends each person down path A or B at random. |
| Reply to comment | A public reply under the post (comment flows). |
| Tag contact | Adds or removes a label, for use in conditions. |
| Hand off to me | Ends the flow and pauses automation for that person so you can reply yourself. |

- **Test** opens a chat preview that runs the flow in your browser; nothing is sent to Instagram.
- The builder checks the flow as you edit and will not let a broken flow go **Live**. Problems are marked on the steps.
- Each step shows how many times it has run. Shortcuts: `Del` delete, `Ctrl+Z` undo, `Ctrl+D` duplicate, `Ctrl+S` save, `F` fit to screen, `Ctrl`+scroll or pinch to zoom.
- Flows and simple automations share the same triggers. If both match a message, the higher priority answers; on a tie the flow wins.
- When a flow is waiting for someone's answer, their next DM goes to the flow. If the flow has nothing connected for a free-text answer, the simple automations get it instead.
- Flow messages go through the same queue as everything else, so the 24-hour window, hourly cap, per-person limit and human takeover pause all apply.
- **Comment flows:** Instagram allows one private reply to a comment, as plain text. Links and choices are written into that message, and the flow continues once the person replies. The builder warns about any message that could not be delivered because of this rule.

## LinkedIn scheduler

Open **LinkedIn** in the sidebar. You are signed in there as its admin automatically.

### 1. Create the LinkedIn app

1. Go to <https://developers.linkedin.com> and create an app (it must be associated with a LinkedIn Page).
2. Under **Products**, add **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect** (both self-serve).
3. Under **Auth**, add the redirect URL `https://insta.zealcoder.in/linkedin/auth/linkedin/callback`
   (locally: `http://localhost:3000/linkedin/auth/linkedin/callback`). LinkedIn → Settings shows the exact value.
4. In the dashboard: **LinkedIn → Settings → LinkedIn app**, paste the Client ID and Client Secret.
5. **LinkedIn → Accounts → Connect account → LinkedIn profile.**

Company pages need LinkedIn's **Community Management API** (reviewed by LinkedIn). Once approved, add
`w_organization_social r_organization_social` to the scopes in LinkedIn → Settings.

Nothing has to go in `.env`. The LinkedIn data (database, `secrets.json` with its encryption key, queued media) lives in
`/data/linkedin/` on the same volume as everything else, so the backup command below covers it.

### Team members

LinkedIn → Accounts → Team → **Send invite** creates an editor or admin with a temporary password (no email is sent;
pass it on yourself). Team members sign in at `/linkedin/classic.html` with email and password and only see the LinkedIn
section; the Instagram dashboard still needs `ADMIN_PASSWORD`.

### AI content studio (home page)

The home page's **Calendar** tab has an **AI content studio** for LinkedIn, built on Auto content:

- **Write a post:** type an idea, get 1 to 3 versions in your voice, edit, then *Schedule* (next free slot), *Pick a time*
  or *Save as draft*.
- **Plan ahead:** optionally give a theme and pick 7, 14 or 30 days; Claude writes a post for every empty slot and puts
  them on the calendar.
- **Autopilot:** on/off switch, plus *Ask me before posting* (drafts you approve) or *Post automatically*.
- **Waiting for your approval:** approve one or all; drafts also show on the calendar as *Needs approval*.

Everything that is scheduled publishes by itself at its date and time (the scheduler checks every 30 seconds).
It needs an Anthropic API key and, in LinkedIn → Auto content, the account to post as, posting days and times, and your
topics. Requests use structured outputs (so replies always parse) and, on supported models, the server-side refusal
fallback. The default model is `claude-sonnet-5-5`; another can be set in Auto content.

### Auto content (optional)

LinkedIn → Auto content fills empty time slots with drafts you approve: paste posts written in claude.ai, push them from
n8n/Zapier/Make to `POST https://insta.zealcoder.in/linkedin/api/inbound` with a token, or add an Anthropic API key
(`ANTHROPIC_API_KEY` in `.env` or in the page) to have them written automatically.

### Moving over from the separate LinkedIn app

Copy the old app's data folder (`autopilot.db`, `secrets.json` and `media/`, all three together) into the volume at
`/data/linkedin/`, then restart. Your posts, accounts and team come along; the first admin of the old app becomes the
platform owner. In the LinkedIn developer portal, change the redirect URL to the new `/linkedin/auth/linkedin/callback`
one. Old team-member logins need to sign in again once.

```bash
docker compose cp ./old-linkedin-data/. app:/data/linkedin/
```

```bash
docker compose restart app
```

### How publishing works

Every 30 seconds due posts are published with `POST /rest/posts`. Each post is claimed atomically, temporary errors retry
up to 3 times, and a post interrupted by a restart is marked failed instead of retried so it can never go out twice.
LinkedIn tokens last about 60 days and cannot be renewed silently; a banner (and optionally a Slack/Discord message)
warns before a connection expires.

## Facebook and Reddit schedulers

### Facebook Pages

Text, link, photo (up to 10) and video posts to Facebook **Pages**, through the official Pages API. Facebook does not let
apps post to personal profiles or groups. Connect in **Facebook → Settings**, either way:

- **Paste a token:** Meta Business Settings → System users → Generate token, with `pages_show_list`,
  `pages_read_engagement` and `pages_manage_posts`, for a system user that has the Page assigned with content access.
- **Connect with Facebook button:** create a second login configuration in the Meta app (Facebook Login for Business →
  Configurations) with those permissions, add `https://insta.zealcoder.in/facebook/auth/callback` to the Valid OAuth
  Redirect URIs, and save the configuration ID in Settings (or as `FB_CONFIG_ID` in `.env`).

The Meta app must be in **Live** mode, or only people with a role on the app can see the posts. Pages of other businesses
need App Review for the three permissions.

### Reddit

Reddit stopped accepting new API apps on 31 October 2026 and has said public API access ends in March 2027, so there are two modes:

- **Reminder (default, no API):** at the scheduled time the post is *Ready to post*. You get an email (when Resend is set
  up) and an alert on the home page; **Open in Reddit** opens Reddit's own form filled in, and you press Post.
- **Automatic:** only with a Reddit app that was approved earlier. Add it in **Reddit → Settings**. Text and link posts
  then publish by themselves; image posts still use the reminder. Disconnect the account to go back to reminders.

A post is claimed before it is sent, temporary errors retry up to 3 times, and a post whose outcome is unknown is marked
failed instead of retried, so nothing goes out twice.

## WhatsApp automation

`/whatsapp/` uses the **WhatsApp Business Cloud API** (hosted by Meta, official), so the number is never at risk of a ban
for automation the way unofficial WhatsApp Web bots are. Everything is configured in the dashboard; nothing goes in `.env`.

### 1. Set up WhatsApp in Meta

1. In your Meta app (the Instagram one is fine, or a separate app) add the **WhatsApp** product and add / verify a phone
   number. A number used here can't be logged in to the normal WhatsApp app at the same time.
2. Business Settings > **System users**: create one, assign it the app and the WhatsApp Business Account with full
   control, and **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`
   (expiry: never).
3. Open **WhatsApp > Settings** in the dashboard and paste the **phone number ID**, **WhatsApp Business Account ID**
   (both on the app's WhatsApp > API Setup page) and the token. **Test connection** shows the number and its quality.
   If WhatsApp lives in a different Meta app than Instagram, also paste that app's secret.
4. Meta app > WhatsApp > **Configuration** > Webhook: paste the **Callback URL** (`https://<domain>/whatsapp/webhook`)
   and **Verify token** from Settings, click Verify and save, and subscribe to the **messages** field. Then click
   **Subscribe app to WABA** in Settings.

### What it does

- **Auto-replies**: a welcome message for someone's first message, and keyword rules (contains / exact / any) with up
  to 3 quick-reply buttons, `{{first_name}}` / `{{name}}` / `{{phone}}`, priority and per-person cooldown. One reply per
  incoming message, a per-contact hourly cap so two bots can't loop, and replying by hand from the inbox pauses the bot
  for that chat (configurable).
- **Opt-out**: `STOP` / `UNSUBSCRIBE` marks the contact opted out (with a confirmation you can edit) and broadcasts skip
  them; `START` subscribes them again.
- **Inbox**: every chat with delivery ticks (sent / delivered / read / failed), manual replies, and templates when the
  24-hour window is closed.
- **Broadcasts**: pick an approved template, paste numbers (`number, var1, var2` per line, CSV header optional),
  send now or schedule. Duplicate and invalid lines are dropped; a default country code (Settings) is added to 10-digit
  numbers. Templates with media headers or variable buttons are not supported yet.
- **Templates**: synced from WhatsApp Manager (create and edit them there; Meta reviews them).

WhatsApp's rules are enforced: free-form messages only within 24 hours of the person's last message (otherwise only an
approved template), an hourly send cap you can raise to match your messaging tier, retries for rate limits, and a send
interrupted by a restart is marked failed instead of resent.

### n8n

- **Events to n8n**: set an n8n Webhook URL in WhatsApp settings. `whatsapp.message.received`, `whatsapp.reply.sent`,
  `whatsapp.reply.failed` and `whatsapp.opt_out` are POSTed with the same signature as the Instagram webhook
  (`X-Autopilot-Signature: sha256=<HMAC of the raw body>` with the signing secret shown there).
- **Send from n8n**: create an API key in WhatsApp settings, then an HTTP Request node:

  ```
  POST https://<domain>/whatsapp/api/external/send
  Authorization: Bearer wak_...
  {"to": "919876543210", "text": "Hi"}                                   # within 24h of their last message
  {"to": "919876543210", "template": "order_update", "language": "en_US", "params": ["Asha", "#1042"]}
  ```

  It answers `202 {"queued": true, "id": 12}`; `GET /whatsapp/api/external/status/12` (same header) gives the result.

## Day-to-day

| Task | Command |
|---|---|
| View logs | `docker compose logs -f app` |
| Restart | `docker compose restart app` |
| Update after changing code | `docker compose up -d --build` |
| Back up everything (database + uploaded media) | `docker run --rm -v insta-automation_appdata:/data -v "$PWD":/backup alpine tar czf /backup/backup.tgz -C /data .` |

The access token is a business system-user token. Whether it expires depends on the login configuration you created;
the Overview page shows which. If it has an expiry, the Activity log warns a week ahead: click **Reconnect** to get a new one.
The token also stops working if you remove the app from your business portfolio or move the Instagram account to another one.

## Troubleshooting

- **"Rejected a webhook call with a missing or invalid signature"** in Activity: `META_APP_SECRET` does not match
  the app that sends the webhooks. Copy it again from App settings → Basic and restart.
- **No "API setup with Unified login" tab:** the app is not owned by a business portfolio.
- **"This token has no Instagram account assigned":** connect again and tick your Instagram account on the asset screen.
  If it is not listed, the account is personal (switch to Business/Creator) or sits in a different business portfolio.
- **"(#200) The account owner has disabled access to Instagram Direct Messaging":** turn on *Allow access to messages* (step 5.4).
- **No webhooks arriving:** the app is not in Live mode, the callback URL or fields in the Meta dashboard are wrong (the
  "Webhooks set up in Meta" checklist step shows which), or "Allow access to messages" is off in the Instagram app.
  The account subscription is automatic; "Check now" in the checklist re-checks it immediately and shows Meta's error if it fails.
- **Reply shows "skipped – outside the 24-hour window":** the person's last message is older than 24 hours. This is Meta's rule.
- **Scheduled post failed:** the media URL must be publicly reachable over HTTPS, images must be JPEG
  (uploads are converted for you), reels must be MP4/MOV. The error from Instagram is shown on the post.

## Development

```bash
npm install
```

```bash
npm test
```

```bash
npm run dev
```

`npm test` boots the real server against a mock Instagram API and exercises webhooks, rules, the send queue,
comment polling, uploads and scheduled publishing. `npm run dev` needs a `.env` file.

Layout: `src/linkedin/` (LinkedIn scheduler, mounted at `/linkedin` by `src/server.ts`; pages in `public/linkedin/`),
`src/social/` (Facebook and Reddit schedulers; page in `public/social/`), `src/engine.ts` (rule matching), `src/queue.ts` (rate-limited sender), `src/webhook.ts`, `src/poller.ts`
(comment fallback), `src/scheduler.ts` (publishing, token refresh), `src/api.ts` (dashboard API), `public/` (dashboard).

---

## Security

- **Dashboard login:** signed, revocable sessions (logout and `ADMIN_PASSWORD` changes end them), 8 attempts per 15 minutes per IP, failed logins logged. Over HTTPS the cookie is `__Host-`, `Secure`, `HttpOnly`, `SameSite=Strict`.
- **Cross-site protection:** state-changing API calls from another origin are refused; strict CSP, `frame-ancestors 'none'`, HSTS and no-store caching on API responses.
- **Secrets:** the Instagram token is encrypted in the database (key derived from `SESSION_SECRET`, so changing it means reconnecting). Tokens and secrets are redacted from logs and error messages. Data files are created owner-only.
- **Webhooks:** every call must carry a valid `X-Hub-Signature-256`.
- **Messaging guardrails:** hourly cap, per-person hourly cap (default 10, stops reply loops), 24-hour window, de-duplication, and no retry of a send whose outcome is unknown. If Instagram reports a temporary block (code 368), automation switches itself off.
- **Uploads:** images are re-encoded (strips metadata and payloads), videos are checked by file signature, media is served sandboxed, and total media size is capped (`MAX_MEDIA_MB`, default 5120).
- **Container:** the app drops to an unprivileged user, the compose service is read-only with all capabilities dropped except what the entrypoint needs, and Caddy limits request size.

## Send leads to LeadFinder

Everyone who DMs you, comments on a post or messages your WhatsApp number can be sent to your
[LeadFinder](https://github.com/manavbudhia-dev/leadfinder) app as a lead, where you score them, track the stage and
find their email.

1. In LeadFinder open **Automation → Get leads from your other apps → Create Autopilot key**.
2. On this app's home page, open **Tools** and under **Send leads to LeadFinder**, paste the LeadFinder address and the key and press
   **Connect** (it checks both). Pick Instagram, WhatsApp or both.
3. Optional: **Send people from the last 90 days** sends the contacts you already have.

Each person is sent once. They are sent again when they type an email or phone number in the chat (they then move to
*Interested* in LeadFinder) or write again after a week. STOP messages and opted-out WhatsApp contacts are never sent.
Sending runs in the background with retries and never delays automatic replies. `LEADFINDER_URL` and
`LEADFINDER_TOKEN` in `.env` also work instead of the home-page form.

### Lead Router in n8n (recommended)

The same card can build a **Lead Router** workflow in your n8n in one click: Instagram DMs and comments, WhatsApp
messages and LinkedIn leads (from LeadFinder's Save button) all go into one n8n workflow that saves each person in
LeadFinder, adds or updates their row in the **All Leads** tab of your Google Sheet, and sends you a **Telegram** alert
when a lead turns Hot (they share an email or number, or ask about price, a demo, "kitna", ...).

1. Telegram: open @BotFather, send `/newbot`, copy the token, then send your new bot any message.
2. Google Sheet: add a tab **All Leads** and paste the header row (button **Copy header row**) in A1.
3. Home page → **Lead Router in n8n**: n8n address, n8n API key, Sheet link, bot token → **Find my chat** →
   **Build Lead Router**. A test message arrives on Telegram when it works.

**Zealmail → Contacted:** after the router is built, the card shows its address. In Zealmail open Webhooks → Add
webhook, paste it and tick only `message.outbound`. Every email you send from Zealmail then moves that person's lead to
*Contacted* in LeadFinder (never backwards) and updates their sheet row.

The LeadFinder key and bot token are stored as n8n credentials, not in the workflow. While the router runs, this app
stops sending leads to LeadFinder directly; **Turn off** switches back. `n8n/lead-router.json` is the same workflow for
importing by hand (fill in the URLs, chat id and credentials).
