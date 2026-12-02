import { getStore } from '@netlify/blobs';
import { TZ } from '../../src/lib/dates.js';
import { isAuthorized } from './_auth.js';

/**
 * Fired by two tiny beacons in site.js — the only way to get real traffic
 * numbers without a paid analytics add-on or a third-party script, since
 * Netlify's own CDN logs aren't exposed to a site owner on this plan.
 * "Basic statistics," deliberately: a running total, day/month/hour/weekday
 * trends, same-day and ever-returning visitor counts, an all-time top path
 * list, where traffic actually comes from, which sources readers click
 * through to read, and a rough browser/OS/device/language split — not a
 * replacement for real analytics tooling.
 *
 * Two event shapes share this one endpoint rather than two separate
 * functions, distinguished by `type`:
 *   - a pageview (default, `type` omitted) — { path, referrer, sid, returning, viewportWidth },
 *     plus `webdriver` and `alive` (see the `quiet:` counters in the handler)
 *   - an outbound click (`type: 'outbound'`) — { sourceId }
 * A single endpoint keeps the beacon wiring in site.js to one URL and lets
 * both share the underlying bump() helper and store.
 *
 * Every bucketing decision here — referrer, browser, OS, device, language —
 * happens server-side off signals the browser already sends (a header) or a
 * raw number the client has no reason to lie about (viewport width), rather
 * than trusting a pre-labeled string from the client. That keeps the set of
 * possible Blobs keys bounded and predictable no matter what a browser
 * extension or a stray script sends in.
 */

const MAX_LEN = 200;

/**
 * How many pageviews the activity feed keeps. Deliberately small: it answers
 * "who is on the site right now and where are they from," which is a
 * question about the last hour or two, not a log to mine later. It's also
 * one blob rewritten on every pageview, so the cap is what stops that write
 * growing without bound.
 */
const RECENT_MAX = 200;

/**
 * The same kind of feed for visits that were set aside as likely crawlers
 * (see `quiet:` in the handler). Shorter, because it only has to show who
 * is being set aside and from where, so a wrong call can be spotted.
 */
const QUIET_RECENT_MAX = 100;

/**
 * Recognizable referring sites get a friendly label instead of their raw
 * hostname, matched on the registrable domain so a mobile subdomain
 * (m.facebook.com) or a link-shortener host (t.co) still lands in the right
 * bucket. Anything unmatched falls through to its own bare hostname — still
 * useful (a specific blog linking in is worth knowing), just not worth
 * hand-mapping every possible one up front.
 */
const REFERRER_LABELS = [
  [/(^|\.)google\.[a-z.]+$/i, 'Google'],
  [/(^|\.)bing\.com$/i, 'Bing'],
  [/(^|\.)duckduckgo\.com$/i, 'DuckDuckGo'],
  [/(^|\.)yahoo\.com$/i, 'Yahoo'],
  [/^t\.co$|(^|\.)twitter\.com$|(^|\.)x\.com$/i, 'X (Twitter)'],
  [/(^|\.)reddit\.com$/i, 'Reddit'],
  [/(^|\.)facebook\.com$/i, 'Facebook'],
  [/(^|\.)instagram\.com$/i, 'Instagram'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/i, 'LinkedIn'],
  [/(^|\.)discord(app)?\.com$/i, 'Discord'],
  [/(^|\.)flipboard\.com$/i, 'Flipboard'],
  [/^t\.me$/i, 'Telegram'],
  [/(^|\.)bsky\.app$/i, 'Bluesky'],
  [/(^|\.)threads\.(net|com)$/i, 'Threads'],
  [/(^|\.)hogshaven\.com$/i, 'Hogs Haven'],
  [/(^|\.)bgobsession\.com$/i, 'BGO'],
  [/(^|\.)thewarpath\.net$/i, 'The Warpath'],
  // Reddit's Android app sends its package name as the referrer host.
  [/^com\.reddit\.frontpage$/i, 'Reddit'],
];

/**
 * Tagged links (`?via=reddit` on a link Ben shares) name their own source, so
 * they win over the referrer. Most of the "Direct / no referrer" bucket is
 * people arriving from apps (Reddit's, Slack, iMessage) that send no referrer
 * at all, and a tag is the only way to tell those apart. Known tags land in the
 * same bucket as the matching referrer, so "Reddit" means Reddit either way;
 * an unknown tag still gets its own bucket rather than being thrown away.
 */
const VIA_LABELS = {
  reddit: 'Reddit',
  hh: 'Hogs Haven',
  warpath: 'The Warpath',
  bgo: 'BGO',
  x: 'X (Twitter)',
  bsky: 'Bluesky',
  threads: 'Threads',
  hogwaller: 'Högwaller (QR code)',
  sticker: 'Sticker (QR code)',
  hailmail: 'Hail Mail email',
  // "hailmail" letter-swapped (a→b, h→u, i→v, l→y, m→z). Some subscriber's
  // mail system rewrites the query on its way through; first seen on the
  // Oct 30 send, 12 visits landing on exactly that issue's links.
  ubvyzbvy: 'Hail Mail email',
  podcast: 'Podcast mention',
  // Links Ben hands out himself in texts and Slack. Both apps open links in an
  // in-app browser with no referrer, so without a tag they land in "Direct".
  text: 'Text message',
  slack: 'Slack',
  // The "Send it to the group chat" button at the end of a post (postShare()
  // in templates.js): a reader passing a link along, not Ben.
  share: 'Reader share (group chat)',
};

function viaBucket(raw) {
  const tag = String(raw || '').toLowerCase().trim();
  if (!/^[a-z0-9-]{1,24}$/.test(tag)) return null;
  return VIA_LABELS[tag] || `Tagged: ${tag}`;
}

/**
 * Returns a display label, or null when the click shouldn't be counted as a
 * referral at all — an empty/missing referrer (typed URL, bookmark, most
 * in-app browsers) is a real "direct" visit, but a referrer pointing back at
 * this same site is just a reader clicking from the river to a Blog post; that's
 * internal navigation, not a traffic source, so it's excluded rather than
 * inflating a "Direct" bucket that's supposed to mean something specific.
 */
function referrerBucket(rawReferrer, requestHost) {
  if (!rawReferrer) return 'Direct / no referrer';
  let url;
  try {
    url = new URL(rawReferrer);
  } catch {
    return 'Direct / no referrer';
  }
  const host = url.hostname.replace(/^www\./, '');
  const ownHost = String(requestHost || '').replace(/^www\./, '');
  if (ownHost && host === ownHost) return null;
  for (const [pattern, label] of REFERRER_LABELS) {
    if (pattern.test(host)) return label;
  }
  return host;
}

/**
 * The crawler's name when the User-Agent says it's one, else null. Ordered so
 * the specific names win over the generic "bot"/"crawler" catch-alls, which
 * are there for the long tail. Pure UA matching: a crawler pretending to be a
 * normal phone still gets through, which is why `recent` also records the
 * browser and OS, so the leftovers can be spotted by eye.
 */
const BOT_PATTERNS = [
  ['Googlebot', /Googlebot|Google-InspectionTool|GoogleOther|AdsBot-Google|Mediapartners-Google|Google-Extended|APIs-Google/i],
  ['Bing', /bingbot|BingPreview|msnbot|adidxbot/i],
  ['Apple', /Applebot/i],
  ['DuckDuckGo', /DuckDuckBot|DuckAssistBot/i],
  ['Yandex', /YandexBot|YandexRender/i],
  ['Baidu', /Baiduspider/i],
  ['OpenAI', /GPTBot|ChatGPT-User|OAI-SearchBot/i],
  ['Anthropic', /ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai/i],
  ['Perplexity', /PerplexityBot|Perplexity-User/i],
  ['Common Crawl', /CCBot/i],
  ['ByteDance', /Bytespider/i],
  ['Meta', /facebookexternalhit|meta-externalagent|FacebookBot/i],
  ['SEO tools', /AhrefsBot|SemrushBot|MJ12bot|DotBot|PetalBot|SeznamBot|DataForSeoBot/i],
  ['Headless browser', /HeadlessChrome|PhantomJS|Puppeteer|Playwright|Lighthouse|Chrome-Lighthouse/i],
  ['Other bot', /bot\b|bot\/|crawler|spider|scraper|slurp|preview|fetch|monitor|python|curl|wget|axios|node-fetch|go-http-client|java\//i],
];

function botFamily(ua) {
  const s = String(ua || '');
  if (!s) return 'No user agent';
  for (const [name, re] of BOT_PATTERNS) if (re.test(s)) return name;
  return null;
}

/**
 * Coarse browser/OS names off the User-Agent header every request already
 * sends — no client code needed. Order matters: Edge and Opera both carry a
 * "Chrome/" token for compatibility, and iOS Chrome (CriOS) carries "Safari/"
 * too, so the specific tokens are checked before the generic ones they'd
 * otherwise be swallowed by.
 */
function parseUserAgent(ua) {
  const s = String(ua || '');
  let browser = 'Other';
  if (/Edg\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/Firefox\//.test(s)) browser = 'Firefox';
  else if (/CriOS\//.test(s)) browser = 'Chrome';
  else if (/Chrome\//.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s)) browser = 'Safari';

  let os = 'Other';
  if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
  else if (/Android/.test(s)) os = 'Android';
  else if (/Windows/.test(s)) os = 'Windows';
  else if (/Macintosh|Mac OS X/.test(s)) os = 'macOS';
  else if (/Linux/.test(s)) os = 'Linux';

  return { browser, os };
}

/**
 * Matches the site's own responsive breakpoints (see site.css — 640px is the
 * phone-nav-dropdown cutoff, 900px is where the sidebar becomes two columns,
 * 1400px is where the video/schedule rail itself goes two-across), so this
 * answers "how many readers see the layout the mobile-specific CSS was
 * written for" rather than an arbitrary phone/tablet/desktop split that
 * doesn't line up with any real decision this site has made.
 *
 * Returns null on a missing/invalid width rather than guessing — the caller
 * skips the counter entirely for that pageview instead of miscounting it.
 */
function deviceBucket(rawWidth) {
  const width = Number(rawWidth);
  if (!Number.isFinite(width) || width <= 0) return null;
  if (width <= 640) return 'Phone';
  if (width <= 899) return 'Tablet';
  if (width <= 1399) return 'Desktop';
  return 'Wide desktop';
}

/**
 * Only the primary language subtag ("en" out of "en-US"), not the full
 * Accept-Language header — a full header (with its exact ordering and
 * quality values) is specific enough to help fingerprint a browser; the
 * primary subtag alone is not, and a rough "how many non-English readers
 * does this get" is genuinely useful for an English-only site while the raw
 * header buys nothing more for that question.
 */
const LANGUAGE_NAMES = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese',
  it: 'Italian', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', ru: 'Russian',
  ar: 'Arabic', nl: 'Dutch', pl: 'Polish', tr: 'Turkish', hi: 'Hindi',
};

function languageBucket(acceptLanguage) {
  if (!acceptLanguage) return 'Unknown';
  const primary = acceptLanguage.split(',')[0].split(';')[0].trim().split('-')[0].toLowerCase();
  return LANGUAGE_NAMES[primary] || primary.toUpperCase() || 'Unknown';
}

/**
 * Hour (00-23) and weekday, in the site's own timezone rather than UTC —
 * "when do readers show up" is only useful measured against the clock they
 * actually keep. Uses Intl rather than hand-rolled offset math, same as the
 * site's own date formatting in src/lib/dates.js.
 */
function hourAndWeekday(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const hour = String(parseInt(parts.find((p) => p.type === 'hour').value, 10)).padStart(2, '0');
  const weekday = parts.find((p) => p.type === 'weekday').value;
  return { hour, weekday };
}

/**
 * The Monday that starts this date's week, as YYYY-MM-DD, in the site's
 * timezone. It's the name of a "cohort": everyone whose first visit fell in
 * that week, for the admin page's "Do new readers come back?" table.
 */
function weekStart(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  const back = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday'));
  return new Date(Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day')) - back))
    .toISOString().slice(0, 10);
}

/**
 * Pageview counts Ben wants to meet the reader behind. Whoever's pageview
 * first reaches one gets a "you're visit #5,000" hello and an invitation to
 * write in (celebrateMilestone() in site.js, five-thousand.html). Only marks
 * still ahead of the counter belong here: a mark already passed would be
 * claimed by the next random pageview and congratulate the wrong person.
 */
const MILESTONES = [5000, 10000, 25000];

/**
 * The mark this pageview claims, or null. "First pageview at or past the
 * mark," not "exactly the mark," because bump() is read-then-write and two
 * concurrent pageviews can land on the same count or skip one. The claim
 * blob is what makes it once-only. Same race as bump() itself: two
 * simultaneous claims could both win, which at worst means two readers get
 * thanked.
 */
async function claimMilestone(store, total, detail) {
  const mark = MILESTONES.filter((m) => total >= m).pop();
  if (!mark) return null;
  const key = `milestone:${mark}`;
  const already = await store.get(key, { type: 'json' }).catch(() => null);
  if (already) return null;
  await store.setJSON(key, { mark, total, claimedAt: new Date().toISOString(), ...detail });
  return mark;
}

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  // Reject requests that didn't come from our own site. Checks the Origin
  // header (set by browsers on cross-origin fetches) and falls back to
  // Referer for older clients. Both are spoofable by a determined attacker,
  // but they block the casual "curl this endpoint 10,000 times" scenario
  // that would inflate the stats without this check. Absent headers (e.g.
  // from a same-origin fetch on the page itself) are allowed through.
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const host = req.headers.get('host') || '';
  const allowed = ['theburgundywire.com', 'localhost'];
  if (origin) {
    const originHost = new URL(origin).hostname;
    if (!allowed.some((h) => originHost === h || originHost.endsWith('.' + h))) {
      return new Response('Forbidden', { status: 403 });
    }
  } else if (referer) {
    const refHost = new URL(referer).hostname;
    if (!allowed.some((h) => refHost === h || refHost.endsWith('.' + h))) {
      return new Response('Forbidden', { status: 403 });
    }
  }

  // Ben's own browsing doesn't count: either a live admin session, or the
  // year-long bw_owner marker the admin page sets (see loadStats() in the
  // admin page script). Checked here, not in site.js, because the session
  // cookie is HttpOnly. site.js used to look for it in document.cookie, where
  // it can never appear, so until Oct 16 every one of Ben's pageviews was
  // counted, and the 5,000th visit could in principle have been his. (It
  // wasn't: his Chrome has no bw_milestone.)
  const cookies = req.headers.get('cookie') || '';
  if (isAuthorized(req) || /(?:^|;\s*)bw_owner=1(?:;|$)/.test(cookies)) {
    return new Response(JSON.stringify({ country: null, milestone: null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const body = await req.json().catch(() => ({}));
  const store = getStore('site-stats');

  // Crawlers that run the page's JavaScript (Googlebot renders every page it
  // indexes, as a phone) send this beacon like a reader would. From Nov 9,
  // 2026 they were most of the "traffic": one page each, all hours of the
  // night, from data-center states, never returning. They are tallied under
  // their own `bot:<name>` counter, so we can see who they are, and kept out
  // of every reader number.
  const botName = botFamily(req.headers.get('user-agent'));
  if (botName) {
    const botKey = `bot:${encodeURIComponent(botName)}`;
    const seen = Number((await store.get(botKey, { type: 'text' })) || '0');
    await store.set(botKey, String(seen + 1));
    return new Response(JSON.stringify({ country: null, milestone: null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  // Read-then-write, same as the rest of this file — Blobs has no atomic
  // increment, and at this site's traffic volume the occasional lost count
  // under concurrent requests is the same acceptable-and-already-present risk
  // the original single-counter version of this function carried.
  const bump = async (key) => {
    const current = Number((await store.get(key, { type: 'text' })) || '0');
    await store.set(key, String(current + 1));
    return current + 1;
  };

  if (body.type === 'outbound') {
    const sourceId = typeof body.sourceId === 'string' ? body.sourceId.slice(0, MAX_LEN) : null;
    if (!sourceId) return new Response(null, { status: 204 });
    await Promise.all([bump('outboundTotal'), bump(`outbound:${encodeURIComponent(sourceId)}`)]);
    return new Response(null, { status: 204 });
  }

  const path = typeof body.path === 'string' ? body.path.slice(0, MAX_LEN) : '/';
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const month = day.slice(0, 7);

  const bucket = viaBucket(body.via) || referrerBucket(
    typeof body.referrer === 'string' ? body.referrer.slice(0, MAX_LEN) : '',
    req.headers.get('host'),
  );
  const { browser, os } = parseUserAgent(req.headers.get('user-agent'));
  const device = deviceBucket(body.viewportWidth);
  // Where the request came from, as Netlify resolved it. The long note on
  // what is and isn't kept sits further down, where the counters are bumped.
  const geo = context?.geo;
  const done = (payload) => new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

  // A browser being driven by a script says so (navigator.webdriver), and
  // site.js passes that along. Same treatment as a crawler that names itself
  // in its User-Agent: its own bot counter, and no reader numbers.
  if (body.webdriver === true) {
    await bump(`bot:${encodeURIComponent('Automated browser')}`);
    return done({ country: null, milestone: null });
  }

  // Crawlers that pose as ordinary browsers get past botFamily(). In late
  // Nov 2026 about seven a day came from Singapore and China: always a first
  // visit, never a referrer, one page each, a different "device" every time.
  // Blocking by country would also turn away a real fan there, so the test is
  // behavior, not place. A first visit with no referrer and no tag is set
  // aside under `quiet:` until the page reports a sign of life (a mouse move,
  // a touch, a key press; see the beacon in site.js). Then the page sends the
  // same view again with `alive`, and it is counted in full below. Returning
  // readers and anyone who followed a link are counted right away, as before.
  // The country still goes back, so a real reader abroad gets their hello
  // without having to prove anything first.
  const firstDirect = !body.returning && bucket === 'Direct / no referrer';
  if (firstDirect && body.alive !== true) {
    const quietRecent = (await store.get('quiet:recent', { type: 'json' }).catch(() => null)) || [];
    quietRecent.unshift({
      at: now.toISOString(),
      path,
      country: geo?.country?.name || null,
      state: geo?.subdivision?.name || null,
      device,
      browser,
      os,
    });
    const quietTasks = [
      bump('quiet:total'),
      bump(`quiet:day:${day}`),
      store.setJSON('quiet:recent', quietRecent.slice(0, QUIET_RECENT_MAX)),
    ];
    if (geo?.country?.name) quietTasks.push(bump(`quiet:country:${encodeURIComponent(geo.country.name)}`));
    await Promise.all(quietTasks);
    return done({ country: geo?.country?.code || null, milestone: null, cohort: null, pending: true });
  }

  const tasks = [
    bump('total'),
    bump(`day:${day}`),
    bump(`path:${encodeURIComponent(path)}`),
    // A direct forward-written counter, not a sum of 30 daily counters read
    // back later — a year of history is 12 cheap reads this way instead of
    // ~365, at the cost of one extra bump() here.
    bump(`month:${month}`),
  ];

  // A set-aside first visit that turned out to be a person. Counted so the
  // admin page can show how many of the quiet ones were real.
  if (firstDirect) tasks.push(bump('quiet:confirmed'));

  if (bucket) tasks.push(bump(`ref:${encodeURIComponent(bucket)}`));

  tasks.push(bump(`browser:${browser}`), bump(`os:${os}`));

  if (device) tasks.push(bump(`device:${device}`));

  tasks.push(bump(`lang:${languageBucket(req.headers.get('accept-language'))}`));

  const { hour, weekday } = hourAndWeekday(now);
  tasks.push(bump(`hour:${hour}`), bump(`dow:${weekday}`));

  // Netlify resolves this from the request's IP at the edge and hands the
  // Function only the derived place-name fields — country/subdivision(state)
  // name and code, city, coordinates, postal code — not a separate lookup
  // this code has to make. context.ip (the raw address) is available on the
  // same object and is deliberately never touched here or written anywhere:
  // country/state is a coarse-enough bucket to be a reasonable thing to
  // aggregate, the address it was derived from is not, and the whole point
  // of this file has been to never store anything that specific. Subdivision
  // is skipped without a country ("state" isn't a meaningful bucket on its
  // own — Virginia and a same-named subdivision in another country would
  // collide) and geo itself is skipped entirely when Netlify doesn't supply
  // it (some local/CI requests won't have it), rather than bumping a
  // misleading "Unknown".
  if (geo?.country?.name) {
    tasks.push(bump(`country:${encodeURIComponent(geo.country.name)}`));
    if (geo.subdivision?.name) {
      tasks.push(bump(`state:${encodeURIComponent(`${geo.subdivision.name}, ${geo.country.code || geo.country.name}`)}`));
    }
  }

  // Ever-returning vs. new — see the localStorage flag in site.js. Two
  // all-time running totals, same shape as `total` itself; no per-visitor
  // record is kept, just which of two buckets this one pageview falls into.
  tasks.push(bump(body.returning ? 'visitor:return' : 'visitor:new'));

  // Do new readers come back? (Added Nov 15, 2026.) Two counters per week,
  // and still nothing per reader: `cohort:<monday>:new` counts browsers
  // whose first visit ever fell in that week, and `cohort:<monday>:back`
  // counts the ones that later returned on another day. The browser keeps
  // its own week (see visitorState() in site.js) and sends it back exactly
  // once. The week it names must already have a :new counter, so a made-up
  // value can't create keys of its own.
  let cohort = null;
  if (body.firstVisit === true && !body.returning) {
    cohort = weekStart(now);
    tasks.push(bump(`cohort:${cohort}:new`));
  } else if (typeof body.cameBackFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.cameBackFrom)) {
    const known = await store.get(`cohort:${body.cameBackFrom}:new`, { type: 'text' }).catch(() => null);
    if (known) tasks.push(bump(`cohort:${body.cameBackFrom}:back`));
  }

  // Unique-visitor count for today, deduped against a per-day session-id set
  // rather than a persistent cookie — `sid` (see site.js) lives in
  // sessionStorage, so it identifies "this browser tab today," never a
  // person across visits, and nothing here can turn it back into one: it's a
  // client-generated random string with no other data attached. (Separate
  // from the returning-visitor flag above, which is the opposite lifetime —
  // that one deliberately does outlive the tab, this one deliberately
  // doesn't; see the comments in site.js for why both exist.)
  //
  // The set itself (`visitors:<date>`) is read-modify-written per pageview,
  // same non-atomic tradeoff as bump() above, and is never pruned — it's
  // written once a day per date and only ever read back on that same date, so
  // old ones just sit unused. Acceptable at this site's scale; revisit if
  // storage ever becomes a real cost.
  const sid = typeof body.sid === 'string' ? body.sid.slice(0, 100) : null;
  if (sid) {
    const visitorsKey = `visitors:${day}`;
    const seen = (await store.get(visitorsKey, { type: 'json' }).catch(() => null)) || [];
    if (!seen.includes(sid)) {
      seen.push(sid);
      tasks.push(store.setJSON(visitorsKey, seen), bump(`day:${day}:uniques`));
    }
  }

  // A rolling log of the last RECENT_MAX pageviews, for the admin panel's
  // activity feed. Everything above this point is a counter, which can say
  // how many readers came from Sweden but never that one arrived four
  // minutes ago and went straight to the Monday post. That ordering is the
  // whole point of the feed.
  //
  // Each entry holds only fields this file already aggregates: the same
  // referrer, country/state, and device buckets, plus the path and a
  // timestamp. No sid, no IP, no city. The sid in particular is deliberately
  // left out even though it's right there in scope — it's a per-tab value,
  // so writing it next to a timestamp would turn a list of independent
  // arrivals into a browsable per-visitor session history, which is a
  // different and much more identifying thing than this set out to be.
  const recent = (await store.get('recent', { type: 'json' }).catch(() => null)) || [];
  recent.unshift({
    at: now.toISOString(),
    path,
    // `bucket` is null when the referrer is this same site (see
    // referrerBucket). That's excluded from the traffic-source counters
    // because it isn't a source, but in a feed it's worth seeing: it's a
    // reader moving from the river into a post.
    referrer: bucket || 'On-site link',
    country: geo?.country?.name || null,
    state: geo?.subdivision?.name || null,
    device,
    // Same coarse buckets as the browser:/os: counters above. Here so a
    // crawler that slips past botFamily() can still be spotted in the feed.
    browser,
    os,
    returning: !!body.returning,
  });
  tasks.push(store.setJSON('recent', recent.slice(0, RECENT_MAX)));

  const [newTotal] = await Promise.all(tasks);
  const milestone = await claimMilestone(store, newTotal, { path, country: geo?.country?.name || null });
  // The country code goes back to the page that asked, and nowhere else: it's
  // what lets site.js say hello to a reader outside the US in their own
  // language (see assets/abroad.js). It was already derived above for the
  // counters; returning it stores nothing new. `milestone` is set on exactly
  // one pageview per mark (see claimMilestone() below), and site.js greets
  // that reader.
  // `cohort` is only set on a browser's first pageview: the week it gets to
  // remember, so it can say which week it belongs to if it comes back.
  return new Response(JSON.stringify({ country: geo?.country?.code || null, milestone, cohort }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
};
