import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = resolve("中文 目录");
mkdirSync(dir, { recursive: true });
const path = resolve(dir, "写作.md");
const original = readFileSync("tests/note.md", "utf8");
writeFileSync(path, original);
for (let step = 0; step < 2; step++) {
  const app = spawn(process.argv[2], [path], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9461",
    },
  });
  let browser;
  try {
    for (let i = 0; i < 80; i++) {
      await sleep(500);
      if (app.exitCode != null) throw Error("unexpected exit " + app.exitCode);
      if (await fetch("http://127.0.0.1:9461/json/version").catch(() => null))
        break;
    }
    browser = await chromium.connectOverCDP("http://127.0.0.1:9461");
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? (await context.waitForEvent("page"));
    await page.waitForSelector("[data-node=C]");
    await page.waitForSelector("[data-node=Y]");
    const geometry = await page.evaluate(() =>
      [...document.querySelectorAll(".diagram svg")].map((s) => [
        s.viewBox.baseVal.width,
        s.viewBox.baseVal.height,
        getComputedStyle(s.querySelector("text")).fontFamily,
      ]),
    );
    console.log("WebView2", browser.version(), geometry);
    await page.screenshot({ path: "windows.png" });
    if (!step) {
      await page.locator(".cm-content").focus();
      await page.keyboard.press("Control+End");
      await page.keyboard.insertText("中文");
      await page.keyboard.press("Control+s");
      await page.waitForFunction(
        () =>
          document.querySelector("#status").textContent === "已保存" &&
          !document.title.startsWith("●"),
      );
    } else
      assert.ok(
        (await page.locator(".cm-content").innerText()).includes("中文"),
      );
    assert.equal(readFileSync(path, "utf8"), original + "中文");
  } finally {
    await browser?.close();
    app.kill();
    await sleep(1600);
  }
}
