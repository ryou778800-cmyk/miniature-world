// 灰色の箱 G2（g2/index.html）の自己確認。実際のページをヘッドレスのブラウザで開き、ページ内の自動プレイを早送りで動かしてログを集める。
// 使い方： node tools/g2-check.mjs [回数=10]
// 注意：自動プレイは人ではない。ここで出る数字は「仕組みが動いているか」の確認で、合格条件の判定には使わない。
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");   // Playwright が入っている環境で動かす
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = pathToFileURL(path.join(root, "g2/index.html")).href;
const N = +process.argv[2] || 10;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1 });
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const rng = (a, d = 1) => (a.length ? `${med(a).toFixed(d)}（${Math.min(...a).toFixed(d)}〜${Math.max(...a).toFixed(d)}）` : "—");
const have = (a) => a.filter((v) => v != null);
const errors = [], K = [["wood", "木材"], ["metal", "機械部品"], ["cloth", "布"]], NO = "①②③④⑤⑥";
for (const [kind, label] of [["fast", "最短"], ["normal", "ふつう"], ["slow", "ゆっくり"], ["veryslow", "かなりゆっくり"]]) {
  const runs = [];
  for (let seed = 1; seed <= N; seed++) {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${kind}#${seed}: ${e.message}`));
    await page.goto(`${url}?bot=${kind}&seed=${seed}&speed=40`);
    await page.waitForFunction(() => window.__g2 && window.__g2.done, null, { timeout: 90000 });
    runs.push(await page.evaluate(() => ({ s: window.__g2.summary, log: window.__g2.log })));
    await page.close();
  }
  console.log(`\n■ ${label}（${kind}）${N}回　中央（最小〜最大）`);
  for (let i = 0; i < 6; i++) { const a = have(runs.map((r) => r.s.buyT[i])); console.log(`  ${NO[i]}の時刻 ${rng(a)}秒／買えた ${a.length}回`); }
  console.log(`  初めて取った時刻：${K.map(([k, n]) => `${n} ${rng(have(runs.map((r) => r.s.firstAt[k])))}秒`).join("／")}`);
  console.log(`  3素材を取って機関車に着手できた回：${runs.filter((r) => r.s.all3At != null && r.s.locoFirstAt != null).length}／${N}（3素材そろった時刻 ${rng(have(runs.map((r) => r.s.all3At)))}秒・着手 ${rng(have(runs.map((r) => r.s.locoFirstAt)))}秒）`);
  console.log(`  機関車：壊した部位 ${rng(runs.map((r) => r.s.locoParts), 0)}／${runs[0].s.locoTotal}・解体完了 ${rng(have(runs.map((r) => r.s.locoDoneAt)))}秒（完了 ${have(runs.map((r) => r.s.locoDoneAt)).length}回）`);
  for (const [k, n] of K) console.log(`  ${n}：採集量 ${rng(runs.map((r) => r.log.mat[k].cut), 0)}・納品量 ${rng(runs.map((r) => r.log.mat[k].delivered), 0)}・納品率 ${rng(have(runs.map((r) => r.s.rateBy[k])))}%`);
  console.log(`  消えた素材の数 ${rng(runs.map((r) => r.s.lost), 0)}／通常素材の納品率 ${rng(have(runs.map((r) => r.s.rate)))}%（80%以上の回：${runs.filter((r) => r.s.rate >= 80).length}／${N}）`);
  console.log(`  終了時の残り：袋 ${rng(runs.map((r) => r.s.left.bag), 0)}・地面 ${rng(runs.map((r) => r.s.left.ground), 0)}・飛行中 ${rng(runs.map((r) => r.s.left.flying), 0)}`);
  console.log(`  袋が満杯だった時間：回数 ${rng(runs.map((r) => r.s.fullCount), 0)}・合計 ${rng(runs.map((r) => r.s.fullSum))}秒・そのあいだに切った数 ${rng(runs.map((r) => r.s.fullCut), 0)}`);
  console.log(`  10秒ごとのG/秒（中央）：${runs[0].s.gps.map((_, k) => { const a = have(runs.map((r) => r.s.gps[k])); return a.length ? med(a).toFixed(1) : "—"; }).join(" ／ ")}`);
  console.log(`  売上 ${rng(runs.map((r) => r.s.sold), 0)}G・手ごたえのない時間 最長 ${rng(runs.map((r) => r.s.noResultMax), 2)}秒・終了時刻 ${rng(runs.map((r) => r.s.endT))}秒`);
}
console.log(`\nページのエラー：${errors.length}件`); errors.slice(0, 10).forEach((e) => console.log("  " + e));
await browser.close();
