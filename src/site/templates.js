import { escapeHtml, cleanExcerpt } from '../lib/text.js';
import { relativeLabel, formatDateTime, formatDate, formatLongDate, parseGameTime, formatGameDateTime, rfc822 } from '../lib/dates.js';
import { linkPlayers } from '../lib/roster-links.js';
import { SOCIAL_ACCOUNTS } from '../../config/social.js';
import { SOURCES } from '../../config/sources.js';
import { BROADCAST_URLS } from '../../config/broadcast-urls.js';

/**
 * Tab switches that feel instant (a reader on r/Commanders, Oct 16: "every
 * time you change a tab it does a full page load"). Speculation rules tell
 * Chrome and Edge to fetch a same-site page as soon as the pointer rests on
 * a link to it, so the click lands on a page that is already downloaded.
 * Browsers without support ignore the tag, and nothing else changes: still
 * plain static pages, no single-page app.
 *
 * Prefetch, never prerender: a prerendered page runs site.js, which would
 * count a pageview for a page nobody opened. The admin page, the Functions
 * and new-tab links (every outbound link) are left out.
 */
const SPECULATION_RULES = `<script type="speculationrules">${JSON.stringify({
  prefetch: [{
    where: { and: [
      { href_matches: '/*' },
      { not: { href_matches: '/admin*' } },
      { not: { href_matches: '/.netlify/*' } },
      { not: { selector_matches: '[target=_blank]' } },
    ] },
    eagerness: 'moderate',
  }],
})}</script>`;

// Every Blog-tab post type (digest, preview, original, Monday recap) shares
// this one label/class — 'blog'/'original'/'monday' stay distinct as
// `category` values (blogRiverItems() still tags each type separately, in
// case anything else ever needs to tell them apart), but a reader on the
// river only ever needs to know "this is one of the site's own posts," not
// which of four flavors. Fixed 2026-08-31 after the Monday recap's full-
// phrase badge ("A Case of the Mondays") sat visibly wider than every other
// terse, 1-2-word badge next to it in the same river.
const CATEGORY_LABEL = { team: 'Team Source', league: 'National Coverage', blog: 'Blog', original: 'Blog', monday: 'Blog' };
const CATEGORY_BADGE_CLASS = { team: 'badge-team', league: 'badge-national', blog: 'badge-blog', original: 'badge-blog', monday: 'badge-blog' };
const PAYWALLED_SOURCE_IDS = new Set(SOURCES.filter((s) => s.paywalled).map((s) => s.id));

/**
 * A page's one public address: the homepage is "/", everything else drops
 * ".html". The canonical tags, og:url, the structured data, the feed and the
 * sitemap all come from here.
 *
 * Extensionless because that's the form Google itself picks. Netlify serves
 * both /x and /x.html with a 200, and Search Console (checked Oct 15) showed
 * Google indexing /blog, /cville, /hail-mail and the CRT post without the
 * ".html" from crawls on Oct 8 to 11, while every canonical still said
 * ".html". The one page it flagged, "Duplicate, Google chose different
 * canonical than user" (first seen Oct 10), was a post declaring /x.html
 * where Google had chosen /x. Declaring the form Google already prefers is
 * what clears that. (On Oct 15 this briefly went back to ".html" on the
 * theory that the internal links, which all say ".html", should win. Google's
 * own choices said otherwise.) The internal links can stay as they are:
 * Google resolves them to the same page either way.
 */
export function canonicalUrl(siteUrl, path = '') {
  if (!path || path === 'index.html') return `${siteUrl}/`;
  return `${siteUrl}/${path.replace(/\.html$/, '')}`;
}

/**
 * Who writes the posts, for the byline, the author page and the structured
 * data. First name only: Ben's last name appears nowhere on the site, and that
 * stays his call (see about.html for the bio he approved).
 */
const AUTHOR = { name: 'Ben', path: 'about.html' };

function jsonLdScript(data) {
  // "<" escaped so nothing in a title or summary can close the script tag.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/**
 * The homepage's own structured data: the site's name, so Google can show
 * "The Burgundy Wire" rather than the bare domain in results. Homepage only,
 * per Google's site-name guidance.
 */
function websiteJsonLd(siteName, siteUrl) {
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteName,
    alternateName: 'theburgundywire.com',
    url: `${siteUrl}/`,
  });
}

/**
 * The river filter pages (team-sources, national-coverage) and the other
 * pages that only list other people's work stay out of search results, so
 * Google judges the site by Ben's writing rather than by a compilation of
 * headlines (its scraping policy names sites "dedicated to compiling
 * content"). `follow`, so the links on them still count. The homepage is the
 * exception: it's what brand searches land on. See docs/viewership-deep-dive.md.
 */
const RIVER_NOINDEX = '<meta name="robots" content="noindex, follow">';

/**
 * A post's structured data: a BlogPosting with the author, both dates and the
 * clean, text-free photo Google Discover asks for (the share card with the
 * headline on it stays the Facebook/X preview). `image` is the share-card
 * manifest entry; its `clean` file is the same crop without the type.
 */
function blogPostingJsonLd({ headline, description, siteUrl, path, publishedAt, modifiedAt, image }) {
  const images = [];
  if (image?.clean) images.push(`${siteUrl}/${image.clean}`);
  else if (image?.file) images.push(`${siteUrl}/${image.file}`);
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: String(headline).slice(0, 110),
    description,
    mainEntityOfPage: canonicalUrl(siteUrl, path),
    datePublished: publishedAt,
    dateModified: modifiedAt || publishedAt,
    ...(images.length ? { image: images } : {}),
    author: { '@type': 'Person', name: AUTHOR.name, url: canonicalUrl(siteUrl, AUTHOR.path) },
    publisher: { '@type': 'Organization', name: 'The Burgundy Wire', logo: { '@type': 'ImageObject', url: `${siteUrl}/icon-512.png` } },
  });
}

/** "By Ben · October 8, 2026" under a post's headline, the author linked to his page. */
function postByline(iso) {
  const date = formatLongDate(iso);
  // class="post-date": site.js turns every other <time> into "3h ago", and an
  // article's date has to stay a date (it's what the structured data says).
  return `<p class="post-byline">By <a href="${AUTHOR.path}" rel="author">${escapeHtml(AUTHOR.name)}</a>${date ? ` &middot; <time class="post-date" datetime="${escapeHtml(iso)}">${escapeHtml(date)}</time>` : ''}</p>`;
}

/**
 * Open Graph / Twitter Card tags — without these, a pasted link (Slack,
 * Teams, iMessage, etc.) shows an empty placeholder image, since those
 * clients never fall back to just grabbing any image on the page. `image`
 * needs an absolute URL, not "logo.png", since the client fetching the
 * preview has no page context to resolve a relative one against.
 */
function socialMetaTags({ title, description, siteUrl, path = '', image = null, publishedAt = null }) {
  // Not logo.png directly — that's a transparent PNG meant to sit on the
  // hero photo, so a client with no page context to render it against (a
  // Slack/iMessage/Twitter preview card) showed it on whatever background
  // that client defaults to, usually white. og-image.png is the same logo
  // pre-composited onto the site's own near-black background (--bg,
  // #14100f) at the standard 1200x630 social-card size instead.
  //
  // Ben's own posts pass `image`, their card from scripts/make-share-cards.mjs,
  // so a shared post shows its photo and headline instead of the same logo as
  // every other link (on X, which shows only the image, every post used to
  // look identical).
  const card = image || { file: 'og-image.png', w: 1200, h: 630, alt: 'The Burgundy Wire logo' };
  const imageUrl = `${siteUrl}/${card.file}`;
  // og:url is the page's own address. It was the homepage on every page, and
  // Facebook treats og:url as the canonical link, so a shared post was a share
  // of the homepage: its title and image could be swapped for the homepage's,
  // and its likes counted there. `path` is the file build.js writes.
  //
  // Without the .html: Netlify serves every page at both /x and /x.html and
  // its Pretty URLs rewrite every internal link to /x, so a canonical of
  // /x.html was the one address nothing on the site actually used. Google
  // asks for links and canonicals to agree.
  const url = canonicalUrl(siteUrl, path);
  const article = Boolean(publishedAt);
  return `<link rel="canonical" href="${escapeHtml(url)}">
<meta property="og:site_name" content="The Burgundy Wire">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${escapeHtml(imageUrl)}">
<meta property="og:image:width" content="${card.w}">
<meta property="og:image:height" content="${card.h}">
<meta property="og:image:alt" content="${escapeHtml(card.alt)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:type" content="${article ? 'article' : 'website'}">${
    article
      ? `
<meta property="article:published_time" content="${escapeHtml(publishedAt)}">
<meta name="robots" content="max-image-preview:large">`
      : ''
  }
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${escapeHtml(imageUrl)}">
<meta name="twitter:image:alt" content="${escapeHtml(card.alt)}">`;
}

const PAGES = [
  { file: 'index.html', label: 'All', match: () => true },
  { file: 'team-sources.html', label: 'Team Sources', match: (item) => item.category === 'team' },
  { file: 'national-coverage.html', label: 'National Coverage', match: (item) => item.category === 'league' },
];

/**
 * How much of the river is visible before the reader asks for more, and how much
 * each "show more" press adds. Every item is still in the HTML — this is a
 * display state, not a fetch, so it costs nothing to expand and the page works
 * fully expanded when JavaScript is unavailable.
 *
 * 14 is measured, not guessed: at 1440px and up the video rail renders 1537px
 * tall and 14 cards come to 1559px, so the two columns start level and there's no
 * visible jump on load. Card heights move with headline and excerpt length
 * though, so site.js measures both columns and tops the river up when a day's
 * items run short — see balance() there. Re-measure if the rail changes.
 */
const RIVER_INITIAL = Number(process.env.RIVER_INITIAL || 14);
const RIVER_BATCH = Number(process.env.RIVER_BATCH || 10);

/** Same progressive-reveal convention as the river, just a shorter initial batch — a player row is much taller than a headline card. */
const ROSTER_INITIAL = Number(process.env.ROSTER_INITIAL || 5);
const ROSTER_BATCH = Number(process.env.ROSTER_BATCH || 5);

/** Same convention again — a full post is much taller than either of the above, so one at a time is already a lot to reveal. */
const BLOG_INITIAL = Number(process.env.BLOG_INITIAL || 1);
const BLOG_BATCH = Number(process.env.BLOG_BATCH || 1);

/** Per-column initial batch on the Beat Writers page — short, since there's one of these per reporter and several columns on screen at once. */
const BEAT_INITIAL = Number(process.env.BEAT_INITIAL || 5);
const BEAT_BATCH = Number(process.env.BEAT_BATCH || 5);

/** Same progressive-reveal convention again, for the single chronological feed (Social page) mixing every watched account together. */
const SOCIAL_FEED_INITIAL = Number(process.env.SOCIAL_FEED_INITIAL || 20);
const SOCIAL_FEED_BATCH = Number(process.env.SOCIAL_FEED_BATCH || 20);

/**
 * `index` here is the card's position in the river (for the RIVER_INITIAL
 * cutoff) — unrelated to `rosterIndex`, the player name → profile-link
 * lookup, named differently on purpose so the two are never confused at a
 * glance. The excerpt is the only part of a card eligible for player links —
 * the headline is already one whole `<a>` to the original article, and HTML
 * can't nest a second `<a>` inside it.
 */
/**
 * First `n` sentences of an excerpt, for the river cards and link previews
 * (see itemCard() below) — a plain punctuation split is
 * good enough for a decorative truncation, not a citation boundary, so the
 * rare miss on an abbreviation like "Jr." is an acceptable trade for staying
 * dependency-free.
 */
function firstSentences(text, n) {
  const sentences = String(text || '').match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [];
  if (sentences.length <= n) return String(text || '').trim();
  return sentences.slice(0, n).join('').trim();
}

function itemCard(item, index, rosterIndex) {
  // No category pill on aggregated headlines. Every card used to lead with
  // "Team Source" or "National Coverage", which made the solid white national
  // pill the brightest thing in the feed and was wrong for half the "team"
  // sources (Hogs Haven, ClutchPoints). The outlet's own name is what a reader
  // wants and it was already on the card. The site's own posts keep a label,
  // set in gold text, so it means something by being the only one.
  const isOwnPost = CATEGORY_BADGE_CLASS[item.category] === 'badge-blog';
  const ownLabel = isOwnPost ? `<span class="card-label">${escapeHtml(CATEGORY_LABEL[item.category])}</span>` : '';
  const paywall = PAYWALLED_SOURCE_IDS.has(item.sourceId) ? '<span class="card-paywall">Paywall</span>' : '';
  // A team video with a written breakdown (attachVideoNotes() in build.js)
  // says so on its card, and the tag goes straight to it on the Videos page.
  const breakdown = item.notes
    ? `<a class="card-breakdown" href="videos.html#breakdown-${escapeHtml(item.notes.id)}">Breakdown</a>`
    : '';
  const when = item.publishedAt ? relativeLabel(item.publishedAt) : '';
  const extra = index >= RIVER_INITIAL ? ' card-extra' : '';
  // Two sentences, everywhere: a full 500-character excerpt on every card made
  // the feed a wall of uniform grey blocks. "Two sentences" rather than a CSS
  // line clamp because it's a unit a reader can rely on at any width.
  // cleanExcerpt() drops the photo credits and series boilerplate some feeds
  // lead with; when that's all there was, the card is just the headline.
  const text = cleanExcerpt(item.excerpt);
  const excerptMarkup = text ? `<p class="card-excerpt">${linkPlayers(firstSentences(text, 2), rosterIndex)}</p>` : '';
  // Other outlets' coverage of the same story, folded in by clusterItems()
  // (src/lib/cluster.js). One line naming who else has it, Techmeme-style,
  // that opens into their headlines. A native <details>, so it works with no
  // JavaScript and announces itself as expandable.
  const related = item.related || [];
  let moreMarkup = '';
  if (related.length) {
    const outlets = [...new Set(related.map((r) => r.sourceName))];
    const shown = outlets.slice(0, 4).map(escapeHtml).join(' · ');
    const extraOutlets = outlets.length > 4 ? ` +${outlets.length - 4}` : '';
    const list = related
      .map((r) => {
        const rWhen = r.publishedAt ? relativeLabel(r.publishedAt) : '';
        return `<li><a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer" data-outbound="${escapeHtml(r.sourceId)}">${escapeHtml(r.title)}</a> <span class="card-more-meta">${escapeHtml(r.sourceName)}${rWhen ? ` · <time datetime="${escapeHtml(r.publishedAt)}">${escapeHtml(rWhen)}</time>` : ''}</span></li>`;
      })
      .join('');
    moreMarkup = `<details class="card-more">
        <summary>More coverage (${related.length}): ${shown}${extraOutlets}</summary>
        <ul class="card-more-list">${list}</ul>
      </details>`;
  }
  // Set by pinFreshBlogPosts() in build.js. Said out loud on the card because
  // otherwise a post from this morning sitting above a headline from an hour
  // ago just looks like the sort is broken.
  // The hardcoded "24 hours" was fine until a post could ask to stay up
  // longer (pinHours, see pinFreshBlogPosts in build.js); the note would
  // then have been confidently wrong on exactly the posts that matter most.
  // Under two days it says hours, so a 30-hour pin doesn't read as "1 days".
  const pinHours = Number(item.pinHours) > 24 ? Math.round(Number(item.pinHours)) : 24;
  const pinLength = pinHours >= 48 ? `${Math.round(pinHours / 24)} days` : `${pinHours} hours`;
  const pinNote = item.pinned
    ? `<p class="card-pin-note">Pinned for ${pinLength}, then it fends for itself</p>`
    : '';
  // A pinned post of ours is the one card a regular would otherwise scan past
  // as just another headline (they read the river and rarely click in), so it
  // gets the post's own photo and a plain "read it" link. Only pinned cards:
  // every other card in the river renders exactly as before.
  const pinnedOwn = item.pinned && isOwnPost;
  const thumb = pinnedOwn && item.thumb
    ? `<a class="card-thumb" href="${escapeHtml(item.url)}" tabindex="-1" aria-hidden="true"><img src="${escapeHtml(item.thumb.src)}" alt="" width="${Number(item.thumb.w) || ''}" height="${Number(item.thumb.h) || ''}" decoding="async"></a>`
    : '';
  const readIt = pinnedOwn
    ? `<a class="card-read" href="${escapeHtml(item.url)}">Read the post <span aria-hidden="true">&rarr;</span></a>`
    : '';
  const body = `
      <div class="card-top">
        ${ownLabel}<span class="card-source">${escapeHtml(item.sourceName)}</span>${paywall}${breakdown}
        ${when ? `<span class="card-time"><time datetime="${escapeHtml(item.publishedAt || '')}">${escapeHtml(when)}</time></span>` : ''}
      </div>
      ${pinNote}
      <h3 class="card-headline"><a href="${escapeHtml(item.url)}"${item.internal ? '' : ` target="_blank" rel="noopener noreferrer" data-outbound="${escapeHtml(item.sourceId)}"`}>${escapeHtml(item.title)}</a></h3>
      ${excerptMarkup}
      ${moreMarkup}
      ${readIt}`;
  return `
    <article class="card${extra}${item.pinned ? ' card-pinned' : ''}${thumb ? ' card-has-thumb' : ''}">${thumb ? `<div class="card-body">${body}</div>${thumb}` : body}
    </article>`;
}

/**
 * `hasWeekly` gates the tab entirely rather than always showing it — until a
 * digest is approved, dist/blog.html doesn't exist, and a link to a 404 is
 * worse than no link. Blog pages pass activeFile: 'blog.html' whether
 * they're the archive or a single post, so the tab stays highlighted for both.
 * (Internally still "weekly" — recap generation, `npm run digest`, and
 * `data/digests/` are unchanged; only the reader-facing name and URL moved
 * to "Blog", since posts may start covering single game days, not just a
 * full week.)
 */
function header(activeFile, hasWeekly = false, isGameLive = false) {
  const tabs = PAGES.map(
    (p) =>
      `<a href="${p.file}"${p.file === activeFile ? ' aria-current="page"' : ''}>${escapeHtml(p.label)}</a>`,
  ).join('\n      ');
  // The badge is driven by the same schedule-window check that gates the
  // 15-minute ticker cadence (see src/lib/gamewindow.js) — one signal, two
  // consumers, so a game showing "live" here and the ticker refreshing fast
  // never disagree with each other.
  const liveBadge = isGameLive ? ' <span class="live-badge" aria-label="Game in progress">Live</span>' : '';
  const weeklyTab = hasWeekly
    ? `\n      <a href="blog.html"${activeFile === 'blog.html' ? ' aria-current="page"' : ''}>Blog${liveBadge}</a>`
    : '';
  // Jumps to the schedule widget rather than a filter of its own — always
  // points at index.html#schedule specifically (not a same-page "#schedule"
  // anchor), so it behaves the same from every page even though the widget
  // itself is also present in the sidebar on Blog/Podcasts.
  const scheduleLink = `\n      <a href="index.html#schedule" class="nav-jump">Schedule</a>`;
  const podcastsLink = `\n      <a href="podcasts.html" class="nav-jump"${activeFile === 'podcasts.html' ? ' aria-current="page"' : ''}>Podcasts</a>`;
  const musicLink = `\n      <a href="music.html" class="nav-jump"${activeFile === 'music.html' ? ' aria-current="page"' : ''}>Music</a>`;
  // "Player Updates" is the umbrella nav label for the Roster/Depth
  // Chart/Injury Tracker group (see rosterSubTabs() in templates.js) — the
  // URL and the Roster sub-tab's own label stay "roster.html"/"Roster"
  // since that's still an accurate name for the player-list sub-page
  // itself, same "label moved, internals didn't" pattern as Blog/weekly.
  // Depth Chart and Injury Tracker are second/third views of the same
  // subject, not separate nav destinations — this stays highlighted on all
  // three so the nav doesn't go dark on a page that isn't literally named
  // "Roster".
  const rosterLink = `\n      <a href="roster.html" class="nav-jump"${activeFile === 'roster.html' || activeFile === 'depth-chart.html' || activeFile === 'injury-report.html' ? ' aria-current="page"' : ''}>Player Updates</a>`;
  const howItWorksLink = `\n      <a href="how-it-works.html" class="nav-jump"${activeFile === 'how-it-works.html' ? ' aria-current="page"' : ''}>How It Works</a>`;
  // Phone-only: on the main river pages the video rail is dropped from the
  // sidebar at this width (see .page-river .widget-videos in site.css) so the
  // page is articles and schedule only — this is the only way to reach the
  // videos there. Wider screens still see the rail in place, so the link
  // would just be a redundant second path to the same widget.
  const videosLink = `\n      <a href="videos.html" class="nav-jump nav-mobile-only"${activeFile === 'videos.html' ? ' aria-current="page"' : ''}>Videos</a>`;
  const beatWritersLink = `\n      <a href="beat-writers.html" class="nav-jump"${activeFile === 'beat-writers.html' ? ' aria-current="page"' : ''}>Beat Writers</a>`;
  const contactLink = `\n      <a href="contact.html" class="nav-jump"${activeFile === 'contact.html' ? ' aria-current="page"' : ''}>Contact</a>`;
  const donateLink = `\n      <a href="donate.html" class="nav-jump nav-donate"${activeFile === 'donate.html' ? ' aria-current="page"' : ''}>Donate</a>`;

  return `<header class="site-header" id="top">
  <div class="wrap">
    <div class="header-inner">
      <div class="brand">
        <img class="brand-logo" src="logo.png" alt="The Burgundy Wire" />
        <p class="brand-kicker">Sports &middot; News &middot; DC</p>
        <p class="tagline-big">One page. Every headline. Hail efficiency.</p>
      </div>
    </div>
    <div class="header-bottom-row">
      <input type="checkbox" id="nav-toggle" class="nav-toggle-checkbox" />
      <label for="nav-toggle" class="nav-mobile-toggle">Menu</label>
      <nav class="filter-tabs" aria-label="Filter headlines by source type">
        ${tabs}${weeklyTab}${scheduleLink}${videosLink}${beatWritersLink}${podcastsLink}${musicLink}${rosterLink}${howItWorksLink}${contactLink}${donateLink}
      </nav>
    </div>
  </div>
</header>`;
}

/**
 * `data-at` carries the machine-readable timestamp so site.js can merge live
 * posts into this set rather than replacing it. That matters because the
 * live endpoint (netlify/functions/ticker.js) only covers the beat accounts,
 * so a wholesale replacement would silently drop the national insiders that
 * only the scheduled collection sees.
 */
function tickerPost(post) {
  const when = post.publishedAt ? relativeLabel(post.publishedAt) : '';
  const at = post.publishedAt ? ` data-at="${escapeHtml(post.publishedAt)}"` : '';
  return `<a class="ticker-post" href="${escapeHtml(post.url)}"${at} target="_blank" rel="noopener noreferrer">
        <span class="ticker-handle">@${escapeHtml(post.handle)}</span>
        <span class="ticker-text">${escapeHtml(post.text)}</span>
        ${when ? `<span class="ticker-time">${escapeHtml(when)}</span>` : ''}
      </a>`;
}

/**
 * Roughly how many characters of ticker should slide past per second. Posts are
 * shown in full, so the track's width varies a lot from day to day — deriving
 * the animation duration from the actual text length keeps the reading speed
 * constant instead of letting a wordy day scroll faster than a quiet one.
 */
const TICKER_CHARS_PER_SEC = Number(process.env.TICKER_CHARS_PER_SEC || 8.6);

/**
 * Marquee of recent posts. The track is rendered twice so the CSS animation can
 * loop seamlessly — the second copy is aria-hidden so screen readers and search
 * engines see each post once. Returns empty string when there's nothing to show,
 * so a failed social collection leaves no empty furniture behind.
 */
function ticker(posts) {
  if (!posts.length) return '';
  const track = posts.map(tickerPost).join('\n      ');

  // Handle and timestamp occupy space too, so they count toward the width.
  const chars = posts.reduce(
    (total, p) => total + p.text.length + p.handle.length + 12,
    0,
  );
  const seconds = Math.max(60, Math.round(chars / TICKER_CHARS_PER_SEC));

  return `<section class="ticker" aria-label="Recent posts from Commanders reporters">
  <div class="ticker-rail">
    <span class="ticker-label" aria-hidden="true">Live</span>
    <div class="ticker-viewport">
      <div class="ticker-track" style="animation-duration: ${seconds}s">
        <div class="ticker-group">
      ${track}
        </div>
        <div class="ticker-group" aria-hidden="true">
      ${track}
        </div>
      </div>
    </div>
  </div>
</section>`;
}

/**
 * How many posts feed the left-column live feed's continuous loop. Matches
 * MAX_TICKER_POSTS' own default in build.js — one loop-group needs to be
 * taller than the river ever realistically gets, or the animation runs out
 * of content mid-loop and the same gap of nothing shows up at the same point
 * on every cycle regardless of scroll position (a taller box alone doesn't
 * fix that, only more posts in the loop does). 12 was short enough for that
 * to happen on an ordinary river; this uses the same-size pool the ticker
 * already draws from rather than an arbitrarily smaller slice of it.
 */
const LIVE_FEED_COUNT = Number(process.env.LIVE_FEED_COUNT || 30);

/** Flat per-post pace for the loop's scroll speed — see the comment in liveFeedWidget() for why this isn't derived from character count the way the ticker's is. */
const LIVE_FEED_SECONDS_PER_POST = Number(process.env.LIVE_FEED_SECONDS_PER_POST || 4.5);

/**
 * Same fields as socialFeedPost() (avatar, handle, timestamp, text) at a
 * smaller size to fit a narrower column — this isn't a distinct data shape,
 * just a more compact rendering of the same social post for a different spot
 * on the page. The whole post is one <a>, like .ticker-post, rather than an
 * avatar beside a separately-linked body — one tap target, and it sidesteps
 * ever nesting a link inside a link.
 */
function liveFeedPost(post) {
  const account = SOCIAL_ACCOUNTS_BY_HANDLE.get(post.handle);
  const when = post.publishedAt ? relativeLabel(post.publishedAt) : '';
  const avatar = account?.avatar
    ? `<img class="live-feed-avatar" src="${escapeHtml(account.avatar)}" alt="" width="32" height="32" loading="lazy" />`
    : `<span class="live-feed-avatar live-feed-avatar-placeholder" aria-hidden="true">${escapeHtml(post.handle.charAt(0))}</span>`;
  return `
        <a class="live-feed-post" href="${escapeHtml(post.url)}"${post.publishedAt ? ` data-at="${escapeHtml(post.publishedAt)}"` : ''} target="_blank" rel="noopener noreferrer">
          ${avatar}
          <span class="live-feed-body">
            <span class="live-feed-head-row">
              <span class="live-feed-handle">@${escapeHtml(post.handle)}</span>
              ${when ? `<span class="live-feed-time">${escapeHtml(when)}</span>` : ''}
            </span>
            <span class="live-feed-text">${escapeHtml(post.text)}</span>
          </span>
        </a>`;
}

/**
 * Left-column replacement for the horizontal ticker, on wide screens only
 * (see the shared min-width: 1300px breakpoint in site.css) — below that
 * width there isn't room for a genuine third column without crushing the
 * river, so the ticker keeps carrying the same content there instead. The
 * two never show at once: same posts, same underlying data, just two
 * different presentations for two different amounts of available width.
 *
 * Same seamless-loop technique as ticker(), rotated 90°: the post list is
 * rendered twice into stacked .live-feed-group blocks inside one
 * .live-feed-track, which animates translateY to exactly -50% and repeats —
 * because the second copy is byte-identical to the first, the loop point is
 * invisible. The second copy is aria-hidden so a screen reader (or a search
 * engine) encounters each post once, not twice.
 *
 * Duration is a flat rate per post, not derived from character count the way
 * the ticker's is — a single-line horizontal strip's width is reliably
 * proportional to its text length, but a vertical post's rendered height
 * isn't: every post here is clamped to 3 lines (see .live-feed-text), so a
 * much longer post doesn't take proportionally more room, it just clamps at
 * the same height a short one would. Counting posts is the more honest
 * estimate of how long one full loop actually takes.
 *
 * Stretches to match the river column's height instead of scrolling inside a
 * fixed box — see align-self: stretch on .widget.live-feed in site.css.
 * Returns empty string with nothing to show, same as ticker() and sidebar().
 */
function liveFeedWidget(posts) {
  if (!posts.length) return '';
  const capped = posts.slice(0, LIVE_FEED_COUNT);
  const group = capped.map(liveFeedPost).join('');
  const seconds = Math.max(20, Math.round(capped.length * LIVE_FEED_SECONDS_PER_POST));
  return `
    <aside class="widget live-feed" aria-labelledby="live-feed-heading">
      <div class="live-feed-head">
        <h2 id="live-feed-heading">Live Feed</h2>
        <a class="live-feed-viewall" href="social-feed.html">View all</a>
      </div>
      <div class="live-feed-viewport">
        <div class="live-feed-track" style="animation-duration: ${seconds}s">
          <div class="live-feed-group">${group}
          </div>
          <div class="live-feed-group" aria-hidden="true">${group}
          </div>
        </div>
      </div>
      <a class="live-feed-more-link" href="social-feed.html">View all live updates</a>
    </aside>`;
}

/**
 * Pull the 11-character video ID out of a YouTube watch URL. Derived at render
 * time rather than stored, so the collector stays a plain RSS collector — a
 * video item is just an item whose link happens to be a watch URL.
 */
function videoId(url) {
  const match = String(url || '').match(/[?&]v=([A-Za-z0-9_-]{11})/);
  return match ? match[1] : null;
}

/**
 * Channel and league names are redundant inside a rail already labelled as the
 * team's channel — "…Before Practice | Washington Commanders | NFL" is mostly
 * boilerplate, and boilerplate is expensive in a 320px column.
 */
function tidyVideoTitle(title) {
  const trimmed = String(title || '')
    .replace(/(?:\s*\|\s*(?:washington commanders|commanders|nfl))+\s*$/i, '')
    .trim();
  return trimmed || String(title || '');
}

/**
 * A breakdown's bullets (data/video-notes.json; see attachVideoNotes() in
 * build.js). Plain text, escaped like everything else that comes from data.
 */
function breakdownBullets(notes) {
  return `<ul class="breakdown-list">${notes.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`;
}

function videoCard(item) {
  const id = videoId(item.url);
  if (!id) return '';
  const when = item.publishedAt ? relativeLabel(item.publishedAt) : '';
  // A video with a breakdown says so on the card itself, in gold, and the
  // bullets sit under it in a native <details> (closed, so the rail looks the
  // same as ever until someone wants them). Outside the <a>, since that link
  // is the play button and HTML can't nest interactive content inside it.
  const notes = item.notes;
  const gist = notes
    ? `
          <details class="video-gist">
            <summary>Read the breakdown</summary>
            ${breakdownBullets(notes)}
            <a class="video-gist-more" href="videos.html#breakdowns">Every breakdown this week &rarr;</a>
          </details>`
    : '';
  return `
        <li class="video-card${notes ? ' has-breakdown' : ''}">
          <a class="video-link" href="${escapeHtml(item.url)}" data-video-id="${escapeHtml(id)}" target="_blank" rel="noopener noreferrer">
            <span class="video-thumb">
              <img src="https://i.ytimg.com/vi/${escapeHtml(id)}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy" decoding="async" />
              <span class="video-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 5v14l11-7z"/></svg></span>
            </span>
            <span class="video-meta">
              ${notes ? '<span class="breakdown-tag">Breakdown</span>' : ''}
              <span class="video-title">${escapeHtml(tidyVideoTitle(item.title))}</span>
              ${when ? `<time class="video-time" datetime="${escapeHtml(item.publishedAt)}">${escapeHtml(when)}</time>` : ''}
            </span>
          </a>${gist}
        </li>`;
}

/**
 * The Videos page's "Press conferences in 60 seconds": every breakdown from
 * the last two weeks (build.js), newest first, each with its bullets showing
 * and a link to the whole video. Summaries, never transcripts: the videos are
 * the team's, and the point is to send people to them.
 */
function breakdownSection(items) {
  if (!items.length) return '';
  const entries = items
    .map((item) => {
      const id = videoId(item.url);
      if (!id) return '';
      const n = item.notes;
      const date = item.publishedAt ? formatLongDate(item.publishedAt) : '';
      const meta = [n.kind, n.minutes ? `${n.minutes} min` : '', date].filter(Boolean).join(' · ');
      return `
      <article class="breakdown" id="breakdown-${escapeHtml(id)}">
        <a class="breakdown-thumb" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" data-outbound="${escapeHtml(item.sourceId)}">
          <img src="https://i.ytimg.com/vi/${escapeHtml(id)}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy" decoding="async" />
        </a>
        <div class="breakdown-body">
          <p class="breakdown-meta">${escapeHtml(meta)}</p>
          <h3 class="breakdown-title">${escapeHtml(n.label)}</h3>
          ${breakdownBullets(n)}
          <a class="breakdown-watch" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" data-outbound="${escapeHtml(item.sourceId)}">Watch the whole thing &rarr;</a>
        </div>
      </article>`;
    })
    .join('');
  return `
    <section class="breakdowns" id="breakdowns" aria-labelledby="breakdowns-heading">
      <h2 class="breakdowns-heading" id="breakdowns-heading">Press conferences in 60 seconds</h2>
      <p class="page-intro">The useful ones from the team's channel, boiled down from YouTube's own transcripts. Every one links to the full video.</p>
${entries}
    </section>`;
}

/**
 * Right-hand video widget. Each card ships from the build as an ordinary link
 * to YouTube, so it works with no JavaScript at all; site.js upgrades it to an
 * inline player on click — see that file for why the players aren't embedded
 * up front. Returns empty string with no videos.
 */
function videoWidget(videos) {
  const cards = videos.map(videoCard).filter(Boolean).join('\n');
  if (!cards) return '';

  return `
    <div class="widget widget-videos">
      <h2 id="video-rail-heading">Latest video</h2>
      <ul class="video-column">
${cards}
      </ul>
      <p class="videos-note">Uploaded by the Washington Commanders and played here through YouTube's own embedded player. <a href="https://www.youtube.com/@Commanders" target="_blank" rel="noopener noreferrer">View the channel</a></p>
    </div>`;
}

/** Games this many days out that still don't have a real date show "TBD" rather than being silently dropped or mis-sorted against dated games. */
const MAX_SCHEDULE_ROWS = 5;

/**
 * Opponent logos are hotlinked directly from static.www.nfl.com — the exact
 * CDN commanders.com's own schedule page uses to show the same logos, not a
 * downloaded "logo pack". Shown purely to identify an opponent on a
 * schedule, the same nominative use every sports app makes; the footer's
 * existing non-affiliation disclaimer already covers this. Never rehosted.
 */
function weekLabelOf(game) {
  // .replace() alone left a leading space in the fragment ("WEEK 1" -> " 1"),
  // and .trim() on the assembled string only strips the ends, not that
  // internal gap - rendered live as "Pre  1" before this was caught.
  const num = (game.week || '').replace(/^WEEK/i, '').trim();
  return game.season === 'preseason' ? `Preseason ${num}` : `Week ${num}`;
}

/**
 * `odds` is only ever set for the one row `scheduleWidget` has matched to
 * the cached betting line (see there) — every other row gets `null` and
 * renders exactly as before. Inline on the matchup rather than a separate
 * widget, so it reads as "the odds for this game" rather than a second,
 * disconnected feature competing for sidebar space.
 */
function scheduleRow(game, odds = null) {
  if (game.isBye) {
    return `
        <li class="schedule-row schedule-row--bye">
          <span class="schedule-logo schedule-logo--empty" aria-hidden="true"></span>
          <span class="schedule-info">
            <span class="schedule-matchup">Bye week</span>
            <span class="schedule-date">${escapeHtml(weekLabelOf(game) || '')}</span>
          </span>
        </li>`;
  }

  const iso = game.gametime ? parseGameTime(game.gametime) : null;
  // A played game shows its result where the date would go — the date only
  // matters looking forward, the result only matters looking back. An
  // upcoming game's date/time carries its own ISO timestamp so site.js can
  // reformat it into the visitor's own timezone — server-rendered, it's
  // always Eastern (see SITE_TZ in dates.js), which reads wrong for anyone
  // watching from another timezone.
  const dateOrResult = game.result
    ? escapeHtml(`${game.result} ${game.points || ''}`.trim())
    : iso
      ? `<span class="schedule-time" data-iso="${escapeHtml(iso)}">${escapeHtml(formatGameDateTime(iso))}</span>`
      : 'TBD';
  const resultClass = game.result === 'W' ? ' is-win' : game.result === 'L' ? ' is-loss' : '';
  const prefix = game.homeAway === 'AT' ? '@' : 'vs';
  const logo = `https://static.www.nfl.com/t_q-best/league/api/clubs/logos/${encodeURIComponent(game.opponentAbbr)}`;
  const oddsLine = odds
    ? `<span class="schedule-odds">${escapeHtml(odds.spreadDetails || '')}${odds.overUnder != null ? ` &middot; O/U ${escapeHtml(String(odds.overUnder))}` : ''}${odds.moneyline ? ` &middot; ML ${escapeHtml(odds.moneyline)}` : ''}</span>`
    : '';
  // Right below the odds, on the same row and under the same condition
  // (it's the one game scheduleWidget has already decided is "next up"),
  // rather than on every row: most weeks are TBD on network until close to
  // kickoff, and repeating "Watch: TBD" seventeen times would be pure noise.
  // The first listed network gets the link when a doubleheader/simulcast
  // lists more than one (see config/broadcast-urls.js): every name still
  // prints, just not every name links.
  const watchLine = odds && game.broadcast
    ? (() => {
        const names = game.broadcast.split('•').map((n) => n.trim()).filter(Boolean);
        const url = names.map((n) => BROADCAST_URLS[n]).find(Boolean);
        const label = escapeHtml(names.join(' · '));
        return `<span class="schedule-watch">Watch: ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" data-outbound="broadcast">${label}</a>` : label}</span>`;
      })()
    : '';

  return `
        <li class="schedule-row">
          <img class="schedule-logo" src="${escapeHtml(logo)}" alt="${escapeHtml(game.opponent)}" width="28" height="28" loading="lazy" decoding="async" />
          <span class="schedule-info">
            <span class="schedule-matchup">${escapeHtml(prefix)} ${escapeHtml(game.opponentShort || game.opponent)}</span>
            <span class="schedule-date${resultClass}">${escapeHtml(weekLabelOf(game) || '')} · ${dateOrResult}</span>
            ${oddsLine}
            ${watchLine}
          </span>
        </li>`;
}

/**
 * Spotify's own oEmbed iframe — no API key, no scraping, just the public
 * embed URL every show page exposes. Shows picked and verified live on
 * Spotify (real, currently-publishing) rather than guessed from memory.
 */
const PODCASTS = [
  {
    name: 'Command Center Podcast',
    id: '5f67fuVkHGhkASVhl3Msby',
    description: 'The team\'s own official podcast. Former Washington players Santana Moss, Fred Smoot, and Logan Paulsen break down the current roster and each week\'s game with an insider\'s eye, mixed with stories from their own playing days.',
  },
  {
    name: 'Beltway Football',
    id: '67M5rgs9T8427Lr1A6BG7n',
    description: 'Monumental Sports Network\'s daily Commanders show, covering practice reports, roster moves, and game breakdowns from a local DC sports desk.',
  },
  {
    name: 'Locked On Commanders',
    id: '4F9T8e4JLYDZrvOAW0MPrf',
    description: 'Part of the Locked On Podcast Network\'s one-team-per-show lineup, publishing daily with a national-analyst take on the Commanders specifically, not the whole NFC East.',
  },
  {
    name: 'All Ears with JP Finlay',
    provider: 'apple',
    id: '1790896157',
    slug: 'all-ears-nbcs-washington-commanders-podcast-with-jp-finlay',
    description: "NBC Sports Washington's JP Finlay covering the Commanders, from a beat reporter who's in the building every day rather than a national or ex-player angle.",
  },
  {
    name: 'Take Command',
    id: '4UWnlDoiK5HIlWnvQq0Fam',
    description: "106.7 The Fan's Grant Paulsen and former Washington tight end Logan Paulsen. The film review after every game is the one to start with: eight NFL seasons of knowing what the tight end was supposed to do on that play.",
  },
  {
    name: 'John Keim Report',
    id: '0h5ONyL5lvKZ4nz9kZvWmd',
    description: "ESPN's John Keim has covered this team since the 1990s. Midweek reports, player interviews and his notes after every game, straight from the reporter most of the other shows end up quoting.",
  },
  {
    name: 'Trap or Dive',
    id: '503RLnnXDKyvaM2XSQE7GI',
    description: 'Jamual Forrest and his co-host with a preview before every game and a recap after it. A fan of the home team who still tells you what he really thinks.',
  },
  {
    name: 'The Al Galdi Podcast',
    id: '1MSZZQzR08bvfR2gkRdGzF',
    description: 'A weekday DC sports show that spends most of football season on the Commanders, with the Nationals, Capitals and Wizards in the mix. Regular guests include film analyst Mark Bullock.',
  },
];

/** Both Spotify and Apple ship a public, key-free embed iframe — no scraping, same reasoning as the schedule/betting widgets pulling from public endpoints. */
function podcastEmbed(p) {
  if (p.provider === 'apple') {
    // Matches Spotify's own height below, not the smaller 175 this used to
    // be — that made the card visibly shorter than every Spotify one beside
    // it. 450 is the one height confirmed (by eye, in a real browser) to
    // flip this embed into a wide two-panel episode-list layout; 352 is
    // Spotify's own number and stays well clear of that.
    // color-scheme:light is what keeps the space under Apple's player from
    // painting white: the page is color-scheme dark, Apple's document is
    // light, and a browser gives a mismatched iframe an opaque white canvas.
    return `<iframe src="https://embed.podcasts.apple.com/us/podcast/${p.slug}/id${p.id}?theme=dark" title="${escapeHtml(p.name)}" width="100%" height="352" style="width:100%;overflow:hidden;background:transparent;color-scheme:light;" frameborder="0" sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation" allow="autoplay *; encrypted-media *; clipboard-write" loading="lazy"></iframe>`;
  }
  return `<iframe src="https://open.spotify.com/embed/show/${p.id}?utm_source=generator" title="${escapeHtml(p.name)}" width="100%" height="352" frameborder="0" allowfullscreen="" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
}

function podcastEmbeds() {
  return PODCASTS.map(
    (p) => `
      <div class="podcast-embed-block">
        <div class="podcast-embed">
          ${podcastEmbed(p)}
        </div>
        <p class="podcast-description">${escapeHtml(p.description)}</p>
      </div>`,
  ).join('\n');
}

/**
 * The full season, preseason through the regular-season finale, not just
 * what's left to play. `betting` (from data/betting.json, see
 * src/lib/betting.js) is a single next-game snapshot, not a full odds table,
 * attached to the row it belongs to rather than shown as its own widget, so it
 * reads as "the odds for this game" instead of a second unrelated feature
 * competing for sidebar space.
 *
 * Matched on the line's own `gameDate`, not on the opponent. Matching by
 * opponent picked "the first not-yet-played meeting", which quietly broke the
 * moment a game was played: the day after the Week 1 loss in Philadelphia, the
 * betting collector couldn't find a next game yet ("no upcoming Commanders game
 * in the current scoreboard window") and left that line cached, Week 1 now had a
 * result, and so the only unplayed Eagles game left was the Week 8 rematch,
 * which inherited a spread from a game already in the books. Keying on the date
 * means a stale line matches nothing and simply doesn't render, which is the
 * right failure. The result check stays so odds never sit on a final score.
 *
 * A tolerance rather than an exact timestamp compare because the two sides come
 * through different formats (ESPN's ISO `event.date` here, the schedule's
 * "MM/DD/YYYY HH:mm:ss -04:00" there); hours of slack is still far tighter than
 * the days between any two Commanders games.
 */
const BETTING_MATCH_TOLERANCE_MS = 6 * 3600000;

function scheduleWidget(games, betting = null) {
  if (!games?.length) return '';
  const lineKickoffMs = betting?.gameDate ? Date.parse(betting.gameDate) : NaN;
  const bettingGame = Number.isFinite(lineKickoffMs)
    ? games.find((g) => {
        if (g.isBye || g.result) return false;
        const iso = parseGameTime(g.gametime);
        return iso && Math.abs(Date.parse(iso) - lineKickoffMs) <= BETTING_MATCH_TOLERANCE_MS;
      }) || null
    : null;
  // Straight from ESPN's own payload for whichever sportsbook is the
  // provider, not written here — see betting.js. Shown once for the widget,
  // not repeated per row.
  const disclaimer = bettingGame && betting.disclaimer ? `<p class="betting-disclaimer">${escapeHtml(betting.disclaimer)}</p>` : '';
  return `
    <div class="widget-schedule" id="schedule">
      <h2>Schedule</h2>
      <ul class="schedule-list">${games.map((g) => scheduleRow(g, g === bettingGame ? betting : null)).join('\n')}
      </ul>
      ${disclaimer}
    </div>`;
}

/**
 * One stat group at a time behind an Offense/Defense toggle, rather than both
 * stacked — the rail already carries a full-season schedule under it, and
 * showing both groups at once was twice the height for content most readers
 * only want half of. A radio pair plus CSS sibling selectors, same zero-JS
 * approach as the phone nav dropdown (see .nav-toggle-checkbox), so the widget
 * works with JavaScript off and costs the page nothing.
 *
 * Offense ranks come straight from ESPN; defense ranks are computed across the
 * league in src/lib/teamstats.js, because ESPN's own defensive ranks don't all
 * point the same way. If that league pull fails, defense shows its numbers
 * with no ranks rather than borrowing offense's or inventing one.
 */
function teamStatsWidget(teamStats) {
  if (!teamStats?.offense) return '';

  const stat = (s) => (s?.value != null ? s.value : null);

  const group = (side, data, leaders) => {
    if (!data) return '';
    const yds = stat(data.yardsPerGame);
    const pts = stat(data.pointsPerGame);
    const rushYds = stat(data.rushYardsPerGame);
    const passYds = stat(data.passYardsPerGame);
    // "allowed" is stated once above the numbers rather than appended to all
    // four labels. Repeating it made the longest label ("182.0 pass yds/gm
    // allowed") 172px wide inside a 166px column, so with nowrap the two
    // columns overflowed the rail by 6px. One eyebrow line is shorter, reads
    // better, and leaves the type big enough to actually read.
    //
    // Offense gets one too. With the stat names moved onto their own label line
    // (see headline below), "per game" is the only thing left to say, and saying
    // it once for each side keeps the two panels shaped the same.
    const eyebrow = `<p class="ts-panel-eyebrow">${side === 'def' ? 'Allowed, per game' : 'Per game'}</p>`;
    // Each stat carries its own rank, not just yards with points riding along
    // beside it: a reader asking "where do we rank in points" shouldn't have to
    // go find that number on a different page.
    //
    // "Tied-5th" abbreviated to "T-5th": at the narrowest rail (about 169px a
    // column, which is the 1400px breakpoint where the stats widget shares the
    // row with the 280px video rail) the full word was the difference between
    // fitting and overflowing back when the unit rode on the same line.
    const rank = (s) =>
      s?.rankLabel
        ? `<strong class="ts-rank">${escapeHtml(s.rankLabel.replace(/^Tied-/, 'T-'))}</strong> `
        : '';
    // Each stat names itself on a small line above its number. It used to be
    // "27th 362.3 yds/gm" with the unit as the only clue, and Ben pointed out
    // that four of those side by side don't say which is total yards, which is
    // points, or that "yds/gm" on its own means total. A name per stat fixes
    // that, and dropping the unit (the eyebrow says "per game") makes every line
    // shorter than any of the old ones, so nothing here is near overflowing.
    const headline = (statVal, label, rankData) =>
      statVal
        ? `<p class="ts-headline"><span class="ts-stat-label">${label}</span><span class="ts-stat-value">${rank(rankData)}<span class="ts-line">${escapeHtml(statVal)}</span></span></p>`
        : '';
    // One grid for all four, not a div per visual row. See .ts-headline-grid
    // in site.css for why sharing a single grid is what aligns the columns.
    return `
      <div class="ts-panel ts-panel-${side}">
        ${eyebrow}
        <div class="ts-headline-grid">
          ${headline(yds, 'Total yards', data.yardsPerGame)}
          ${headline(pts, 'Points', data.pointsPerGame)}
          ${headline(rushYds, 'Rushing yards', data.rushYardsPerGame)}
          ${headline(passYds, 'Passing yards', data.passYardsPerGame)}
        </div>
        ${leaders}
      </div>`;
  };

  const leaderList = (rows) =>
    rows.length
      ? `<ul class="ts-leaders">${rows
          .map(
            (r) =>
              `<li class="ts-leader"><span class="ts-leader-key">${escapeHtml(r.key)}</span><span class="ts-leader-name">${escapeHtml(r.name)}</span><span class="ts-leader-val">${escapeHtml(r.value)}</span></li>`,
          )
          .join('')}</ul>`
      : '';

  const offense = group('off', teamStats.offense, leaderList(teamStats.leaders?.offense || []));
  const defense = group('def', teamStats.defense, leaderList(teamStats.leaders?.defense || []));
  if (!offense && !defense) return '';

  // Only offer the toggle when there are two sides to toggle between —
  // with defense unavailable this degrades to a plain offense block.
  const tabs = offense && defense;

  // The single-side variant is flagged with a class rather than detected in CSS
  // with :not(:has(...)) — the panel has to be visible for the widget to say
  // anything at all, so its display must not hinge on :has() support.
  return `
    <div class="widget widget-teamstats${tabs ? '' : ' widget-teamstats-single'}">
      <h2 id="team-stats-heading">Team Stats <span class="ts-season">${escapeHtml(String(teamStats.season || ''))}${teamStats.complete ? ' final' : ''}</span></h2>
${
  tabs
    ? `      <input type="radio" name="ts-tab" id="ts-off" class="ts-radio" checked />
      <input type="radio" name="ts-tab" id="ts-def" class="ts-radio" />
      <div class="ts-tabstrip">
        <label for="ts-off">Offense</label>
        <label for="ts-def">Defense</label>
      </div>
${offense}
${defense}`
    : `${offense}${defense}`
}
    </div>`;
}

const ORDINAL = ['1st', '2nd', '3rd', '4th'];

/**
 * NFC East only, styled as a close visual match to the schedule widget right
 * below it (same 28x28 hotlinked logo treatment, same two-line info column) —
 * see src/lib/standings.js for where the data and the sort order come from,
 * and why it's win percentage rather than a rank ESPN hands back pre-computed.
 * The Commanders' own row gets a subtle highlight, same spirit as
 * .schedule-date's win/loss coloring — the one row a Commanders-focused site's
 * reader is actually here to find fastest in a list of four.
 */
function standingsWidget(standings) {
  if (!standings?.teams?.length) return '';
  const rows = standings.teams
    .map((t, i) => {
      const logo = `https://static.www.nfl.com/t_q-best/league/api/clubs/logos/${encodeURIComponent(t.abbr)}`;
      const isCommanders = t.abbr === 'WAS';
      return `
        <li class="standings-row${isCommanders ? ' is-commanders' : ''}">
          <span class="standings-rank">${ORDINAL[i] || `${i + 1}th`}</span>
          <img class="standings-logo" src="${escapeHtml(logo)}" alt="${escapeHtml(t.name)}" width="28" height="28" loading="lazy" decoding="async" />
          <span class="standings-info">
            <span class="standings-team">${escapeHtml(t.name)}</span>
            <span class="standings-record">${escapeHtml(t.overall || '')}${t.streak && t.streak !== '-' ? ` &middot; ${escapeHtml(t.streak)}` : ''}</span>
          </span>
        </li>`;
    })
    .join('\n');
  return `
    <div class="widget-standings">
      <h2>NFC East${standings.season ? ` <span class="standings-season">${escapeHtml(standings.season)}</span>` : ''}</h2>
      <ul class="standings-list">${rows}
      </ul>
    </div>`;
}

const FILM_ROOM_LABEL = Object.fromEntries(SOURCES.filter((s) => s.filmRoom).map((s) => [s.id, s.filmRoomLabel || s.name]));

/**
 * The newest breakdowns, from the sources flagged filmRoom in
 * config/sources.js (build.js picks the items). Added after a fan on
 * r/Commanders asked where any real analysis of the London game was and got
 * told the national shows don't cover Washington: this is the answer to that
 * question, at the top of the video column, where a reader who wants more
 * than the highlights is already looking. Returns empty string with nothing
 * recent.
 */
function filmRoomWidget(items) {
  if (!items?.length) return '';
  const rows = items
    .map((item) => {
      const when = item.publishedAt ? relativeLabel(item.publishedAt) : '';
      return `
        <li class="filmroom-item">
          <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" data-outbound="filmroom">
            <span class="filmroom-title">${escapeHtml(item.title)}</span>
            <span class="filmroom-meta">${escapeHtml(FILM_ROOM_LABEL[item.sourceId] || item.sourceName)}${when ? ` &middot; <time datetime="${escapeHtml(item.publishedAt)}">${escapeHtml(when)}</time>` : ''}</span>
          </a>
        </li>`;
    })
    .join('');
  return `
    <div class="widget widget-filmroom" id="film-room">
      <h2>Film Room</h2>
      <p class="filmroom-intro">The real breakdown, from people who watched the tape twice.</p>
      <ul class="filmroom-list">${rows}
      </ul>
    </div>`;
}

const flagsWord = (n) => `${n} flag${n === 1 ? '' : 's'}`;

/**
 * Who has the next game, and how flag-happy his crews are. See
 * src/lib/refcrew.js for where every number comes from and what refCrewCard()
 * hands over. Before Football Zebras posts the week's assignments (Tuesdays)
 * the card still shows the last game's flags and the team's season rate,
 * which are worth having on their own after a ten-to-one Sunday.
 */
function refCrewWidget(card) {
  if (!card) return '';
  const { assignment, ref, withUs, lastGame, commanders } = card;
  const lines = [];

  if (assignment) {
    lines.push(`<p class="ref-name">${escapeHtml(assignment.referee)}</p>`);
    lines.push(`<p class="ref-game">${escapeHtml(assignment.game)} &middot; Week ${escapeHtml(String(assignment.week))}</p>`);
    if (ref?.rank) {
      lines.push(`
        <div class="ref-figure">
          <span class="ref-num">${escapeHtml(String(ref.flagsPerGame))}</span>
          <span class="ref-num-label">flags a game from his crews<br />League average: ${escapeHtml(String(card.leagueFlagsPerGame))}</span>
        </div>`);
      lines.push(`<p class="ref-line">${rankPhrase(ref.rank, ref.rankedRefs)}, over ${ref.games} games in ${card.season - 1} and ${card.season}.</p>`);
      lines.push(`<p class="ref-line">Home teams draw ${escapeHtml(String(ref.homeFlagsPerGame))} a game, road teams ${escapeHtml(String(ref.awayFlagsPerGame))}.</p>`);
    } else if (ref) {
      lines.push(`<p class="ref-line">${ref.games} game${ref.games === 1 ? '' : 's'} so far, ${escapeHtml(String(ref.flagsPerGame))} flags a game. Too few to rank him yet.</p>`);
    }
    if (withUs?.length) {
      const g = withUs[0];
      lines.push(`<p class="ref-line">Last time he had us: ${g.season} Week ${g.week} vs. the ${escapeHtml(g.opponent)}, ${flagsWord(g.ourFlags)} on us and ${g.theirFlags} on them.</p>`);
    }
  } else if (card.nextWeek) {
    lines.push(`<p class="ref-line">The Week ${card.nextWeek} crew is announced Tuesday.</p>`);
  }

  if (lastGame) {
    const crew = lastGame.referee ? ` (${escapeHtml(lastGame.referee)})` : '';
    lines.push(`<p class="ref-line ref-last"><strong>Last game</strong>${crew}: ${flagsWord(lastGame.ourFlags)} on us, ${lastGame.theirFlags} on the ${escapeHtml(lastGame.opponent)}.</p>`);
  }
  if (commanders) {
    lines.push(`<p class="ref-line"><strong>Us this season:</strong> ${escapeHtml(String(commanders.flagsPerGame))} flags a game, ${escapeHtml(ordinalOf(commanders.rank))} most in the NFL.</p>`);
  }

  const heading = assignment && card.nextDay ? `${card.nextDay}'s ref` : 'Ref watch';
  return `
    <div class="widget widget-refcrew" id="ref-crew">
      <h2>${escapeHtml(heading)}</h2>
      ${lines.join('\n      ')}
      <p class="ref-more"><a href="whos-reffing.html">Every ref, ranked, and our flags game by game &rarr;</a></p>
      <p class="ref-note">Assignment from <a href="${escapeHtml(assignment?.url || 'https://www.footballzebras.com/category/assignments/')}" target="_blank" rel="noopener noreferrer">Football Zebras</a>. Flags are accepted penalties on both teams, from ESPN box scores.</p>
    </div>`;
}

/** "The most of 17 referees" for the top spot, "3rd most of 17 referees" below it: "1st most" isn't English. */
function rankPhrase(rank, total) {
  return rank === 1 ? `The most of ${total} referees` : `${ordinalOf(rank)} most of ${total} referees`;
}

/** 1 -> "1st", 22 -> "22nd": ranks here run past the four the standings widget needs. */
function ordinalOf(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

/**
 * Reader score poll for the next game, open until kickoff. A plain Netlify
 * form, so it submits with JavaScript off too; site.js posts it in place and
 * swaps in the crowd's numbers from the predictions function. See
 * src/lib/predictions.js for the key, the median and why the pick lives in
 * the blob key. Ben's own number shows once it's in config/predictions.js.
 *
 * The same card can appear more than once on a page: in the sidebar, a few
 * headlines down the river on phones (riverPollCard()), and at the end of a
 * post that asks for picks (postPoll()). Each copy needs its own id; site.js
 * keeps them in step, so a pick in one shows in all of them. The name and
 * email are both optional. A name puts the pick on the season leaderboard,
 * which site.js fills into .poll-board from the predictions function; the
 * email row stays tucked away until a name is typed, so the card a reader
 * already knows only gains one line.
 */
function predictionWidget(poll, { id = 'call-your-shot', className = '', heading = 'Call your shot' } = {}) {
  if (!poll) return '';
  const them = poll.opponent;
  const ben = poll.benPick
    ? `Ben's number: Commanders ${poll.benPick.commanders}, ${escapeHtml(them)} ${poll.benPick.opponent}.`
    : "Ben's number drops in the pregame post.";
  return `
    <div class="widget widget-poll${className ? ` ${className}` : ''}" id="${id}" data-poll-key="${escapeHtml(poll.key)}" data-kickoff="${escapeHtml(poll.iso)}" data-opponent="${escapeHtml(them)}">
      <h2>${escapeHtml(heading)}</h2>
      <p class="poll-question">What's your number for the ${escapeHtml(them)}?</p>
      <form class="poll-form" name="prediction" method="POST" action="/" data-netlify="true" netlify-honeypot="bot-field">
        <input type="hidden" name="form-name" value="prediction" />
        <input type="hidden" name="game" value="${escapeHtml(poll.key)}" />
        <p class="visually-hidden"><label>Leave this empty <input name="bot-field" tabindex="-1" autocomplete="off" /></label></p>
        <div class="poll-scores">
          <label class="poll-score"><span>Commanders</span><input type="number" name="commanders" min="0" max="99" step="1" inputmode="numeric" required /></label>
          <label class="poll-score"><span>${escapeHtml(them)}</span><input type="number" name="opponent" min="0" max="99" step="1" inputmode="numeric" required /></label>
        </div>
        <label class="poll-field poll-name"><span>Name for the leaderboard <em>(optional)</em></span><input type="text" name="name" maxlength="20" autocomplete="nickname" /></label>
        <label class="poll-field poll-email"><span>Email <em>(optional, adds you to Hail Mail)</em></span><input type="email" name="email" autocomplete="email" /></label>
        <button type="submit" class="poll-submit">Lock it in</button>
      </form>
      <div class="poll-results" aria-live="polite" hidden></div>
      <div class="poll-board" hidden></div>
      <p class="poll-ben">${ben}</p>
    </div>`;
}

/**
 * The poll again, after the third headline, for phones only (hidden at 900px
 * and up, where the sidebar copy is already beside the river). Below 900px
 * the sidebar sits under every headline, and a poll nobody scrolls to got
 * zero picks its first week. Placed after the third card so the top stories
 * still lead the page.
 */
const RIVER_POLL_AFTER = 3;
function riverPollCard(poll) {
  return predictionWidget(poll, { id: 'call-your-shot-feed', className: 'river-poll' });
}

/**
 * The poll at the end of a post that asks for picks, the pregame post above
 * all. `record.pollGame` is the poll key of the game the post is about
 * (config/predictions.js explains the format). While that game's picks are
 * open, the post ends on the poll itself. Once it's been played, the same
 * spot shows how the readers did ("Readers called it"), filled in by site.js
 * from the predictions function; with nobody having picked, it stays hidden.
 * Only on the post's own page: the Blog archive shows posts in full and would
 * otherwise stack one poll per post.
 */
function postPoll(record, poll) {
  if (!record.pollGame) return '';
  if (poll && poll.key === record.pollGame) {
    return predictionWidget(poll, { id: 'call-your-shot-post', className: 'post-poll', heading: 'Call your shot' });
  }
  return `<div class="post-poll-results" data-game="${escapeHtml(record.pollGame)}" hidden></div>`;
}

/**
 * Phone-only shortcuts to the game-week boxes, under the river heading. Below
 * 900px the sidebar stacks under every headline, about 3,400px down a phone,
 * which is where the poll and the ref card would otherwise sit unseen all
 * week. Moving the boxes themselves up would push the headlines down instead,
 * so this is a row of links that jump to them. Hidden at 900px and up, where
 * the boxes are already on screen beside the river.
 */
function gameWeekJump(gameWeek) {
  const links = [];
  // The river's own copy of the poll (riverPollCard()), a few cards down,
  // rather than the sidebar's at the very bottom.
  if (gameWeek?.poll) links.push(['call-your-shot-feed', `Call your shot: ${gameWeek.poll.opponent}`]);
  const card = gameWeek?.refCrew;
  if (card) {
    links.push(['ref-crew', card.assignment && card.nextDay ? `${card.nextDay}'s ref: ${card.assignment.referee}` : 'Ref watch']);
  }
  if (gameWeek?.filmRoom?.length) links.push(['film-room', 'Film Room']);
  if (!links.length) return '';
  return `
    <nav class="gameweek-jump" aria-label="This week">
      ${links.map(([id, label]) => `<a href="#${id}">${escapeHtml(label)}</a>`).join('\n      ')}
    </nav>`;
}

/** Returns empty string with nothing to show in any widget, and renderPage then widens the river to the full page rather than leaving a dead column. */
function sidebar(videos, games, betting = null, teamStats = null, standings = null, gameWeek = null) {
  const video = videoWidget(videos);
  const film = filmRoomWidget(gameWeek?.filmRoom);
  const poll = predictionWidget(gameWeek?.poll);
  const refs = refCrewWidget(gameWeek?.refCrew);
  const stats = teamStatsWidget(teamStats);
  const standingsBlock = standingsWidget(standings);
  const schedule = scheduleWidget(games, betting);
  if (!video && !film && !schedule && !stats && !standingsBlock && !poll && !refs) return '';
  // Stats, then standings, then schedule, all deliberately — the schedule
  // runs a full season of rows, so anything placed under it is effectively
  // unreachable without a long scroll. Standings sits directly above the
  // schedule specifically (not above stats) because the nav's own Schedule
  // link already jumps straight to id="schedule" on this same widget below —
  // this keeps that link landing right next to the thing a reader jumped
  // here to see, not several widgets above it.
  //
  // All three share a nested column rather than being siblings of the video
  // widget, because above 1400px the rail turns into a two-across row (see
  // the min-width: 1400px block in site.css) — as flat siblings a widget
  // became a third column *beside* the schedule instead of above it. Nesting
  // keeps this same top-to-bottom order true at every width. Below 1400px the
  // wrapper is a no-op: one column inside one column.
  //
  // The poll and the ref card go on top of that column: both are about the
  // next game, which is the first row of the schedule at the bottom of it,
  // and both are only worth anything in the days before kickoff.
  //
  // The Film Room shares a column with the videos, for the same two-across
  // reason, and sits above them: six team uploads put anything underneath
  // about 1,700px down the page, and the breakdowns are the part of that
  // column nobody else's site gives a reader.
  const stack = [poll, refs, stats, standingsBlock, schedule].filter(Boolean).join('\n');
  const watch = [film, video].filter(Boolean).join('\n');
  return `<aside class="sidebar" aria-labelledby="video-rail-heading">
${watch ? `    <div class="sidebar-watch">\n${watch}\n    </div>` : ''}
${stack ? `    <div class="sidebar-stack">\n${stack}\n    </div>` : ''}
  </aside>`;
}

function footer(sources, generatedAt) {
  const teamLinks = sources
    .filter((s) => s.category === 'team')
    .map((s) => `<li><a href="${escapeHtml(s.homepage)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name)}</a></li>`)
    .join('');
  const leagueLinks = sources
    .filter((s) => s.category === 'league')
    .map((s) => `<li><a href="${escapeHtml(s.homepage)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name)}</a></li>`)
    .join('');

  return `<footer class="site-footer">
  <div class="wrap">
    <input type="checkbox" id="footer-toggle" class="nav-toggle-checkbox" />
    <label for="footer-toggle" class="footer-toggle">More about this site</label>
    <div class="footer-grid">
      <div class="footer-col footer-about">
        <h3>About this page</h3>
        <p class="footer-about-full">The Burgundy Wire pulls headlines from the Commanders' official site and national outlets into one running feed. Every link goes straight to the original publisher, and we host no articles ourselves.</p>
        <p class="footer-about-full">Rebuilt automatically every few hours.</p>
        <!-- No Spanish edition yet, and pretending otherwise would be worse
             than saying so. The feed itself is other publishers' headlines in
             their own words, and every link lands on an English article, so
             translating those here would misrepresent what's on the other end.
             What this does is tell a Spanish-speaking reader, in Spanish, that
             their browser can handle the rest. If a real /es/ ever ships, this
             paragraph is what it replaces. -->
        <p class="footer-about-full footer-lang-note" lang="es">¿Prefieres leer en español? Tu navegador puede traducir esta página. Los titulares enlazan a los artículos originales, que están en inglés.</p>
        <p class="footer-about-short">Commanders headlines from official and national sources, rebuilt every few hours.</p>
      </div>
      <div class="footer-col">
        <h3>Team Sources</h3>
        <ul class="source-list source-list-columns">${teamLinks}</ul>
      </div>
      <div class="footer-col">
        <h3>National Coverage</h3>
        <ul class="source-list">${leagueLinks}</ul>
      </div>
      <div class="footer-col footer-links-col">
        <h3>Subscribe</h3>
        <a class="rss-link" href="hail-mail.html">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
          Hail Mail (email)
        </a>
        <a class="rss-link" href="feed.xml">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M4 11a9 9 0 0 1 9 9h-2.5a6.5 6.5 0 0 0-6.5-6.5V11zm0-6a15 15 0 0 1 15 15h-2.5A12.5 12.5 0 0 0 4 7.5V5zm2 12.5A1.75 1.75 0 1 1 6 21a1.75 1.75 0 0 1 0-3.5z"/></svg>
          RSS Feed
        </a>
        <!-- Deliberately not in the main nav — a reader tapping a normal-
             looking nav tab shouldn't land on a full-bleed slideshow that
             takes over the screen. This is the one place someone hosting a
             watch party (or looking for it a second time) would actually
             think to check. -->
        <a class="rss-link" href="tv.html">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-5l1.5 3h-9L12 17H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2v8h14V7H5z"/></svg>
          Watch Party Mode
        </a>
        <!-- Local, not national: the one footer link pointing at a real
             place rather than a source or a feature. Small on purpose: this
             starts at one bar and stays footer-only until it's more than
             that. -->
        <a class="rss-link" href="cville.html">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>
          Cville Spots
        </a>
        <!-- The two game-week pages that grew out of sidebar cards: the ref
             card's numbers in full, and the poll's season standings. -->
        <a class="rss-link" href="whos-reffing.html">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 2h2v20H5zm4 2h11l-3 4.5 3 4.5H9z"/></svg>
          Ref Watch
        </a>
        <a class="rss-link" href="leaderboard.html">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M7 3h10v2h4v3a5 5 0 0 1-4.4 4.96A6 6 0 0 1 13 16.9V19h3v2H8v-2h3v-2.1a6 6 0 0 1-3.6-3.94A5 5 0 0 1 3 8V5h4zm10 4v1c0 .9-.1 1.7-.3 2.5A3 3 0 0 0 19 8V7zM5 7v1a3 3 0 0 0 2.3 2.5A9 9 0 0 1 7 8V7z"/></svg>
          Call Your Shot
        </a>
        <!-- The mailbag. Built unlinked on purpose for a Reddit-driven test,
             which is over: it's being promoted in a post now, and a page a
             reader is invited to use needs a way back to it that isn't one
             old post's hyperlink. -->
        <a class="rss-link" href="wiretaps.html">
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
          Wire Taps
        </a>
      </div>
    </div>
    <!-- Outside .footer-grid on purpose: the grid collapses behind the "More
         about this site" toggle on phones, and this is the one footer link
         that should never need a tap to find. -->
    <a class="warpath-callout" href="https://thewarpath.net/" target="_blank" rel="noopener noreferrer" data-outbound="warpath">
      <span class="warpath-eyebrow">Where this all started</span>
      <span class="warpath-body"><strong>The Warpath</strong> is where I found my closest friends over twenty years ago, and we still talk every day. Commanders takes from actual humans, not an algorithm.</span>
      <span class="warpath-cta">thewarpath.net &rarr;</span>
    </a>
    <div class="footer-bottom">
      <span>Headlines link to their original publishers. The Burgundy Wire is one fan's independent project, built and run solo, not an official team site and not affiliated with the Washington Commanders or the NFL, just deeply, unreasonably invested.</span>
      <span><a href="admin.html" class="footer-admin-link">Admin</a> &middot; <a href="credits.html" class="footer-admin-link">Photo credits</a> &middot; &copy; ${new Date(generatedAt).getFullYear()} The Burgundy Wire</span>
    </div>
  </div>
</footer>`;
}

function weekLabel(record) {
  return `${formatDate(record.windowStart)} – ${formatDate(record.windowEnd)}`;
}

/**
 * The one disclosure line for every post type: digests, previews, originals,
 * and Mondays alike. Used to vary by type (a digest calling itself fully
 * machine-written, a Monday post disclosing a facts/jokes split, an original
 * staying lighter since it's hand-written), but Ben wants one consistent
 * voice regardless of how much of a given post he actually dictated: the
 * take is his, the prose got an AI polish.
 */
function originalDisclosure() {
  return `<p class="digest-disclosure">These are my thoughts. AI just made them pretty. <a href="blog.html">All posts</a></p>`;
}

/**
 * The Hail Mail signup, as a block in the page rather than a popup: at the end
 * of every one of Ben's posts, and as the whole point of hail-mail.html.
 *
 * Posts had no way to subscribe at all. The bar and the modal only exist on
 * the river pages, and a post is where a reader arriving from a shared link
 * lands, right after finishing the thing that might make them want more.
 *
 * Same Netlify form as the modal ("email-subscribe"), so a signup from here
 * lands in the same list; site.js submits it in place. With JavaScript off it
 * posts normally and the reader gets Netlify's own thank-you page.
 */
function hailMailSignup({ eyebrow = 'Hail Mail', heading, body, idSuffix = 'post' }) {
  const inputId = `hail-mail-email-${idSuffix}`;
  return `<aside class="hail-mail-box" aria-label="Sign up for Hail Mail">
      <p class="hail-mail-box-eyebrow">${escapeHtml(eyebrow)}</p>
      ${heading ? `<h2 class="hail-mail-box-heading">${escapeHtml(heading)}</h2>` : ''}
      <p class="hail-mail-box-body">${escapeHtml(body)}</p>
      <form class="hail-mail-box-form" name="email-subscribe" method="POST" data-netlify="true" netlify-honeypot="bot-field">
        <input type="hidden" name="form-name" value="email-subscribe" />
        <input type="hidden" name="bot-field" />
        <input type="hidden" name="src" value="${escapeHtml(idSuffix)}" />
        <label class="visually-hidden" for="${inputId}">Email address</label>
        <input class="hail-mail-box-input" id="${inputId}" type="email" name="email" placeholder="your@email.com" required autocomplete="email" />
        <button class="hail-mail-box-submit" type="submit">Put me on the list</button>
      </form>
      <p class="hail-mail-box-fine">No spam, no ads, nobody else gets your address. One click to unsubscribe.</p>
    </aside>`;
}

/** The end-of-post version: short, because the reader just finished a whole post. */
function postHailMailSignup() {
  return hailMailSignup({
    heading: 'Get the next one in your inbox',
    body: 'Hail Mail is my email for Commanders fans who feel too much. Before every game: my score, the crowd\'s score, who\'s in and who\'s out, and the one thing that made me yell at the TV that week.',
  });
}

/**
 * "Send this to the group chat" at the end of a post. Most of the site's
 * traffic arrives with no referrer, which is mostly people tapping a link in
 * iMessage, Slack or a group text, so the readers who share a post are already
 * the biggest source of new ones. This makes that one tap, and tags the link
 * ?via=share so track.js can count what it brings in.
 *
 * site.js opens the phone's share sheet (navigator.share), or copies the link
 * on a desktop browser without one. The button is hidden until site.js shows
 * it, so with JavaScript off there's no button that does nothing.
 *
 * A Google Preferred Sources link sat under the button for a day (Oct 28) and
 * came out: Google's source tool didn't list the site yet, so the link landed
 * readers on "No results". Once a search for theburgundywire.com at
 * google.com/preferences/source finds it, the link is
 * https://www.google.com/preferences/source?q=theburgundywire.com
 */
function postShare({ siteUrl, path, title }) {
  const url = `${canonicalUrl(siteUrl, path)}?via=share`;
  return `<aside class="post-share" aria-label="Share this post">
      <div class="post-share-row" data-share-url="${escapeHtml(url)}" data-share-title="${escapeHtml(title)}" hidden>
        <p class="post-share-ask">Know somebody who needs to read this?</p>
        <button type="button" class="post-share-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2z"/></svg>
          Send it to the group chat
        </button>
        <p class="post-share-done" role="status" hidden>Link copied. Go paste it in the chat.</p>
      </div>
    </aside>`;
}

/**
 * A small gold "chip in" button at the end of each of Ben's posts, under the
 * share button. Added Oct 29: the Donate tab in the nav hadn't brought in a
 * dollar since the first week, and the end of a post is where a reader is
 * most likely to feel they owe the site something. One solid pill and one
 * line, no box, no banner; it sits in the share row's spot so the end of a
 * post doesn't grow a new section. Plain HTML, so it shows with JavaScript
 * off (the share button doesn't).
 */
function postDonate() {
  return `<p class="post-donate">
      <span class="post-donate-ask">Zero pop-ups, zero car insurance ads. Just me, rattling the tip jar like it's fourth and short.</span>
      <a class="post-donate-btn" href="donate.html">Chip in a few bucks</a>
    </p>`;
}

/**
 * Model citation markers ("[3, 11]") are for validation, not the reading
 * view — the consolidated source list at the end of the post carries that
 * job instead. Also spaces out ESPN's own play-by-play abbreviation style
 * ("L.Altmyer") into normal prose ("L. Altmyer") — the model quotes that
 * style verbatim from the source plays, but it reads as a typo once it's in
 * a sentence meant to be read, not a box score. "T.J.Watt" only gains the
 * one space before the surname, matching how a compound-initial name is
 * actually punctuated ("T.J. Watt").
 */
const stripInlineCites = (text) =>
  String(text || '')
    .replace(/\s*\[[\d,\s]+\]/g, '')
    .replace(/\b([A-Z])\.([A-Z][a-z])/g, '$1. $2');

/**
 * Published Blog posts (weekly recaps and game previews), reshaped into the
 * same item fields itemCard() already knows how to render — so a new post
 * competes for river placement by its own publish date instead of getting
 * pinned above or below real headlines. `internal: true` is the only field
 * a normal collected item never has; it's what tells itemCard() to link
 * same-site instead of opening a new tab.
 */
export function blogRiverItems(digests, previews, originals = [], mondays = []) {
  // The post's own first photo (the first `!photo` marker it actually shows),
  // for the thumbnail on its pinned river card (see itemCard). Never the stock
  // share-card backgrounds: there are only three, so every post would look the
  // same. A post without a photo just gets the card without one.
  const firstPhoto = (record) => {
    const key = (record.paragraphs || [])
      .map((p) => (String(p).startsWith('!photo ') ? String(p).slice(7).trim() : null))
      .find((k) => k && record.photos?.[k]);
    const photo = key && record.photos[key];
    return photo ? { src: `photos/${photo.file}`, w: photo.w, h: photo.h } : null;
  };
  const fromDigest = (record) => ({
    id: `blog-digest-${record.week}`,
    sourceId: 'blog',
    sourceName: 'The Burgundy Wire',
    category: 'blog',
    url: `blog-${record.week}.html`,
    title: record.digest.headline,
    excerpt: firstSentences(stripInlineCites(record.digest.lede), 2),
    publishedAt: record.reviewedAt || record.generatedAt,
    // Optional per-post override for how long it stays pinned; see
    // pinFreshBlogPosts in build.js. Undefined means the normal window.
    pinHours: record.pinHours,
    internal: true,
  });
  const fromPreview = (record) => ({
    id: `blog-preview-${record.gameKey}`,
    sourceId: 'blog',
    sourceName: 'The Burgundy Wire',
    category: 'blog',
    url: `blog-preview-${record.gameKey}.html`,
    title: record.digest.headline,
    excerpt: firstSentences(stripInlineCites(record.digest.lede), 2),
    publishedAt: record.reviewedAt || record.generatedAt,
    // Optional per-post override for how long it stays pinned; see
    // pinFreshBlogPosts in build.js. Undefined means the normal window.
    pinHours: record.pinHours,
    internal: true,
  });
  // category: 'original' rather than 'blog' — same page placement (see
  // PAGES below), but its own badge text on the river card so a hand-written
  // post reads as distinct from an AI-generated recap at a glance.
  const fromOriginal = (record) => ({
    id: `blog-original-${record.slug}`,
    sourceId: 'blog',
    sourceName: 'The Burgundy Wire',
    category: 'original',
    url: `blog-original-${record.slug}.html`,
    title: record.title,
    excerpt: firstSentences(essayProse(record.paragraphs)[0], 2),
    publishedAt: record.publishedAt,
    // Optional per-post override for how long it stays pinned; see
    // pinFreshBlogPosts in build.js. Undefined means the normal window.
    pinHours: record.pinHours,
    // A pregame post carries its game's poll; pinFreshBlogPosts uses it to
    // drop the pin once that game's Monday recap is up.
    pollGame: record.pollGame,
    thumb: firstPhoto(record),
    internal: true,
  });
  // Same reasoning as fromOriginal above: its own category so the river
  // card badge reads "A Case of the Mondays" rather than a generic AI-digest
  // "Blog" badge.
  const fromMonday = (record) => ({
    id: `blog-monday-${record.key}`,
    sourceId: 'blog',
    sourceName: 'The Burgundy Wire',
    category: 'monday',
    url: `blog-monday-${record.key}.html`,
    title: record.title,
    excerpt: firstSentences(essayProse(record.paragraphs)[0], 2),
    publishedAt: record.reviewedAt || record.generatedAt,
    // Optional per-post override for how long it stays pinned; see
    // pinFreshBlogPosts in build.js. Undefined means the normal window.
    pinHours: record.pinHours,
    thumb: firstPhoto(record),
    internal: true,
  });
  return [...digests.map(fromDigest), ...previews.map(fromPreview), ...originals.map(fromOriginal), ...mondays.map(fromMonday)];
}

/** River card entry for the live game-day post, so it shows on the main river alongside other blog content. */
export function liveGameRiverItem(state) {
  if (!state?.entries?.length) return null;
  const ft = state.finalThoughts;
  const title = ft?.headline || `Commanders vs. ${state.opponent} — Game Recap`;
  const lede = ft?.body ? firstSentences(ft.body, 2) : (state.entries[state.entries.length - 1]?.body || '');
  return {
    id: 'blog-live-game',
    sourceId: 'blog',
    sourceName: 'The Burgundy Wire',
    category: 'blog',
    url: 'blog.html',
    title,
    excerpt: firstSentences(lede, 2),
    publishedAt: liveReleasedAt(state),
    internal: true,
  };
}

/**
 * Threads are an internal organizing tool for citations, not a reader-facing
 * feature — see prompt.js's STRUCTURE rule. No heading, no wrapping box; the
 * bodies are meant to read as one continuous column when concatenated.
 */
function digestThread(thread, rosterIndex) {
  return `      <p class="digest-para">${linkPlayers(stripInlineCites(thread.body), rosterIndex)}</p>`;
}

/**
 * Every citation used anywhere in the post, deduplicated and in first-cited
 * order, so a source backing three different threads appears once — not
 * scattered across three separate boxes. Read like an article's own reference
 * list rather than a per-paragraph appendix, which is the whole point: a
 * professional recap attributes reporting once, not after every sentence.
 */
function collectCites(digest) {
  const seen = new Set();
  const order = [];
  const add = (cites) => {
    for (const n of cites || []) {
      if (seen.has(n)) continue;
      seen.add(n);
      order.push(n);
    }
  };
  digest.threads.forEach((t) => add(t.cites));
  return order;
}

/**
 * Collapsed by default behind one toggle — a flat visible list of 30-40
 * sources dominated the bottom of the page more than the article itself.
 * Native <details>, so it works with no JavaScript.
 */
function digestSourceFooter(cites, byIndex) {
  const items = cites
    .map((n) => byIndex.get(n))
    .filter(Boolean)
    .map((e) => {
      const label = e.kind === 'post' ? `@${e.handle}` : e.sourceName;
      const what = e.kind === 'post' ? e.text : e.title;
      return `<li><a href="${escapeHtml(e.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>: ${escapeHtml(what)}</li>`;
    })
    .join('');
  if (!items) return '';
  return `
      <section class="digest-source-footer">
        <details class="digest-source-toggle">
          <summary>Sources (${cites.length})</summary>
          <p class="digest-source-note">This recap was written from the reporting below. Follow any link for the original story.</p>
          <ol class="digest-source-list">${items}</ol>
        </details>
      </section>`;
}

/** Shared by the single-post page and the index — the index now shows full
 * recaps rather than link-out previews, so both need the same article body. */
function digestArticleBody(record, rosterIndex, headingTag = 'h2') {
  const byIndex = new Map(record.corpus.map((e) => [e.n, e]));
  const { digest } = record;
  const threads = digest.threads.map((t) => digestThread(t, rosterIndex)).join('\n');
  const sourceFooter = digestSourceFooter(collectCites(digest), byIndex);
  return `
    <article class="digest-post">
      <${headingTag}>${escapeHtml(digest.headline)}</${headingTag}>
      <p class="digest-week">Week of ${escapeHtml(weekLabel(record))} · generated ${escapeHtml(formatDateTime(record.generatedAt))}</p>
      <p class="digest-lede">${linkPlayers(stripInlineCites(digest.lede), rosterIndex)}</p>
${threads}
${sourceFooter}
    </article>`;
}

/**
 * Same shape as digestArticleBody, and reuses digestThread/digestSourceFooter
 * unchanged — the one thing a preview record doesn't carry that a weekly
 * digest does is windowStart/windowEnd (there's no "week of" for a preview,
 * just a specific game), so this writes its own subtitle line instead of
 * calling weekLabel().
 */
function previewArticleBody(record, rosterIndex, headingTag = 'h2') {
  const byIndex = new Map(record.corpus.map((e) => [e.n, e]));
  const { digest } = record;
  const threads = digest.threads.map((t) => digestThread(t, rosterIndex)).join('\n');
  const sourceFooter = digestSourceFooter(collectCites(digest), byIndex);
  const matchup = `Preview: ${record.homeAway === 'AT' ? 'at' : 'vs.'} ${record.opponent}`;
  return `
    <article class="digest-post preview-post">
      <${headingTag}>${escapeHtml(digest.headline)}</${headingTag}>
      <p class="digest-week">${escapeHtml(matchup)} · generated ${escapeHtml(formatDateTime(record.generatedAt))}</p>
      <p class="digest-lede">${linkPlayers(stripInlineCites(digest.lede), rosterIndex)}</p>
${threads}
${sourceFooter}
    </article>`;
}

/**
 * One photo, sized from the record so the browser reserves its space before
 * the file arrives. Everything here comes from `photos` in the post's own JSON
 * (see scripts/process-photos.sh, which writes the real output dimensions).
 *
 * Always lazy, with no opt-out. Every photo on the site sits below the fold
 * (the first slide of a slideshow included, since a slideshow is a coda placed
 * after the prose), and blog.html renders every post in full, so an eager
 * image there would be a guaranteed download of something the reader may never
 * scroll to. Lazy is what keeps a twelve-photo page off the critical path.
 */
function essayPhoto(photo, { className = 'essay-figure' } = {}) {
  const caption = photo.caption
    ? `<figcaption class="essay-figcaption">${escapeHtml(photo.caption)}</figcaption>`
    : '';
  // Inline portrait photos are capped at 720px tall (see .essay-figure > img).
  // The cap is a width, from the photo's own ratio, so the browser can still
  // reserve the box from the width/height attributes before the image loads.
  const portraitCap =
    className === 'essay-figure' && Number(photo.h) > Number(photo.w)
      ? ` style="max-width:${Math.round((720 * Number(photo.w)) / Number(photo.h))}px"`
      : '';
  return `<figure class="${className}">
        <img src="photos/${escapeHtml(photo.file)}" width="${photo.w}" height="${photo.h}" alt="${escapeHtml(photo.alt || '')}" loading="lazy" decoding="async"${portraitCap} />
        ${caption}
      </figure>`;
}

/**
 * A phone clip from a game, for the rare post where something moved.
 *
 * preload="none" is the entire reason a video is allowed on this site at
 * all. Without it every reader downloads two megabytes whether or not they
 * ever press play, on a host billed by the deploy and a page that otherwise
 * weighs a couple hundred kilobytes. With it the browser fetches the poster
 * JPEG and nothing else until someone actually asks, so a clip nobody
 * watches costs the same as one more photograph.
 *
 * No autoplay and no muted-loop treatment: these have crowd noise, which is
 * most of why they are worth watching, and a video that starts shouting at a
 * reader who came for a blog post is a bad houseguest. width/height are the
 * real encoded dimensions (see scripts/process-videos.sh) so the page
 * reserves the space and nothing jumps when it loads.
 */
function essayVideo(video) {
  const caption = video.caption
    ? `<figcaption class="essay-figcaption">${escapeHtml(video.caption)}</figcaption>`
    : '';
  return `<figure class="essay-figure essay-figure-video">
        <video
          class="essay-video"
          controls
          preload="none"
          playsinline
          poster="videos/${escapeHtml(video.poster)}"
          width="${video.w}"
          height="${video.h}">
          <source src="videos/${escapeHtml(video.file)}" type="video/mp4" />
          ${escapeHtml(video.alt || 'A video clip from the game.')}
        </video>
        ${caption}
      </figure>`;
}

/**
 * A run of "thank you" in each language the site's readers actually come from
 * (see the `thanks` field on a Blog record).
 *
 * The whole reason this is a template function instead of one more sentence
 * typed into a paragraph: paragraph text goes through linkPlayers(), which
 * HTML-escapes everything, so a paragraph physically cannot carry the `lang`
 * attribute each of these words needs. Without `lang`, a screen reader
 * pronounces Ευχαριστώ and 감사합니다 with an English voice, and a browser
 * picks the wrong font for Chinese vs Japanese Han characters. Marking each
 * word up properly is the difference between actually addressing an
 * international reader and just decorating a page with their alphabet.
 *
 * `dir: 'rtl'` on the Arabic entry matters for the same class of reason: an
 * inline element carrying its own dir gets bidi isolation, so the Latin
 * punctuation and the romanization sitting next to it stop reordering
 * themselves around the Arabic.
 *
 * A list, not a paragraph, because that's what it is.
 */
function thanksList(thanks) {
  if (!Array.isArray(thanks) || !thanks.length) return '';
  const items = thanks
    .map((t) => {
      if (!t?.word) return '';
      const dir = t.dir ? ` dir="${escapeHtml(t.dir)}"` : '';
      const roman = t.roman
        ? ` <span class="thanks-roman">(${escapeHtml(t.roman)})</span>`
        : '';
      const where = t.where
        ? `<span class="thanks-where">${escapeHtml(t.where)}</span>`
        : '';
      return `        <li class="thanks-item"><span class="thanks-word" lang="${escapeHtml(t.lang)}"${dir}>${escapeHtml(t.word)}</span>${roman}${where}</li>`;
    })
    .filter(Boolean)
    .join('\n');
  if (!items) return '';
  return `      <ul class="thanks-list">
${items}
      </ul>`;
}

/**
 * Essay prose for originals and Monday posts. Ordinary paragraphs, plus four
 * inline markers:
 *
 *   "## Heading"   → a section subhead. Long personal essays need somewhere
 *                    for the eye to rest.
 *   "!photo <key>" → the photo stored under that key in the record's `photos`
 *                    map, dropped in at exactly this point in the prose.
 *   "!thanks"      → the record's `thanks` list (see thanksList). Takes no key
 *                    because there's only ever one of these in a post.
 *   "!callout"     → the record's `callout` (see partnerCallout), for a post
 *                    that needs it inside a section rather than after the
 *                    prose. A Monday record with a `callout` and no marker
 *                    still gets it appended the old way, so nothing already
 *                    published moves.
 *
 * All four are markers inside paragraphs[] rather than parallel fields because
 * position is the whole point: a subhead or a photo means nothing except in
 * relation to the paragraph it sits next to, and a separate array would have
 * to re-encode that ordering anyway. The heavier *data* still lives in its own
 * field, since width/height/alt/caption is more than belongs in a marker
 * string.
 *
 * An unknown key renders nothing rather than throwing. Losing one photo is a
 * better failure than a build that dies over a typo in a caption file.
 */
function essayParagraphs(paragraphs, rosterIndex, { photos = {}, videos = {}, thanks = null, callout = null, slideshow = null, subheadTag = 'h3' } = {}) {
  return paragraphs
    .map((p) => {
      if (p.startsWith('## ')) {
        // One level under the post title: h2 on a post's own page (title is
        // h1), h3 on blog.html, where the title is an h2.
        return `<${subheadTag} class="digest-subhead">${escapeHtml(p.slice(3).trim())}</${subheadTag}>`;
      }
      if (p.startsWith('!photo ')) {
        const photo = photos[p.slice(7).trim()];
        return photo ? essayPhoto(photo) : '';
      }
      if (p.trim() === '!thanks') {
        return thanksList(thanks);
      }
      if (p.trim() === '!callout') {
        return partnerCallout(callout);
      }
      if (p.trim() === '!slideshow') {
        return slideshow ? photoSlideshow(slideshow, photos) : '';
      }
      if (p.startsWith('!video ')) {
        const video = videos[p.slice(7).trim()];
        return video ? essayVideo(video) : '';
      }
      return `<p class="digest-para">${proseWithLinks(p, rosterIndex)}</p>`;
    })
    .join('\n');
}

/**
 * `[text](page.html)` inside a paragraph becomes a link; everything else is
 * escaped and player-linked as before. Added Oct 30 so a post can point at
 * the site's own pages (Ref Watch, the leaderboard) mid-sentence instead of
 * only in the plug box at the end. Only this site's own pages or https URLs,
 * and the link text is escaped like any other prose.
 */
const PROSE_LINK = /\[([^\]\n]+)\]\(((?:https:\/\/|[a-z0-9-]+\.html)[^)\s]*)\)/g;
function proseWithLinks(p, rosterIndex) {
  let out = '';
  let last = 0;
  for (const m of p.matchAll(PROSE_LINK)) {
    out += linkPlayers(p.slice(last, m.index), rosterIndex);
    const external = m[2].startsWith('https://');
    out += `<a href="${escapeHtml(m[2])}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(m[1])}</a>`;
    last = m.index + m[0].length;
  }
  return out + linkPlayers(p.slice(last), rosterIndex);
}

/**
 * Just the prose lines of an essay, with the "## ", "!photo " and "!thanks"
 * markers dropped ("!callout" and "!slideshow" too). For anywhere a post is reduced to plain text (river card
 * excerpts, meta descriptions, the blog index) where a raw marker leaking
 * through would read as "!photo tailgate-wings" in a Google result.
 *
 * Today's posts happen to open with prose, so nothing leaks; this is here so
 * that stays true when someone leads a future post with a photo.
 */
function essayProse(paragraphs) {
  return paragraphs.filter(
    (p) =>
      !p.startsWith('## ') &&
      !p.startsWith('!photo ') &&
      !p.startsWith('!video ') &&
      p.trim() !== '!thanks' &&
      p.trim() !== '!callout' &&
      p.trim() !== '!slideshow',
  ).map((p) => p.replace(PROSE_LINK, '$1'));
}

/**
 * A horizontally scrolling photo strip, for a post that wants a run of images
 * as a set rather than interleaved with the prose.
 *
 * Built on CSS scroll-snap, so the thing already works with no JavaScript at
 * all: it's a scrollable row of figures, swipeable on a phone and scrollable
 * with a trackpad. src/site/assets/site.js only adds the arrows, the dots and
 * the auto-advance on top of that. Same reasoning as the rest of the site:
 * the content shouldn't depend on the enhancement.
 */
function photoSlideshow(slideshow, photos) {
  const slides = (slideshow.keys || [])
    .map((key) => photos[key])
    .filter(Boolean)
    .map((photo) => essayPhoto(photo, { className: 'slideshow-slide' }));
  if (!slides.length) return '';
  const heading = slideshow.heading
    ? `<h3 class="digest-subhead">${escapeHtml(slideshow.heading)}</h3>`
    : '';
  // Intro is trusted raw HTML, same rule as `plug` below: these records are
  // hand-authored by the site owner, and it needs to carry a link.
  const intro = slideshow.intro ? `<p class="digest-para">${slideshow.intro}</p>` : '';
  return `${heading}
${intro}
      <div class="slideshow" data-slideshow aria-roledescription="carousel" aria-label="${escapeHtml(slideshow.heading || 'Photos')}">
        <div class="slideshow-viewport">
          <div class="slideshow-track" data-slideshow-track tabindex="0">
${slides.join('\n')}
          </div>
        </div>
      </div>`;
}

/**
 * Hand-written posts (src/digest/originals.js) — no threads, no citations,
 * no corpus; just paragraphs someone actually typed. The "Original" badge is
 * the one visible signal that separates this from the AI-generated recap
 * and preview posts sharing the same Blog archive.
 */
function originalArticleBody(record, rosterIndex, headingTag = 'h2', poll = undefined) {
  const photos = record.photos || {};
  const paragraphs = essayParagraphs(record.paragraphs, rosterIndex, {
    photos,
    videos: record.videos || {},
    thanks: record.thanks,
    callout: record.callout,
    slideshow: record.slideshow,
    subheadTag: headingTag === 'h1' ? 'h2' : 'h3',
  });
  // Raw HTML, not escaped like the paragraphs above — trusted because these
  // records are hand-authored by the site owner, not user input. Lets a plug
  // like "go listen to the Music page" carry a real link instead of a bare
  // URL, without teaching every paragraph to parse markdown for one field.
  const plug = record.plug ? `<p class="digest-para original-plug">${record.plug}</p>` : '';
  // After the prose and before the plug: a slideshow is a coda by default,
  // not an interruption. A post using "!photo" markers instead gets its
  // images inline above and no slideshow at all; nothing stops a post doing
  // both. A post that would rather lead with the pictures than end on them
  // places a "!slideshow" marker itself, and then it must not also be
  // appended here or it would render twice. Same rule as "!callout" above.
  const usesSlideshowMarker = record.paragraphs.some((p) => p.trim() === '!slideshow');
  const slideshow = record.slideshow && !usesSlideshowMarker ? photoSlideshow(record.slideshow, photos) : '';
  return `
    <article class="digest-post original-post">
      <p class="original-badge-row"><span class="badge badge-blog">Blog</span></p>
      <${headingTag}>${escapeHtml(record.title)}</${headingTag}>
      ${postByline(record.publishedAt)}
${paragraphs}
${slideshow}
${plug}
${poll === undefined ? '' : postPoll(record, poll)}
${wireTapsAsk(record.wireTaps)}
    </article>`;
}

/**
 * A one-off shoutout for a real person or business Ben wants to highlight
 * inside a post's own body. Deliberately not styled as a card (no border box,
 * no fill): a bordered/backgrounded box read as generic component-library
 * chrome once it was actually on the page, so this is a plain editorial
 * pull-quote instead: hairline rules top and bottom, the name itself carrying
 * the weight in large display type. `record.callout` is optional and
 * per-post (see data/mondays/2026-09-07.json for the first one, Högwaller
 * Brewing), not a general feature every post needs.
 */
function partnerCallout(callout) {
  if (!callout) return '';
  // An internal target (no scheme, e.g. "wiretaps.html") gets neither a new tab
  // nor the outbound beacon. A page on this site isn't a click-through to
  // somebody else's writing, and counting one as outbound would quietly inflate
  // the only number here that means "a reader went and read the source" (see
  // the outbound handler in site.js).
  const external = /^[a-z][a-z0-9+.-]*:/i.test(callout.url || '');
  const attrs = external
    ? ` target="_blank" rel="noopener noreferrer" data-outbound="${escapeHtml(callout.outboundId || 'partner')}"`
    : '';
  return `<a class="partner-pull" href="${escapeHtml(callout.url)}"${attrs}>
      <span class="partner-pull-eyebrow">${escapeHtml(callout.eyebrow)}</span>
      <span class="partner-pull-name">${escapeHtml(callout.name)}</span>
      <span class="partner-pull-body">${escapeHtml(callout.body)}</span>
      <span class="partner-pull-cta">${escapeHtml(callout.cta)} &rarr;</span>
    </a>`;
}

/**
 * The question a post ends on, and the way to answer it. Added after Wire
 * Taps went its whole first month without a real question: the only way in
 * was a footer button and an open "ask me anything," which gets nothing. A
 * specific question, at the end of a post, put to someone who just read all
 * of it, is the easiest one there is to answer. `record.wireTaps` is that
 * question, written per post; a post without one ends the way it always has.
 * The same pull-quote treatment as partnerCallout() above, one link, so the
 * whole block is the tap target on a phone.
 */
function wireTapsAsk(question) {
  if (!question) return '';
  return `<a class="partner-pull wiretaps-ask" href="wiretaps.html">
      <span class="partner-pull-eyebrow">Your turn</span>
      <span class="wiretaps-ask-question">${escapeHtml(question)}</span>
      <span class="partner-pull-body">Answer it, argue with me, or ask me anything else. Anonymous is fine.</span>
      <span class="partner-pull-cta">Send it to Wire Taps &rarr;</span>
    </a>`;
}

/**
 * "A Case of the Mondays" (src/digest/monday-generate.js) — its own record
 * shape, plain paragraphs like an original post rather than threads with
 * per-sentence citations, because the whole point is a looser, funnier
 * voice than the digest/preview pipeline's citation discipline allows (see
 * monday-prompt.js).
 */
function mondayArticleBody(record, rosterIndex, headingTag = 'h2', poll = undefined) {
  // photos and thanks are passed for parity with originalArticleBody. They
  // were missing here only because Monday posts predate both markers, and
  // the omission failed silently in the worst way: essayParagraphs resolves
  // an unknown "!photo key" to an empty string, so a Monday post with photos
  // in it would publish with the pictures simply absent and nothing anywhere
  // saying why.
  const paragraphs = essayParagraphs(record.paragraphs, rosterIndex, {
    photos: record.photos || {},
    videos: record.videos || {},
    thanks: record.thanks,
    callout: record.callout,
    slideshow: record.slideshow,
    subheadTag: headingTag === 'h1' ? 'h2' : 'h3',
  });
  // Appended only when the prose didn't place it with a "!callout" marker, so
  // the already-published Monday post that predates the marker keeps its
  // callout at the end and doesn't render it twice.
  const usesMarker = record.paragraphs.some((p) => p.trim() === '!callout');
  const callout = usesMarker ? '' : partnerCallout(record.callout);
  // Same trusted-HTML `plug` line originals have (see originalArticleBody),
  // for a closing link like "Roll Call is here." Monday posts never needed
  // one until the Oct 20 recap thanked the first readers to write in.
  const plug = record.plug ? `<p class="digest-para original-plug">${record.plug}</p>` : '';
  return `
    <article class="digest-post monday-post">
      <p class="original-badge-row"><span class="badge badge-blog">Blog</span></p>
      <${headingTag}>${escapeHtml(record.title)}</${headingTag}>
      ${postByline(record.reviewedAt || record.generatedAt)}
${paragraphs}
${callout}
${plug}
${poll === undefined ? '' : postPoll(record, poll)}
${wireTapsAsk(record.wireTaps)}
    </article>`;
}

/**
 * The live game-day post — separate from digestArticleBody because its data
 * shape is fundamentally different (an accumulating list of quarter
 * entries from data/live-game.json, not a single one-shot digest record).
 * Entries render newest-first, matching live-blog convention, and no
 * source-footer link list — the "sources" here are ESPN's own play text and
 * a handful of social posts (see src/digest/live-generate.js), not linkable
 * articles the way the weekly digest's citations are.
 */
/**
 * The model may write one paragraph or several (separated by a blank line,
 * see live-prompt.js) depending on how much real detail was available —
 * each becomes its own <p> rather than one block with a raw line break
 * sitting in the middle of it. Citation brackets ([3, 5]) are for grounding
 * only, never reader-facing, same as the weekly digest's stripInlineCites.
 */
function liveParagraphs(text, rosterIndex) {
  return String(text || '')
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((para) => `<p class="digest-para">${linkPlayers(stripInlineCites(para.trim()), rosterIndex)}</p>`)
    .join('\n        ');
}

/**
 * Generated once, at game end (see generateFinalThoughts in
 * live-generate.js) — a step back from the quarter-by-quarter play-by-play
 * to an actual postgame take, plus this site's own running bit instead of
 * a generic "game ball".
 */
const LIVE_AWARD_ICON = '<svg class="live-award-icon" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M11 21h-1l1-7H7.5c-.58 0-.57-.32-.38-.66l.07-.11L13 3h1l-1 7h3.5c.49 0 .56.33.47.51l-.07.15L11 21z"/></svg>';

function liveAwardCard(kind, recipient, reason, rosterIndex) {
  return `
        <div class="live-award live-award--${kind}">
          <p class="live-award-name">${LIVE_AWARD_ICON} The Live Wire Award &middot; ${kind === 'hero' ? 'Hero' : 'Goat'}</p>
          <p class="live-award-recipient">${linkPlayers(stripInlineCites(recipient || ''), rosterIndex)}</p>
          <p class="live-award-reason">${linkPlayers(stripInlineCites(reason || ''), rosterIndex)}</p>
        </div>`;
}

/**
 * Real photos from posts already cited in the body text (see
 * photosFromCites() in live-generate.js) — never a photo the model picked on
 * its own, so every image here is one a reader could also find by following
 * the same post's own link. Wrapped in a link back to that post rather than
 * shown bare, same "always attribute" rule as everything else on this page.
 */
function finalThoughtsPhotos(images) {
  if (!images?.length) return '';
  return `
        <div class="live-photo-row">
          ${images
            .map(
              (img) => `<a class="live-photo" href="${escapeHtml(img.postUrl)}" target="_blank" rel="noopener noreferrer">
            <img src="${escapeHtml(img.url)}" alt="" loading="lazy" />
            <span class="live-photo-credit">via @${escapeHtml(img.author)}</span>
          </a>`,
            )
            .join('\n          ')}
        </div>`;
}

function finalThoughtsBlock(finalThoughts, rosterIndex) {
  if (!finalThoughts) return '';
  // Written after the last entry rather than alongside it, so it gets its own
  // posting time for the same reason the entries do — see the note in
  // liveGamePost().
  const posted = finalThoughts.generatedAt
    ? `<time class="live-entry-time" datetime="${escapeHtml(finalThoughts.generatedAt)}">${escapeHtml(formatDateTime(finalThoughts.generatedAt))}</time>`
    : '';
  return `
      <div class="live-final-thoughts">
        <h3>Final Thoughts${posted ? ` <span class="live-final-thoughts-time">${posted}</span>` : ''}</h3>
        ${finalThoughtsPhotos(finalThoughts.images)}
        ${liveParagraphs(finalThoughts.body, rosterIndex)}
        <p class="live-award-tagline">Two Live Wire Awards a game: Hero for the single biggest positive impact, Goat for the single biggest negative one.</p>
        <div class="live-award-row">
${liveAwardCard('hero', finalThoughts.heroRecipient, finalThoughts.heroReason, rosterIndex)}
${liveAwardCard('goat', finalThoughts.goatRecipient, finalThoughts.goatReason, rosterIndex)}
        </div>
        <p class="live-wiretaps-plug">Got a question after that one? <a href="wiretaps.html">Send it to Wire Taps</a>. Starting Friday, September 18, it's a regular weekly feature, so this is a good time to get your question in.</p>
      </div>`;
}

/**
 * When the live post last said something new — its newest entry, or the
 * final-thoughts wrap-up written after the last one. This is the post's
 * release time, so the Blog index can sort it into the stream by date like
 * every other post instead of pinning it on top: while a game is in progress
 * it's minutes old and lands first on its own, and once the game is over a
 * post published later correctly moves above it.
 */
function liveReleasedAt(state) {
  return (
    [state?.finalThoughts?.generatedAt, ...(state?.entries || []).map((e) => e.generatedAt)]
      .filter(Boolean)
      .sort()
      .pop() || ''
  );
}

/**
 * The live game-day post — separate from digestArticleBody because its data
 * shape is fundamentally different (an accumulating list of quarter
 * entries from data/live-game.json, not a single one-shot digest record).
 * Entries render newest-first, matching live-blog convention, with the
 * once-per-game final-thoughts wrap-up (if any) leading the whole post.
 * No source-footer link list — the "sources" here are ESPN's own play text
 * and a handful of social posts (see src/digest/live-generate.js), not
 * linkable articles the way the weekly digest's citations are.
 */
function liveGamePost(state, rosterIndex) {
  if (!state?.entries?.length) return '';
  const badge = state.gameOver ? '' : ' <span class="live-badge" aria-label="Game in progress">Live</span>';
  const finalScore = state.entries[state.entries.length - 1]?.score;
  const scoreLine = state.gameOver && finalScore
    ? `Final: Commanders ${finalScore.commanders}, ${escapeHtml(state.opponent)} ${finalScore.opponent}`
    : `Live: Commanders vs ${escapeHtml(state.opponent)}${badge}`;
  // Once final-thoughts exists, its (deliberately sassy, see live-prompt.js
  // rule 8) headline becomes the real title, with the plain score line
  // demoted to a subtitle underneath rather than doubling up on the score.
  const sassyHeadline = state.finalThoughts?.headline ? linkPlayers(stripInlineCites(state.finalThoughts.headline), rosterIndex) : null;
  const titleBlock = sassyHeadline
    ? `<h2>${sassyHeadline}</h2>\n      <p class="live-score-subtitle">${scoreLine}</p>`
    : `<h2>${scoreLine}</h2>`;
  const entries = [...state.entries]
    .reverse()
    .map((e) => {
      // Each entry goes up mid-game, minutes after the period it covers, so it
      // carries its own posting time. "End of Q3" alone doesn't tell a reader
      // arriving later whether they're looking at something from ten minutes
      // ago or from last Saturday — and since entries accumulate into one post
      // over several hours, the post's own date can't answer that either.
      // <time datetime> so the machine-readable instant rides along with the
      // formatted one, same as the river's cards.
      const posted = e.generatedAt
        ? ` &middot; <time class="live-entry-time" datetime="${escapeHtml(e.generatedAt)}">${escapeHtml(formatDateTime(e.generatedAt))}</time>`
        : '';
      return `
      <div class="live-entry">
        <p class="live-entry-meta">${escapeHtml(e.label)} &middot; Commanders ${e.score.commanders}, ${escapeHtml(state.opponent)} ${e.score.opponent}${posted}</p>
        ${liveParagraphs(e.body, rosterIndex)}
      </div>`;
    })
    .join('\n');
  return `
    <article class="digest-post live-game-post">
      ${titleBlock}
${finalThoughtsBlock(state.finalThoughts, rosterIndex)}
${entries}
    </article>`;
}

export function renderWeeklyPost(record, { siteName, siteUrl, sources, generatedAt, rosterIndex = null, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false }) {
  const { digest } = record;
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(digest.headline)} | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(digest.lede)}">
${socialMetaTags({ title: `${digest.headline} | ${siteName}`, description: digest.lede, siteUrl, path: `blog-${record.week}.html`, publishedAt: record.reviewedAt || record.generatedAt })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('blog.html', true, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div>
${digestArticleBody(record, rosterIndex, 'h1')}
    ${originalDisclosure()}
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/** Same shape as renderWeeklyPost, using previewArticleBody() instead of digestArticleBody() — see that function's own comment for why. */
export function renderPreviewPost(record, { siteName, siteUrl, sources, generatedAt, rosterIndex = null, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false }) {
  const { digest } = record;
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(digest.headline)} | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(digest.lede)}">
${socialMetaTags({ title: `${digest.headline} | ${siteName}`, description: digest.lede, siteUrl, path: `blog-preview-${record.gameKey}.html`, publishedAt: record.reviewedAt || record.generatedAt })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('blog.html', true, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div>
${previewArticleBody(record, rosterIndex, 'h1')}
    ${originalDisclosure()}
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

export function renderOriginalPost(record, { siteName, siteUrl, sources, generatedAt, rosterIndex = null, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false, shareImage = null }) {
  // The opening paragraph alone is only 2 sentences, so pull the third from the
  // paragraph after it rather than stopping short of the requested length.
  // essayProse() first, or a leading subhead or photo marker would end up in
  // the search snippet and the link preview.
  const excerpt = firstSentences(essayProse(record.paragraphs).slice(0, 2).join(' '), 3);
  // A post's own one-line `summary`, when it has one, for search results and
  // link previews: it says what the post is about (opponent, topic), where the
  // opening line is usually a joke that needs the rest of the post. The river
  // card keeps the opening line, since that's where the voice is.
  const description = record.summary || excerpt;
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(record.seoTitle || record.title)} | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `${record.seoTitle || record.title} | ${siteName}`, description, siteUrl, path: `blog-original-${record.slug}.html`, image: shareImage, publishedAt: record.publishedAt })}
${blogPostingJsonLd({ headline: record.seoTitle || record.title, description, siteUrl, path: `blog-original-${record.slug}.html`, publishedAt: record.publishedAt, modifiedAt: record.updatedAt, image: shareImage })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('blog.html', true, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div>
${originalArticleBody(record, rosterIndex, 'h1', gameWeek?.poll || null)}
    ${postShare({ siteUrl, path: `blog-original-${record.slug}.html`, title: record.title })}
    ${postDonate()}
    ${originalDisclosure()}
    ${postHailMailSignup()}
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/** Same shape as renderOriginalPost, using mondayArticleBody() instead; see those functions' own comments for why this is a distinct record shape. */
export function renderMondayPost(record, { siteName, siteUrl, sources, generatedAt, rosterIndex = null, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false, shareImage = null }) {
  const excerpt = firstSentences(essayProse(record.paragraphs).slice(0, 2).join(' '), 3);
  // See renderOriginalPost.
  const description = record.summary || excerpt;
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(record.seoTitle || record.title)} | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `${record.seoTitle || record.title} | ${siteName}`, description, siteUrl, path: `blog-monday-${record.key}.html`, image: shareImage, publishedAt: record.reviewedAt || record.generatedAt })}
${blogPostingJsonLd({ headline: record.seoTitle || record.title, description, siteUrl, path: `blog-monday-${record.key}.html`, publishedAt: record.reviewedAt || record.generatedAt, modifiedAt: record.updatedAt, image: shareImage })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('blog.html', true, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div>
${mondayArticleBody(record, rosterIndex, 'h1', gameWeek?.poll || null)}
    ${postShare({ siteUrl, path: `blog-monday-${record.key}.html`, title: record.title })}
    ${postDonate()}
    ${originalDisclosure()}
    ${postHailMailSignup()}
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

export function renderWeeklyIndex(records, { siteName, siteUrl, sources, generatedAt, rosterIndex = null, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false, liveGame = null, previewRecords = [], originalRecords = [], mondayRecords = [] }) {
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);
  const livePost = liveGamePost(liveGame, rosterIndex);
  // Weekly digests, previews, originals, and the live game post are four
  // different record shapes sharing one reverse-chronological stream, keyed on
  // when each was *released* rather than on what it covers.
  //
  // Three of the four used to sort on the wrong field. A digest sorted by
  // `week` (the range it recaps) and a preview by `gameKey` (the game it looks
  // ahead to), so a preview written today for a game three weeks out jumped
  // above everything already published, and a digest reviewed two days after
  // its window closed sorted as if it had gone up on day one. The live post
  // wasn't sorted at all — it was pinned to the head of the list, ahead of
  // posts written days later. Release timestamps fix all four, and they're
  // also exactly what the river already sorts these by (see blogRiverItems),
  // so the Blog and the river can no longer disagree about which post is
  // newest.
  const dated = [
    ...records.map((r) => ({ sortKey: r.reviewedAt || r.generatedAt, html: `${digestArticleBody(r, rosterIndex, 'h2')}\n    ${originalDisclosure()}` })),
    ...previewRecords.map((r) => ({ sortKey: r.reviewedAt || r.generatedAt, html: `${previewArticleBody(r, rosterIndex, 'h2')}\n    ${originalDisclosure()}` })),
    ...originalRecords.map((r) => ({ sortKey: r.publishedAt, html: `${originalArticleBody(r, rosterIndex, 'h2')}\n    ${originalDisclosure()}` })),
    ...mondayRecords.map((r) => ({ sortKey: r.reviewedAt || r.generatedAt, html: `${mondayArticleBody(r, rosterIndex, 'h2')}\n    ${originalDisclosure()}` })),
    ...(livePost ? [{ sortKey: liveReleasedAt(liveGame), html: livePost }] : []),
  ].sort((a, b) => String(b.sortKey || '').localeCompare(String(a.sortKey || '')));
  const posts = dated.map((d) => d.html);
  // Same progressive-reveal convention as the river/roster, at the whole-post
  // level — a single full post can already be taller than the video widget
  // beside it, so as the Blog fills up with more of them this keeps the
  // archive from just being one long uninterrupted scroll. Every post is in
  // the HTML either way — this only controls how many are expanded on load,
  // so a collapsed post is still reachable and still indexable.
  const blogCollapsed = posts.length > BLOG_INITIAL;
  const postBlocks = posts.map((html, i) => {
    const divider = i > 0 ? '<hr class="digest-divider">\n    ' : '';
    return `<div class="blog-post${i >= BLOG_INITIAL ? ' blog-post-extra' : ''}">${divider}${html}</div>`;
  });
  const articles = postBlocks.join('\n    ');
  const nextBlogBatch = Math.min(BLOG_BATCH, posts.length - BLOG_INITIAL);
  const blogMoreButton = blogCollapsed
    ? `
    <button class="blog-more" type="button" data-batch="${BLOG_BATCH}">
      <span class="blog-more-label">Show ${nextBlogBatch} more</span>
      <svg class="river-more-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
    </button>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blog | ${escapeHtml(siteName)}</title>
<meta name="description" content="AI-written recaps and posts about Washington Commanders news, generated locally and reviewed before publishing.">
${socialMetaTags({ title: `Blog | ${siteName}`, description: 'AI-written recaps and posts about Washington Commanders news, generated locally and reviewed before publishing.', siteUrl, path: 'blog.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
<noscript><style>
  /* Same reasoning as the river's own noscript override — every post is
     already in the HTML, so with no JS to expand it the list must not stay
     collapsed. */
  .blog-list.is-collapsed .blog-post-extra{ display: block; }
  .blog-list.is-collapsed + .blog-more{ display: none; }
</style></noscript>
</head>
<body>

<div class="hero">
${header('blog.html', true, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div>
    <aside class="blog-about-card">
      <p class="blog-about-text">Who wrote all this? A guy who ended up in a ditch at a bar during a Redskins-Cowboys game and has been at this ever since. It made sense at the time.</p>
      <a class="blog-about-link" href="blog-original-how-a-crt-tv-a-ditch-and-the-internet-made-me-a-lifer.html">Meet the lunatic behind the site &rarr;</a>
    </aside>
    ${
      articles
        ? `<div class="blog-list${blogCollapsed ? ' is-collapsed' : ''}">${articles}</div>
    ${blogMoreButton}`
        : '<p class="river-empty">No posts published yet.</p>'
    }
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

export function renderHowItWorksPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false }) {
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>How It Works | ${escapeHtml(siteName)}</title>
<meta name="description" content="A mostly-honest, occasionally unhinged explanation of the robots that run this site.">
${socialMetaTags({ title: `How It Works | ${siteName}`, description: 'A mostly-honest, occasionally unhinged explanation of the robots that run this site.', siteUrl, path: 'how-it-works.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('how-it-works.html', hasWeekly, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div class="how-it-works">
    <h1 class="podcasts-heading">How This Whole Thing Works</h1>
    <p class="page-intro page-intro-wide">A layman's explanation. Mostly accurate. No robots were harmed, though several were mildly scolded.</p>

    <section class="how-section">
      <h2>The headline river</h2>
      <p class="digest-para">Every few hours, a script opens up eight or so Commanders websites and asks one question of every headline: "does this mention the Commanders." If it's actually about the Lions and the Commanders got mentioned in passing, it's out. It is not a journalist. It just really, really likes making lists.</p>
    </section>

    <section class="how-section">
      <h2>The ticker</h2>
      <p class="digest-para">That scrolling strip near the top is this site eavesdropping on beat reporters' social media, through a side door, because the front door started charging rent. It refreshes every couple hours, and every 15 minutes during a game.</p>
    </section>

    <section class="how-section">
      <h2>The Blog</h2>
      <p class="digest-para">The blog is me, Ben, a Commanders fan who should probably know better by now. I write a pregame post before every game, a recap after, and whatever else I can't stop thinking about in between. Most posts start as a pile of rambling notes I type after the game, plus the best lines from the group chat. I use an AI assistant to help me shape that pile into paragraphs and to fact-check me against the actual play-by-play, because my memory at 10 p.m. is not admissible evidence. Then I read every word and change anything that doesn't sound like me before it goes up. The opinions, the bad picks and the masochism are all mine.</p>
    </section>

    <section class="how-section">
      <h2>The Breakdowns</h2>
      <p class="digest-para">Videos marked "Breakdown" come with a short written summary of the press conference or film session, so you can get the gist in about a minute without sitting through all of it. An AI writes it from the video's own transcript, and every one links back to the full video, so you can always check the tape.</p>
    </section>

    <section class="how-section">
      <h2>The betting line</h2>
      <p class="digest-para">The spread and over/under next to the schedule come from a real sportsbook, by way of ESPN's own public data. Not a tip, a lock, or financial advice.</p>
    </section>

    <section class="how-section">
      <h2>Podcasts and the schedule</h2>
      <p class="digest-para">The schedule is scraped from the team's own site. The podcasts are just real Spotify players, doing what Spotify players do.</p>
    </section>

    <section class="how-section">
      <h2>The Roster page</h2>
      <p class="digest-para">Every player, photo included, sorted by something commanders.com's own roster page won't tell you: who this site's own coverage is actually talking about this week, backed by real ESPN season stats next to each name. The other 70-ish quiet players are still in there, just filed under a button. A "Depth Chart" tab up top pulls the team's own official depth chart straight from their site, position by position.</p>
    </section>

    <section class="how-section">
      <h2>The Videos page (phones only)</h2>
      <p class="digest-para">On a phone, the video rail moves off the main page and gets its own "Videos" tab, since scrolling past six press conferences to reach the schedule wasn't the point. On a bigger screen the rail just sits beside everything else, and the tab doesn't bother existing.</p>
    </section>

    <section class="how-section">
      <h2>The plumbing nobody asked about</h2>
      <p class="digest-para">None of this lives on a server anyone has to babysit. A robot on GitHub's own computers wakes up every few hours, does the collecting, and hands the result to Netlify to serve. If it oversleeps, the site just keeps showing whatever it built last time.</p>
    </section>

    <section class="how-section">
      <h2>Why "The Burgundy Wire"?</h2>
      <p class="digest-para">Burgundy, because that's aggressively the team's color. Wire, because a "news wire" is the old-timey term for exactly what this is. "The Burgundy RSS Feed" tested poorly with a focus group of one person.</p>
    </section>

    <section class="how-section">
      <h2>The fine print, but funnier</h2>
      <p class="digest-para">This is a hobby project built by one person and several well-behaved scripts, not a newsroom. If something here is wrong, it's almost certainly the robots' fault, and they have already been informed of this in writing.</p>
    </section>
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * A player's own commanders.com profile is a click away for anyone who wants
 * height/weight/college, so this row doesn't repeat that page. Its reason to
 * exist is the season stat line (from ESPN, refreshed nightly alongside the
 * roster itself — see roster-stats.js) and the mention count: how much of
 * this site's own aggregated coverage is actually about that player right
 * now, with the actual headlines to back the number up.
 */
function rosterCard(player, mentionInfo, { showMentionBadge = true, extra = false } = {}) {
  const count = mentionInfo ? mentionInfo.count : 0;
  const recent = mentionInfo ? mentionInfo.recentItems : [];
  const mentionLabel = count === 1 ? '1 mention' : `${count} mentions`;
  const profileUrl = `https://www.commanders.com/team/players-roster/${escapeHtml(player.slug)}/`;
  const photo = player.photo
    ? `<img class="roster-photo" src="${escapeHtml(player.photo)}" alt="" loading="lazy" width="96" height="96">`
    : `<span class="roster-photo roster-photo-placeholder" aria-hidden="true">#${escapeHtml(player.jersey)}</span>`;
  const statsLine = player.stats
    ? `<div class="roster-stats">
        <span class="roster-stats-season">${escapeHtml(String(player.stats.season))} season</span>
        ${player.stats.fields.map((f) => `<span class="roster-stat"><strong>${escapeHtml(f.value)}</strong> ${escapeHtml(f.label)}</span>`).join('\n        ')}
      </div>`
    : '';
  return `
    <article class="roster-row${extra ? ' roster-row-extra' : ''}">
      <a class="roster-photo-link" href="${profileUrl}" target="_blank" rel="noopener noreferrer" tabindex="-1">${photo}</a>
      <div class="roster-info">
        <div class="roster-info-top">
          <h3 class="roster-name"><a href="${profileUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(player.name)}</a></h3>
          <span class="roster-jersey">#${escapeHtml(player.jersey)}</span>
          <span class="roster-position">${escapeHtml(player.position)}</span>
          ${showMentionBadge ? `<span class="roster-mention-count">${mentionLabel}</span>` : ''}
        </div>
        ${statsLine}
        ${
          recent.length
            ? `<ul class="roster-recent">
          ${recent
            .map((item) => {
              const when = item.publishedAt ? relativeLabel(item.publishedAt) : '';
              return `<li><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>${when ? ` <time class="roster-recent-time" datetime="${escapeHtml(item.publishedAt)}">${escapeHtml(when)}</time>` : ''}</li>`;
            })
            .join('\n          ')}
        </ul>`
            : ''
        }
      </div>
    </article>`;
}

/** Shared by the Roster, Depth Chart, and Injury Report pages — one subject, three views, not three unrelated nav items. */
function rosterSubTabs(active) {
  return `<div class="roster-subtabs">
    <a href="roster.html"${active === 'roster' ? ' aria-current="page"' : ''}>Roster</a>
    <a href="depth-chart.html"${active === 'depth-chart' ? ' aria-current="page"' : ''}>Depth Chart</a>
    <a href="injury-report.html"${active === 'injury-report' ? ' aria-current="page"' : ''}>Injury Tracker</a>
  </div>`;
}

export function renderRosterPage({
  siteName,
  siteUrl,
  sources,
  generatedAt,
  hasWeekly = false,
  videos = [],
  games = [],
  betting = null,
  teamStats = null, standings = null, gameWeek = null,
  isGameLive = false,
  rosterPlayers = [],
  mentionCounts = new Map(),
}) {
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);
  // Most-talked-about first — the entire point of this page over just
  // linking to commanders.com's own roster. Ties (usually both at zero)
  // fall back to alphabetical so the order is at least stable build to build.
  const sorted = [...rosterPlayers].sort((a, b) => {
    const countA = mentionCounts.get(a.slug)?.count || 0;
    const countB = mentionCounts.get(b.slug)?.count || 0;
    return countB - countA || a.name.localeCompare(b.name);
  });
  // Split rather than one long list — most of a 92-man roster has no recent
  // coverage at all, and burying the players this page is actually about
  // under 70 quiet rows defeats the point. The quiet rest of the roster is
  // still here, just tucked behind a native <details> disclosure so it costs
  // nothing (no JS) to expand and nothing to skip past when collapsed.
  const mentioned = sorted.filter((p) => mentionCounts.get(p.slug)?.count);
  const unmentioned = sorted.filter((p) => !mentionCounts.get(p.slug)?.count);
  // Same progressive-reveal convention as the river (see RIVER_INITIAL) —
  // rows past the initial batch are marked, not omitted, so the noscript
  // fallback and a JS-driven "show more" both work off the same markup.
  const mentionedCollapsed = mentioned.length > ROSTER_INITIAL;
  const mentionedCards = mentioned
    .map((p, i) => rosterCard(p, mentionCounts.get(p.slug), { extra: i >= ROSTER_INITIAL }))
    .join('\n');
  const unmentionedCards = unmentioned.map((p) => rosterCard(p, null, { showMentionBadge: false })).join('\n');
  const nextRosterBatch = Math.min(ROSTER_BATCH, mentioned.length - ROSTER_INITIAL);
  const rosterMoreButton = mentionedCollapsed
    ? `
    <button class="roster-more" type="button" data-batch="${ROSTER_BATCH}">
      <span class="roster-more-label">Show ${nextRosterBatch} more</span>
      <svg class="river-more-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
    </button>`
    : '';
  const description = "The full Commanders roster, ranked by who this site's own coverage is actually talking about right now.";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Commanders Roster | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Commanders Roster | ${siteName}`, description, siteUrl, path: 'roster.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
<noscript><style>
  /* Same reasoning as the river's own noscript override — every row is
     already in the HTML, so with no JS to expand it the list must not stay
     collapsed. */
  .roster-list.is-collapsed .roster-row-extra{ display: flex; }
  .roster-list.is-collapsed + .roster-more{ display: none; }
</style></noscript>
</head>
<body>

<div class="hero">
${header('roster.html', hasWeekly, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div class="roster-page">
    <h1 class="podcasts-heading">Roster</h1>
    ${rosterSubTabs('roster')}
    <p class="page-intro page-intro-wide">Every player on the roster, ranked by who's actually showing up in this site's own Commanders coverage, not just an alphabetical list you could get anywhere.</p>
    ${
      rosterPlayers.length
        ? `<div class="roster-list${mentionedCollapsed ? ' is-collapsed' : ''}">${mentionedCards}
    </div>
    ${rosterMoreButton}
    ${
      unmentioned.length
        ? `<details class="roster-quiet-section">
      <summary>Rest of the roster: no recent mentions (${unmentioned.length})</summary>
      <div class="roster-list">${unmentionedCards}
      </div>
    </details>`
        : ''
    }`
        : `<p class="page-intro">Roster data hasn't loaded yet — check back after the next build.</p>`
    }
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

const DEPTH_CHART_SECTIONS = ['Offense', 'Defense', 'Special Teams'];
const DEPTH_CHART_TIER_LABELS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];

/**
 * A section commanders.com hasn't populated yet (their whole Defense table
 * was empty when this shipped, mid-preseason) renders as "not yet released"
 * rather than an empty table — the cache only ever stores sections that had
 * at least one real name in them (see depthchart.js), so an absent section
 * here means the source itself has nothing yet, not a scrape failure.
 */
function depthChartTable(section) {
  if (!section?.rows?.length) {
    return '<p class="page-intro">Not yet released.</p>';
  }
  const maxTiers = Math.min(6, Math.max(...section.rows.map((r) => r.tiers.length)));
  const headerCells = DEPTH_CHART_TIER_LABELS.slice(0, maxTiers)
    .map((l) => `<th>${l}</th>`)
    .join('');
  const rows = section.rows
    .map((r) => {
      const cells = Array.from({ length: maxTiers }, (_, i) => r.tiers[i] || null);
      const tds = cells
        .map(
          (t) =>
            `<td>${
              t
                ? `<a href="https://www.commanders.com/team/players-roster/${escapeHtml(t.slug)}/" target="_blank" rel="noopener noreferrer">${escapeHtml(t.name)}</a>`
                : ''
            }</td>`,
        )
        .join('');
      return `<tr><td class="depth-chart-position">${escapeHtml(r.position)}</td>${tds}</tr>`;
    })
    .join('\n');
  return `<div class="depth-chart-scroll">
      <table class="depth-chart-table">
        <thead><tr><th>Position</th>${headerCells}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

export function renderDepthChartPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, depthChart = [] }) {
  const byName = new Map(depthChart.map((s) => [s.section, s]));
  const description = "The Commanders' current depth chart by position, straight from the team's own site.";
  const sections = DEPTH_CHART_SECTIONS.map(
    (name) => `
    <section class="how-section">
      <h2>${escapeHtml(name)}</h2>
      ${depthChartTable(byName.get(name))}
    </section>`,
  ).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Commanders Depth Chart | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Commanders Depth Chart | ${siteName}`, description, siteUrl, path: 'depth-chart.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('depth-chart.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="roster-page">
    <h1 class="podcasts-heading">Depth Chart</h1>
    ${rosterSubTabs('depth-chart')}
    <p class="page-intro page-intro-wide">${escapeHtml(description)}</p>
    ${sections}
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * Out/IR share the same "not playing" severity, Doubtful sits alone in the
 * middle, and Questionable/PUP/NFI are all "could go either way" — three
 * visual tiers, not five, since a reader scanning this wants "how worried
 * should I be", not to memorize which of five words means what.
 */
const INJURY_STATUS_CLASS = {
  Out: 'injury-status-out',
  IR: 'injury-status-out',
  Doubtful: 'injury-status-doubtful',
  Questionable: 'injury-status-questionable',
  PUP: 'injury-status-questionable',
  NFI: 'injury-status-questionable',
};

function injuryReportTable(entries) {
  if (!entries.length) {
    return '<p class="page-intro">No players currently listed with an injury.</p>';
  }
  const rows = entries
    .map((e) => {
      const statusClass = INJURY_STATUS_CLASS[e.status] || 'injury-status-questionable';
      // Each piece escaped individually, then joined with a raw entity —
      // escaping the already-joined string would turn "&middot;" itself
      // into literal "&amp;middot;" text instead of a rendered dot.
      const detail = [e.bodyPart, e.notes].filter(Boolean).map(escapeHtml).join(' &middot; ');
      return `<tr>
        <td>${escapeHtml(e.name)}</td>
        <td>${escapeHtml(e.position || '')}</td>
        <td><span class="injury-status ${statusClass}">${escapeHtml(e.status)}</span></td>
        <td>${detail || '&mdash;'}</td>
      </tr>`;
    })
    .join('\n');
  return `<div class="depth-chart-scroll">
      <table class="depth-chart-table injury-table">
        <thead><tr><th>Player</th><th>Pos</th><th>Status</th><th>Injury</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

export function renderInjuryReportPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, injuries = [] }) {
  const description = "Who's currently hurt on the Commanders, and how serious it looks.";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Commanders Injury Report | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Commanders Injury Report | ${siteName}`, description, siteUrl, path: 'injury-report.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('injury-report.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="roster-page">
    <h1 class="podcasts-heading">Injury Tracker</h1>
    ${rosterSubTabs('injury-report')}
    <p class="page-intro page-intro-wide">${escapeHtml(description)} Pulled from a third-party read on the same injury designations teams report, not commanders.com's own report directly.</p>
    ${injuryReportTable(injuries)}
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

export function renderPodcastsPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false }) {
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Podcasts | ${escapeHtml(siteName)}</title>
<meta name="description" content="Commanders podcasts worth your time, embedded to stream right from ${escapeHtml(siteName)}.">
${socialMetaTags({ title: `Podcasts | ${siteName}`, description: `Commanders podcasts worth your time, embedded to stream right from ${siteName}.`, siteUrl, path: 'podcasts.html' })}
${RIVER_NOINDEX}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('podcasts.html', hasWeekly, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div>
    <h1 class="podcasts-heading">Podcasts</h1>
    <p class="page-intro">A few Commanders shows worth following, streaming right here.</p>
    <div class="podcast-page-list">${podcastEmbeds()}
    </div>
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * Phone-only landing spot for the video rail — see the "Videos" nav link in
 * header() and .page-river .widget-videos in site.css. On a wider screen the
 * rail is already visible beside the river/blog/podcasts/roster content, so
 * this page is never linked to there; it still renders and works if visited
 * directly, same as any other page.
 */
export function renderVideosPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, videos = [], breakdowns = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null, isGameLive = false }) {
  const widget = videoWidget(videos);
  const description = `Recent Washington Commanders videos, played right from ${siteName} through YouTube's own embedded player.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Videos | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Videos | ${siteName}`, description, siteUrl, path: 'videos.html' })}
${RIVER_NOINDEX}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('videos.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="videos-page">
    <h1 class="podcasts-heading">Videos</h1>
    <p class="page-intro">The same clips from the video rail, on their own page.</p>
    ${widget || '<p class="river-empty">No videos yet — check back after the next build.</p>'}
    ${breakdownSection(breakdowns)}
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * Five AI-generated hype songs, two fake artists, one shared cover. Each
 * track gets its own plain <audio> element rather than one custom player
 * with JS-driven track switching, same zero-JS reasoning as the rest of
 * the site, and it means a reader can genuinely play more than one at once
 * if they're unwell enough to want that.
 */
const HYPE_TRACKS = [
  { title: 'Burgundy & Gold', artist: 'Turn Up Syndicate', file: 'music/hype-01-burgundy-gold.mp3' },
  { title: 'Beltway Anthem', artist: 'MACH-6', file: 'music/hype-02-beltway-anthem.mp3' },
  { title: 'Tunnel Walk', artist: 'Turn Up Syndicate', file: 'music/hype-03-tunnel-walk.mp3' },
  { title: 'Warpath Cadence', artist: 'MACH-6', file: 'music/hype-04-warpath-cadence.mp3' },
  { title: 'One City', artist: 'Turn Up Syndicate x MACH-6', file: 'music/hype-05-one-city.mp3' },
];

function musicTrack(track, index) {
  const number = String(index + 1).padStart(2, '0');
  return `<div class="music-track">
      <div class="music-track-info">
        <span class="music-track-number">${number}</span>
        <div>
          <p class="music-track-title">${escapeHtml(track.title)}</p>
          <p class="music-track-artist">${escapeHtml(track.artist)}</p>
        </div>
      </div>
      <audio class="music-track-player" controls preload="none" src="${escapeHtml(track.file)}"></audio>
    </div>`;
}

export function renderMusicPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `Five AI-generated Commanders hype songs. Corny or not, you be the judge.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Music | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Music | ${siteName}`, description, siteUrl, path: 'music.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('music.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="music-page">
    <h1 class="podcasts-heading">Music</h1>
    <p class="page-intro">A depth chart and a paywall pill weren't enough robot content for one week, so an AI music generator also got a crack at five different Commanders hype songs, credited to two artists that do not exist. Nobody asked for this. Corny or not, you be the judge.</p>
    <div class="music-hero">
      <img class="music-album-art" src="music/hype-album-art.png" alt="Commanders Hype Songs cover art" loading="lazy" />
    </div>
    <div class="music-tracklist">
      ${HYPE_TRACKS.map(musicTrack).join('\n')}
    </div>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * A full-bleed lobby/TV display mode — glanced at from across a room, run
 * unattended for hours, no reader with a mouse to click "show more" — a
 * different reading context from every other page on the site rather than
 * a variant of one, so it shares almost none of the usual header()/footer()/
 * nav chrome. Not linked from the site nav on purpose; reached by typing or
 * bookmarking /tv.html directly, the way a lobby display's URL usually
 * works.
 *
 * Three independent moving pieces:
 *   - The existing ticker() component, restyled far larger by .tv-page's own
 *     CSS rather than rebuilt — it already handles the seamless loop,
 *     pause-on-hover/focus, and the reduced-motion fallback, and none of
 *     that changes just because the text is now 3x the size.
 *   - Three independent cross-fading slots (not the ticker's own smaller
 *     cap — up to 40 posts to draw from), each walking every 3rd post so the
 *     row never shows the same post twice at once, and staggered so the
 *     three don't all fade out in the same instant — see makeSlot() below.
 *   - A full-page reload every 10 minutes. This page is meant to sit open
 *     for hours; without a reload, whatever was baked in at the moment
 *     someone opened the tab is what stays on screen until someone actually
 *     walks over and refreshes it.
 */
export function renderTvPage({ siteName, siteUrl, socialPosts = [] }) {
  const posts = socialPosts.slice(0, 40);
  // Only the three fields the fade-through actually reads — not the full
  // post objects, and escaped for the one place they're not otherwise
  // auto-escaped: sitting inside a <script> tag as a literal, where a
  // post's own text containing "</script>" would otherwise end the script
  // element early.
  const postsJson = JSON.stringify(posts.map((p) => ({ handle: p.handle, text: p.text }))).replace(/</g, '\\u003c');
  const description = `${siteName}: full-screen display mode for a lobby or watch party.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(siteName)} | Display</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${escapeHtml(description)}">
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<meta name="theme-color" content="#5A1414">
</head>
<body class="tv-page">

<div class="tv-bg" aria-hidden="true"></div>

${ticker(posts)}

<main class="tv-main">
  <img class="tv-logo" src="logo.png" alt="${escapeHtml(siteName)}" />
  <div class="tv-posts">
    <p class="tv-post" aria-live="polite"></p>
    <p class="tv-post" aria-live="polite"></p>
    <p class="tv-post" aria-live="polite"></p>
  </div>
</main>

<button class="tv-fullscreen-btn" id="tv-fullscreen-btn" type="button">Full Screen</button>

<script>
(function () {
  'use strict';
  var posts = ${postsJson};
  var slotEls = Array.prototype.slice.call(document.querySelectorAll('.tv-post'));

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Each slot walks every Nth post (slot 0: posts[0, 3, 6, ...], slot 1:
  // posts[1, 4, 7, ...], and so on for however many slots there are), so the
  // slots showing at once are always different posts, never the same one
  // duplicated across the row.
  //
  // Fade out, swap the text while invisible, fade back in — never animates
  // the text change itself, only the opacity, so a long post replacing a
  // short one never looks like it's sliding or resizing mid-transition.
  function makeSlot(el, startIndex) {
    var i = startIndex;
    return function tick() {
      if (!posts.length) return;
      el.classList.remove('is-visible');
      setTimeout(function () {
        var p = posts[i % posts.length];
        i += slotEls.length;
        el.innerHTML = '<span class="tv-post-handle">@' + esc(p.handle) + '</span><span class="tv-post-text">' + esc(p.text) + '</span>';
        el.classList.add('is-visible');
      }, 500);
    };
  }

  if (posts.length) {
    slotEls.forEach(function (el, slotIndex) {
      var tick = makeSlot(el, slotIndex);
      // Staggered start — slot 0 at 0s, slot 1 at 3s, slot 2 at 6s (evenly
      // spread across the 9s interval every slot shares) — so the row never
      // fades all three out at the same instant. Each slot's own 9s cadence
      // continues unstaggered after this first tick.
      setTimeout(function () {
        tick();
        setInterval(tick, 9000);
      }, slotIndex * (9000 / slotEls.length));
    });
  }

  var btn = document.getElementById('tv-fullscreen-btn');
  btn.addEventListener('click', function () {
    // Browsers only allow requestFullscreen() from a direct user gesture
    // like this click — a page can never enter fullscreen on its own,
    // which is exactly why this button has to exist at all.
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen().catch(function () {});
    }
  });
  document.addEventListener('fullscreenchange', function () {
    btn.textContent = document.fullscreenElement ? 'Exit Full Screen' : 'Full Screen';
  });

  setTimeout(function () { window.location.reload(); }, 10 * 60 * 1000);
})();
</script>
</body>
</html>`;
}

/**
 * Netlify Forms, not a custom backend — `data-netlify="true"` on a plain
 * HTML form is enough for Netlify's own build step to wire up submission
 * handling and spam filtering (the honeypot field below) with zero server
 * code here. Where a submission actually lands (which inbox, forwarded to
 * where) is configured once in the Netlify dashboard, not in this markup —
 * this page never mentions or exposes the address it actually reaches.
 */
export function renderContactPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `Get in touch with ${siteName}.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Contact | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Contact | ${siteName}`, description, siteUrl, path: 'contact.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('contact.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page">
    <h1 class="podcasts-heading">Contact</h1>
    <p class="page-intro">Found a bug, have a tip, or just want to yell about the offensive line? Send it here.</p>

    <form name="contact" method="POST" action="/contact.html" data-netlify="true" netlify-honeypot="bot-field" class="contact-form">
      <input type="hidden" name="form-name" value="contact" />
      <p class="contact-honeypot">
        <label>Leave this field blank<input name="bot-field" /></label>
      </p>
      <label class="contact-field">
        <span>Name</span>
        <input class="contact-input" type="text" name="name" autocomplete="name" />
      </label>
      <label class="contact-field">
        <span>Email</span>
        <input class="contact-input" type="email" name="email" autocomplete="email" />
      </label>
      <label class="contact-field">
        <span>Message</span>
        <textarea class="contact-input contact-textarea" name="message" rows="6" required></textarea>
      </label>
      <button class="contact-submit" type="submit">Send</button>
    </form>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * "Wire Taps" — reader mailbag. Its own Netlify Form (name="wiretaps"),
 * deliberately separate from the contact form so a real question never gets
 * lost in the same inbox as bug reports, and so the site owner can tell at a
 * glance which submissions are actually mailbag material. No email field —
 * unlike Contact, this isn't a 1:1 conversation, it's "answer this
 * publicly," so there's nothing to reply to individually. Not yet linked
 * from the main nav (2026-09-11, still being workshopped where it should
 * live/how often it should be promoted) — reachable by direct URL only,
 * which is exactly what a first Reddit-driven test needs.
 */
export function renderWireTapsPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `Got a question about the Commanders? Ask it here, and it might get answered in an upcoming ${siteName} post.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wire Taps | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Wire Taps | ${siteName}`, description, siteUrl, path: 'wiretaps.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('wiretaps.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page">
    <h1 class="podcasts-heading">Wire Taps</h1>
    <p class="page-intro">The mailbag. Ask anything, Commanders or otherwise, and it might get answered in an upcoming post. Yes, anonymous is fine.</p>

    <form name="wiretaps" method="POST" action="/wiretaps.html" data-netlify="true" netlify-honeypot="bot-field" class="contact-form">
      <input type="hidden" name="form-name" value="wiretaps" />
      <p class="contact-honeypot">
        <label>Leave this field blank<input name="bot-field" /></label>
      </p>
      <label class="contact-field">
        <span>Name or handle (optional, for credit)</span>
        <input class="contact-input" type="text" name="name" autocomplete="name" />
      </label>
      <label class="contact-field">
        <span>Your question</span>
        <textarea class="contact-input contact-textarea" name="question" rows="6" required></textarea>
      </label>
      <button class="contact-submit" type="submit">Send it in</button>
    </form>
  </div>
</main>

${footer(sources, generatedAt)}

<!-- No wire-taps-tab here on purpose: a reader is already on the mailbag,
     pointing them at itself is the one page where the nudge is noise. -->

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * about.html: who writes this. The byline on every post links here, which is
 * what Google's helpful-content guidance looks for (a byline that leads to an
 * author bio), and it's the page that says plainly that the site isn't the
 * team's. Every fact in the bio is one Ben has already published in a post;
 * nothing here is inferred.
 */
export function renderAboutPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `Who writes ${siteName}: Ben, a lifelong Washington Commanders fan in Charlottesville, Virginia. Not affiliated with the team, no ads.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>About Ben | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `About Ben | ${siteName}`, description, siteUrl, path: 'about.html' })}
${jsonLdScript({ '@context': 'https://schema.org', '@type': 'ProfilePage', mainEntity: { '@type': 'Person', name: AUTHOR.name, url: canonicalUrl(siteUrl, AUTHOR.path) } })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('about.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page about-page">
    <h1 class="podcasts-heading">About Ben</h1>
    <p class="page-intro">I'm Ben. I've been a Washington fan since Super Bowl XXVI, which I watched on a CRT TV next to my dad, who was already all in. I've been unreasonably invested ever since.</p>
    <p class="page-intro">These days I live in Charlottesville, Virginia. I tailgate UVA home games, get up to Northwest Stadium when I can, and watch the rest from my couch, a Buffalo Wild Wings, or wherever the group chat says.</p>
    <p class="page-intro">${escapeHtml(siteName)} is my one-man project: every Commanders headline in one place, each one linking to the people who reported it, plus the posts I write myself about the team, the games and the people I watch them with. It isn't affiliated with the Washington Commanders or the NFL, and it has no ads.</p>
    <p class="page-intro">Want to say something? Ask a question for <a href="wiretaps.html">Wire Taps</a>, get <a href="hail-mail.html">Hail Mail</a> before every game, or just <a href="contact.html">write to me</a>. Everything I've written is on <a href="blog.html">the blog</a>.</p>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * five-thousand.html: where the reader behind the site's 5,000th pageview
 * gets to say hi. Reached from the "you're visit #5,000" welcome that
 * site.js shows on the pageview track.js says claimed the mark, and from the
 * reminder bar after it, so it's unlisted: not in the nav, the sitemap or a
 * search engine. Anyone who does land here can still write in; site.js only
 * changes the eyebrow for the reader who actually won. Every field is
 * optional except the one that makes it worth sending, and submissions are
 * emailed straight to Ben (see captureMilestone() in submission-created.js).
 */
export function renderFiveThousandPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `The 5,000th visit to ${siteName}. Ben would love to know who you are.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Visit #5,000 | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="robots" content="noindex">
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('five-thousand.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page milestone-page">
    <p class="milestone-eyebrow" id="milestone-eyebrow">Say hi</p>
    <h1 class="podcasts-heading">Visit <span class="milestone-mark">#5,000</span></h1>
    <p class="page-intro">Somebody out there was the <span class="milestone-ordinal">5,000th</span> visit to ${escapeHtml(siteName)}. If you got here from the little celebration that popped up on your screen, that somebody is you.</p>
    <p class="page-intro">I'm Ben. I'm a lifelong Washington fan writing this thing from Charlottesville, and I would genuinely love to know who you are. Two minutes. Answer whatever you want and skip the rest.</p>
    <p class="page-intro milestone-sticker" id="milestone-sticker" hidden>And as a thank-you, I'll mail you one of the very first Burgundy Wire stickers. Leave your email at the bottom and I'll get your address from there.</p>
    <p class="page-intro milestone-sticker" id="milestone-abroad-bonus" hidden></p>

    <form name="milestone" method="POST" action="/five-thousand.html" data-netlify="true" netlify-honeypot="bot-field" class="contact-form milestone-form">
      <input type="hidden" name="form-name" value="milestone" />
      <input type="hidden" name="winner" value="" />
      <input type="hidden" name="country" value="" />
      <p class="contact-honeypot">
        <label>Leave this field blank<input name="bot-field" /></label>
      </p>
      <label class="contact-field">
        <span>What should I call you?</span>
        <input class="contact-input" type="text" name="name" autocomplete="given-name" />
      </label>
      <label class="contact-field">
        <span>Where are you reading from?</span>
        <input class="contact-input" type="text" name="where" autocomplete="address-level2" />
      </label>
      <label class="contact-field">
        <span>How'd you find The Burgundy Wire?</span>
        <input class="contact-input" type="text" name="how_found" />
      </label>
      <label class="contact-field">
        <span>Why do you read The Burgundy Wire?</span>
        <textarea class="contact-input contact-textarea milestone-short" name="why_read" rows="3"></textarea>
      </label>
      <label class="contact-field">
        <span>How long have you been riding with this team?</span>
        <input class="contact-input" type="text" name="fan_since" />
      </label>
      <label class="contact-field">
        <span>What should I write about next?</span>
        <input class="contact-input" type="text" name="write_about" />
      </label>
      <label class="contact-field">
        <span>Anything else? Seriously, anything.</span>
        <textarea class="contact-input contact-textarea" name="message" rows="5"></textarea>
      </label>
      <label class="milestone-check">
        <input type="checkbox" name="shoutout_ok" value="yes" />
        <span>It's OK to give me a shout-out in a post (first name and where I'm from).</span>
      </label>
      <label class="contact-field">
        <span>Your email, so I can write back (and send your sticker). It goes to me and nobody else, and it doesn't sign you up for anything.</span>
        <input class="contact-input" type="email" name="email" autocomplete="email" />
      </label>
      <button class="contact-submit" type="submit">Send it to Ben</button>
    </form>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * hail-mail.html: one link Ben can text to the bar crew or put behind a QR
 * code, where the only thing to do is sign up. Before it, the only way in was
 * a modal that opens on every 10th visit, which is no way to hand somebody
 * an invitation.
 */
export function renderHailMailPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, shareImage = null }) {
  const description = `Hail Mail is ${siteName}'s email for Washington Commanders fans who feel too much: about once a week, usually right before the game, from one lifelong fan.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hail Mail | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Hail Mail | ${siteName}`, description, siteUrl, path: 'hail-mail.html', image: shareImage })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('hail-mail.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page hail-mail-page">
    <h1 class="podcasts-heading">Hail Mail</h1>
    <p class="page-intro">If you're here because I texted you this link: hi. Thanks for humoring me.</p>
    <p class="page-intro">Hail Mail is the email version of this site. One Commanders fan (me), about once a week, usually right before the game: what I think is going to happen, what's keeping me up at night, and whatever went down at the tailgate. Think of it as the group chat, if the whole list got accidentally CC'd.</p>
    ${hailMailSignup({ eyebrow: 'Sign up', body: 'Your email, and that is the whole form.', idSuffix: 'page' })}
    <p class="page-intro">Want a taste first? <a href="blog.html">Here's everything I've written so far.</a></p>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * abroad.html: the page the "hello from far away" note links to (see
 * assets/abroad.js). Written out in English so it works without JavaScript and
 * so Netlify can see the form at deploy; every string carries a data-i18n key
 * that abroad.js swaps for the reader's language. Field names and the radio
 * values stay English whatever the language, so the answers read the same in
 * the admin panel.
 *
 * `nextGame` ({ iso, opponent }) feeds the "kickoff where you are" line, which
 * abroad.js formats in the reader's own time zone and hides once it's past.
 */
export function renderAbroadPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, nextGame = null }) {
  const description = `Reading ${siteName} from outside the US? Say hello. A few optional questions from one Washington fan in Charlottesville, in your language.`;
  const watch = [
    ['w_gamepass', 'NFL Game Pass / DAZN'],
    ['w_tv', 'On local TV'],
    ['w_stream', "A stream I won't ask about"],
    ['w_highlights', 'Highlights the next morning'],
    ['w_scores', 'Live score updates and quiet suffering'],
    ['w_other', 'Some other way'],
  ];
  const kickoff = nextGame
    ? `<p class="abroad-kickoff" data-kickoff="${escapeHtml(nextGame.iso)}" data-opponent="${escapeHtml(nextGame.opponent)}" hidden></p>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hello from Charlottesville | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Hello from Charlottesville | ${siteName}`, description, siteUrl, path: 'abroad.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('abroad.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page abroad-page" id="abroad-survey">
    <p class="abroad-lang-row" hidden>
      <label for="abroad-lang" data-i18n="language">Language</label>
      <select id="abroad-lang" class="contact-input"></select>
    </p>
    <h1 class="podcasts-heading" data-i18n="page_title">Hello from Charlottesville</h1>
    <p class="page-intro" data-i18n-intro>I'm Ben. I run this site from Charlottesville, Virginia, and it still blows my mind that anyone reads it from so far away.</p>
    <p class="page-intro" data-i18n="intro2">Honestly, just visiting is plenty, and I appreciate it. But if you feel like writing in, it would make me really happy. Every question is optional, and you can answer in any language.</p>
    ${kickoff}

    <form name="abroad" method="POST" data-netlify="true" netlify-honeypot="bot-field" class="contact-form abroad-form">
      <input type="hidden" name="form-name" value="abroad" />
      <input type="hidden" name="country_code" value="" />
      <input type="hidden" name="lang" value="en" />
      <!-- Filled by the one-tap wave in abroad.js, never by this form. It has
           to exist here anyway: Netlify only keeps fields it saw at deploy. -->
      <input type="hidden" name="wave" value="" />
      <p class="contact-honeypot"><label>Leave this field blank<input name="bot-field" /></label></p>

      <fieldset class="abroad-q">
        <legend data-i18n="q_where">Where are you reading from?</legend>
        <div class="abroad-pair">
          <label class="contact-field"><span data-i18n="country_label">Country</span>
            <input class="contact-input" type="text" name="country" autocomplete="country-name" maxlength="80" /></label>
          <label class="contact-field"><span data-i18n="city_label">City (optional)</span>
            <input class="contact-input" type="text" name="city" autocomplete="address-level2" maxlength="80" /></label>
        </div>
      </fieldset>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title" data-i18n="q_story">How did you end up a Washington fan?</span>
        <span class="abroad-hint" data-i18n="story_hint">Everyone has a story. Mine involves a ditch.</span>
        <textarea class="contact-input contact-textarea" name="story" rows="5" maxlength="4000"></textarea>
      </label>

      <fieldset class="abroad-q">
        <legend data-i18n="q_watch">How do you usually watch the games?</legend>
        <div class="abroad-options">
${watch.map(([key, value]) => `          <label class="abroad-option"><input type="radio" name="watch" value="${escapeHtml(value)}" /> <span data-i18n="${key}">${escapeHtml(value)}</span></label>`).join('\n')}
        </div>
      </fieldset>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title" data-i18n="q_kickoff">What's the worst kickoff time you've stayed up (or woken up) for?</span>
        <input class="contact-input" type="text" name="worst_kickoff" maxlength="200" />
      </label>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title" data-i18n="q_player">Favorite player, past or present?</span>
        <input class="contact-input" type="text" name="favorite_player" maxlength="200" />
      </label>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title" data-i18n="q_write">Anything you want me to write about?</span>
        <textarea class="contact-input contact-textarea" name="write_about" rows="3" maxlength="2000"></textarea>
      </label>

      <fieldset class="abroad-q">
        <legend data-i18n="q_mention">Can I mention you in a post?</legend>
        <label class="abroad-option"><input type="checkbox" name="mention_ok" value="yes" /> <span data-i18n="mention_yes">Yes, you can mention me</span></label>
        <label class="contact-field"><span data-i18n="mention_name">Name to use (first name and city is perfect)</span>
          <input class="contact-input" type="text" name="mention_name" maxlength="120" /></label>
      </fieldset>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title" data-i18n="q_email">Email (only if you'd like a reply)</span>
        <input class="contact-input" type="email" name="email" autocomplete="email" maxlength="200" />
      </label>

      <button class="contact-submit" type="submit" data-i18n="submit">Send it to Charlottesville</button>
      <p class="abroad-privacy" data-i18n="privacy">I only see what you type here. Your country comes from your connection, roughly, the way every website sees it, and nothing is saved unless you hit send.</p>
    </form>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<!-- abroad.js first, so window.bwAbroad exists by the time site.js hears the
     country back from the track beacon and hands it over. -->
<script src="abroad.js" defer></script>
<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * roll-call.html: "tell me about you," for every reader, wherever they are.
 * Ben wanted to hear from the people reading (Oct 18): "you dont have to be
 * featured if you dont want to, but i just want to know more about my fellow
 * fans." So the last question is whether any of it can be shared, and the
 * answer starts at "just for Ben": sharing is something a reader turns on,
 * never something they have to remember to turn off.
 *
 * Same questions-and-styles family as abroad.html (it reuses those classes),
 * written for anyone. Answers land in the admin panel's Roll call section and
 * are emailed to Ben on arrival, with Reply-To set to the reader when they
 * leave an address (captureRollCall() in submission-created.js). Linked from
 * Hail Mail, not the nav, so it's noindex and out of the sitemap.
 */
export function renderRollCallPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `Roll call for ${siteName} readers: a few optional questions from one Washington fan in Charlottesville who'd like to know who's out there.`;
  const watch = [
    'On my couch, yelling at it',
    'At a bar, with strangers who become family by the fourth quarter',
    'In the stands, bless me',
    'With family, whether they like it or not',
    "On my phone, somewhere I'm not supposed to be",
    "I can't watch. I check the score and suffer.",
  ];
  const share = [
    ['no', "Just for you, Ben. Please don't share it.", true],
    ['anon', 'You can share it, but leave my name out', false],
    ['name', "You can share it with my name and where I'm from", false],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Roll Call | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="robots" content="noindex">
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('roll-call.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page abroad-page rollcall-page">
    <h1 class="podcasts-heading">Roll Call</h1>
    <p class="page-intro">I'm Ben. I write this thing from Charlottesville, and more of you show up every week. I love that. I also know almost nothing about any of you, except that we all have the same condition.</p>
    <p class="page-intro">So tell me about you. Every question is optional: answer one, answer all of them, whatever you feel like. At the bottom you decide whether I can share any of it. The first choice, just for me, is already picked, and honestly, that's just as good. I'm not looking for content. I just want to know who's out here suffering with me.</p>

    <form name="rollcall" method="POST" action="/roll-call.html" data-netlify="true" netlify-honeypot="bot-field" class="contact-form abroad-form rollcall-form">
      <input type="hidden" name="form-name" value="rollcall" />
      <input type="hidden" name="via" value="" />
      <p class="contact-honeypot"><label>Leave this field blank<input name="bot-field" /></label></p>

      <fieldset class="abroad-q">
        <legend>Who are you?</legend>
        <div class="abroad-pair">
          <label class="contact-field"><span>What should I call you?</span>
            <input class="contact-input" type="text" name="name" autocomplete="given-name" maxlength="80" /></label>
          <label class="contact-field"><span>Where are you reading from?</span>
            <input class="contact-input" type="text" name="where" autocomplete="address-level2" maxlength="120" /></label>
        </div>
      </fieldset>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title">How did you end up a Commanders fan?</span>
        <span class="abroad-hint">Everyone has a story. Mine involves a CRT TV and a ditch.</span>
        <textarea class="contact-input contact-textarea" name="story" rows="5" maxlength="4000"></textarea>
      </label>

      <fieldset class="abroad-q">
        <legend>Where do you watch the games?</legend>
        <div class="abroad-options">
${watch.map((value) => `          <label class="abroad-option"><input type="radio" name="watch" value="${escapeHtml(value)}" /> <span>${escapeHtml(value)}</span></label>`).join('\n')}
        </div>
      </fieldset>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title">Any game-day rituals or superstitions?</span>
        <span class="abroad-hint">No judgment. We're all doing something weird.</span>
        <input class="contact-input" type="text" name="ritual" maxlength="400" />
      </label>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title">Favorite player, past or present?</span>
        <input class="contact-input" type="text" name="favorite_player" maxlength="200" />
      </label>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title">The game you're still not over?</span>
        <span class="abroad-hint">Mine changes about once a week. That's how this is going.</span>
        <input class="contact-input" type="text" name="not_over" maxlength="400" />
      </label>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title">Anything you want me to write about?</span>
        <textarea class="contact-input contact-textarea" name="write_about" rows="3" maxlength="2000"></textarea>
      </label>

      <fieldset class="abroad-q">
        <legend>Can I share any of this?</legend>
        <div class="abroad-options">
${share.map(([value, label, checked]) => `          <label class="abroad-option"><input type="radio" name="share" value="${value}"${checked ? ' checked' : ''} /> <span>${escapeHtml(label)}</span></label>`).join('\n')}
        </div>
      </fieldset>

      <label class="contact-field abroad-q">
        <span class="abroad-q-title">Email (only if you'd like me to write back)</span>
        <input class="contact-input" type="email" name="email" autocomplete="email" maxlength="200" />
      </label>

      <button class="contact-submit" type="submit">Report for roll call</button>
      <p class="abroad-privacy">Only I see what you send. Nothing is saved unless you hit the button, and nothing goes on the site unless you said above that it can.</p>
    </form>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

export function renderDonatePage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false }) {
  const description = `${siteName} is a free, ad-free fan project. Chip in toward hosting if you'd like.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Donate | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Donate | ${siteName}`, description, siteUrl, path: 'donate.html' })}
${RIVER_NOINDEX}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('donate.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page">
    <h1 class="podcasts-heading">Keep It Ad-Free</h1>
    <p class="page-intro">This is a one-fan passion project, not a startup. There's no ad network, no investors, no growth targets, and no plans to ever change that. A banner ad for car insurance has no business interrupting a story about the offensive line.</p>
    <p class="page-intro">That said, hosting, domains, and API bills don't run on vibes, and "exposure" isn't a currency any hosting provider accepts. If this site has saved you from opening eleven tabs every morning, chipping in a few bucks toward the monthly bill would mean a lot. Genuinely, hail yes, thank you. No subscriptions, no tiers, no secret Discord. Just a fellow Commanders fan trying to keep the lights on without ever making you sit through a pop-up.</p>
    <div class="donate-venmo">
      <a class="donate-venmo-button" href="https://venmo.com/u/TheBurgundyWire" target="_blank" rel="noopener noreferrer">Venmo: @TheBurgundyWire</a>
    </div>
    <p class="page-intro donate-footnote">Every dollar goes straight to hosting. None of it goes toward therapy for whatever the offensive line does to me personally each Sunday. That one's on me.</p>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * A hand-curated, growing list (config/local-spots.js), not a directory:
 * this starts at one entry and is meant to stay small and personally vetted
 * rather than turn into a business directory. Reuses partnerCallout() so a
 * spot mentioned inside a post and its listing here render identically.
 */
export function renderLocalSpotsPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, spots = [] }) {
  const description = `Local Charlottesville spots worth knowing about if you're a Commanders fan in the area.`;
  const list = spots.length
    ? spots.map((s) => partnerCallout(s)).join('\n')
    : `<p class="page-intro">Nothing here yet. If you run a bar, restaurant, or shop in Charlottesville that wants to be the local Commanders hangout, <a href="contact.html">get in touch</a>.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Where to Watch the Commanders in Charlottesville | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Where to Watch the Commanders in Charlottesville | ${siteName}`, description, siteUrl, path: 'cville.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('cville.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="contact-page">
    <h1 class="podcasts-heading">Where to watch the Commanders in Charlottesville</h1>
    <p class="page-intro">I live in Charlottesville. If this site ever becomes a place for local Commanders fans to find each other in person, this is where that starts: a short, hand-picked list of local spots that are Commanders-friendly. No algorithm, no paid placement, just places I'd actually send a friend.</p>
    ${list}
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/** Shared head for the two game-week data pages below: same fonts, icons and manifest as every other page. */
function dataPageHead({ title, description, siteName, siteUrl, path, generatedAt }) {
  return `<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `${title} | ${siteName}`, description, siteUrl, path })}
${jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url: canonicalUrl(siteUrl, path),
    dateModified: generatedAt,
    isPartOf: { '@type': 'WebSite', name: siteName, url: `${siteUrl}/` },
  })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">`;
}

/** A data table in a wrapper that scrolls sideways on a phone instead of breaking the page. */
function dataTable(head, rows, className = '') {
  return `
      <div class="table-scroll"><table class="data-table${className ? ` ${className}` : ''}">
        <thead><tr>${head.map(([label, num]) => `<th${num ? ' class="num"' : ''}>${label}</th>`).join('')}</tr></thead>
        <tbody>
          ${rows.join('\n          ')}
        </tbody>
      </table></div>`;
}
function dataCell(value, { num = false, className = '' } = {}) {
  const cls = [num ? 'num' : '', className].filter(Boolean).join(' ');
  return cls ? `<td class="${cls}">${value}</td>` : `<td>${value}</td>`;
}

/**
 * credits.html: who took the header photos. The header is a CSS background
 * with no caption slot, and the photo changes daily, so one page covers the
 * whole pool (HERO_IMAGES in config/hero-images.js, with HERO_CREDITS for
 * the photographer, license and source of each). The Creative Commons ones
 * require the credit and the license named; the public-domain government
 * ones ask for it; and it's the right thing to do regardless. The cropped
 * header strips of the CC BY-SA photos are offered under the same license,
 * which the page says.
 */
export function renderCreditsPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, heroes = [], credits = {} }) {
  const title = 'Header photo credits';
  const description = 'Who took the photos behind The Burgundy Wire header, with each photo’s license and source.';
  const items = heroes.map((src) => {
    const c = credits[src] || {};
    const name = c.title || src.replace(/^.*\//, '').replace(/\.jpg$/, '').replace(/^hero-/, '').replace(/-/g, ' ');
    const credit = c.credit ? `Photo: ${escapeHtml(c.credit)}` : "Ben's own photo";
    const license = c.license
      ? (c.licenseUrl ? `<a href="${escapeHtml(c.licenseUrl)}" target="_blank" rel="noopener noreferrer license">${escapeHtml(c.license)}</a>` : escapeHtml(c.license))
      : '';
    const source = c.sourceUrl ? ` &middot; <a href="${escapeHtml(c.sourceUrl)}" target="_blank" rel="noopener noreferrer">source</a>` : '';
    return `
      <li class="credit-item">
        <img class="credit-thumb" src="${escapeHtml(src.replace(/^\//, ''))}" alt="" loading="lazy" width="480" height="160" />
        <div class="credit-text">
          <p class="credit-title">${escapeHtml(name)}</p>
          <p class="credit-line">${credit}${license ? ` &middot; ${license}` : ''}${source}. Cropped to the header band and color-adjusted.</p>
        </div>
      </li>`;
  });
  const hasShareAlike = heroes.some((src) => /BY-SA/i.test(credits[src]?.license || ''));
  return `<!doctype html>
<html lang="en">
<head>
${dataPageHead({ title, description, siteName, siteUrl, path: 'credits.html', generatedAt })}
</head>
<body>

<div class="hero">
${header('credits.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="data-page">
    <h1 class="podcasts-heading">Header photo credits</h1>
    <p class="page-intro">The photo behind the header changes every day. These are the photographers who took them, most of them public-domain work by military photographers at Commanders games, the rest Creative Commons photos from fans who shoot the games and share them. Thank you, all of you.</p>
    <ul class="credit-list">
      ${items.join('\n')}
    </ul>
    <section class="data-section data-prose">
      <h2>The fine print</h2>
      <p>Each header image is a wide crop of the original with a light color lift, served from this site. ${hasShareAlike ? 'The crops of the CC BY-SA photos are available under the same CC BY-SA license as their originals; ask through the <a href="contact.html">contact page</a> and I’ll send the file. ' : ''}Public-domain photos by U.S. government photographers appear with their requested credit line, and their appearance here doesn’t imply any endorsement by the Department of Defense or anyone else. If one of these is yours and the credit is wrong or you’d like it taken down, <a href="contact.html">say so</a> and it’s done.</p>
    </section>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * Call Your Shot (leaderboard.html): the poll's season standings as a page,
 * for the reader ranked ninth who can't see it in the card's top five, and
 * for a link Ben can post ("see if you beat Ben"). The standings themselves
 * are filled in by site.js from the predictions function, the same request
 * the poll cards make, so nothing here goes stale between deploys. The page
 * carries the poll for the open game and the rules; its own copy of the
 * poll hides the card-sized board, since the full one is right under it.
 */
export function renderLeaderboardPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, poll = null }) {
  const title = 'Call Your Shot: Season Standings';
  const description = "Readers call the Commanders' final score before every kickoff. The season standings: most right winners, then fewest points off a game, with Ben on the board too.";
  const widget = poll
    ? predictionWidget(poll, { id: 'call-your-shot-page', className: 'post-poll board-page-poll' })
    : '<p class="page-intro">Picks open again once the next game is on the schedule.</p>';
  return `<!doctype html>
<html lang="en">
<head>
${dataPageHead({ title, description, siteName, siteUrl, path: 'leaderboard.html', generatedAt })}
</head>
<body>

<div class="hero">
${header('leaderboard.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="data-page">
    <h1 class="podcasts-heading">Call Your Shot</h1>
    <p class="page-intro">Before every kickoff, readers call the final score. Put a name on your pick and it goes on the board, and the board stays up all season.</p>
    ${widget}
    <section class="data-section board-page" data-leaderboard-page>
      <h2>Season standings</h2>
      <p class="board-loading">Loading the standings&hellip;</p>
    </section>
    <section class="data-section data-prose">
      <h2>How it works</h2>
      <ul class="board-rules">
        <li>Picks are open until kickoff. Send a new one and it replaces your old one.</li>
        <li>Most right winners leads. Ties go to the smaller average miss: points off on our score plus points off on theirs.</li>
        <li>A name is optional. Without one your pick still counts toward the crowd's number, it just can't make the board.</li>
        <li>Ben's number from the pregame post is on the board too, under his name, which nobody else gets to use.</li>
        <li>Email is optional and adds you to <a href="hail-mail.html">Hail Mail</a>, where the Monday post says how everyone did.</li>
        <li>The season winner gets a Burgundy Wire sticker and a full year of bragging rights.</li>
      </ul>
    </section>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * whos-reffing.html: the ref card as a page of its own, for the search people
 * actually type every week ("who is reffing the Commanders game"). One
 * permanent URL whose title and heading change with the game, so whatever
 * ranking it earns carries over from week to week instead of starting over
 * on a new post. Same numbers as the sidebar card (refCrewCard() in
 * src/lib/refcrew.js), plus the full referee table and every game this crew
 * has had with Washington, which the card has no room for.
 *
 * `note` is Ben's own line for the week, from config/ref-notes.js. The page
 * reads fine without one.
 */
/** "+3.2", "-0.4", "0": net expected points, signed so the direction reads at a glance. */
function signedPoints(n) {
  if (n == null) return '<span class="data-faint">&ndash;</span>';
  return n > 0 ? `+${n}` : String(n);
}

function refsPageTitle(card, vs = 'vs.') {
  const a = card?.assignment;
  const opp = card?.nextOpponent;
  if (a && opp) return `Who's Reffing Commanders ${vs} ${opp} (Week ${a.week})? ${a.referee}'s Crew, by the Numbers`;
  if (opp && card.nextWeek) return `Who's Reffing Commanders ${vs} ${opp} (Week ${card.nextWeek})? Crews Are Announced Tuesdays`;
  return `Who's Reffing the Commanders Game? Referee Assignments and Flag Counts`;
}

/**
 * Every referee in the two-season window (refCrewPage() in refcrew.js):
 * ranked ones first, then the ones with too few games for a rank, and how
 * often each has had a Washington game.
 */
function refsRankingsTable(page) {
  const rows = page.referees.map((r) => `<tr${r.assigned ? ' class="is-assigned"' : ''}>${dataCell(r.rank || '<span class="data-faint">&ndash;</span>', { num: true })}${dataCell(escapeHtml(r.name) + (r.assigned ? ' <span class="data-tag">This week</span>' : ''))}${dataCell(r.games, { num: true })}${dataCell(r.flagsPerGame, { num: true })}${dataCell(r.yardsPerGame, { num: true })}${dataCell(r.pointsPerGame ?? '<span class="data-faint">&ndash;</span>', { num: true })}${dataCell(`${r.homeFlagsPerGame} / ${r.awayFlagsPerGame}`, { num: true })}${dataCell(r.withUs || '<span class="data-faint">0</span>', { num: true })}</tr>`);
  return dataTable([['#', true], ['Referee'], ['Games', true], ['Flags a game', true], ['Yards a game', true], ['Points a game', true], ['Home / road', true], ['With us', true]], rows);
}

/** `page` is refCrewPage(): the tables under the answer. The card alone still makes a page. */
export function renderRefsPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, refCrew = null, page = null, poll = null, note = null }) {
  const card = refCrew;
  // "at" on the road; the next game's home/away comes with the page data.
  const vs = page?.next?.homeAway === 'AT' ? 'at' : 'vs.';
  const title = refsPageTitle(card, vs);
  const a = card?.assignment || null;
  const ref = card?.ref || null;
  const opp = card?.nextOpponent || null;
  const seasons = card ? `${card.season - 1} and ${card.season}` : '';

  let description;
  if (a && ref?.rank) {
    description = `${a.referee}'s crew has ${a.game} in Week ${a.week}: ${ref.flagsPerGame} flags a game, ${ref.rank === 1 ? 'the most' : `${ordinalOf(ref.rank)} most`} of ${ref.rankedRefs} NFL referees, and how Washington has done with them.`;
  } else if (a) {
    description = `${a.referee}'s crew has ${a.game} in Week ${a.week}. Flag counts for every NFL referee, and how the Commanders draw them.`;
  } else {
    description = 'Which referee has the next Washington Commanders game, how many flags each NFL crew throws, and how many the Commanders draw. Updated every week.';
  }

  const sections = [];
  const kickoff = card?.nextIso ? formatGameDateTime(card.nextIso) : '';
  const eyebrow = [card?.nextWeek ? `Week ${card.nextWeek}` : '', kickoff].filter(Boolean).map(escapeHtml).join(' &middot; ');
  const heading = opp ? `Who's reffing Commanders ${vs} ${opp}?` : "Who's reffing the Commanders game?";

  if (a) {
    sections.push(`<p class="refs-answer"><strong>${escapeHtml(a.referee)}</strong> and crew have ${escapeHtml(a.game)}.</p>`);
    if (ref?.rank) {
      sections.push(`<div class="ref-figure refs-figure">
        <span class="ref-num">${escapeHtml(String(ref.flagsPerGame))}</span>
        <span class="ref-num-label">flags a game from ${escapeHtml(a.referee)}'s crews<br />League average: ${escapeHtml(String(card.leagueFlagsPerGame))}</span>
      </div>`);
      sections.push(`<ul class="refs-facts">
        <li>${rankPhrase(ref.rank, ref.rankedRefs)} for flags a game, over ${ref.games} games in ${seasons}.</li>
        <li>${ref.yardsPerGame} penalty yards a game.</li>
        <li>Home teams draw ${escapeHtml(String(ref.homeFlagsPerGame))} flags a game from this crew, road teams ${escapeHtml(String(ref.awayFlagsPerGame))}.</li>
        ${ref.pointsPerGame != null ? `<li>Those flags cost the two teams ${escapeHtml(String(ref.pointsPerGame))} expected points a game${ref.pointsRank ? `, ${ref.pointsRank === 1 ? 'the most' : `${escapeHtml(ordinalOf(ref.pointsRank))} most`} of ${ref.rankedRefs}` : ''} (league average ${escapeHtml(String(card.leaguePointsPerGame))}). Home teams lose ${escapeHtml(String(ref.homePointsPerGame))} a game to them, road teams ${escapeHtml(String(ref.awayPointsPerGame))}. <a href="#how-points">What's an expected point?</a></li>` : ''}
      </ul>`);
    } else if (ref) {
      sections.push(`<p class="page-intro">${ref.games} game${ref.games === 1 ? '' : 's'} in ${seasons} so far, ${escapeHtml(String(ref.flagsPerGame))} flags a game. Too few to rank against the other referees yet.</p>`);
    } else {
      sections.push(`<p class="page-intro">No games on record for this referee in ${seasons}, so there's nothing to rank yet.</p>`);
    }
  } else if (card?.nextWeek) {
    sections.push(`<p class="refs-answer">Not announced yet. Football Zebras posts the week's referee assignments on Tuesdays, and this page picks it up that night.</p>`);
  } else {
    sections.push(`<p class="refs-answer">No Commanders game on the schedule right now. This page comes back to life when the next one is.</p>`);
  }

  if (note) sections.push(`<p class="refs-note-ben"><strong>Ben:</strong> ${escapeHtml(note)}</p>`);

  if (a) {
    const history = card.withUs || [];
    const items = history.length
      ? `<ul class="refs-facts">${history
          .map((g) => `<li>${g.season} Week ${g.week} vs. the ${escapeHtml(g.opponent)}: ${flagsWord(g.ourFlags)} on Washington, ${g.theirFlags} on the ${escapeHtml(g.opponent)}.${g.netPoints == null ? '' : g.netPoints === 0 ? ' The flags came out even.' : ` Net, the flags were worth ${escapeHtml(String(Math.abs(g.netPoints)))} expected points to ${g.netPoints > 0 ? 'us' : `the ${escapeHtml(g.opponent)}`}.`}</li>`)
          .join('')}</ul>`
      : `<p class="page-intro">${escapeHtml(a.referee)} hasn't had a Commanders game in ${seasons}.</p>`;
    sections.push(`<h2 class="refs-h2">${escapeHtml(a.referee)} and Washington</h2>\n${items}`);
  }

  // The referee's own games, newest first, so "17 a game" has the games behind it.
  if (a && page?.refLog?.length) {
    const recent = page.refLog.slice(0, 12);
    sections.push(`<h2 class="refs-h2">${escapeHtml(a.referee)}'s last ${recent.length === 1 ? 'game' : `${recent.length} games`}</h2>
    <p class="data-sub">Newest first. Flags on the home team, then the road team.</p>
    ${dataTable(
      [['Game'], ['Matchup'], ['Home', true], ['Road', true], ['Total', true], ['Yards', true], ['Points', true]],
      recent.map((g) => `<tr${g.withUs ? ' class="is-us"' : ''}>${dataCell(`${g.season} Wk ${g.week}`)}${dataCell(`${escapeHtml(g.away.team)} at ${escapeHtml(g.home.team)}`)}${dataCell(g.home.flags, { num: true })}${dataCell(g.away.flags, { num: true })}${dataCell(g.flags, { num: true })}${dataCell(g.yards, { num: true })}${dataCell(g.points ?? '<span class="data-faint">&ndash;</span>', { num: true })}</tr>`),
    )}`);
  }

  // Our season game by game, with who worked each one. Without the page data
  // (no cache yet), the card's two lines stand in.
  const lg = card?.lastGame;
  const us = card?.commanders;
  if (page?.ourGames?.length) {
    const score = (g) => (g.result && g.points ? `${g.result} ${g.points.replace(/\s+/g, '')}` : '');
    sections.push(`<h2 class="refs-h2">The Commanders' flags in ${card.season}, game by game</h2>
    ${us ? `<p class="data-sub">${escapeHtml(String(us.flagsPerGame))} flags a game on us, ${escapeHtml(ordinalOf(us.rank))} most of ${us.teams} teams.${us.netPoints != null ? ` Net, flags have been worth ${escapeHtml(signedPoints(us.netPoints))} expected points to us this season${us.netPoints > 0 ? ', so the refs are not, in fact, out to get us' : ''}. "Net pts" below is what the other team's flags cost them minus what ours cost us.` : ''}</p>` : ''}
    ${dataTable(
      [['Wk', true], ['Game'], ['Result'], ['Referee'], ['On us', true], ['On them', true], ['Net pts', true]],
      page.ourGames.map((g) => `<tr>${dataCell(g.week, { num: true })}${dataCell(`${g.homeAway === 'AT' ? 'at' : 'vs.'} ${escapeHtml(g.opponent)}`)}${dataCell(escapeHtml(score(g)))}${dataCell(g.referee ? escapeHtml(g.referee) : '<span class="data-faint">not listed</span>')}${dataCell(g.ourFlags, { num: true })}${dataCell(g.theirFlags, { num: true })}${dataCell(signedPoints(g.netPoints), { num: true })}</tr>`),
    )}`);
  } else if (lg || us) {
    const lines = [];
    if (lg) lines.push(`<li>Last game${lg.referee ? ` (${escapeHtml(lg.referee)}'s crew)` : ''}: ${flagsWord(lg.ourFlags)} on Washington, ${lg.theirFlags} on the ${escapeHtml(lg.opponent)}.</li>`);
    if (us) lines.push(`<li>${escapeHtml(String(us.flagsPerGame))} flags a game over ${us.games} games, ${escapeHtml(ordinalOf(us.rank))} most of ${us.teams} teams.</li>`);
    sections.push(`<h2 class="refs-h2">The Commanders and flags in ${card.season}</h2>\n<ul class="refs-facts">${lines.join('')}</ul>`);
  }

  if (page?.referees?.length) {
    const rankedCount = page.referees.filter((r) => r.rank).length;
    sections.push(`<h2 class="refs-h2">Every referee, most flags to fewest</h2>
    <p class="data-sub">${seasons} regular seasons, ${page.gamesInWindow} games. League average: ${escapeHtml(String(card.leagueFlagsPerGame))} flags a game. Flags are accepted penalties on both teams. "Points a game" is the expected points those flags cost the two teams together (league average ${escapeHtml(String(card.leaguePointsPerGame ?? ''))}), which says how much a crew's flags matter, not just how many there are.${rankedCount < page.referees.length ? ' A referee needs five games to be ranked; the rest are at the bottom.' : ''}</p>
    ${refsRankingsTable(page)}`);
  }

  sections.push(`<h2 class="refs-h2" id="how-points">Where this comes from</h2>
    <p class="page-intro"><strong>Expected points</strong> measure how much a play changed a team's chances of scoring, based on the down, distance and field position. A holding call that wipes out a 30-yard gain costs a lot more than one on a two-yard run, and a flag count treats them the same. So for every accepted penalty, the play's expected points count against the team the flag was on. One honest limit: it measures how the flagged play actually ended up, not what would have happened with no flag. The play-by-play comes from <a href="https://github.com/nflverse" target="_blank" rel="noopener noreferrer">nflverse</a>, which posts each game the morning after. Thanks to the r/Commanders reader who suggested it.</p>
    <p class="page-intro">The assignment is from <a href="${escapeHtml(a?.url || 'https://www.footballzebras.com/category/assignments/')}" target="_blank" rel="noopener noreferrer">Football Zebras</a>, which posts every week's referees on Tuesday. The flags are ESPN's box scores: every accepted penalty in every game of the last two seasons, counted for the referee whose crew worked it. Updated every night${card?.fetchedAt ? `, last on ${escapeHtml(formatLongDate(card.fetchedAt))}` : ''}.</p>`);

  const pollBlock = poll ? predictionWidget(poll, { id: 'call-your-shot-refs', className: 'post-poll', heading: 'Call your shot' }) : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `${title} | ${siteName}`, description, siteUrl, path: 'whos-reffing.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('whos-reffing.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="data-page">
    ${eyebrow ? `<p class="refs-eyebrow">${eyebrow}</p>` : ''}
    <h1 class="podcasts-heading">${escapeHtml(heading)}</h1>
    ${sections.join('\n    ')}
    ${pollBlock}
    ${postShare({ siteUrl, path: 'whos-reffing.html', title })}
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * The only page on the site with real client-side logic — everything else
 * works with JavaScript off. That's a deliberate exception here, not a
 * drift from the rest of the site: this page is a thin client over the
 * password-gated Functions in netlify/functions/ (admin-login, admin-stats,
 * admin-drafts), which are where the actual access control lives. The HTML
 * shipped here is public and harmless on its own — a login form and some
 * empty containers — since nothing behind the password is readable without
 * a valid session cookie the login Function issues. Kept out of site.js
 * entirely so that file stays true to its own "only JS on the site" claim
 * for every reader-facing page.
 */
export function renderAdminPage({ siteName, siteUrl, sources, generatedAt, newsletterPosts = [] }) {
  const description = `${siteName} admin.`;
  // Recent posts for the newsletter panel's "Start from a post" picker. JSON in
  // a <script>, so every "<" is escaped: a title can't close the tag early.
  const postsJson = JSON.stringify(newsletterPosts).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin | ${escapeHtml(siteName)}</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Admin | ${siteName}`, description, siteUrl, path: 'admin.html' })}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
</head>
<body>

<div class="hero">
${header('admin.html', false, false)}
</div>

<main class="layout layout-wide page-admin">
  <div class="admin-page">
    <h1 class="podcasts-heading">Admin</h1>

    <form id="admin-login-form" class="contact-form admin-login-form">
      <label class="contact-field">
        <span>Password</span>
        <input class="contact-input" type="password" name="password" autocomplete="current-password" required />
      </label>
      <button class="contact-submit" type="submit">Log in</button>
      <p id="admin-login-error" class="admin-error" hidden>Wrong password.</p>
    </form>

    <div id="admin-dashboard" hidden>
      <section class="admin-section">
        <h2>Quick links</h2>
        <div class="admin-quick-links">
          <a href="https://app.netlify.com/projects/commanders-news-aggregator" target="_blank" rel="noopener" class="admin-quick-link">
            <span class="admin-quick-link-name">Netlify</span>
            <span class="admin-quick-link-desc">Deploys, env vars, forms, functions</span>
          </a>
          <a href="https://github.com/behartless67-a11y/commanders-news-aggregator" target="_blank" rel="noopener" class="admin-quick-link">
            <span class="admin-quick-link-name">GitHub</span>
            <span class="admin-quick-link-desc">Source code, Actions, automated runs</span>
          </a>
          <a href="https://resend.com/emails" target="_blank" rel="noopener" class="admin-quick-link">
            <span class="admin-quick-link-name">Resend</span>
            <span class="admin-quick-link-desc">Email delivery logs and domain status</span>
          </a>
          <a href="https://search.google.com/search-console" target="_blank" rel="noopener" class="admin-quick-link">
            <span class="admin-quick-link-name">Search Console</span>
            <span class="admin-quick-link-desc">Google indexing, sitemap, search traffic</span>
          </a>
          <a href="https://github.com/behartless67-a11y/commanders-news-aggregator/actions" target="_blank" rel="noopener" class="admin-quick-link">
            <span class="admin-quick-link-name">GitHub Actions</span>
            <span class="admin-quick-link-desc">Scheduled collect, digest, nightly build</span>
          </a>
          <a href="https://app.netlify.com/projects/commanders-news-aggregator/forms" target="_blank" rel="noopener" class="admin-quick-link">
            <span class="admin-quick-link-name">Form Submissions</span>
            <span class="admin-quick-link-desc">Raw email signups captured by Netlify Forms</span>
          </a>
        </div>
      </section>

      <section class="admin-section">
        <div class="admin-section-head">
          <h2>Pipeline</h2>
          <button id="admin-logout" class="roster-more" type="button">Log out</button>
        </div>
        <div id="admin-pipeline"><p class="page-intro">Loading…</p></div>
      </section>

      <section class="admin-section">
        <h2>Traffic</h2>
        <div id="admin-stats"><p class="page-intro">Loading…</p></div>
      </section>

      <section class="admin-section">
        <h2>Blog drafts</h2>
        <div id="admin-drafts"><p class="page-intro">Loading…</p></div>
      </section>

      <section class="admin-section">
        <h2>Wire Taps mailbag</h2>
        <div id="admin-wiretaps"><p class="page-intro">Loading…</p></div>
      </section>

      <section class="admin-section">
        <h2>Roll call</h2>
        <div id="admin-rollcall"><p class="page-intro">Loading…</p></div>
      </section>

      <section class="admin-section">
        <h2>Readers abroad</h2>
        <div id="admin-abroad"><p class="page-intro">Loading…</p></div>
      </section>

      <section class="admin-section">
        <h2>Newsletter</h2>
        <div id="admin-newsletter"><p class="page-intro">Loading…</p></div>
      </section>
    </div>
  </div>
</main>

${footer(sources, generatedAt)}

<script>
(function () {
  'use strict';
  var NL_POSTS = ${postsJson};
  var NL_PLACEHOLDER = '[Your opening line or two goes here.]';
  var form = document.getElementById('admin-login-form');
  var error = document.getElementById('admin-login-error');
  var dashboard = document.getElementById('admin-dashboard');
  var statsEl = document.getElementById('admin-stats');
  var draftsEl = document.getElementById('admin-drafts');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // site.js has one of these too, but it lives inside that file's own IIFE
  // and this page's script can't see it. Same thresholds as relativeLabel()
  // in src/lib/dates.js, minus the older-than-a-week branch: the activity
  // feed only ever holds the last couple hundred pageviews.
  function relativeAgo(when) {
    if (isNaN(when.getTime())) return null;
    var minutes = (Date.now() - when.getTime()) / 60000;
    if (minutes < 0) return null;
    if (minutes < 1) return 'just now';
    if (minutes < 60) return Math.floor(minutes) + 'm ago';
    if (minutes < 1440) return Math.floor(minutes / 60) + 'h ago';
    return Math.floor(minutes / 1440) + 'd ago';
  }

  var newsletterEl = document.getElementById('admin-newsletter');
  var wiretapsEl = document.getElementById('admin-wiretaps');
  var abroadEl = document.getElementById('admin-abroad');
  var rollcallEl = document.getElementById('admin-rollcall');

  var pipelineEl = document.getElementById('admin-pipeline');

  function showDashboard() {
    form.hidden = true;
    dashboard.hidden = false;
    loadPipeline();
    loadStats();
    loadDrafts();
    loadWireTaps();
    loadRollCall();
    loadAbroad();
    loadNewsletter();
  }

  // Collector health, from data/state.json (see admin-pipeline.js). Sits above
  // Traffic deliberately: if the collectors have stopped, every number below
  // is describing a site that isn't updating, and that's the thing to know
  // first.
  function loadPipeline() {
    fetch('/.netlify/functions/admin-pipeline', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        if (!data.stages.length) {
          pipelineEl.innerHTML = '<p class="page-intro">No run history recorded yet.</p>';
          return;
        }
        var rows = data.stages.map(function (s) {
          var age = s.ageHours == null
            ? 'never'
            : (s.ageHours < 1 ? Math.round(s.ageHours * 60) + 'm ago' : s.ageHours.toFixed(1) + 'h ago');
          var colour = s.stale ? '#d14343' : 'var(--gold)';
          var note = s.stale
            ? 'No run in over ' + s.staleAfterHours + 'h (usually every ' + (s.cadenceHours || '?') + 'h)'
            : s.recentAdded + ' added over last ' + s.recentRuns + ' runs';
          // A live-but-empty collector is its own warning: the cron is fine,
          // the feed behind it isn't.
          if (!s.stale && s.recentRuns >= 5 && s.recentAdded === 0) {
            note = 'Running, but nothing added in ' + s.recentRuns + ' runs';
            colour = '#d9a441';
          }
          if (s.sessionExpired) note += ' &middot; session expired';
          return '<li style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid var(--border)">' +
            '<span><strong style="color:' + colour + '">' + esc(s.stage) + '</strong>' +
            '<span style="display:block;font-size:12px;opacity:.75">' + note + '</span></span>' +
            '<span style="white-space:nowrap;color:' + colour + '">' + esc(age) + '</span>' +
            '</li>';
        }).join('');
        var banner = data.anyStale
          ? '<p class="page-intro" style="color:#d14343;margin:0 0 8px"><strong>A collector has stopped running.</strong> The site is serving whatever it last picked up.</p>'
          : '<p class="page-intro" style="margin:0 0 8px">All collectors reporting on schedule.</p>';
        pipelineEl.innerHTML = banner +
          '<ul class="admin-path-list" style="list-style:none;padding:0;margin:0">' + rows + '</ul>' +
          '<p class="admin-chart-caption">Read from the deploy bundle, so these age if the pipeline stops redeploying.</p>';
      })
      .catch(function () {
        pipelineEl.innerHTML = '<p class="page-intro">Could not load pipeline status.</p>';
      });
  }

  // Reader questions from the mailbag form. Until now these reached Netlify
  // and stopped there, because submission-created.js only knew about the
  // newsletter form, so there was no way to read one without logging into
  // Netlify itself.
  function loadWireTaps() {
    fetch('/.netlify/functions/wiretaps-list', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        if (!data.count) {
          wiretapsEl.innerHTML = '<p class="page-intro">No questions yet.</p>';
          return;
        }
        var items = data.questions.map(function (q) {
          var when = new Date(q.submittedAt);
          var stamp = isNaN(when.getTime()) ? '' : when.toLocaleString();
          var who = q.name ? esc(q.name) : 'Anonymous';
          return '<li style="margin-bottom:14px">' +
            '<div style="color:var(--gold);font-weight:600">' + who + '</div>' +
            '<div style="white-space:pre-wrap">' + esc(q.question) + '</div>' +
            '<div class="page-intro" style="font-size:12px;margin:2px 0 0">' + esc(stamp) + '</div>' +
            '</li>';
        }).join('');
        wiretapsEl.innerHTML = '<p class="page-intro"><strong style="color:var(--gold)">' + data.count + '</strong> question' + (data.count === 1 ? '' : 's') + '</p>' +
          '<ul class="admin-path-list" style="margin:8px 0 0;list-style:none;padding:0">' + items + '</ul>';
      })
      .catch(function () {
        wiretapsEl.innerHTML = '<p class="page-intro">Could not load the mailbag.</p>';
      });
  }

  // "Hello from far away" survey answers (abroad.html). Answers can be in any
  // language; the lang field says which version of the survey they saw.
  // Roll call (roll-call.html). The sharing answer comes first on every
  // entry, in gold only when it's a yes, so "just for me" can't be missed.
  function loadRollCall() {
    fetch('/.netlify/functions/rollcall-list', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        if (!data.count) {
          rollcallEl.innerHTML = '<p class="page-intro">Nobody has reported for roll call yet. It goes out with the next Hail Mail.</p>';
          return;
        }
        var share = { no: 'Just for you. Do not share.', anon: 'OK to share, but leave their name out', name: 'OK to share, with their name and where they are from' };
        var rows = [
          ['story', 'How they became a fan'], ['watch', 'Watches'], ['ritual', 'Ritual'],
          ['favorite_player', 'Favorite player'], ['not_over', 'Still not over'], ['write_about', 'Write about'], ['email', 'Email'],
        ];
        var items = data.entries.map(function (e) {
          var when = new Date(e.submittedAt);
          var stamp = isNaN(when.getTime()) ? '' : when.toLocaleString();
          var who = [e.name, e.where].filter(Boolean).join(', ') || 'Somebody out there';
          var ok = e.share === 'anon' || e.share === 'name';
          var sharing = '<div style="font-size:13px;margin:2px 0 4px;' + (ok ? 'color:var(--gold)' : 'color:var(--text-muted)') + '">' + esc(share[e.share] || share.no) + '</div>';
          var body = rows.filter(function (r) { return e[r[0]]; }).map(function (r) {
            return '<div style="margin-top:4px"><span class="page-intro" style="font-size:12px;margin:0">' + r[1] + ':</span> <span style="white-space:pre-wrap">' + esc(e[r[0]]) + '</span></div>';
          }).join('');
          return '<li style="margin-bottom:18px">' +
            '<div style="color:var(--gold);font-weight:600">' + esc(who) + '</div>' +
            sharing + body +
            '<div class="page-intro" style="font-size:12px;margin:2px 0 0">' + esc(stamp) + (e.via ? ' &middot; via ' + esc(e.via) : '') + '</div>' +
            '</li>';
        }).join('');
        rollcallEl.innerHTML = '<p class="page-intro"><strong style="color:var(--gold)">' + data.count + '</strong> reader' + (data.count === 1 ? '' : 's') + ' reported for roll call</p>' +
          '<ul class="admin-path-list" style="margin:8px 0 0;list-style:none;padding:0">' + items + '</ul>';
      })
      .catch(function () {
        rollcallEl.innerHTML = '<p class="page-intro">Could not load roll call.</p>';
      });
  }

  function loadAbroad() {
    fetch('/.netlify/functions/abroad-list', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        if (!data.count) {
          abroadEl.innerHTML = '<p class="page-intro">No one has written in from abroad yet. The note is out there.</p>';
          return;
        }
        var rows = [
          ['story', 'How they became a fan'], ['watch', 'Watches via'], ['worst_kickoff', 'Worst kickoff'],
          ['favorite_player', 'Favorite player'], ['write_about', 'Write about'], ['email', 'Email'],
        ];
        var items = data.entries.map(function (e) {
          var when = new Date(e.submittedAt);
          var stamp = isNaN(when.getTime()) ? '' : when.toLocaleString();
          var place = [e.city, e.country || e.country_code].filter(Boolean).join(', ') || 'Somewhere out there';
          var mention = e.mention_ok === 'yes'
            ? '<div style="color:var(--gold);font-size:13px">OK to mention' + (e.mention_name ? ' as ' + esc(e.mention_name) : '') + '</div>'
            : '<div class="page-intro" style="font-size:13px;margin:0">Not for mentioning</div>';
          var body = rows.filter(function (r) { return e[r[0]]; }).map(function (r) {
            return '<div style="margin-top:4px"><span class="page-intro" style="font-size:12px;margin:0">' + r[1] + ':</span> <span style="white-space:pre-wrap">' + esc(e[r[0]]) + '</span></div>';
          }).join('');
          // A one-tap wave carries nothing but the country (abroad.js).
          if (e.wave && !body) body = '<div style="margin-top:4px">👋 Waved hello</div>';
          return '<li style="margin-bottom:18px">' +
            '<div style="color:var(--gold);font-weight:600">' + esc(place) + (e.lang && e.lang !== 'en' ? ' <span class="page-intro" style="font-size:12px;margin:0">(' + esc(e.lang) + ')</span>' : '') + '</div>' +
            body + mention +
            '<div class="page-intro" style="font-size:12px;margin:2px 0 0">' + esc(stamp) + '</div>' +
            '</li>';
        }).join('');
        abroadEl.innerHTML = '<p class="page-intro"><strong style="color:var(--gold)">' + data.count + '</strong> reader' + (data.count === 1 ? '' : 's') + ' abroad wrote in</p>' +
          '<ul class="admin-path-list" style="margin:8px 0 0;list-style:none;padding:0">' + items + '</ul>';
      })
      .catch(function () {
        abroadEl.innerHTML = '<p class="page-intro">Could not load the survey answers.</p>';
      });
  }

  function loadNewsletter() {
    fetch('/.netlify/functions/newsletter-list', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        var emailList = data.emails.length
          ? '<ul class="admin-path-list" style="margin:8px 0 16px">' + data.emails.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>'
          : '<p class="page-intro" style="margin:8px 0 16px">No subscribers yet.</p>';
        newsletterEl.innerHTML = '<p class="page-intro"><strong style="color:var(--gold)">' + data.count + '</strong> subscriber' + (data.count === 1 ? '' : 's') + '</p>' +
          emailList +
          (NL_POSTS.length
            ? '<select id="nl-post" class="contact-input" style="width:100%;box-sizing:border-box;margin-bottom:8px">' +
              '<option value="">Start from a post (optional)</option>' +
              NL_POSTS.map(function (p, i) { return '<option value="' + i + '">' + esc(p.title) + '</option>'; }).join('') +
              '</select>'
            : '') +
          '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px">' +
          '<input id="nl-subject" class="contact-input" type="text" placeholder="Email subject line" style="flex:1;min-width:200px" />' +
          '</div>' +
          '<textarea id="nl-body" class="contact-input" rows="6" placeholder="Email body HTML (paragraphs, links, etc.)" style="width:100%;box-sizing:border-box;margin-bottom:12px;font-family:monospace;font-size:13px"></textarea>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button id="nl-test" class="roster-more" type="button" style="background:var(--surface-2);border:1px solid var(--border)">Send test to me</button>' +
          '<button id="nl-send" class="roster-more" type="button">Send to all subscribers</button>' +
          '</div>' +
          '<p id="nl-result" class="page-intro" hidden style="color:var(--gold);margin-top:8px"></p>';

        // Both buttons read the same two inputs and write the same result
        // line, so they share one handler factory rather than two nearly
        // identical listeners. The testOnly flag is the only thing that
        // differs, and it's what newsletter-send.js branches on to mail just
        // the owner instead of the whole subscriber list.
        function wireSend(btnId, testOnly, idleLabel) {
          document.getElementById(btnId).addEventListener('click', function () {
            var subject = document.getElementById('nl-subject').value.trim();
            var body = document.getElementById('nl-body').value.trim();
            var result = document.getElementById('nl-result');
            if (!subject || !body) { result.textContent = 'Subject and body are required.'; result.hidden = false; return; }
            // The "Start from a post" template opens with a bracketed line for
            // Ben to replace. A test send with it still in is fine; the real
            // one would mail the instructions to every subscriber.
            if (!testOnly && body.indexOf(NL_PLACEHOLDER) !== -1) {
              result.textContent = 'Swap out the placeholder line at the top first.';
              result.hidden = false;
              return;
            }
            var btn = document.getElementById(btnId);
            btn.disabled = true; btn.textContent = 'Sending…';
            fetch('/.netlify/functions/newsletter-send', {
              method: 'POST', credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ subject: subject, body: body, testOnly: testOnly }),
            })
              .then(function (r) { return r.json(); })
              .then(function (d) {
                result.textContent = testOnly
                  ? (d.sent ? 'Test sent to ' + (d.to || 'your inbox') + '!' : (d.error || 'Something went wrong.'))
                  : d.error
                    ? d.error
                    // Who missed it and why, so a retry isn't a guess. A
                    // second press only goes to them; newsletter-send.js
                    // skips everyone this issue already reached.
                    : 'Sent ' + d.sent + '.' +
                      (d.skipped ? ' ' + d.skipped + ' already had it.' : '') +
                      (d.failed ? ' Failed (' + d.failed + '): ' + (d.failedEmails || []).join(', ') + '. ' + (d.errors || []).join(' ') + ' Press send again to retry just them.' : '');
                result.hidden = false;
                btn.disabled = false; btn.textContent = idleLabel;
              })
              .catch(function () {
                result.textContent = 'Something went wrong.';
                result.hidden = false;
                btn.disabled = false; btn.textContent = idleLabel;
              });
          });
        }

        wireSend('nl-test', true, 'Send test to me');
        wireSend('nl-send', false, 'Send to all subscribers');

        // "Start from a post": fills the subject with the post's title and the
        // body with its share card, its one-line summary and a button to it,
        // under a placeholder for the part only Ben can write. Hail Mail's
        // voice is looser than the site's, so the opening line stays his.
        var picker = document.getElementById('nl-post');
        if (picker) {
          picker.addEventListener('change', function () {
            var p = NL_POSTS[Number(picker.value)];
            if (!picker.value || !p) return;
            var bodyEl = document.getElementById('nl-body');
            if (bodyEl.value.trim() && !window.confirm('Replace what is already in the body?')) { picker.value = ''; return; }
            document.getElementById('nl-subject').value = p.title;
            bodyEl.value = [
              '<p>' + NL_PLACEHOLDER + '</p>',
              '<p><a href="' + p.url + '"><img src="' + p.image + '" width="616" alt="' + esc(p.alt) + '" style="display:block;width:100%;max-width:616px;height:auto;border:0;border-radius:6px;" /></a></p>',
              p.summary ? '<p>' + esc(p.summary) + '</p>' : '',
              '<p><a class="cta" href="' + p.url + '">Read it on the site</a></p>',
            ].filter(Boolean).join('\\n');
            bodyEl.rows = 10;
          });
        }
      })
      .catch(function () { newsletterEl.innerHTML = '<p class="page-intro">Could not load subscribers.</p>'; });
  }

  // Shared by every "top N" tile — same <li>label <strong>count</strong>
  // markup regardless of which field holds the label, so adding one more
  // breakdown (browser, OS, device...) never needs its own renderer.
  // The label is truncated to one line, not left to wrap — a bare hostname
  // or a full blog-post path has no spaces to wrap on, so an untruncated
  // long one doesn't wrap either, it just forces its own width past the
  // grid tile's minimum and drags the whole row wider along with it. title=
  // carries the full text back for anyone who needs it.
  function rankedList(rows, labelKey) {
    if (!rows.length) return '<li>No data yet.</li>';
    return rows.map(function (r) {
      var label = esc(r[labelKey]);
      return '<li><span class="admin-path-label" title="' + label + '">' + label + '</span> <strong>' + r.count + '</strong></li>';
    }).join('');
  }

  // Shared by every fixed-order chart (14-day, 12-month, hour-of-day,
  // day-of-week) — unlike rankedList, item order here is meaningful (a
  // calendar, a clock, a week) and must never be sorted by count the way a
  // "top N" list is, or the chart stops reading as a timeline.
  function barRow(items, tooltip, label) {
    var max = Math.max(1, items.reduce(function (m, it) { return Math.max(m, it.count); }, 0));
    return '<div class="admin-bars">' + items.map(function (it) {
      var pct = Math.round((it.count / max) * 100);
      return '<div class="admin-bar-col">' +
        '<div class="admin-bar" title="' + esc(tooltip(it)) + '"><div class="admin-bar-fill" style="height:' + pct + '%"></div></div>' +
        '<div class="admin-bar-label">' + esc(label(it)) + '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  var MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Short axis labels for the four ordered charts — deliberately terser than
  // the hover tooltip's full sentence, since these sit under a bar that can
  // be as narrow as ~25px once 24 of them (see the hour-of-day chart) share
  // one row.
  function dayLabel(iso) {
    var parts = iso.split('-');
    return parseInt(parts[1], 10) + '/' + parseInt(parts[2], 10);
  }

  function monthLabel(yyyyMm) {
    return MONTH_ABBR[parseInt(yyyyMm.slice(5, 7), 10) - 1] || yyyyMm;
  }

  function hourLabel(hh) {
    var h = parseInt(hh, 10);
    var period = h < 12 ? 'a' : 'p';
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + period;
  }

  function tile(title, bodyHtml, wide) {
    return '<div class="admin-tile' + (wide ? ' admin-tile-wide' : '') + '"><h3>' + esc(title) + '</h3>' + bodyHtml + '</div>';
  }

  // A raw count answers "how many," which on its own is unreadable — 1,240
  // views is either very good or very bad depending entirely on last week.
  // Both windows are complete 7-day periods (admin-stats.js excludes today),
  // so this is a like-for-like comparison and not a partial day dragging the
  // number down every morning.
  function delta(cur, prev) {
    if (!prev) {
      // No baseline to compare against: the first two weeks of a counter's
      // life, or a metric that genuinely had zero. "New" is honest; a
      // "+100%" or a divide-by-zero "Infinity%" would not be.
      return cur ? '<span style="color:var(--gold);font-size:12px">new</span>' : '';
    }
    var pct = Math.round(((cur - prev) / prev) * 100);
    if (pct === 0) return '<span style="font-size:12px;opacity:.7">flat</span>';
    var up = pct > 0;
    return '<span style="color:' + (up ? '#4a9d5f' : '#d14343') + ';font-size:12px">' +
      (up ? '▲' : '▼') + ' ' + Math.abs(pct) + '%</span>';
  }

  function loadStats() {
    fetch('/.netlify/functions/admin-stats', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        // The stats only load for a real admin session, so this is the moment
        // to mark this browser as Ben's for a year: track.js stops counting
        // its pageviews, and the newsletter popup and bar leave it alone. The
        // session cookie can't do that job, because it's HttpOnly (invisible
        // to page scripts, on purpose) and only lasts 12 hours. bw_owner is
        // not a credential; anyone setting it by hand only stops counting
        // themselves.
        document.cookie = 'bw_owner=1; Max-Age=31536000; Path=/; Secure; SameSite=Lax';
        // Derived from data already being collected, not a new counter of its
        // own — "pages per visit" is just views divided by uniques over the
        // same 14-day window the daily chart already carries.
        var last14Views = data.days.reduce(function (s, d) { return s + d.count; }, 0);
        var last14Uniques = data.days.reduce(function (s, d) { return s + d.uniques; }, 0);
        var perVisit = last14Uniques ? (last14Views / last14Uniques).toFixed(1) : '—';

        var visitorTotal = data.visitors.new + data.visitors.returning;
        var returnPct = visitorTotal ? Math.round((data.visitors.returning / visitorTotal) * 100) : 0;

        var tiles = [];

        // Week over week sits at the top of the overview because it's the
        // only thing here that says whether the site is growing. Everything
        // under it is a level; this is the direction.
        var t = data.trend || { views: 0, viewsPrev: 0, uniques: 0, uniquesPrev: 0 };
        tiles.push(tile('Overview',
          '<p class="admin-total"><strong>' + t.views + '</strong> views, last 7 days ' + delta(t.views, t.viewsPrev) + '</p>' +
          '<p class="admin-total"><strong>' + t.uniques + '</strong> visitors, last 7 days ' + delta(t.uniques, t.uniquesPrev) + '</p>' +
          '<p class="admin-total"><strong>' + data.total + '</strong> total pageviews</p>' +
          '<p class="admin-total"><strong>' + data.outboundTotal + '</strong> outbound clicks</p>' +
          '<p class="admin-total"><strong>' + returnPct + '%</strong> returning visitors (all-time)</p>' +
          '<p class="admin-total"><strong>' + perVisit + '</strong> pages per visit (last 14 days)</p>' +
          '<p class="admin-chart-caption">Change compares the last complete 7 days with the 7 before it. Today is excluded so a half-finished day never reads as a drop.</p>'
        ));

        // The one view here that isn't an aggregate. Every other tile answers
        // "how many," which can't tell you that somebody in Sweden opened the
        // Monday post four minutes ago. Arrival order is the whole point, so
        // this sits directly under the overview rather than at the bottom
        // with the breakdowns.
        tiles.push(tile('Recent activity', (function () {
          var rows = data.recent || [];
          if (!rows.length) {
            return '<p class="page-intro">No pageviews logged yet. This fills in as readers arrive.</p>';
          }
          return '<ul class="admin-path-list" style="list-style:none;padding:0;margin:0">' +
            rows.map(function (r) {
              var when = new Date(r.at);
              var clock = isNaN(when.getTime())
                ? ''
                : when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
              var ago = isNaN(when.getTime()) ? null : relativeAgo(when);
              // Country is absent on requests Netlify couldn't geolocate
              // (some in-app browsers, VPNs, local testing), so the row
              // degrades to just a place-less arrival rather than printing
              // a confident "Unknown, Unknown".
              var place = r.state && r.country ? r.state + ', ' + r.country : (r.country || null);
              var bits = [r.referrer, place, r.device, r.returning ? 'returning' : 'new']
                .filter(Boolean).map(esc).join(' &middot; ');
              return '<li style="display:flex;gap:10px;padding:4px 0;border-bottom:1px solid var(--border)">' +
                '<span style="color:var(--gold);white-space:nowrap;font-variant-numeric:tabular-nums">' + esc(clock) + '</span>' +
                '<span style="min-width:0">' +
                  '<span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r.path || '/') + '</span>' +
                  '<span style="display:block;font-size:12px;opacity:.75">' + bits + (ago ? ' &middot; ' + esc(ago) : '') + '</span>' +
                '</span>' +
                '</li>';
            }).join('') +
            '</ul>';
        }()), true));

        // Uniques ride along in the tooltip rather than as a second bar — a
        // two-series chart needs a legend and twice the width to stay
        // readable, and "how many of today's views were the same handful of
        // readers reloading" is a hover-away detail, not a headline one.
        // The caption after each chart fills space the wide tiles otherwise
        // leave empty below a short bar row — same info the axis already
        // implies, spelled out for whoever's glancing at this without having
        // read the axis first.
        // One row per week a reader first showed up in (track.js keeps two
        // counters per week, nothing per reader). The newest weeks always
        // look low at first, because their readers haven't had time to come
        // back yet; the caption says so, so a fresh week doesn't read as bad.
        tiles.push(tile('Do new readers come back?', (function () {
          var rows = data.cohorts || [];
          if (!rows.length) {
            return '<p class="page-intro" style="font-size:12.5px">Counting started Nov 15, 2026. Rows show up as new readers arrive, and fill in as they come back.</p>';
          }
          return '<ul class="admin-path-list">' + rows.map(function (r) {
            var pct = r.new ? Math.round((r.back / r.new) * 100) : 0;
            var label = 'Week of ' + new Date(r.week + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
            return '<li><span class="admin-path-label">' + esc(label) + ': ' + r.new + ' new, ' + r.back + ' came back</span> <strong>' + pct + '%</strong></li>';
          }).join('') + '</ul>' +
            '<p class="admin-chart-caption">A new reader is a browser visiting for the first time. "Came back" means it visited again on a later day. Recent weeks keep climbing as those readers return. Counting started Nov 15, 2026.</p>';
        }())));

        // First visits with no referrer that never moved a mouse, touched the
        // screen or pressed a key (track.js sets them aside under its quiet: counters).
        // Shown so the reader numbers above can be trusted, and so a wrong
        // call would be visible: "turned out to be people" should stay close
        // to the real new readers, and the country list should look like
        // data centers, not like fans.
        tiles.push(tile('Set aside as likely crawlers', (function () {
          var q = data.quiet || {};
          if (!q.total && !q.confirmed) {
            return '<p class="page-intro" style="font-size:12.5px">Nothing set aside yet. Counting started Dec 2, 2026.</p>';
          }
          var places = (q.countries || []).slice(0, 6);
          return '<ul class="admin-path-list">' +
            '<li><span class="admin-path-label">Quiet first visits, not counted</span> <strong>' + (q.total || 0) + '</strong></li>' +
            '<li><span class="admin-path-label">Of those, today</span> <strong>' + (q.today || 0) + '</strong></li>' +
            '<li><span class="admin-path-label">New visitors who turned out to be people</span> <strong>' + (q.confirmed || 0) + '</strong></li>' +
            places.map(function (p) {
              return '<li><span class="admin-path-label">Quiet visits from ' + esc(p.country) + '</span> <strong>' + p.count + '</strong></li>';
            }).join('') +
            '</ul>' +
            '<p class="admin-chart-caption">A brand-new visitor with no referrer is only counted once they move the mouse, touch the screen or press a key. Crawlers load a page and leave without doing any of that. It works the same in every country. Counting started Dec 2, 2026.</p>';
        }())));

        tiles.push(tile('Last 14 days', barRow(data.days, function (d) {
          return d.date + ': ' + d.count + ' view' + (d.count === 1 ? '' : 's') + ', ' + d.uniques + ' unique';
        }, function (d) { return dayLabel(d.date); }) +
          '<p class="admin-chart-caption">Pageviews per day, most recent 14 days.</p>', true));

        tiles.push(tile('Last 12 months', barRow(data.months, function (m) {
          return m.month + ': ' + m.count + ' view' + (m.count === 1 ? '' : 's');
        }, function (m) { return monthLabel(m.month); }) +
          '<p class="admin-chart-caption">Pageviews per month, trailing 12 months.</p>', true));

        // Site time, not each visitor's own — see hourAndWeekday() in
        // track.js. Labeled explicitly since a raw hour number alone would
        // read as whatever timezone the person looking at the dashboard
        // happens to assume.
        tiles.push(tile('By hour of day (Eastern Time)', barRow(data.hours, function (h) {
          return h.hour + ':00 — ' + h.count + ' view' + (h.count === 1 ? '' : 's');
        }, function (h) { return hourLabel(h.hour); }) +
          '<p class="admin-chart-caption">All-time pageviews added up by hour of day, Eastern Time — when readers actually show up.</p>', true));

        tiles.push(tile('By day of week', barRow(data.weekdays, function (w) {
          return w.weekday + ': ' + w.count + ' view' + (w.count === 1 ? '' : 's');
        }, function (w) { return w.weekday; }) +
          '<p class="admin-chart-caption">All-time pageviews added up by day of the week.</p>'));

        tiles.push(tile('Most viewed pages', '<ul class="admin-path-list">' + rankedList(data.topPaths, 'path') + '</ul>'));
        var blogPaths = (data.topPaths || []).filter(function (p) { return p.path && p.path.indexOf('/blog') === 0; });
        tiles.push(tile('Blog post traffic', blogPaths.length ? '<ul class="admin-path-list">' + rankedList(blogPaths, 'path') + '</ul>' : '<p class="page-intro" style="font-size:12.5px">No blog views recorded yet.</p>'));
        tiles.push(tile('Traffic sources', '<ul class="admin-path-list">' + rankedList(data.topReferrers, 'referrer') + '</ul>'));
        tiles.push(tile('Outbound clicks by source', '<ul class="admin-path-list">' + rankedList(data.topOutbound, 'sourceName') + '</ul>'));
        tiles.push(tile('Browsers', '<ul class="admin-path-list">' + rankedList(data.topBrowsers, 'browser') + '</ul>'));
        tiles.push(tile('Operating systems', '<ul class="admin-path-list">' + rankedList(data.topOS, 'os') + '</ul>'));
        tiles.push(tile('Device size', '<ul class="admin-path-list">' + rankedList(data.topDevices, 'device') + '</ul>'));
        tiles.push(tile('Languages', '<ul class="admin-path-list">' + rankedList(data.topLanguages, 'language') + '</ul>'));
        tiles.push(tile('Countries', '<ul class="admin-path-list">' + rankedList(data.topCountries, 'country') + '</ul>'));
        tiles.push(tile('States / provinces', '<ul class="admin-path-list">' + rankedList(data.topStates, 'state') + '</ul>'));

        statsEl.innerHTML = '<div class="admin-grid">' + tiles.join('') + '</div>';
      })
      .catch(function () {
        statsEl.innerHTML = '<p class="page-intro">Could not load traffic stats.</p>';
      });
  }

  function loadDrafts() {
    fetch('/.netlify/functions/admin-drafts', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        if (!data.records.length) {
          draftsEl.innerHTML = '<p class="page-intro">No drafts yet.</p>';
          return;
        }
        var card = function (r) {
          var typeLabel = r.type === 'preview' ? 'Preview' : 'Weekly';
          var bodyHtml = (r.body || []).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
          return (
            '<div class="admin-draft">' +
              '<div class="admin-draft-head">' +
                '<strong>' + esc(typeLabel) + ' &middot; ' + esc(r.key) + '</strong>' +
                '<span class="admin-draft-status admin-draft-status--' + esc(r.status) + '">' + esc(r.status) + '</span>' +
              '</div>' +
              '<p class="admin-draft-headline">' + esc(r.headline || '(no headline)') + '</p>' +
              (r.lede ? '<p class="admin-draft-lede">' + esc(r.lede) + '</p>' : '') +
              (bodyHtml
                ? '<details class="admin-draft-full"><summary>Read full draft</summary>' + bodyHtml + '</details>'
                : '') +
              (r.status === 'draft'
                ? '<div class="admin-draft-actions">' +
                    '<button class="roster-more admin-approve" type="button" data-key="' + esc(r.key) + '" data-type="' + esc(r.type) + '">Approve &amp; publish</button>' +
                    '<button class="roster-more admin-reject" type="button" data-key="' + esc(r.key) + '" data-type="' + esc(r.type) + '">Reject</button>' +
                  '</div>'
                : '') +
            '</div>'
          );
        };
        // Drafts waiting on Ben stay open at the top. Everything already
        // decided folds into one closed dropdown, so the sections under this
        // one (mailbag, roll call, readers abroad) aren't a long scroll away.
        // A native details element, styled like the roster page's quiet list.
        var waiting = data.records.filter(function (r) { return r.status === 'draft'; });
        var done = data.records.filter(function (r) { return r.status !== 'draft'; });
        draftsEl.innerHTML =
          (waiting.length ? waiting.map(card).join('') : '<p class="page-intro">No drafts waiting on you.</p>') +
          (done.length
            ? '<details class="admin-draft-group"><summary>Published posts (' + done.length + ')</summary>' +
                done.map(card).join('') + '</details>'
            : '');
      })
      .catch(function () { draftsEl.innerHTML = '<p class="page-intro">Could not load drafts.</p>'; });
  }

  draftsEl && draftsEl.addEventListener('click', function (event) {
    var approveBtn = event.target.closest('.admin-approve');
    var rejectBtn = event.target.closest('.admin-reject');
    if (approveBtn) {
      approveBtn.disabled = true;
      approveBtn.textContent = 'Publishing…';
      fetch('/.netlify/functions/admin-approve', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: approveBtn.getAttribute('data-key'), type: approveBtn.getAttribute('data-type') }),
      })
        .then(function (r) { if (!r.ok) throw new Error(); loadDrafts(); })
        .catch(function () { approveBtn.disabled = false; approveBtn.textContent = 'Not available yet'; });
      return;
    }
    if (rejectBtn) {
      if (!window.confirm('Reject this draft? It will never be published.')) return;
      rejectBtn.disabled = true;
      rejectBtn.textContent = 'Rejecting…';
      fetch('/.netlify/functions/admin-reject', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: rejectBtn.getAttribute('data-key'), type: rejectBtn.getAttribute('data-type') }),
      })
        .then(function (r) { if (!r.ok) throw new Error(); loadDrafts(); })
        .catch(function () { rejectBtn.disabled = false; rejectBtn.textContent = 'Not available yet'; });
    }
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    error.hidden = true;
    fetch('/.netlify/functions/admin-login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: form.password.value }),
    })
      .then(function (r) { return r.json().then(function (data) { return { ok: r.ok && data.ok, locked: !!data.locked, retryAfter: data.retryAfter }; }); })
      .then(function (result) {
        if (result.ok) { showDashboard(); return; }
        // admin-login.js locks an address out after five wrong passwords.
        error.textContent = result.locked
          ? 'Too many wrong passwords. Try again in ' + Math.max(1, Math.ceil((result.retryAfter || 900) / 60)) + ' minutes.'
          : 'Wrong password.';
        error.hidden = false;
      })
      .catch(function () { error.textContent = 'Wrong password.'; error.hidden = false; });
  });

  document.getElementById('admin-logout').addEventListener('click', function () {
    fetch('/.netlify/functions/admin-logout', { method: 'POST', credentials: 'same-origin' }).then(function () {
      dashboard.hidden = true;
      form.hidden = false;
      form.reset();
    });
  });
})();
</script>
</body>
</html>`;
}

/**
 * The main ticker mixes every watched account into one scrolling strip,
 * which was the most-requested gap in the first round of real feedback: a
 * reader who wants to catch up on one specific beat reporter has to wait
 * for their posts to scroll past, mixed in with everyone else's. This page
 * is the fix — one column per beat reporter (not the national insiders,
 * who only show up when a post is actually about the Commanders, and not
 * the team's own account, which is already covered everywhere else on the
 * site), each showing that reporter's own posts on their own.
 */
function beatPost(post, extra) {
  const when = post.publishedAt ? relativeLabel(post.publishedAt) : '';
  return `
      <li class="beat-post${extra ? ' beat-post-extra' : ''}">
        <a href="${escapeHtml(post.url)}" target="_blank" rel="noopener noreferrer">
          <span class="beat-post-text">${escapeHtml(post.text)}</span>
          ${when ? `<time class="beat-post-time" datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(when)}</time>` : ''}
        </a>
      </li>`;
}

function beatColumn(account, posts) {
  const collapsed = posts.length > BEAT_INITIAL;
  const items = posts.map((p, i) => beatPost(p, i >= BEAT_INITIAL)).join('');
  const nextBatch = Math.min(BEAT_BATCH, posts.length - BEAT_INITIAL);
  const moreButton = collapsed
    ? `
      <button class="beat-more" type="button" data-batch="${BEAT_BATCH}">
        <span class="beat-more-label">Show ${nextBatch} more</span>
        <svg class="river-more-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
      </button>`
    : '';

  const avatar = account.avatar
    ? `<img class="beat-avatar" src="${escapeHtml(account.avatar)}" alt="" width="56" height="56" loading="lazy" />`
    : `<span class="beat-avatar beat-avatar-placeholder" aria-hidden="true">${escapeHtml(account.name.charAt(0))}</span>`;

  return `
    <section class="beat-column">
      <div class="beat-column-head">
        ${avatar}
        <div>
          <h2 class="beat-column-heading">${escapeHtml(account.name)} <span class="beat-column-source">${escapeHtml(account.label)}</span></h2>
          ${account.bio ? `<p class="beat-bio">${escapeHtml(account.bio)}</p>` : ''}
        </div>
      </div>
      ${
        posts.length
          ? `<ul class="beat-list${collapsed ? ' is-collapsed' : ''}">${items}
      </ul>
      ${moreButton}`
          : '<p class="page-intro">No recent posts.</p>'
      }
    </section>`;
}

export function renderBeatWritersPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, socialPosts = [] }) {
  const accounts = SOCIAL_ACCOUNTS.filter((a) => a.alwaysRelevant && a.handle !== 'Commanders');
  const columns = accounts
    .map((account) => beatColumn(account, socialPosts.filter((p) => p.handle === account.handle)))
    .join('\n');
  const description = 'Every Commanders beat reporter\'s own posts, one column each, without wading through everyone else\'s to find them.';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Beat Writers | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Beat Writers | ${siteName}`, description, siteUrl, path: 'beat-writers.html' })}
${RIVER_NOINDEX}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
<noscript><style>
  /* Same reasoning as the river's own noscript override — every post is
     already in the HTML, so with no JS to expand it the list must not stay
     collapsed. */
  .beat-list.is-collapsed .beat-post-extra{ display: list-item; }
  .beat-list.is-collapsed + .beat-more{ display: none; }
</style></noscript>
</head>
<body>

<div class="hero">
${header('beat-writers.html', hasWeekly, isGameLive)}
</div>

<main class="layout layout-wide">
  <div class="beat-writers-page">
    <h1 class="podcasts-heading">Beat Writers</h1>
    <p class="page-intro page-intro-wide">Every Commanders beat reporter's own feed, one column each: the same reporters in the ticker up top, without waiting for their posts to scroll past. Updates on the same schedule as the ticker, every two hours.</p>
    <div class="beat-grid">${columns}
    </div>
  </div>
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

const SOCIAL_ACCOUNTS_BY_HANDLE = new Map(SOCIAL_ACCOUNTS.map((a) => [a.handle, a]));

/**
 * Requested directly by a reader on social media: one page with nothing
 * but the ticker's own posts, chronological, no headlines mixed in. Reuses
 * the ticker's own post data and the Beat Writers page's avatar lookup, but
 * as one merged list instead of per-reporter columns or a scrolling strip.
 */
export function socialFeedPost(post, extra) {
  const account = SOCIAL_ACCOUNTS_BY_HANDLE.get(post.handle);
  const when = post.publishedAt ? relativeLabel(post.publishedAt) : '';
  const avatar = account?.avatar
    ? `<img class="social-feed-avatar" src="${escapeHtml(account.avatar)}" alt="" width="44" height="44" loading="lazy" />`
    : `<span class="social-feed-avatar social-feed-avatar-placeholder" aria-hidden="true">${escapeHtml(post.handle.charAt(0))}</span>`;
  return `
      <li class="social-feed-post${extra ? ' social-feed-post-extra' : ''}" data-post-id="${escapeHtml(post.id || '')}" data-published="${escapeHtml(post.publishedAt || '')}">
        ${avatar}
        <a class="social-feed-body" href="${escapeHtml(post.url)}" target="_blank" rel="noopener noreferrer">
          <span class="social-feed-head">
            <span class="social-feed-handle">@${escapeHtml(post.handle)}</span>
            ${when ? `<span class="social-feed-time">${escapeHtml(when)}</span>` : ''}
          </span>
          <span class="social-feed-text">${escapeHtml(post.text)}</span>
        </a>
      </li>`;
}

/**
 * When the Social Feed page should go live (social-live.js and the live
 * handler in site.js): the next game that hasn't finished, from half an hour
 * before kickoff until four hours after, which covers overtime and the
 * postgame flurry. Worked out at build time and handed to site.js as two
 * timestamps, so a page built hours before kickoff still goes live on time.
 * Nothing at all when there's no game ahead.
 */
function liveWindowAttrs(games, generatedAt) {
  const now = Date.parse(generatedAt) || Date.now();
  for (const g of games || []) {
    if (g.isBye) continue;
    const iso = parseGameTime(g.gametime);
    if (!iso) continue;
    const kickoff = Date.parse(iso);
    const to = kickoff + 4 * 3600000;
    if (to < now) continue;
    const from = kickoff - 30 * 60000;
    return ` data-live-from="${new Date(from).toISOString()}" data-live-to="${new Date(to).toISOString()}"`;
  }
  return '';
}

export function renderSocialFeedPage({ siteName, siteUrl, sources, generatedAt, hasWeekly = false, isGameLive = false, socialPosts = [], videos = [], games = [], betting = null, teamStats = null, standings = null, gameWeek = null }) {
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);
  const collapsed = socialPosts.length > SOCIAL_FEED_INITIAL;
  const items = socialPosts.map((p, i) => socialFeedPost(p, i >= SOCIAL_FEED_INITIAL)).join('');
  const nextBatch = Math.min(SOCIAL_FEED_BATCH, socialPosts.length - SOCIAL_FEED_INITIAL);
  const moreButton = collapsed
    ? `
      <button class="social-feed-more" type="button" data-batch="${SOCIAL_FEED_BATCH}">
        <span>Show ${nextBatch} more</span>
        <svg class="river-more-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
      </button>`
    : '';
  const description = 'Every post from the ticker, one merged chronological feed instead of a scrolling strip.';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Social Feed | ${escapeHtml(siteName)}</title>
<meta name="description" content="${escapeHtml(description)}">
${socialMetaTags({ title: `Social Feed | ${siteName}`, description, siteUrl, path: 'social-feed.html' })}
${RIVER_NOINDEX}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
<noscript><style>
  .social-feed-list.is-collapsed .social-feed-post-extra{ display: flex; }
  .social-feed-list.is-collapsed + .social-feed-more{ display: none; }
</style></noscript>
</head>
<body>

<div class="hero">
${header('social-feed.html', hasWeekly, isGameLive)}
</div>

<main class="layout${rail ? '' : ' layout-wide'}">
  <div class="social-feed-page">
    <div class="river-heading-group">
      <h1 class="podcasts-heading">Social Feed</h1>
      <span class="river-heading-sep" aria-hidden="true">|</span>
      <a class="river-heading-link" href="index.html">Latest Headlines</a>
    </div>
    <p class="page-intro page-intro-wide">Every post from the ticker up top, merged into one list, newest first. No headlines, just the reporters. Updates every few hours, and every minute while a Commanders game is on.</p>
    <p class="social-live-status" id="social-live-status" hidden><span class="dot" aria-hidden="true"></span> <span class="social-live-text">Live: checking for new posts every minute</span></p>
    <ul class="social-feed-list${collapsed ? ' is-collapsed' : ''}"${liveWindowAttrs(games, generatedAt)}>${items || ''}
    </ul>
    ${!socialPosts.length ? '<p class="river-empty">No posts yet.</p>' : ''}
    ${moreButton}
  </div>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<script src="site.js" defer></script>
</body>
</html>`;
}

export function renderPage(
  items,
  {
    siteName,
    siteUrl,
    sources,
    generatedAt,
    activeFile = 'index.html',
    heading = 'Latest headlines',
    socialPosts = [],
    videos = [],
    games = [],
    betting = null,
    teamStats = null, standings = null, gameWeek = null,
    hasWeekly = false,
    isGameLive = false,
    rosterIndex = null,
  },
) {
  const rail = sidebar(videos, games, betting, teamStats, standings, gameWeek);
  const riverPoll = rail && gameWeek?.poll && items.length > RIVER_POLL_AFTER ? riverPollCard(gameWeek.poll) : '';
  // Not items.map(itemCard) — Array.map's third argument is the array
  // itself, and itemCard's third parameter is rosterIndex, not that array.
  const cards = items
    .map((item, i) => itemCard(item, i, rosterIndex) + (i === RIVER_POLL_AFTER - 1 ? riverPoll : ''))
    .join('\n');

  // Only collapse when there is actually something to hide — the National
  // Coverage page can be shorter than the initial batch on a quiet week.
  const collapsed = items.length > RIVER_INITIAL;
  const nextBatch = Math.min(RIVER_BATCH, items.length - RIVER_INITIAL);
  const moreButton = collapsed
    ? `
    <button class="river-more" type="button" data-batch="${RIVER_BATCH}">
      <span class="river-more-label">Show ${nextBatch} more</span>
      <svg class="river-more-chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
    </button>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(siteName)} | Washington Commanders News</title>
<meta name="description" content="The Burgundy Wire aggregates every Washington Commanders headline in one place, updated around the clock. Built by one fan who's been unreasonably invested since a wood-paneled basement in 1991.">
${socialMetaTags({ title: `${siteName} | Washington Commanders News`, description: "The Burgundy Wire aggregates every Washington Commanders headline in one place, updated around the clock. Built by one fan who's been unreasonably invested since a wood-paneled basement in 1991.", siteUrl, path: activeFile })}
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(siteName)}" href="feed.xml" />
${activeFile === 'index.html' ? websiteJsonLd(siteName, siteUrl) : RIVER_NOINDEX}
<link rel="preload" href="fonts/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="site.css" />
${SPECULATION_RULES}
<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="favicon-16.png">
<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="site.webmanifest">
<meta name="theme-color" content="#5A1414">
<noscript><style>
  /* Every headline is already in the HTML, so with no JavaScript to expand it
     the river must not stay collapsed — show all of it and drop the button that
     would otherwise do nothing. Must come after site.css to win the cascade. */
  .river.is-collapsed .card-extra{ display: flex; }
  .river.is-collapsed .river-more{ display: none; }
</style></noscript>
</head>
<body>

<div class="hero">
${header(activeFile, hasWeekly, isGameLive)}

${ticker(socialPosts)}
</div>

<main class="layout page-river${rail ? '' : ' layout-wide'}">
  ${liveFeedWidget(socialPosts)}

  <section class="river${collapsed ? ' is-collapsed' : ''}" aria-label="Commanders news headlines">
    <div class="river-heading-row">
      <div class="river-heading-group">
        <h2 class="river-heading">${escapeHtml(heading)}</h2>
        <span class="river-heading-sep" aria-hidden="true">|</span>
        <a class="river-heading-link" href="social-feed.html">Social Feed</a>
      </div>
      <div class="river-updated"><span class="dot" aria-hidden="true"></span><strong>Last updated:</strong> ${escapeHtml(formatDateTime(generatedAt))}</div>
    </div>
${rail ? gameWeekJump(gameWeek) : ''}
${cards || '<p class="river-empty">No items yet — run `npm run collect` first.</p>'}${moreButton}
  </section>

  ${rail}
</main>

${footer(sources, generatedAt)}

<a class="wire-taps-tab" href="wiretaps.html" aria-label="Ask a question on Wire Taps">
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4.2-8 4.8-8-4.8V6l8 4.8L20 6z"/></svg>
  <span>Got a question? Wire Taps</span>
</a>

<a class="to-top" href="#top" aria-label="Back to top">
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 8l6 6H6z"/></svg>
</a>

<div class="hail-mail-bar" id="hail-mail-bar" hidden>
  <span class="hail-mail-bar-text">Get <strong>Hail Mail</strong> in your inbox. The weekly newsletter for Commanders fans who feel too much.</span>
  <button class="hail-mail-bar-btn" id="hail-mail-bar-open">Sign me up</button>
  <button class="hail-mail-bar-close" id="hail-mail-bar-close" aria-label="Dismiss">&times;</button>
</div>

<div class="subscribe-modal" id="subscribe-modal" hidden aria-modal="true" role="dialog" aria-labelledby="subscribe-heading">
  <div class="subscribe-modal-card">
    <button class="subscribe-modal-close" id="subscribe-dismiss" aria-label="Close">&times;</button>
    <img class="subscribe-modal-logo" src="logo.png" alt="The Burgundy Wire" />
    <p class="subscribe-modal-eyebrow">One more thing</p>
    <h2 class="subscribe-modal-heading" id="subscribe-heading">Before every game: one email from me.</h2>
    <p class="subscribe-modal-body">My score, the crowd's score, who's in and who's out, and the one thing that made me yell at the TV that week. From a real Commanders fan (me), with decades of earned trauma coloring all of it. The thoughts are mine. The grammar? That's Claude's problem.</p>
    <p class="subscribe-modal-body">Occasional unhinged season predictions. Zero obligation to be professional about any of it.</p>
    <p class="subscribe-modal-fine">No spam. No ads. One fan, one AI, and way too many feelings about this team.</p>
    <form class="subscribe-modal-form" name="email-subscribe" method="POST" data-netlify="true" netlify-honeypot="bot-field">
      <input type="hidden" name="form-name" value="email-subscribe" />
      <input type="hidden" name="bot-field" />
      <input type="hidden" name="src" value="popup" />
      <input class="subscribe-modal-input" type="email" name="email" placeholder="your@email.com" required autocomplete="email" />
      <button class="subscribe-modal-submit" type="submit">Put me on the list</button>
    </form>
    <button class="subscribe-modal-skip" id="subscribe-skip">I'm already emotionally compromised enough</button>
  </div>
</div>

<script src="site.js" defer></script>
</body>
</html>`;
}

/**
 * An RSS 2.0 feed (build.js writes two: feed.xml, Ben's posts, and river.xml,
 * everything). Links are absolute, as the spec requires. Ben's own items used
 * to go out as "blog-original-x.html", which some readers can't open. A
 * publisher's item carries <source url="...">, the url being required by the
 * spec, so a reader can see whose story it is.
 */
export function renderRss(items, { siteName, siteUrl, generatedAt, feedPath = 'feed.xml', title = siteName, description = 'Every Washington Commanders headline, one feed.' }) {
  const entries = items
    .map((item) => {
      const link = item.internal ? canonicalUrl(siteUrl, item.url) : item.url;
      const source = item.internal ? '' : `\n    <source url="${escapeHtml(item.sourceHomepage || siteUrl)}">${escapeHtml(item.sourceName)}</source>`;
      return `
  <item>
    <title>${escapeHtml(item.title)}</title>
    <link>${escapeHtml(link)}</link>
    <guid isPermaLink="false">${escapeHtml(item.id)}</guid>
    <pubDate>${rfc822(item.publishedAt || item.collectedAt)}</pubDate>${source}
    ${item.excerpt ? `<description>${escapeHtml(item.excerpt)}</description>` : ''}
  </item>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeHtml(title)}</title>
  <link>${escapeHtml(siteUrl)}/</link>
  <atom:link href="${escapeHtml(`${siteUrl}/${feedPath}`)}" rel="self" type="application/rss+xml" />
  <description>${escapeHtml(description)}</description>
  <lastBuildDate>${rfc822(generatedAt)}</lastBuildDate>
  ${entries}
</channel>
</rss>`;
}

/**
 * `entries` is every real page build.js just wrote to dist/, static pages
 * and per-post pages alike — not the same list as PAGES, which is only the
 * three river filters. `lastmod` is optional per entry (a genuinely static
 * page like Contact has no meaningful "last modified") — Google treats a
 * missing lastmod as "unknown", never as an error.
 */
export function renderSitemap(entries, { siteUrl }) {
  // Each page at its canonical address (see canonicalUrl()), so Google isn't
  // handed two addresses for the same page.
  const urls = entries
    .map(
      (e) => `
  <url>
    <loc>${escapeHtml(canonicalUrl(siteUrl, e.path))}</loc>
    ${e.lastmod ? `<lastmod>${escapeHtml(e.lastmod.slice(0, 10))}</lastmod>` : ''}
  </url>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}
</urlset>`;
}

export { PAGES };
