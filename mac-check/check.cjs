// Drives the installed, notarized Cultiva.app on a GitHub macOS runner (signed-out flows) and saves screenshots.
const { _electron: electron } = require("playwright");
const { execSync } = require("child_process");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const theme = process.env.THEME || "light";
const shot = (n) => `shots/${theme}-${n}.png`;
const screen = (n) => { try { execSync(`screencapture -x shots/${theme}-${n}-fullscreen.png`, { timeout: 8000 }); } catch {} };
const out = [];
const log = (ok, name, detail = "") => { out.push(ok); console.log(`${ok ? "PASS" : "FAIL"} [${theme}] ${name}${detail ? " :: " + detail : ""}`); };

(async () => {
  const app = await electron.launch({ executablePath: "/Applications/Cultiva.app/Contents/MacOS/cultiva", timeout: 60000, colorScheme: null });
  const errors = [];
  try {
    const win = await app.firstWindow();
    win.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
    win.on("pageerror", (e) => errors.push("pageerror " + e.message));
    await sleep(4000);
    // A runner can't flip the system appearance without a permission prompt, so dark mode is forced the
    // same way macOS reports it to the app (nativeTheme), which is what the panel follows.
    if (theme === "dark") { await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "dark"; }); await sleep(800); }
    const pageDark = await win.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
    console.log("page prefers dark:", pageDark);
    const info = await app.evaluate(({ app, BrowserWindow, globalShortcut, screen, nativeTheme }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return {
        version: app.getVersion(), packaged: app.isPackaged, arch: process.arch,
        bounds: w.getBounds(), onTop: w.isAlwaysOnTop(), visible: w.isVisible(),
        workArea: screen.getPrimaryDisplay().workArea,
        dockVisible: app.dock ? app.dock.isVisible() : null,
        shortcuts: globalShortcut.isRegistered("CommandOrControl+Shift+Space") && globalShortcut.isRegistered("CommandOrControl+Shift+K"),
        dark: nativeTheme.shouldUseDarkColors,
      };
    });
    console.log(JSON.stringify(info));
    log(info.packaged && info.version === (process.env.EXPECT_VERSION || info.version), "App launches", `v${info.version} ${info.arch}`);
    log(info.dark === (theme === "dark"), "Uses the Mac appearance (light/dark)", String(info.dark));
    log(info.visible && info.onTop, "Companion line visible, always on top", JSON.stringify(info.bounds));
    log(info.dockVisible === false, "Menu bar app (no Dock icon)");
    log(info.shortcuts, "Keyboard shortcuts registered");
    const b = info.bounds, wa = info.workArea;
    log(b.y + b.height <= wa.y + wa.height && b.x >= wa.x && b.x + b.width <= wa.x + wa.width, "Sits inside the screen");
    await win.screenshot({ path: shot("1-line") }); screen("1-line");

    await win.hover(".cv-root"); await sleep(800);
    const pill = await win.locator(".pill").innerText().catch(() => "");
    log(/Sign in/i.test(pill), "Hover shows the pill", pill.replace(/\n/g, " "));
    await win.screenshot({ path: shot("2-pill") }); screen("2-pill");

    await win.click(".pill-main");
    await win.waitForSelector("input[type=email]", { timeout: 10000 });
    await sleep(800);
    const nb = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    log(nb.height > 300 && nb.y >= wa.y, "Sign-in panel opens fully on screen", JSON.stringify(nb));
    await win.waitForSelector("text=Microsoft", { timeout: 10000 }).catch(() => undefined);
    const btns = await win.locator("button").allInnerTexts();
    log(btns.some((t) => /Google/.test(t)) && btns.some((t) => /Microsoft/.test(t)), "Google and Microsoft buttons shown");
    await win.screenshot({ path: shot("3-signin") }); screen("3-signin");

    if (theme === "light") {
      // Real request to the live server: asks for a sign-in code (no code is typed).
      await win.fill("input[type=email]", "appreview@getcultiva.com");
      await win.click("button[type=submit]");
      const ok = await win.waitForSelector("input.otp", { timeout: 20000 }).then(() => true).catch(() => false);
      const err = await win.locator(".toast").innerText().catch(() => "");
      log(ok, "Send code reaches the live server and shows the code step", err);
      await sleep(600);
      await win.screenshot({ path: shot("4-code-step") }); screen("4-code-step");
      // A wrong code must be refused cleanly.
      if (ok) {
        await win.fill("input.otp", "000000");
        await win.click("button[type=submit]");
        const t = await win.waitForSelector(".toast--error", { timeout: 10000 }).catch(() => null);
        await sleep(500);
        const e2 = t ? await t.innerText() : "";
        const icon = t ? await win.locator(".toast--error img.toast__icon").evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false) : false;
        log(/code|wrong|expired|invalid/i.test(e2), "Wrong code shows the new error toast", e2);
        log(icon, "Toast shows its clay alert icon");
        await win.screenshot({ path: shot("5-wrong-code-toast") });
        await sleep(4500);
        log((await win.locator(".toast--error").count()) === 0, "Toast closes itself after a few seconds");
      }
    }

    await win.keyboard.press("Escape"); await sleep(900);
    const lb = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    log(lb.height < 100, "Escape collapses back to the line", JSON.stringify(lb));
    log(errors.filter((e) => !/40[13]|Failed to load resource/.test(e)).length === 0, "No errors in the app", errors.join(" || "));
  } catch (e) {
    log(false, "crash", e.stack);
  } finally {
    await app.close().catch(() => undefined);
  }
  console.log(`SUMMARY [${theme}] ${out.filter(Boolean).length}/${out.length} passed`);
  if (out.some((x) => !x)) process.exitCode = 1;
})();
