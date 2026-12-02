// Tests for Bass Drop. Run: node game/test_game.js   (takes about 3 minutes: robots play in real time)
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium, devices } = require("playwright");

const PAGE = path.join(__dirname, "bass-drop.html");
let failed = 0;
const check = (ok, msg) => { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) failed++; };

// Serve the page the way the Artifact host does: wrapped in a doctype + viewport skeleton.
const server = http.createServer((req, res) => {
  if (!req.url.startsWith("/game")) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' + fs.readFileSync(PAGE, "utf8"));
});

// A robot player inside the page: taps `offsetMs` after each note (0 = perfect), until song time `until`.
const ROBOT = `window.__robot = (offsetMs, until) => {
  const G = window.__bassdrop, run = G.run, cv = document.getElementById("c"); let k = run.cursor;
  const iv = setInterval(() => {
    if (G.state !== "play" || G.run !== run) return clearInterval(iv);
    const now = G.songNow();
    while (k < run.notes.length && run.notes[k].t + offsetMs / 1000 <= now + 0.002) {
      if (run.notes[k].t > until) return clearInterval(iv);
      cv.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: innerWidth / 2, clientY: innerHeight / 2 }));
      k++;
    }
  }, 2);
};`;

async function openGame(browser, port, phase) {
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  // Fonts come from Google; not needed for testing.
  await page.route("**/fonts.googleapis.com/**", r => r.fulfill({ body: "", contentType: "text/css" }));
  await page.goto(`http://127.0.0.1:${port}/game?phase=${phase}`);
  await page.addScriptTag({ content: ROBOT });
  return { page, errors };
}
// Tap the title screen's START button (found from the game's own button layout).
async function tapStart(page) {
  const b = await page.evaluate(() => window.__bassdrop.buttons[0]);
  await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
  await page.waitForFunction(() => window.__bassdrop.state === "play", null, { timeout: 5000 });
}
const stats = page => page.evaluate(() => { const r = window.__bassdrop.run;
  return { perfect: r.perfect, good: r.good, miss: r.miss, stray: r.stray, maxCombo: r.maxCombo, energy: r.energy, cleared: r.cleared,
    gateOn: r.gateOn, avgMs: r.offsets.length ? 1000 * r.offsets.reduce((a, b) => a + b, 0) / r.offsets.length : 0,
    state: window.__bassdrop.state, reached: r.reachedPhase }; });

server.listen(0, "127.0.0.1", async () => {
  const port = server.address().port;
  const browser = await chromium.launch();   // real phone audio rules: sound only after a tap
  try {
    // ---- 1. The generated song plan (instant, no audio) ----
    {
      const { page, errors } = await openGame(browser, port, 1);
      const r = await page.evaluate(() => {
        const { TL } = window.__bassdrop, ns = TL.notes;
        let minGap = Infinity; for (let i = 1; i < ns.length; i++) minGap = Math.min(minGap, ns[i].t - ns[i - 1].t);
        const phases = [...new Set(TL.sections.map(s => s.phase))];
        const bpms = TL.sections.map(s => s.bpm);
        const perPhase = phases.map(p => ["valley", "groove", "build", "drop"].every(t => TL.sections.some(s => s.phase === p && s.type === t)));
        const rate = (p, type) => { const s = TL.sections.find(x => x.phase === p && x.type === type);
          return ns.filter(n => n.sec === s).length / (s.end - s.start); };
        return { minutes: TL.total / 60, phases: phases.length, minGap, monotonic: bpms.every((b, i) => i === 0 || b >= bpms[i - 1]),
          perPhase: perPhase.every(Boolean), notes: ns.length,
          firstDrop: rate(0, "drop"), lastDrop: rate(15, "drop"), valleyEasier: phases.every(p => rate(p, "valley") < rate(p, "drop")),
          firstNote: ns[0].t, firstApproach: ns[0].approach };
      });
      check(r.minutes >= 19.5 && r.minutes <= 21, `song is ${r.minutes.toFixed(1)} minutes long`);
      check(r.phases === 16 && r.perPhase, "16 phases, each with valley, groove, build and drop");
      check(r.monotonic, "tempo never goes down");
      check(r.minGap >= 0.19, `notes are never closer than ${Math.round(r.minGap * 1000)} ms (timing windows don't overlap)`);
      check(r.lastDrop > r.firstDrop * 1.5, `last drop is denser: ${r.lastDrop.toFixed(2)} vs ${r.firstDrop.toFixed(2)} notes/s`);
      check(r.valleyEasier, "every valley is calmer than its drop");
      check(r.firstNote >= r.firstApproach, "first ring has time to fly in");
      check(errors.length === 0, "no page errors on load " + errors.join("; "));
      await page.screenshot({ path: path.join(__dirname, "shot_title.png") });
      await page.context().close();
    }

    // ---- 2. Perfect robot through phase 1 into the first drop ----
    {
      const { page, errors } = await openGame(browser, port, 1);
      await tapStart(page);
      check(await page.evaluate(() => window.__bassdrop.state === "play"), "tap on title starts the game");
      const dropAt = await page.evaluate(() => window.__bassdrop.TL.sections.find(s => s.type === "drop").start);
      await page.evaluate(t => window.__robot(0, t), dropAt + 12);
      await page.waitForFunction(t => window.__bassdrop.songNow() > t, dropAt + 12, { timeout: 90000, polling: 250 });
      await page.screenshot({ path: path.join(__dirname, "shot_drop.png") });
      const s = await stats(page);
      check(s.miss === 0 && s.stray === 0, `perfect robot: no misses (P ${s.perfect}, G ${s.good}, M ${s.miss}, stray ${s.stray})`);
      check(s.perfect >= 0.95 * (s.perfect + s.good), `perfect robot scores ≥95% PERFECT (avg ${s.avgMs.toFixed(1)} ms)`);
      check(s.gateOn, "hype layer switches on in the drop with a long combo");
      check(errors.length === 0, "no page errors while playing " + errors.join("; "));
      await page.context().close();
    }

    // ---- 3. Robot that taps 70 ms late gets GOOD, and the game reports the offset ----
    {
      const { page } = await openGame(browser, port, 7);
      await tapStart(page);
      const t0 = await page.evaluate(() => window.__bassdrop.songNow());
      await page.evaluate(t => window.__robot(70, t + 25), t0);
      await page.waitForFunction(t => window.__bassdrop.songNow() > t + 25.08, t0, { timeout: 60000, polling: 250 });
      const s = await stats(page);
      // The robot itself jitters by a few ms, so one tap may drift past the +100 ms edge: allow at most one.
      check(s.good >= 0.9 * (s.perfect + s.good + s.miss) && s.miss <= 1, `70 ms-late robot gets GOOD (P ${s.perfect}, G ${s.good}, M ${s.miss})`);
      check(Math.abs(s.avgMs - 70) < 20, `measured average offset ${s.avgMs.toFixed(0)} ms (expected ~70)`);
      await page.context().close();
    }

    // ---- 4. Not tapping drains energy; the retry button restarts at the reached phase ----
    {
      const { page } = await openGame(browser, port, 12);
      await tapStart(page);
      await page.waitForFunction(() => window.__bassdrop.state === "end", null, { timeout: 60000, polling: 250 });
      const s = await stats(page);
      check(!s.cleared && s.energy === 0, "idle player runs out of energy");
      await page.waitForTimeout(1400);
      await page.screenshot({ path: path.join(__dirname, "shot_fail.png") });
      const b = await page.evaluate(() => window.__bassdrop.buttons[0]);
      await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2);
      await page.waitForTimeout(300);
      const r = await page.evaluate(() => ({ state: window.__bassdrop.state, phase: window.__bassdrop.run.fromPhase }));
      check(r.state === "play" && r.phase === s.reached, `RETRY restarts at phase ${s.reached + 1}`);
      await page.context().close();
    }

    // ---- 5. Audio setup: AirPods preset shifts timing; measured late taps can be applied as a fix ----
    {
      const { page } = await openGame(browser, port, 7);
      const tapBtn = async i => { const b = await page.evaluate(i => window.__bassdrop.buttons[i], i);
        await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2); await page.waitForTimeout(150); };
      await tapBtn(1);                                            // "Audio: ..." opens setup
      check(await page.evaluate(() => window.__bassdrop.state === "settings"), "audio button opens the setup screen");
      await page.screenshot({ path: path.join(__dirname, "shot_settings.png") });
      await tapBtn(2);                                            // AirPods / Bluetooth
      await tapBtn(4);                                            // +10 ms
      check(await page.evaluate(() => window.__bassdrop.offsetMs()) === 190, "AirPods preset (+180) plus fine-tune (+10) = +190 ms");
      const fit = await page.evaluate(() => window.__bassdrop.buttons.every(b => b.y + b.h <= innerHeight));
      check(fit, "all setup buttons fit on a phone screen");
      await tapBtn(6);                                            // DONE
      await page.reload(); await page.addScriptTag({ content: ROBOT });
      check(await page.evaluate(() => window.__bassdrop.offsetMs()) === 190, "setting is remembered after reopening");
      await tapStart(page);
      const lat = await page.evaluate(() => window.__bassdrop.run.latency);
      check(lat >= 0.19, `game clock is shifted by the setting (${Math.round(lat * 1000)} ms total)`);
      // Robot taps 60 ms late (as if the preset were 60 ms short). The results screen should offer +60.
      const t0 = await page.evaluate(() => window.__bassdrop.songNow());
      await page.evaluate(t => window.__robot(60, t + 25), t0);
      await page.waitForFunction(t => window.__bassdrop.songNow() > t + 25.08, t0, { timeout: 60000, polling: 250 });
      await page.evaluate(() => window.__bassdrop.finish(false));
      await page.waitForTimeout(1400);
      const btns = await page.evaluate(() => window.__bassdrop.buttons.length);
      await page.screenshot({ path: path.join(__dirname, "shot_adjust.png") });
      const b = await page.evaluate(n => window.__bassdrop.buttons[n - 1], btns);
      await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2); await page.waitForTimeout(150);
      const after = await page.evaluate(() => window.__bassdrop.offsetMs());
      check(Math.abs(after - 250) <= 15, `measured fix applied: +190 ms -> ${after} ms (expected ~250)`);
      await page.context().close();
    }

    // ---- 6. Calibration: steady taps 300 ms late (slow Bluetooth) measure +300; scattered taps are rejected ----
    for (const [name, pattern] of [["steady", "steady"], ["scattered", "scattered"]]) {
      const { page, errors } = await openGame(browser, port, 1);
      const tapBtn = async i => { const b = await page.evaluate(i => window.__bassdrop.buttons[i], i);
        await page.touchscreen.tap(b.x + b.w / 2, b.y + b.h / 2); await page.waitForTimeout(200); };
      await tapBtn(1); await tapBtn(5);                           // Audio -> Calibrate
      check(await page.evaluate(() => window.__bassdrop.state === "calibrate"), `${name}: calibration starts`);
      if (name === "steady") await page.screenshot({ path: path.join(__dirname, "shot_calibrate.png") });
      await page.evaluate(pattern => {
        const G = window.__bassdrop, cal = G.cal, cv = document.getElementById("c"); let k = 0;
        const offs = k => pattern === "steady" ? 0.3 : (k % 2 ? 0.39 : 0.21);   // scattered: ±90 ms around +300
        const iv = setInterval(() => {
          if (!G.cal || G.cal.phase === "result") return clearInterval(iv);
          const t = G.ctx.currentTime - cal.latency - cal.t0;
          if (k < cal.n && t >= k * cal.beat + offs(k)) { cv.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); k++; }
        }, 2);
      }, pattern);
      await page.waitForFunction(() => window.__bassdrop.cal && window.__bassdrop.cal.phase === "result", null, { timeout: 30000, polling: 200 });
      const c = await page.evaluate(() => ({ ms: window.__bassdrop.cal.ms, spread: window.__bassdrop.cal.spread, valid: window.__bassdrop.cal.valid, taps: window.__bassdrop.cal.taps }));
      if (name === "steady") {
        check(c.valid && Math.abs(c.ms - 300) <= 15, `steady taps measure +${c.ms} ms (expected ~300), spread ±${c.spread} ms, ${c.taps} taps counted`);
        await page.screenshot({ path: path.join(__dirname, "shot_cal_result.png") });
        await tapBtn(0);                                          // SAVE
        const after = await page.evaluate(() => ({ off: window.__bassdrop.offsetMs(), state: window.__bassdrop.state }));
        check(Math.abs(after.off - c.ms) <= 1 && after.state === "settings", `SAVE sets the timing shift to ${after.off} ms`);
      } else {
        check(!c.valid && Math.abs(c.spread - 90) <= 15, `scattered taps: spread ±${c.spread} ms measured correctly (expected ~90) and rejected`);
      }
      check(errors.length === 0, `${name}: no page errors ` + errors.join("; "));
      await page.context().close();
    }

    // ---- 7. Perfect robot through the final phase to the end screen ----
    {
      const { page, errors } = await openGame(browser, port, 16);
      await tapStart(page);
      await page.evaluate(() => window.__robot(0, 1e9));
      await page.waitForFunction(() => window.__bassdrop.state === "end", null, { timeout: 150000, polling: 500 });
      await page.waitForTimeout(1400);
      await page.screenshot({ path: path.join(__dirname, "shot_end.png") });
      const s = await stats(page);
      check(s.cleared && s.miss === 0, `final phase cleared with no misses (P ${s.perfect}, G ${s.good})`);
      check(errors.length === 0, "no page errors in the final phase " + errors.join("; "));
      await page.context().close();
    }
  } catch (e) { check(false, "test crashed: " + e.message); }
  await browser.close(); server.close();
  console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
  process.exitCode = failed ? 1 : 0;
});
