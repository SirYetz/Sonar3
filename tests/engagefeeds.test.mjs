// v70: which sensor holds a contact (sim/engageSense.js esFeed -> engFrame contact.feeds; sim/engageInspect.js contact card; ui/engageui.js
// euFreshFeeds / euFeedName for the map's detection lines and labels).
import { euRecorder, euFreshFeeds, euFeedName, EU_FEED_FRESH_S } from '../src/ui/engageui.js';
import { eiContactCard } from '../src/sim/engageInspect.js';
import { engBuiltinScenarios } from '../src/sim/engageScenarios.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const R = euRecorder('convoy', 17, 'fast'); while (!R.done) R.step(50);
const frames = R.frames, S = engBuiltinScenarios().convoy;
let fed = 0, bad = 0, ex = null;
for (const f of frames) for (const c of f.blue) {
  if (c.state !== 'held' || !Array.isArray(c.feeds)) continue;
  if (c.feeds.length) fed++;
  for (const fd of c.feeds) { if (!(fd.t <= f.t) || !fd.name || !fd.mode || !fd.plat) bad++; if (!f.platforms.some(p => p.id === fd.plat) && !(f.buoys || []).some(b => b.id === fd.plat) && !(R.world.byId[fd.plat])) bad++; }
  if (!ex && euFreshFeeds(c, f.t).length >= 1 && c.cls !== 'lost') ex = { f, c };
}
ok('held blue contacts carry the sensors that reported them (platform or buoy id, sensor type, mode, time)', fed > 50 && bad === 0, `${fed} held contact-frames with feeds, ${bad} bad`);
ok('feeds are newest first, at most 8', frames.every(f => f.blue.every(c => !c.feeds || (c.feeds.length <= 8 && c.feeds.every((x, i) => !i || c.feeds[i - 1].t >= x.t)))));
const card = eiContactCard(S, ex.f, 'blue', ex.c.id), row = card.rows.find(r => r[0] === 'Detected by');
ok('contact card: "Detected by" names platform, sensor type, mode and age', row && row[1].includes(ex.c.feeds[0].name) && /\((passive|active|intercept), /.test(row[1]), row && row[1].slice(0, 120));
ok('contact card: the detecting unit leads the own-units list, marked', card.from.length && card.from[0].detecting === true && ex.c.feeds.some(fd => fd.plat === card.from[0].id) || !ex.c.feeds.some(fd => card.from.some(h => h.id === fd.plat)));
ok('fresh feeds: only those within 5 min; name strips nothing useful', EU_FEED_FRESH_S === 300 && euFreshFeeds({ feeds: [{ t: 100 }, { t: 900 }] }, 1000).length === 1 && euFeedName({ name: 'Escort 1', label: 'towed array' }) === 'Escort 1 towed array');
ok('classification labels renamed: POSSUB LOW / POSSUB HIGH / PROBSUB in the event log', R.events.some(e => /classified POSSUB HIGH/.test(e.text)) && R.events.some(e => /gains POSSUB LOW/.test(e.text)) && !R.events.some(e => /CERTSUB|POSSSUB/.test(e.text)));
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
