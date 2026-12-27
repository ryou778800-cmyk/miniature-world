// MINIATURE WORLD 4.3 自動プレイ計測
//   node tools/autoplay.mjs [回数=100] [--json]
// index.html の /*<MODEL>*/〜/*</MODEL>*/（描画に依存しないゲームモデル）だけを取り出し、
// 人間相当の操作（スティック入力のみ・魔法の一撃は使わない）で通しプレイして、納品報告用の数値を出す。
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = process.env.MW_MODEL || path.join(root, "index.html");
const html = fs.readFileSync(file, "utf8");
const src = html.slice(html.indexOf("/*<MODEL>*/"), html.indexOf("/*</MODEL>*/"));
if (!src) throw new Error("MODEL ブロックが見つかりません: " + file);
const ctx = vm.createContext({ Math, console });
vm.runInContext(src + "\n;globalThis.MW={Game,CFG,C,tipOf,TRAY,PADS,AREA};", ctx);
const { Game, CFG, C, tipOf, TRAY, PADS } = ctx.MW;

const runs = +process.argv[2] || 100;
const asJson = process.argv.includes("--json");

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// 人間相当の操作：model.goal（画面の矢印と同じ判断）へ向かう。判断の切り替えに反応遅れ、進路にぶれを入れる。
export function makeBot(g, seed) {
  const rand = rng(seed);
  const react = 0.18 + rand() * 0.3, wobble = 0.1 + rand() * 0.25, pause = rand() * 0.6;
  let cur = null, pending = null, since = 0, path = null, pathAt = -9, pathFor = null, idle = pause;
  return (dt) => {
    const p = g.p;
    if (idle > 0) { idle -= dt; return [0, 0]; }
    let want = g.goal;
    if (want !== cur) {
      if (want !== pending) { pending = want; since = 0; }
      since += dt;
      if (since >= react || !cur) { cur = want; pending = null; path = null; }
    }
    const t = cur;
    if (!t) return [0, 0];
    let stop;
    if (PADS.includes(t)) stop = Math.abs(p.x - t.x) < 0.55 && Math.abs(p.z - t.z) < 0.5;
    else if (t === TRAY) stop = C(p, TRAY) < 1.75;
    else if (t.kind) stop = C(p, tipOf(p, t)) < CFG.reach - 0.25;
    else stop = C(p, t) < g.pickR * 0.5;
    if (stop) return [0, 0];
    if (!path || pathFor !== t || g.time - pathAt > 0.45) { path = g.route(p, t); pathAt = g.time; pathFor = t; }
    while (path.length && C(p, path[0]) < 0.3) path.shift();
    const v = path[0] || t;
    let a = Math.atan2(v.z - p.z, v.x - p.x) + Math.sin(g.time * 3.1 + seed) * wobble;
    return [Math.cos(a), Math.sin(a)];
  };
}

const REWARD = new Set(["sale", "crash", "buy", "break", "final"]);
const PLAYER = new Set(["hit", "topple", "crash", "pick", "deposit", "craft", "buy", "break", "final", "loco"]);
function play(seed, hero = 0, levels = [1, 0, 0, 0, 0, 0]) {
  const g = new Game(hero, levels);
  g.seed = 1000 + seed;
  const bot = makeBot(g, seed), ev = [], sales = [];
  g.event = (name) => { ev.push([g.time, name]); if (name === "sale") sales.push(g.time); };
  const dt = 1 / 60;
  let guard = 0;
  while (!g.over && guard++ < 60 * 900) { const [ix, iz] = bot(dt); g.tick(dt, ix, iz); }
  const end = g.time;
  const gaps = (set) => {
    let last = 0, max = 0, calm = 0, total = 0;
    const times = ev.filter((e) => set.has(e[1])).map((e) => e[0]);
    // 2秒ごとの窓のうち、何も起きなかった窓の割合
    for (let a = 0; a + 2 <= end; a += 2) { total++; if (!times.some((t) => t >= a && t < a + 2)) calm++; }
    for (const t of [...times, end]) { max = Math.max(max, t - last); last = t; }
    return { max, calm: calm / total };
  };
  const all = new Set(ev.map((e) => e[1]));
  const first30 = sales.filter((t) => t <= 30).length, last30 = sales.filter((t) => t > end - 30).length;
  // 締め（解体後の殺到）を除いた参考値：解体の直前30秒
  const clear = g.log.clear ?? end, pre30 = sales.filter((t) => t > clear - 30 && t <= clear).length;
  return {
    seed, over: g.over, end, clear: g.log.clear, sold: g.sold, rated: g.rated, medal: g.medal || "なし",
    buy: [g.log.buy1, g.log.buy2, g.log.buy3], topple: g.log.topple, crash: g.log.crash,
    first30, last30, ratio: last30 / Math.max(1, first30), pre30, preRatio: pre30 / Math.max(1, first30),
    calmAll: gaps(all).calm, calmPlayer: gaps(PLAYER).calm, rewardGap: gaps(REWARD).max,
    stalls: g.stalls, left: g.fieldLeft, stock: g.stock, magic: g.magicCount,
  };
}

const out = [];
for (let i = 0; i < runs; i++) out.push(play(i + 1));
const col = (f) => out.map(f).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
const stat = (f, d = 1) => { const v = col(f); return v.length ? `中央 ${v[v.length >> 1].toFixed(d)}（最小 ${v[0].toFixed(d)} ／ 最大 ${v[v.length - 1].toFixed(d)}）` : "—"; };
const medals = {}; for (const r of out) medals[r.medal] = (medals[r.medal] || 0) + 1;
const stalls = out.flatMap((r) => r.stalls.map((s) => ({ seed: r.seed, ...s })));
const report = {
  runs, cleared: out.filter((r) => r.over && r.clear != null).length,
  firstBuy: stat((r) => r.buy[0]), buy2: stat((r) => r.buy[1]), buy3: stat((r) => r.buy[2]),
  firstTopple: stat((r) => r.topple, 2), firstCrash: stat((r) => r.crash, 2),
  first30: stat((r) => r.first30, 0), last30: stat((r) => r.last30, 0), ratio: stat((r) => r.ratio, 2),
  pre30: stat((r) => r.pre30, 0), preRatio: stat((r) => r.preRatio, 2),
  calmAll: stat((r) => r.calmAll * 100), calmPlayer: stat((r) => r.calmPlayer * 100), rewardGap: stat((r) => r.rewardGap, 2),
  clear: stat((r) => r.clear), end: stat((r) => r.end), sold: stat((r) => r.sold, 0), rated: stat((r) => r.rated, 0),
  medals, stallCount: stalls.length, stallRuns: new Set(stalls.map((s) => s.seed)).size,
};
if (asJson) console.log(JSON.stringify({ report, runs: out }, null, 1));
else {
  const L = [
    ["自動プレイ回数", `${report.runs} 回（うち解体クリア ${report.cleared} 回）`],
    ["初購入（斧）までの秒数", report.firstBuy],
    ["2回目（運搬）／3回目（設備）", `${report.buy2} ／ ${report.buy3}`],
    ["最初の倒壊まで（傾き始め）", report.firstTopple],
    ["最初の倒壊まで（倒れきる）", report.firstCrash],
    ["最初の30秒の販売数", report.first30],
    ["最後の30秒の販売数", report.last30],
    ["倍率（最後÷最初）", report.ratio],
    ["参考：解体直前30秒の販売数（締めを除く）", report.pre30],
    ["参考：その倍率", report.preRatio],
    ["無風時間の割合 %（全イベント）", report.calmAll],
    ["無風時間の割合 %（プレイヤー起因のみ）", report.calmPlayer],
    ["ごほうびの間隔の最大値 秒", report.rewardGap],
    ["解体クリアまでの秒数", report.clear],
    ["締め込みの終了秒数", report.end],
    ["販売台数（総数）", report.sold],
    ["評価台数", report.rated],
    ["評価の分布", JSON.stringify(report.medals)],
    ["スタック検知件数", `${report.stallCount} 件（発生した回 ${report.stallRuns} / ${report.runs}）`],
  ];
  for (const [k, v] of L) console.log(k.padEnd(22, "　") + v);
  if (stalls.length) console.log(JSON.stringify(stalls.slice(0, 12)));
}
