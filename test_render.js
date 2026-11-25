// Opens index.html in headless Chromium and checks the map really drew every pin.
// Run: node test_render.js   (exit code 0 = pass)
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const file = path.join(__dirname, decodeURIComponent(req.url.split("?")[0]));
  if (!file.startsWith(__dirname) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

function check(ok, msg) { console.log((ok ? "PASS " : "FAIL ") + msg); if (!ok) process.exitCode = 1; }

server.listen(0, "127.0.0.1", async () => {
  const expected = JSON.parse(fs.readFileSync(path.join(__dirname, "restaurants.json"))).places.length;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
    await page.waitForSelector("#count:has-text('places')", { timeout: 15000 });
    await page.waitForTimeout(3000); // let map tiles download

    // Each pin is one SVG <path>; +2 for the Tokyo Station dot and the radius ring.
    const paths = await page.locator(".leaflet-overlay-pane path").count();
    check(paths === expected + 2, `drew ${paths - 2} pins, expected ${expected}`);
    const tiles = await page.locator(".leaflet-tile-loaded").count();
    check(tiles > 0, `${tiles} map tiles loaded`);
    // Every pin must be inside the visible map area on first load.
    const offscreen = await page.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      return [...document.querySelectorAll(".leaflet-overlay-pane path")].filter(el => {
        const r = el.getBoundingClientRect();
        return r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh;
      }).length;
    });
    check(offscreen === 0, `${offscreen} pins off-screen on load`);
    check(errors.length === 0, `no JavaScript errors ${errors.join("; ")}`);
    await page.screenshot({ path: path.join(__dirname, "screenshot.png") });

    // Click the first restaurant pin; its popup should open with a name and a source link.
    await page.locator(".leaflet-overlay-pane path").nth(2).click({ force: true });
    const popup = page.locator(".leaflet-popup-content");
    await popup.waitFor({ timeout: 5000 });
    await page.waitForTimeout(500); // let the popup fade-in finish before the screenshot
    const text = await popup.innerText();
    check(text.includes("Source 1"), `popup opened: "${text.split("\n")[0]}"`);
    await page.screenshot({ path: path.join(__dirname, "screenshot_popup.png") });
  } finally {
    await browser.close();
    server.close();
  }
});
