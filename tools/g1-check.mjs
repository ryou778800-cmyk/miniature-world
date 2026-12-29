// 灰色の箱 G1（g1/index.html）の自己確認。実際のページをヘッドレスのブラウザで開き、ページ内の自動プレイを早送りで動かしてログを集める。
// 使い方： node tools/g1-check.mjs [回数=10]
// 注意：自動プレイは人ではない。ここで出る数字は「仕組みが動いているか」の確認で、合格ラインの判定には使わない。
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");   // Playwright が入っている環境で動かす
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = pathToFileURL(path.join(root, "g1/index.html")).href;
const N = +process.argv[2] || 10;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const rng = (a, d = 1) => (a.length ? `${med(a).toFixed(d)}（${Math.min(...a).toFixed(d)}〜${Math.max(...a).toFixed(d)}）` : "—");
const errors = [];
for (const [kind, label] of [["fast", "最短"], ["normal", "ふつう"], ["slow", "ゆっくり"], ["veryslow", "かなりゆっくり"]]) {
  const runs = [];
  for (let seed = 1; seed <= N; seed++) {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${kind}#${seed}: ${e.message}`));
    await page.goto(`${url}?bot=${kind}&seed=${seed}&speed=40`);
    await page.waitForFunction(() => window.__g1 && window.__g1.done, null, { timeout: 60000 });
    runs.push(await page.evaluate(() => ({ s: window.__g1.summary, log: window.__g1.log })));
    await page.close();
  }
  const buy = (i) => runs.map((r) => r.log.buys[i]?.t).filter((v) => v != null);
  console.log(`\n■ ${label}（${kind}）${N}回　中央（最小〜最大）`);
  console.log(`  ①の時刻 ${rng(buy(0))}秒／買えた ${buy(0).length}回`);
  console.log(`  ②の時刻 ${rng(buy(1))}秒／買えた ${buy(1).length}回`);
  console.log(`  ③の時刻 ${rng(buy(2))}秒／買えた ${buy(2).length}回`);
  console.log(`  60秒の跳ね上がり3回に届いた回：${runs.filter((r) => r.s.jumps60 >= 3).length}／${N}`);
  console.log(`  一振りの伐採量 最初 ${rng(runs.map((r) => r.s.swingFirst), 0)} → 最後 ${rng(runs.map((r) => r.s.swingLast), 0)}（倍率 ${rng(runs.map((r) => r.s.swingRatio))}）`);
  console.log(`  入力のない時間 最長 ${rng(runs.map((r) => r.s.noInputMax), 2)}秒`);
  console.log(`  仕事がない区間 回数 ${rng(runs.map((r) => r.s.idleWorkCount), 0)}・最長 ${rng(runs.map((r) => r.s.idleWorkMax), 2)}秒`);
  console.log(`  手ごたえのない時間 最長 ${rng(runs.map((r) => r.s.noResultMax), 2)}秒`);
  console.log(`  満杯の回数 ${rng(runs.map((r) => r.s.fullCount), 0)}・工房へ動き出すまで 最長 ${rng(runs.map((r) => r.s.fullMoveMax).filter((v) => v != null), 2)}秒・満杯のまま振った回数 ${rng(runs.map((r) => r.s.swingsWhileFull), 0)}`);
  console.log(`  10秒ごとのG/秒（中央）：${[0, 1, 2, 3, 4, 5].map((k) => med(runs.map((r) => r.s.gps[k])).toFixed(1)).join(" ／ ")}`);
  console.log(`  売上 ${rng(runs.map((r) => r.s.sold), 0)}G・切った量のうち売れた割合 ${rng(runs.map((r) => (100 * r.s.delivered) / r.s.felled), 0)}%・④の額に届いた時刻 ${rng(runs.map((r) => r.s.teaserAt).filter((v) => v != null))}秒・終了時刻 ${rng(runs.map((r) => r.s.endT))}秒`);
}
console.log(`\nページのエラー：${errors.length}件`); errors.slice(0, 10).forEach((e) => console.log("  " + e));
await browser.close();
