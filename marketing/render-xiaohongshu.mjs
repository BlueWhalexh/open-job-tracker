import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const html = path.join(root, "marketing", "xiaohongshu.html");
const output = path.join(root, "docs", "assets", "xiaohongshu");
const chrome = process.env.PLAYWRIGHT_CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage({ viewport: { width: 1242, height: 1660 }, deviceScaleFactor: 1 });
for (let index = 1; index <= 6; index += 1) {
  await page.goto(`${pathToFileURL(html)}?page=${index}`);
  await page.screenshot({ path: path.join(output, `${String(index).padStart(2, "0")}-${["cover", "capture", "multi-position", "dashboard", "feishu", "github"][index - 1]}.png`) });
}
await browser.close();
console.log(`Rendered 6 Xiaohongshu images to ${output}`);
