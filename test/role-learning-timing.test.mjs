// test/role-learning-timing.test.mjs - the days and times a content role's own
// results say to try (Brandon 31 Oct 2026: "Each role should have it's own
// schedule and the the agents should tell you which ones are performing better
// and suggest new days/times for posts if they want to test different
// performance").
//
// lib/contentPlan/learningReview.js timingSuggestion turns the weekly learning
// review's own findings (findGroups: at least MIN_PER_GROUP posts in each group
// compared, the better one CLEAR_RATIO times the other and CLEAR_MIN_GAP more
// on average) into run_day / run_time (Social Media: run_day the day before,
// post_time) proposals with the numbers in the reason;
// lib/roles/contentRoles.js proposeContentLearning answers them in
// detail.learn beside the one change it learns. platform-api turns them into
// ONE suggestion on the Learnings tab and never re-suggests a value already
// waiting (platform-api test/role-learning-suggests-timing.test.js).
//
// PURE: no database.
//
// MUTATIONS (run 2026-10-31; each RED, restored byte for byte, GREEN):
//   T1 learningReview.js timingSuggestion compare:
//      `if (mine) return isClear(f.best.mean, mine.mean) ? mine : null;` -> `if (mine) return mine;`
//      -> "MUTATION guard (T1): the role's own day is nearly as good ..." RED
//   T2 learningReview.js timingSuggestion: `which.dayBefore ? shiftDay(day.best.key, -1) : day.best.key`
//      -> `day.best.key`
//      -> "MUTATION guard (T2): Social Media: the day before the better weekday ..." RED
import test from 'node:test';
import assert from 'node:assert/strict';
import { timingSuggestion, MIN_PER_GROUP, CLEAR_RATIO, CLEAR_MIN_GAP, hourWords } from '../lib/contentPlan/learningReview.js';
import { proposeContentLearning } from '../lib/roles/contentRoles.js';

const TZ = 'America/Chicago';
const NOW = new Date('2026-10-31T12:00:00Z');

/** n posts a week for `weeks` weeks on a weekday (Sep 2026: Thu 3, Mon 7, Wed 2), at a Chicago hour (CDT = UTC-5). */
function posts({ day, hour = 9, weeks = 6, value }) {
  const first = { thu: 3, mon: 7, wed: 2, tue: 1 }[day];
  return Array.from({ length: weeks }, (_, k) => ({
    at: new Date(Date.UTC(2026, 8, first + k * 7, hour + 5, 0)).toISOString(),
    value: typeof value === 'function' ? value(k) : value,
  }));
}

test('the thresholds are the weekly review\'s own: 4 posts in each group, 1.5 times and 1 more on average', () => {
  assert.deepEqual([MIN_PER_GROUP, CLEAR_RATIO, CLEAR_MIN_GAP], [4, 1.5, 1]);
  assert.deepEqual([hourWords(9), hourWords(13), hourWords(0), hourWords(12)], ['9 AM', '1 PM', '12 AM', '12 PM']);
});

test('good numbers: Blog Posts gets a day and a time to try, the numbers in plain words and the evidence beside them', () => {
  const all = [
    ...posts({ day: 'thu', hour: 9, weeks: 8, value: (k) => (k % 2 ? 7 : 6) }),
    ...posts({ day: 'mon', hour: 18, weeks: 8, value: 3 }),
  ];
  const out = proposeContentLearning({ roleKey: 'arion.blog', vars: { run_day: 'mon', run_time: '18:00' }, results: { posts: all, timeZone: TZ, now: NOW } });
  assert.deepEqual(out, [
    {
      var: 'run_day', value: 'thu',
      reason: 'Thursday posts got 2.2x the search clicks of Monday posts over the last 9 weeks (8 posts each).',
      evidence: ['Thursday: 8 posts, 6.5 search clicks each on average', 'Monday: 8 posts, 3 search clicks each on average'],
    },
    {
      var: 'run_time', value: '09:00',
      reason: 'Morning posts got 2.2x the search clicks of evening posts over the last 9 weeks (8 posts each); most of the morning posts went out around 9 AM.',
      evidence: ['Morning: 8 posts, 6.5 search clicks each on average', 'Evening: 8 posts, 3 search clicks each on average'],
    },
  ]);
});

test('a learned change and a suggestion travel together: posts a week is still learned, and the day is suggested beside it', () => {
  const all = [...posts({ day: 'thu', value: 9 }), ...posts({ day: 'mon', value: 2 })];
  const out = proposeContentLearning({
    roleKey: 'arion.blog', decided: ['rejected', 'rejected', 'rejected', 'rejected', 'approved', 'approved'],
    vars: { posts_per_week: 2, run_day: 'mon', run_time: '09:00' }, results: { posts: all, timeZone: TZ, now: NOW },
  });
  assert.deepEqual(out.map((p) => [p.var, p.value]), [['posts_per_week', 1], ['run_day', 'thu']]);
  assert.match(out[1].reason, /^Thursday posts got 4\.5x the search clicks of Monday posts over the last 9 weeks \(6 posts each\)\.$/);
});

test('MUTATION guard (T2): Social Media: the day before the better weekday (a post goes out the day after it is written), and the time a post goes out', () => {
  const all = [...posts({ day: 'thu', hour: 10, value: 12 }), ...posts({ day: 'tue', hour: 19, value: 4 })];
  const out = timingSuggestion({ roleKey: 'arion.social', posts: all, timeZone: TZ, vars: { run_day: 'mon', post_time: '19:00' }, now: NOW });
  assert.deepEqual(out.map((p) => [p.var, p.value]), [['run_day', 'wed'], ['post_time', '10:00']]);
  assert.equal(out[0].reason, 'Thursday posts got 3x the engagements of Tuesday posts over the last 9 weeks (6 posts each). Social posts go out the day after they are written, so writing on Wednesday puts them on Thursday.');
  assert.equal(out[1].reason, 'Morning posts got 3x the engagements of evening posts over the last 9 weeks (6 posts each); most of the morning posts went out around 10 AM.');
});

test('thin numbers: three posts on a day is too few, whatever the difference', () => {
  const all = [...posts({ day: 'thu', weeks: 3, value: 20 }), ...posts({ day: 'mon', weeks: 3, value: 1 })];
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: {}, now: NOW }), []);
  assert.deepEqual(proposeContentLearning({ roleKey: 'arion.blog', vars: {}, results: { posts: all, timeZone: TZ, now: NOW } }), []);
});

test('even numbers: no clear difference (not 1.5 times, or not 1 more on average) is no suggestion', () => {
  const close = [...posts({ day: 'thu', hour: 9, value: 5 }), ...posts({ day: 'mon', hour: 18, value: 4 })];
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.blog', posts: close, timeZone: TZ, vars: { run_day: 'mon', run_time: '18:00' }, now: NOW }), []);
  const tiny = [...posts({ day: 'thu', hour: 9, value: 0.9 }), ...posts({ day: 'mon', hour: 18, value: 0.3 })];
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.blog', posts: tiny, timeZone: TZ, vars: { run_day: 'mon', run_time: '18:00' }, now: NOW }), []);
});

test('MUTATION guard (T1): the role\'s own day is nearly as good as the best one: no day is suggested, even though another day did badly', () => {
  const all = [
    ...posts({ day: 'thu', value: 8 }),
    ...posts({ day: 'wed', value: 7 }),
    ...posts({ day: 'mon', value: 2 }),
  ];
  const out = timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: { run_day: 'wed', run_time: '09:00' }, now: NOW });
  assert.deepEqual(out, []);
});

test('the role already writes on the better day and in the better time of day: nothing to suggest', () => {
  const all = [...posts({ day: 'thu', hour: 9, value: 8 }), ...posts({ day: 'mon', hour: 18, value: 2 })];
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: { run_day: 'thu', run_time: '08:00' }, now: NOW }), []);
  // Social Media writing on Wednesday already posts on Thursday.
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.social', posts: all, timeZone: TZ, vars: { run_day: 'wed', post_time: '10:00' }, now: NOW }), []);
});

test('a day unknown to ARION: the better day against the weakest one (platform-api reads the role\'s own day and refuses the same value)', () => {
  const all = [...posts({ day: 'thu', value: 8 }), ...posts({ day: 'mon', value: 2 })];
  const out = timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: {}, now: NOW });
  assert.deepEqual(out.map((p) => [p.var, p.value]), [['run_day', 'thu']]);
});

test('a monthly schedule or "Only when I ask" gets no day; Blog Posts on "Only when I ask" gets no time either; Social Media still gets its post time', () => {
  const all = [...posts({ day: 'thu', hour: 9, value: 8 }), ...posts({ day: 'mon', hour: 18, value: 2 })];
  for (const repeat of ['monthly_weekday', 'monthly_day']) {
    const out = timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: { schedule_repeat: repeat, run_day: 'mon', run_time: '18:00' }, now: NOW });
    assert.deepEqual(out.map((p) => p.var), ['run_time'], repeat);
  }
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: { schedule_repeat: 'ask', run_day: 'mon', run_time: '18:00' }, now: NOW }), []);
  const social = timingSuggestion({ roleKey: 'arion.social', posts: all, timeZone: TZ, vars: { schedule_repeat: 'ask', post_time: '18:00' }, now: NOW });
  assert.deepEqual(social.map((p) => [p.var, p.value]), [['post_time', '09:00']]);
});

test('the same results suggest the same values every run, so a suggestion already waiting is the one platform-api refuses to repeat', () => {
  const all = [...posts({ day: 'thu', value: 8 }), ...posts({ day: 'mon', value: 2 })];
  const a = timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: { run_day: 'mon' }, now: NOW });
  const b = timingSuggestion({ roleKey: 'arion.blog', posts: all, timeZone: TZ, vars: { run_day: 'mon' }, now: new Date('2026-11-07T12:00:00Z') });
  assert.deepEqual(b.map((p) => [p.var, p.value]), a.map((p) => [p.var, p.value]));
});

test('no results, a role that is not a content role, or posts with no numbers: nothing', () => {
  assert.deepEqual(proposeContentLearning({ roleKey: 'arion.blog', vars: {}, results: null }), []);
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.seo', posts: posts({ day: 'thu', value: 8 }), timeZone: TZ }), []);
  assert.deepEqual(timingSuggestion({ roleKey: 'arion.blog', posts: [{ at: 'not a date', value: 3 }, { at: null, value: 1 }], timeZone: TZ }), []);
});
