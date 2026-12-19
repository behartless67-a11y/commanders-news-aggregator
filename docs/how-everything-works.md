# The Burgundy Wire — How Everything Works

A complete reference for the site owner. Everything you need to know to run and maintain theburgundywire.com without having to remember it.

Last reviewed: 2026-09-22.

---

## The Stack

| Service | What it does | Dashboard |
|---|---|---|
| **Netlify** | Hosts the site, runs serverless functions, captures form submissions, stores analytics + subscriber + mailbag data in Blobs | app.netlify.com/projects/commanders-news-aggregator |
| **GitHub** | Source code + automated workflows | github.com/behartless67-a11y/commanders-news-aggregator |
| **Resend** | Sends Hail Mail newsletter emails | resend.com |
| **ImprovMX** | Forwards @theburgundywire.com email to your real inbox | improvmx.com |
| **Google Search Console** | Google indexing and search traffic | search.google.com/search-console |

Admin panel: **theburgundywire.com/admin** (password-protected)

### There is no AI model behind the site any more

The Amazon Bedrock account that used to write the digest, the game preview and the Monday post is gone. Calls return 401. **A Claude Enterprise seat cannot replace it** — Enterprise is seats for humans in the claude.ai app, it ships no API key, and the generators run unattended in GitHub Actions with no browser and no session.

Posts are written by hand now. See *Writing a post* below.

The generator code all still exists and still works (`src/digest/cloud-provider.js` plus the four generators). Restoring automation is a credentials change, not a rewrite: swap `AnthropicBedrockMantle` for `Anthropic`, change four model IDs from `anthropic.claude-sonnet-5` to `claude-sonnet-5`, and set `ANTHROPIC_API_KEY`. Roughly $4-5/month at this volume.

---

## Automated Schedules

Everything runs on GitHub Actions. No local machine needed for any of this. Times in UTC, with Eastern in brackets during EDT.

| Workflow | When | What it does |
|---|---|---|
| `nightly.yml` | Every 4 hours | The main one. Collects news, then refreshes social, roster, depth chart, schedule, betting, injuries, standings, team stats and Reddit. Builds, then deploys **only if the built site differs from what's live** (see below). |
| `social.yml` | **Schedule off** (Oct 22) | Nightly already collects social every run, and the ticker and Live Feed refresh in the browser. Still runnable by hand. |
| `gameday.yml` | Every 15 min | Checks for a live game window; refreshes the ticker during one. |
| `scheduled.yml` | Hourly | Publishes any post whose scheduled time has passed. Deploys only when something actually goes live. |
| `roster-stats.yml` | Tue 12:00 [8am] | Per-player season stats. |
| `monday.yml` | Mon 12:00 [8am] | Refreshes college football and writes the Monday briefing (see below). Does **not** write the post. |
| `publish-on-approve.yml` | On push | Rebuilds and deploys when `data/digests`, `data/previews`, `data/mondays`, `data/originals`, `src/` or `netlify/` changes. Waits 90 seconds first and steps aside if a newer push is already queued, so a burst of pushes is one deploy. |
| `preview.yml` | **Disabled** | Only ever called Bedrock. Its cron is commented out, not deleted. |

### Why deploys are gated

Netlify bills this account on credits, so cost tracks **deploy volume, not traffic**. Each production deploy costs 15 credits. A function call costs a tiny fraction of one. In October 2026 the site was deploying about 620 times a month against a 3,000-credit allowance (about 200 deploys), paid for in automatic $10 top-ups.

What keeps it down, all worth preserving:

- **Deploy only when the built site changed.** Every build writes `dist/build-hash.txt`, a fingerprint of the output with the meaningless per-build bits taken out: the "Last updated" time, feed build dates and "Xh ago" labels. It also covers the function code. `scripts/needs-deploy.mjs` compares it with the live site's copy, and the workflows skip the deploy when they match. This replaced the old "did anything in data/ change?" check, which was nearly always true because the caches carry fresh timestamps.
- **The Nicki scraper doesn't deploy.** `scripts/ship.js` used to start a full nightly build after every push, every two hours, even when only the run log changed (about 220 deploys a month). Now it just commits, and the next nightly publishes it.
- **`social.yml`'s schedule is off**, and `publish-on-approve` batches bursts of pushes (see the table).
- **The browser keeps things current between deploys:** relative timestamps everywhere (including the ticker, Live Feed and Social Feed labels), the ticker and Live Feed from `/api/ticker`, and the Social Feed page, which checks `social-live` once on load (every minute during games).

To force a deploy anyway, build and deploy by hand: `npm run build` then `npx netlify deploy --prod --dir=dist`. (`needs-deploy.mjs` also honors `FORCE_DEPLOY=true` if a workflow ever needs it.)

**Don't add a step that commits to `data/` without thinking about whether it should trigger a deploy.**

### Two scheduling gotchas

- **GitHub skips crons under load.** This is not theoretical here: `gameday.yml`'s `*/15` cron once delivered 7 runs out of an expected 96, and `monday.yml` has missed its slot outright. Anything time-critical needs a manual fallback. Treat cron times as "at or after."
- **Workflow pushes can lose a race.** Every job that commits now runs `git pull --rebase -X theirs` before pushing. Without it, a push from your laptop mid-run causes the job's push to be rejected, and everything it collected is silently thrown away with no deploy. If you see a workflow fail on the commit step, this is why.

---

## Writing a post

There are three post types. None of them are generated any more.

### "A Case of the Mondays" (weekly recap)

1. Monday morning `monday.yml` writes **`data/mondays/<date>.prompt.md`** and commits it. That's the briefing: every numbered source from the weekend, the college football results, and the r/Commanders fan reaction, all scoped to the window. Run `npm run monday:corpus` by hand if the workflow skipped.
2. Write the post with Claude from that briefing.
3. Save it to `data/mondays/<date>.json` with `status: "draft"`.
4. `npm run monday:approve <date>` flips it to published; the push deploys it.

### Original posts (essays, pregame, announcements)

Written collaboratively with Claude, saved straight to `data/originals/<slug>.json`. No approval gate, they're yours.

Paragraphs support four inline markers, positioned where you want them in the `paragraphs` array:

| Marker | Does |
|---|---|
| `## Heading` | A section subhead |
| `!photo <key>` | Drops in the photo under that key in the record's `photos` map |
| `!thanks` | Renders the record's `thanks` list, with a real `lang` attribute per entry |
| `!callout` | Renders the record's `callout` (the partner pull-quote) |

**Paragraph text is HTML-escaped.** If you need real markup — a link, a `lang="sv"` span for a non-English line — it goes in the `plug` field, which is raw trusted HTML and renders as the closing paragraph.

**End on a question.** Give the post a `"wireTaps"` field with one specific question (Full Volume's was "Of everyone on that injury report, who's the one guy you'd bring back first?"). It renders at the very end as a big gold "Your turn" block that links to Wire Taps. Works on originals and Mondays. A specific question gets answers where "ask me anything" doesn't, so make it one a reader can answer in a sentence.

**Keeping a name together on the share card:** put a no-break space (` ` in the JSON) between the words, like `"Weird Al"`. The card's line wrapping won't split there, and on the site it looks like a normal space.

### Link previews: `summary` and the share card

What a post looks like when it's pasted into X, Facebook, iMessage, Slack or a Google result. Both apply to originals and Mondays.

- **`summary`**: one plain line, about 150 characters, saying what the post is actually about (the opponent, the topic). It becomes the search snippet and the preview text. The opening line stays on the river card, since that's where the voice is, but it's usually a joke that needs the rest of the post, which makes it a weak search snippet. No summary means the opening lines get used instead.
- **Share card**: a 1200x630 image with the post's photo, the logo and the headline. After publishing (or retitling) a post, run `npm run share-cards <slug-or-date>` and commit what it writes to `src/site/assets/share/`. It needs ffmpeg, so it runs on your machine, not in GitHub Actions. A post with no card still shares, just with the plain logo image.
- **Choosing the photo**: `"share": { "background": "<photo key>" }` picks one of the post's own photos. Otherwise it uses the post's first photo, and if the post has none, one of three stadium shots (`bowl`, `huddle`, `pregame`). `"focusY"` (0 top, 1 bottom) moves the crop, so faces sit above the headline.

After a deploy, Facebook may still show an old preview it cached. Paste the link into the [Sharing Debugger](https://developers.facebook.com/tools/debug/) and hit "Scrape Again".

### Scheduling a post

Set `status: "scheduled"` and a future `publishedAt`. Nothing renders a non-published record, so it stays invisible until `scheduled.yml` picks it up on the hour and publishes it. Posts pin to the top of the river for 24 hours from their `publishedAt`, so a post scheduled for 7am pins from 7am, not from whenever the workflow fired.

Only originals can be scheduled. Digests and Mondays have review gates, and a post that publishes itself on a timer is exactly what those gates exist to prevent.

---

## Hail Mail Newsletter

**What it is:** A weekly email newsletter sent to subscribers. Different voice from the blog — more unhinged, more personal, can swear. Think "group chat if the whole list got accidentally CC'd."

**Subscribers** live in Netlify Blobs under the `subscribers` store, keys like `sub:email@example.com`. The live list and count are in the admin panel.

**To send:** admin panel → Newsletter → paste subject and body HTML → "Send test to me" first, then "Send to all subscribers."

**Sending a post (the Friday pregame send):** in the Newsletter panel, pick it from "Start from a post." That fills the subject with the title and the body with the post's share card, its summary and a "Read it on the site" button, under a bracketed placeholder line at the top. Replace that line with whatever you want to say (it's the part that's you), send a test, then send for real. The real send refuses to go out while the placeholder is still there.

**Where people sign up:**
- **theburgundywire.com/hail-mail.html**: the link to text people (the bar crew, the tailgate group) and the target for any QR code. Signing up is the only thing on it.
- **The end of every post**: a short signup box under each original and Monday post, since that's where someone landing from a shared link finishes reading.
- **The homepage**: the floating bar, and the popup on every 10th visit.
- **The footer**: "Hail Mail (email)" under Subscribe, on every page.

All of them feed the same list.

**From:** newsletter@theburgundywire.com (domain verified in Resend). **Unsubscribes** are automatic via one-click links. **If UVA email blocks it:** ask recipients to whitelist the address. Gmail is fine.

---

## Wire Taps (the mailbag)

Reader questions, submitted at theburgundywire.com/wiretaps. Anonymous is allowed and the page promises it, so an empty name stays empty.

Submissions land in the `wiretaps` blob store and appear in the admin panel under **Wire Taps mailbag**, newest first.

Worth knowing: Netlify keeps its own copy of every form submission regardless of what our code does. That's the only reason the first questions weren't lost during the period when `submission-created.js` only knew about the newsletter form and silently ignored everything else. If the panel ever looks empty and you think it shouldn't, check Netlify's own Forms tab before assuming they're gone.

---

## Roll Call (readers telling you about themselves)

`roll-call.html` is a few optional questions for any reader: name, where they're from, how they became a fan, where they watch, rituals, favorite player, the game they're still not over, what you should write about. It's linked from Hail Mail, not the nav, so it's noindex and out of the sitemap.

- **The last question is whether you can share it**, and it starts on "just for you, Ben." A reader has to choose to let you share; they never have to remember to stop you. The three answers: just for you, share without my name, share with my name and where I'm from.
- **Every answer is emailed to you the moment it arrives** (subject "Roll call: name from place"), with the sharing answer at the top. If they left an email, Reply-To is them, so writing back is just hitting reply.
- **They also live in the admin panel** under Roll call, newest first, sharing answer first on each one, plus where they came from (`via hailmail` when the link came from a newsletter).
- Plumbing: `captureRollCall()` in `netlify/functions/submission-created.js` (blob store `rollcall`), `netlify/functions/rollcall-list.js` for admin, `renderRollCallPage()` in `templates.js`. It reuses the Readers Abroad survey's styles.

**Replies to Hail Mail itself:** the newsletter comes from `newsletter@theburgundywire.com`. Mail to the domain goes through ImprovMX, so whether a reader's "reply" reaches you depends on that address (or a catch-all) being forwarded in your ImprovMX dashboard.

---

## Readers Abroad (the international hello)

Readers outside the US get a short note under the header, in their own language, thanking them for visiting and inviting them to write in. It links to **abroad.html**, a survey translated into 15 languages (with a switcher), their country filled in and this week's kickoff shown in their own time zone. Answers show up in the admin panel under **Readers abroad**.

- **How it knows:** the visit tracker already gets each reader's country from Netlify; it now just sends the country code back to the page. Nothing new is stored. US readers never see the note or download the translations (`src/site/assets/abroad.js`).
- **Language:** the reader's browser language first, then their country, then English.
- **One and done:** the × hides it for good on that browser, and so does sending the survey.
- **The one-tap wave:** the note also has a 👋 button. One tap sends just their country and language, then offers one optional line to say more. A post can put the button in its own text with `<span id="abroad-wave-slot"></span>` (the hello post does), and then the note leaves its copy out. The form field `wave` has to stay in abroad.html's form, or Netlify drops it.
- **Ben gets an email:** every wave, line and survey is emailed to `ADMIN_TEST_EMAIL` as it arrives (`captureAbroad()` in `submission-created.js`), with reply-to set when they left an address.
- **To see it yourself:** add `?country=DE&lang=de` (or `?country=MX&lang=es`, `?country=JP&lang=ja`) to any page URL.
- **Editing the copy:** all the text, in every language, lives in `STRINGS` at the top of `abroad.js`. No em dashes in any language.

---

## Growth plumbing (from the viewership deep dive)

Built October 2026 from `docs/viewership-deep-dive.md`, sections 3.1 to 3.6.

**Tag every link you share.** Add `?via=` and the source shows up in the admin panel's referrers, even from apps that hide where a click came from:

| Where you're posting | Add |
|---|---|
| r/Commanders | `?via=reddit` |
| Hogs Haven (comments, FanPosts, a note to Bill) | `?via=hh` |
| The Warpath | `?via=warpath` |
| BGO | `?via=bgo` |
| X / Bluesky / Threads | `?via=x` / `?via=bsky` / `?via=threads` |
| Högwaller table card QR | `?via=hogwaller` |
| Sticker QR | `?via=sticker` |
| Hail Mail links | `?via=hailmail` |
| A podcast mention | `?via=podcast` |

Any other tag still gets its own "Tagged: name" bucket. Newsletter signups also record which form they used (popup, end of a post, the Hail Mail page) plus the tag the reader arrived on, like `post:reddit`.

**Hail Mail asks at the right moment.** The popup shows from a reader's 2nd page on (not the 10th), at most once every two weeks, until they sign up or close it. On phones it's a sheet from the bottom. New subscribers get a welcome email that asks for their Commanders origin story; replies go to the newsletter address, which ImprovMX forwards to you.

**Sending:** every issue carries a one-click unsubscribe header. Resend's free plan allows 100 emails a day, so the send refuses (with a reason) past 90 subscribers rather than mailing half the list. When that happens, it's time to move the send to Resend Broadcasts.

**What Google sees:**
- Posts carry "By Ben" and a full date, link to `about.html`, and have BlogPosting structured data with a clean, text-free photo (`share/clean-*.jpg`, made by `npm run share-cards`).
- Each post can have a `seoTitle` for search results and browser tabs (team and opponent in it); the headline on the page stays the post's `title`.
- Page titles use " | ", not an em dash.
- Pages that only list other people's work (team-sources, national-coverage, social-feed, videos, podcasts, beat-writers, donate) are `noindex` and out of the sitemap. The homepage stays indexed.
- Canonical links and the sitemap use the addresses without `.html`, because that is the form Google picks on its own (Search Console, Oct 15: pages crawled Oct 8 to 11 were indexed without `.html` while the canonicals still had it). Both forms load; the internal links still say `.html`, and that is fine.
- `feed.xml` is your posts only; `river.xml` is every headline.

---

## The 5,000th reader

Whoever's pageview takes the site to 5,000 (and later 10,000 and 25,000) gets a one-time "You're visit #5,000" popup with a "Say hi to Ben" button. It goes to **five-thousand.html**, a short survey: name, where they're reading from, how they found the site, why they read it, how long they've been a fan, what to write about next, anything else, an OK-to-shout-you-out checkbox, and an optional email.

- **The thank-you:** one of the first Burgundy Wire stickers, mailed by you. Readers outside the US get **two, plus a shout-out in the next post** if they tick the box. Only the actual winner sees the sticker offer; anyone else who finds the page can still say hi. Preview the international version with `?milestone=5000&country=DE`.

- **You get an email the moment they send it**, at `ADMIN_TEST_EMAIL` (the same address newsletter tests go to). If they left an email, it's the Reply-To, so you just hit reply. Answers are also kept in the `milestone` blob store and in Netlify's Forms tab.
- **Once only:** the first pageview at or past the mark claims it (`claimMilestone()` in `track.js`), saved as `milestone:5000` in the stats store. Your own visits never count, so it can't be you.
- **If they close the popup,** a slim "You were visit #5,000! Say hi →" bar follows them around the site until they write in or close the bar too.
- **To see it yourself:** add `?milestone=5000` to any page URL. It shows the popup without remembering anything.
- The survey page isn't in the nav, the sitemap or search engines.

---

## The game-week sidebar (Film Room, ref card, Call your shot)

Three boxes added in October 2026, all ideas that came from reading r/Commanders.

### Film Room (top of the video column)

The newest breakdowns, because a fan on the sub asked where any real analysis of the London game was and got told the national shows ignore Washington. Up to four items from the last 10 days, at most three from any one source.

- **Who's in it:** any source with `filmRoom` set in `config/sources.js`. Right now that's Mark Bullock's film reviews (everything except his game threads) and Beltway Football's postgame show. `filmRoomLabel` is the small line under each item.
- **Adding someone:** give their source `filmRoom: true` (every item) or a pattern their titles have to match.

### The ref card (top of the stats column)

Who has the next game and how many flags his crews throw, plus our last game's flags and our season rate.

- **The assignment** comes from Football Zebras, which posts every week's referees on **Tuesday**. Before that the card just says the crew is announced Tuesday.
- **The numbers** come from ESPN: every finished game's referee and both teams' accepted penalties, this season and last. Each game is fetched once and kept in `data/refcrew.json`, so after the first big backfill a nightly run only reads that week's games.
- **Ranks** only include referees with 5 or more games, so a new ref shows his numbers with "too few to rank him yet."
- **Refresh by hand:** `npm run ref-crew`. It's in the nightly job, after team stats.
- **The full page:** `whos-reffing.html` (linked from the card and the footer) has the same numbers plus every game this referee has worked in the two-season window, every game this crew has had with Washington, our flags game by game with each game's referee and result, and every referee in a table (ranked ones first, then the ones with too few games). It's one permanent URL whose title changes with the game ("Who's Reffing Commanders vs. Eagles (Week 8)? ..."), built for the weekly "who's reffing the Commanders game" search, and it's in the sitemap. The tables come from `refCrewPage()` in `src/lib/refcrew.js`, the same pass as the card.
- **Your line for the week:** add one to `config/ref-notes.js`, keyed `"<season>-<week>"` (`'2026-8': '...'`). It shows on the page that week only. Optional.

### Send it to the group chat (end of every post)

A button under each post that opens the phone's share sheet (or copies the link on a desktop). The link carries `?via=share`, so readers it brings in show up in the admin referrers as **Reader share (group chat)**.

**Google Preferred Sources** (readers starring the site so Google shows more of it): not linked yet, because Google's tool doesn't list the site (checked Oct 28). Once a search for theburgundywire.com at google.com/preferences/source finds it, the link to add under the share button and in the Hail Mail footer is `https://www.google.com/preferences/source?q=theburgundywire.com`.

### Call your shot (the reader score poll)

Readers pick the score of the next game. After they vote they see their pick and the crowd's: the typical score (a median, so one 99-0 joker can't move it), the share picking a win, and how many picks are in.

- **Opens and closes on its own:** always the next game, and the form disappears at kickoff. After kickoff the card shows the locked-in crowd pick until the final score lands in the schedule.
- **Your number:** add it to `config/predictions.js` when your pregame post goes up, like `'2026-10-11-NYG': { commanders: 24, opponent: 17 }`. Until then the card says your number drops in the pregame post. The key is the kickoff date and the opponent's abbreviation.
- **Where picks go:** the `predictions` blob store. Each pick is one blob whose name is the pick (`2026-10-11-NYG/24-17/<id>`), so adding up a game is a single listing. `netlify/functions/predictions.js` serves the totals, cached for a minute.
- **One per browser:** remembered in the reader's browser, the same way the newsletter popup remembers a signup. The server only accepts picks for the game that's open, before kickoff.
- **Can't test it locally:** the dev server has no Netlify Functions, so locally you only see the form and "Your call." The crowd numbers only show up on the live site.

#### The season leaderboard (added Oct 13, after week one got zero picks)

- **How readers join:** the card has an optional "Name for the leaderboard" box. Type a name and an optional email box appears ("adds you to Hail Mail"). No name, no board: the pick still counts for the crowd either way.
- **Scoring:** pick'em with a tiebreaker. Most games with the right winner leads; ties are broken by the average points off (your miss on our score plus your miss on theirs). Shown as a record ("2-1") and "±6". A tie game only counts as right if you picked a tie.
- **You're on it automatically:** every game in `config/predictions.js` is your pick, under "Ben." Readers can't take the name; a reader who types Ben shows as "Ben (reader)." Your Giants pick (24-20 against the 27-27 tie) already has you at 0-1. Delete that line if you'd rather start the season at the 49ers.
- **Names are public,** so links and obvious profanity are filtered out automatically (the pick still counts, just not on the board). To pull a name by hand, add it to `HIDDEN_PLAYERS` in `config/predictions.js`.
- **Where it shows:** inside the existing poll card (top five, plus the reader's own row if they're lower, and "In for the 49ers: ..." with names only, no picks, until the game's over). Since Oct 28 the card also links to **`/leaderboard`, the "Call Your Shot" page**: everyone, every scored game with its closest calls, the poll for the open game, and the rules (including the sticker for the season winner). Filled in by `site.js` from the same `predictions?board=season` request, so it never needs a deploy to update. That's the link to post when you want people to try to beat you.
- **Where picks go:** the `leaderboard` blob store, one per name per game (`2026-10-19-SF/jason`), so a second pick under the same name replaces the first. `predictions?board=season` serves the standings, cached for a minute. Final scores come from the schedule, so the board updates after the nightly data run picks up the final.

#### Asking for picks

- **On phones** the same card also appears after the third headline (it's hidden on desktop, where the sidebar copy is already on screen), and the "Call your shot" chip under the headlines jumps to it. Links to `#call-your-shot` land there on a phone.
- **In a pregame post:** add `"pollGame": "2026-10-19-SF"` to the post's JSON. While that game's picks are open, the post ends with the poll ("Call your shot"). Once the game's final, the same spot turns into **"Readers called it"**: the final, the crowd's median, the closest named calls and a link to the standings. Put the same `pollGame` on the post-game Monday post to get that box there too.
- **In Hail Mail:** every issue sent while picks are open gets a small "Call your shot" box under your text, with kickoff time and a link. Nothing to remember. If your issue already links to `#call-your-shot`, it's skipped so it doesn't ask twice.
- **In the Monday corpus:** `npm run monday:corpus` now includes a "Call your shot" section (final, crowd median, closest calls, top five), read from the live site, for the "Readers called it" line in the post.

---

## Video breakdowns ("Press conferences in 60 seconds")

Short written breakdowns of the team's press conferences and podcasts, added Oct 16. Five bullets each, never the transcript itself (the videos are the team's, and the point is to send people to them).

**Where they show up.** Anywhere a video with a breakdown appears, it says so (Ben's ask):
- the headline feed: a gold **Breakdown** tag on the video's card, linking to it on the Videos page
- the sidebar video box: a gold **Breakdown** tag on the card, plus a closed "Read the breakdown" dropdown
- the Videos page: a "Press conferences in 60 seconds" section with every breakdown from the last two weeks, newest first

**How one gets made.** By hand, in a Claude session, because nothing can do it unattended: YouTube refuses transcript requests from build servers (two methods tried Oct 16, both came back empty), and there's no model in the pipeline to summarize anyway. Ben says "do the video notes" (Thursday or Friday of game week is the sweet spot), and Claude:
1. picks the worthwhile uploads from the team's channel (press conferences, Command Center; skip mic'd-up and hype videos)
2. opens each in Ben's Chrome, clicks "Show transcript," and reads the panel (`get_page_text` returns the whole thing)
3. writes five bullets, checks every name against `data/roster.json` (auto-captions spell nicknames phonetically: "Meek"/"Mikey" is Mike Sainristil, "Chig" is Chig Okonkwo, "J-Mack" is Jeremy McNichols), no em dashes
4. adds an entry to `data/video-notes.json`, keyed by the YouTube video id (the `v=` part of the URL): `label` ("Jayden Daniels, Thursday"), `kind` ("Press conference" or "Team podcast"), `minutes`, `writtenAt`, `bullets`
5. previews, and ships when Ben says go

---

## The Email Popup (Subscribe Modal)

- Shows on the 10th, 20th, 30th... visit for a given browser
- Only if the visitor hasn't already subscribed or dismissed it
- Never shows to you when logged into the admin panel
- The floating Hail Mail bar also lets people subscribe any time
- Both disappear permanently once someone subscribes

---

## The Admin Panel

theburgundywire.com/admin. Your own browsing doesn't count in analytics when you're logged in.

| Section | What it does |
|---|---|
| **Quick Links** | One-click to Netlify, GitHub, Resend, Search Console |
| **Traffic** | Pageviews, visitors, sources, countries, devices, week-over-week trend |
| **Recent activity** | The last pageviews in arrival order: time, page, referrer, country/state, device, new or returning |
| **Pipeline** | Collector run history, flagging any stage that has gone quiet |
| **Blog drafts** | Approve or reject drafts |
| **Wire Taps mailbag** | Reader questions |
| **Newsletter** | Subscriber list + send |

### On the analytics

Almost everything is a **counter**, not a log. `track.js` increments buckets: day, month, hour, weekday, path, referrer, country, state, browser, OS, device, language. There are no per-visitor records, and the raw IP on `context.geo` is deliberately never touched.

The one exception is **Recent activity**, a rolling log of the last 200 pageviews. It carries only fields already aggregated elsewhere plus a timestamp. It deliberately does **not** store the `sid`, even though that value is right there in `track.js` — `sid` is a per-tab identifier, and storing it beside a timestamp would turn a list of independent arrivals into a browsable per-visitor session history. If you ever want that, it's a deliberate decision to make, not something to switch on by accident.

### The Pipeline panel is your early warning

When a collector stops working the site doesn't break, it just quietly stops getting new items, and you find out days later because the river looks old. The Pipeline panel reads run history from `state.json` and flags any stage that has gone well past its own observed cadence. Staleness thresholds are derived per stage from its actual run gaps, not hardcoded.

---

## The live ticker

The beat-writer ticker at the top of the page is built into the static HTML like everything else, which meant it was stale exactly when it mattered most, during a game. A reader wrote in about precisely this.

So `site.js` now refreshes it in the browser from **`/api/ticker`** (`netlify/functions/ticker.js`), which fetches the Commanders beat accounts live at request time (not Nicki, who isn't on the mirror; see below).

Things about it worth remembering:

- It **merges** into the rail rather than replacing it. The endpoint only covers the beat accounts, while the built page also carries national insiders from the scheduled collection. Replacing would silently drop them.
- It is cached at the CDN for 60 seconds, which is what stops a busy Sunday hammering the upstream mirror. A thousand readers inside one minute cost one upstream fetch.
- **It fetches fresh every time** through `src/lib/live-social.js`. Until Oct 16 it went through the collectors' `fetchText()`, which remembers every URL it has fetched with no expiry. Fine for a collection run, but a Netlify function stays "warm" between requests, and game-day polling keeps it warm, so `/api/ticker` kept serving its first answer for as long as the instance lived. A reader on r/Commanders noticed the lag. If you ever write another live function, use `live-social.js`, not the collectors.

Every failure path leaves the built-in ticker exactly as rendered: no endpoint, a 503, a parse error, an empty list, or no JavaScript at all.

### The Social Feed page goes live during games

Same idea for the Social Feed page (`social-feed.html`), which some readers use instead of X on game day. From 30 minutes before kickoff to 4 hours after, `site.js` asks **`/.netlify/functions/social-live`** for new posts once a minute and slides any it hasn't shown yet into place, with a gold edge that fades over about 12 seconds. A gold "Live" line under the intro says it's on.

- The game window is worked out at build time (`liveWindowAttrs()` in `templates.js`) and sits on the list as `data-live-from` / `data-live-to`, so a page built hours before kickoff still switches on by itself.
- It only polls while the tab is visible. Outside the window it does nothing.
- The function returns posts already rendered by the same `socialFeedPost()` the page uses, so a live post looks exactly like a built one. Same accounts and same bar (`keepSocialPost()` in `src/lib/social-filter.js`) as the scheduled collection. Nicki's posts still arrive on their own schedule, from the browser scrape on your machine.
- Free: it's a function call cached for a minute at the CDN, not a deploy.
- To preview it any time: add `?live=1` to the Social Feed URL.

---

## Faster tabs and the wide-screen layout (Oct 16)

Two more fixes from the same Reddit thread:

- **Tabs open faster.** Every page has a small `<script type="speculationrules">` (`SPECULATION_RULES` in `templates.js`) that tells Chrome and Edge to fetch a page in the background when you hover or start tapping a link to it, so the click lands on a page that's already downloaded. It's *prefetch* only, never *prerender*: prerendering would run `site.js` on pages nobody actually opened and inflate the visit counts. Admin and function URLs are excluded. Browsers that don't support it (Safari, Firefox) just ignore it.
- **Three columns on wide screens, never four.** At 1400px and wider the sidebar used to split into two columns, which made the homepage four columns plus the ticker. A reader called it too much. Now it's live feed, headlines and one 400px sidebar, and the whole page stops widening at 1640px and centers. On a 1440px laptop the headlines column went from about 424px to 641px. Below 1400px nothing changed.

---

## The Ditch Report

Private NC-17 weekly newsletter for you, Jason, and Chris. Not automated — paste the Slack transcript to Claude and it writes the newsletter. Lives in the conversation, never published to the site.

---

## The Valhalla Feed (stepdad's Vikings site)

Separate repo: github.com/behartless67-a11y/valhalla-feed
Deployed at: candid-gnome-53c779.netlify.app
Updates once daily at 1am Eastern. No AI blog, no newsletter, no live blog — just news headlines and the schedule.

---

## Content Sources

**Team sources** (always relevant, every post shown): Commanders.com, Hogs Haven, Riggo's Rag, ClutchPoints, DC Sports King, WJLA, Commanders YouTube, Nicki Jhabvala (The Athletic, via custom scraper)

**Added October 2026, from what r/Commanders reads:** The Athletic's whole Commanders section (filtered, since it carries league-wide power rankings too; Nicki's own pieces keep her byline because her feed is listed first), Bullock's Film Room (Mark Bullock's Substack film reviews), and Beltway Football (JP Finlay and Mitch Tischler's Monumental Sports Network show, each new episode).

**Added December 2026:** NBC4 Washington (the station's Commanders tag feed, mostly straight local news), the John Keim Report (his own podcast, each episode a card, since ESPN's feed is closed to scripts) and The Hog Sty (a small fan blog and podcast; everything but their college-sports business show). Four shows went on the Podcasts page the same day, as Spotify players: Take Command, John Keim Report, Trap or Dive and The Al Galdi Podcast. Three of those can't be river sources because their feeds have no page per episode to link to.

**National sources** (filtered to Commanders-relevant only): Pro Football Talk, ESPN, Yahoo Sports, CBS Sports

**Social/ticker** (beat reporters via a Mastodon bridge, because X has no usable free read API): JP Finlay, Ben Standig, John Keim, Tashan Reed, Scott Abraham, Nicki Jhabvala, and the team account

**r/Commanders** (`src/lib/reddit.js`): deliberately **never rendered on the site**. Two Atom feeds accumulate across runs into `data/reddit.json` and feed the Monday post's fan-reaction section only. The feeds carry no score or upvotes, so nothing can be sorted by quality, only recency — an unfiltered "latest from the sub" widget would put a meme next to an injury report under your name. It's opinion, never a source for a factual claim, and no usernames are ever quoted.

Hogs Haven and ClutchPoints are excluded from the Monday corpus specifically (`EXCLUDED_SOURCE_IDS` in `src/digest/monday-generate.js`).

### The one collector that does NOT run in GitHub Actions

**Nicki Jhabvala** isn't carried by the Mastodon bridge, so she comes through `npm run x-scrape`, which drives a real logged-in Chrome. That can't run on a CI runner, so it runs on **your work machine** via Task Scheduler, every 2 hours. It reports to the Pipeline panel as the `social-browser` stage. Since Oct 22 it only commits; her new posts go live with the next nightly build (within about 4 hours), not on their own deploy.

This means the Pipeline panel will flag `social-browser` as stale any time that machine is off, asleep, or you're away for a weekend. That's expected, not a bug.

To run it on a second machine, do the one-time setup in `docs/x-browser-scraping.md` first — the dedicated Chrome profile has to be logged in on *that* machine. Without it the scrape runs, finds a logged-out X, and reports `0 fetched` with `sessionExpired: false`, which looks like "nothing new" rather than "not logged in." Worth knowing when the numbers look fine but nothing ever arrives.

---

## Key Files

| File | What it does |
|---|---|
| `config/sources.js` | All RSS sources and their settings |
| `config/social.js` | Beat writer social accounts for the ticker |
| `config/local-spots.js` | Cville bars and spots for the local page |
| `config/hero-images.js` | Rotating hero images |
| `config/broadcast-urls.js` | Hand-verified network → watch-live URLs |
| `config/predictions.js` | Your own score for each game (shown under the reader poll and scored on the leaderboard), plus names to hide from the board |
| `config/ref-notes.js` | Your optional one-liner on the week's referee, keyed `"<season>-<week>"`, shown on whos-reffing.html that week |
| `src/lib/refcrew.js` | Ref crew card: Football Zebras assignment + ESPN flag counts |
| `src/lib/predictions.js` | Reader poll: which game is open, the pick format, the crowd math, the leaderboard scoring and name filter |
| `netlify/functions/predictions.js` | The crowd's pick for a game, and the season leaderboard, for the poll card |
| `src/site/templates.js` | Every page's markup, including the admin panel |
| `src/site/assets/site.js` | All client-side JS: relative timestamps, live ticker, reveals |
| `src/lib/reddit.js` | r/Commanders collector (Monday post only) |
| `src/lib/teamstats.js` | Team offense/defense totals and ranks |
| `src/digest/monday-generate.js` | Monday post: corpus, briefing export, generator |
| `src/digest/monday-prompt.js` | Monday voice and hard rules |
| `src/digest/originals.js` | Hand-written posts + scheduled publishing |
| `netlify/functions/ticker.js` | Live beat-writer posts (`/api/ticker`) |
| `netlify/functions/track.js` | Analytics beacon handler |
| `netlify/functions/admin-pipeline.js` | Collector health for the admin panel |
| `netlify/functions/submission-created.js` | Captures newsletter signups **and** Wire Taps questions |
| `netlify/functions/newsletter-send.js` | Hail Mail send function and email template |
| `data/originals/` | Hand-written blog posts |
| `data/mondays/` | "A Case of the Mondays" posts and briefings |
| `data/digests/` | Weekly recap drafts (not currently generated) |
| `scheduled-post.ps1` | Retired Oct 28, 2026: a no-op that disables its own Task Scheduler jobs. See `docs/retire-work-pc-tasks.md` |

---

## Useful commands

```
npm run build          # rebuild dist/
npm run serve          # preview locally on :8080
npm run monday:corpus  # write this week's Monday briefing
npm run monday:list    # see all Monday posts and their status
npm run publish-due    # publish any scheduled post whose time has passed
npm run share-cards    # make link-preview cards (add a slug or date for one post)
npm run collect        # fetch news now
npm run team-stats     # refresh the Team Stats widget
npm run ref-crew       # refresh the ref card (next game's referee + flag counts)
npm run reddit         # top up the r/Commanders cache
npm run doctor         # check source health
```

---

## If Something Breaks

- **Site not updating:** Check the Pipeline panel first, then the GitHub Actions tab. A failed commit step usually means a push race (see above).
- **Stats or standings look like last week:** Something in `nightly.yml` failed, or a run was skipped. Trigger it by hand: `gh workflow run "Nightly build"`.
- **Admin panel won't log in:** Clear browser cookies for theburgundywire.com and try again.
- **A post won't publish:** Check its `status` is `published` (or `scheduled` with a past `publishedAt`), and that the file is in the right folder.
- **Email not arriving:** Check Resend logs. If it shows delivered, check spam.
- **Wrong content on site:** `SITE_URL=https://theburgundywire.com npm run build` then `npx netlify deploy --prod --dir=dist`
- **`npm run digest` / `monday` / `preview` / `live` fail with a 401:** Expected. There's no model API account. See the top of this document.
