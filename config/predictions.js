/**
 * Ben's own number for each game, shown under the reader poll ("Call your
 * shot" in the sidebar) once he's put it in writing in a pregame post, and
 * scored on the season leaderboard alongside the readers.
 *
 * Keyed the same way the poll keys its picks: the kickoff date in Eastern time
 * and the opponent's abbreviation from the schedule, so "2026-10-11-NYG" is the
 * Giants at home on October 11. Until a game has an entry here, the widget
 * says his number is coming in the pregame post.
 *
 *   '2026-10-11-NYG': { commanders: 24, opponent: 17 },
 */
export const BEN_PICKS = {
  // "Full Volume" (data/originals/full-volume.json), Oct 8: we keep it close, then pull away.
  '2026-10-11-NYG': { commanders: 24, opponent: 20 },
  // "Turning the Page" (data/originals/turning-the-page.json), Oct 16: we win, and only God knows why.
  '2026-10-19-SF': { commanders: 17, opponent: 16 },
  // "The Worst Sunday Night Game Ever Made" (data/originals/the-worst-sunday-night-game-ever-made.json), Oct 30: bold, so bold, but we're due.
  '2026-11-01-PHI': { commanders: 27, opponent: 13 },
  // (Rams, Nov 8: "20-17, winner to be determined." No winner, so no entry.)
  // Giants pregame post, Nov 12: just enough to keep us interested in the season, "because I'm a full fledged masochist."
  '2026-11-12-NYG': { commanders: 28, opponent: 20 },
  // "35-30 Us, Because I Said So" (data/originals/because-i-said-so.json), Nov 22: "somehow, someway i think we pull this out because why? i said so."
  '2026-11-23-CIN': { commanders: 35, opponent: 30 },
  // "30-17 Us. Decisive, For Once." (data/originals/decisive-for-once.json), Nov 28: "we finally win a decisive victory."
  '2026-11-29-AZ': { commanders: 30, opponent: 17 },
  // "30-17 Us. Again. It's Time." (data/originals/its-time.json), Dec 5: "its TIME, were FINALLY freaking due."
  '2026-12-06-TEN': { commanders: 30, opponent: 17 },
  // "17-14 Us, Stupid Close" (data/originals/stupid-close.json), Dec 12: "i think we win a stupid close one because i cant pick us to lose ever."
  '2026-12-13-HOU': { commanders: 17, opponent: 14 },
  // "30-17 Us. Again. It's a Holiday Tradition Now." (data/originals/a-holiday-tradition.json), Dec 19: "is this the week we finally win decisively?!"
  '2026-12-20-ATL': { commanders: 30, opponent: 17 },
  // "By Request" (data/originals/by-request.json), Dec 26: "we'll win 17-14 in a stupid boring game just enough to make us care even longer."
  '2026-12-26-MIN': { commanders: 17, opponent: 14 },
  // "21-20 Us. What Day Is It?" (data/originals/what-day-is-it.json), Dec 30: "lets do 21-20 because thats just what we do."
  '2027-01-02-JAX': { commanders: 21, opponent: 20 },
};

/**
 * Leaderboard names to take off the board, as typed (case and spacing don't
 * matter). Their picks still count toward the crowd's number. The automatic
 * filter in src/lib/predictions.js catches the obvious stuff; this is for
 * anything it misses.
 */
export const HIDDEN_PLAYERS = [];
