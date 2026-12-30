// MINIATURE WORLD 4.3 自動プレイ計測
//   node tools/autoplay.mjs [回数=100] [--json] [--only=main,tiers,routes,growth]
// index.html の /*<MODEL>*/〜/*</MODEL>*/（描画に依存しないゲームモデル）だけを取り出して動かす。
//   main   … 納品報告の数値（人間相当の操作・魔法の一撃は使わない）
//   tiers  … 腕前の違うボットでメダルの出方を見る
//   routes … 異常な進み方（購入を飛ばす、機関車を先に触る 等）で壊れないかを確かめる
//   growth … 職人6人×Lv.1〜5 で、レベルごとに「効率」と「見た目」が本当に変わるかを実測する
// ※ ボットは迷わず最短で動く。人の手ではこれより遅くなる。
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
vm.runInContext(src + "\n;globalThis.MW={Game,CFG,C,tipOf,TRAY,PADS,AREA,LOCO,NAMES,perk,perkText};", ctx);
const { Game, CFG, C, tipOf, TRAY, PADS, NAMES, perk } = ctx.MW;

const runs = +process.argv[2] || 100;
const asJson = process.argv.includes("--json");
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice(7).split(",") : ["main", "tiers", "routes", "growth"];
const DT = 1 / 60;

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// 人間相当の操作：model.goal（画面の矢印と同じ判断）へ向かう。判断の切り替えに反応遅れ、進路にぶれを入れる。
//   opt.slow     … 反応の遅さの倍率
//   opt.hesitate … 立ち止まって迷っている時間の割合（0〜）
//   opt.plan     … model.plan に渡す指定（noBuy＝買いに行かない、noField＝原っぱを無視）
//   opt.target   … 行き先を直接指定する関数（異常経路テスト用。undefined を返すと通常の判断）
export function makeBot(g, seed, opt = {}) {
  const rand = rng(seed);
  const react = (0.18 + rand() * 0.3) * (opt.slow || 1), wobble = 0.1 + rand() * 0.25, pause = rand() * 0.6;
  let cur = null, pending = null, since = 0, path = null, pathAt = -9, pathFor = null, idle = pause, nextStop = 2 + rand() * 3;
  return (dt) => {
    const p = g.p;
    if (opt.hesitate && g.time >= nextStop) { const go = 2 + rand() * 3; idle = (go * opt.hesitate) / (1 - opt.hesitate); nextStop = g.time + idle + go; }
    if (idle > 0) { idle -= dt; return [0, 0]; }
    let want = (opt.target && opt.target(g)) || g.plan(opt.plan || {});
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

// 売り切りの確認：出た素材（2個で1台）がすべて販売になり、余りは1個以下、保険の精算も動いていないこと
function soldOut(g) {
  const spare = g.dropped - CFG.recipe * g.sold;
  return { ok: g.over && g.backlog === 0 && spare === g.stock && spare < CFG.recipe && g.settled === 0, spare, backlog: g.backlog, settled: g.settled, dropped: g.dropped };
}
const REWARD = new Set(["sale", "crash", "buy", "break", "final"]);
const PLAYER = new Set(["hit", "topple", "crash", "pick", "deposit", "craft", "buy", "break", "final", "loco"]);
function play(seed, { hero = 0, levels = [1, 0, 0, 0, 0, 0], opt = {}, probe } = {}) {
  const g = new Game(hero, levels);
  g.seed = 1000 + seed;
  const bot = makeBot(g, seed, opt), ev = [], sales = [];
  g.event = (name, d) => { ev.push([g.time, name]); if (name === "sale") sales.push(g.time); probe?.event?.(g, name, d); };
  let guard = 0;
  while (!g.over && guard++ < 60 * 900) { const [ix, iz] = bot(DT); g.tick(DT, ix, iz); probe?.tick?.(g); }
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
  // 締め（解体後の殺到）を含まない通常プレイの値：最後の一撃の直前30秒
  const clear = g.log.clear ?? end, pre30 = sales.filter((t) => t > clear - 30 && t <= clear).length;
  return {
    seed, over: g.over, end, clear: g.log.clear, sold: g.sold, medal: g.medal || "なし", bonus: g.bonus,
    buy: [g.log.buy1, g.log.buy2, g.log.buy3], topple: g.log.topple, crash: g.log.crash,
    first30, last30, ratio: last30 / Math.max(1, first30), pre30, preRatio: pre30 / Math.max(1, first30),
    calmAll: gaps(all).calm, calmPlayer: gaps(PLAYER).calm, rewardGap: gaps(REWARD).max,
    stalls: g.stalls, left: g.fieldLeft, stock: g.stock, magic: g.magicCount, soldOut: soldOut(g), finaleLen: end - clear, facilityAtClear: g.bought[2] >= 0 && g.bought[2] <= clear,
  };
}
const sorted = (list, f) => list.map(f).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
const mid = (list, f) => { const v = sorted(list, f); return v.length ? v[v.length >> 1] : NaN; };
const statOf = (list) => (f, d = 1) => { const v = sorted(list, f); return v.length ? `中央 ${v[v.length >> 1].toFixed(d)}（最小 ${v[0].toFixed(d)} ／ 最大 ${v[v.length - 1].toFixed(d)}）` : "—"; };
const tally = (list, f) => { const o = {}; for (const r of list) o[f(r)] = (o[f(r)] || 0) + 1; return o; };
const line = (k, v) => console.log(k.padEnd(24, "　") + v);
const result = {};

// ================= main：納品報告の数値 =================
if (only.includes("main")) {
  const out = [];
  for (let i = 0; i < runs; i++) out.push(play(i + 1));
  const stat = statOf(out);
  const stalls = out.flatMap((r) => r.stalls.map((s) => ({ seed: r.seed, ...s })));
  const report = (result.main = {
    runs, cleared: out.filter((r) => r.over && r.clear != null).length,
    firstBuy: stat((r) => r.buy[0]), buy2: stat((r) => r.buy[1]), buy3: stat((r) => r.buy[2]),
    firstTopple: stat((r) => r.topple, 2), firstCrash: stat((r) => r.crash, 2),
    first30: stat((r) => r.first30, 0), last30: stat((r) => r.last30, 0), ratio: stat((r) => r.ratio, 2),
    pre30: stat((r) => r.pre30, 0), preRatio: stat((r) => r.preRatio, 2),
    calmAll: stat((r) => r.calmAll * 100), calmPlayer: stat((r) => r.calmPlayer * 100), rewardGap: stat((r) => r.rewardGap, 2),
    clear: stat((r) => r.clear), end: stat((r) => r.end), sold: stat((r) => r.sold, 0), bonus: stat((r) => r.bonus, 0),
    medals: tally(out, (r) => r.medal), facilityAtClear: out.filter((r) => r.facilityAtClear).length,
    finaleLen: stat((r) => r.finaleLen), unsoldRuns: out.filter((r) => !r.soldOut.ok).length, settledRuns: out.filter((r) => r.soldOut.settled).length,
    under5: out.filter((r) => r.preRatio < 5).length,
    stallCount: stalls.length, stallRuns: new Set(stalls.map((s) => s.seed)).size, detail: asJson ? out : undefined,
  });
  if (!asJson) {
    console.log("===== 納品報告の数値（上手なボット・カンナLv.1） =====");
    line("自動プレイ回数", `${report.runs} 回（うち解体クリア ${report.cleared} 回、設備を買ってから解体 ${report.facilityAtClear} 回）`);
    line("初購入（斧）までの秒数", report.firstBuy);
    line("2回目（運搬）／3回目（設備）", `${report.buy2} ／ ${report.buy3}`);
    line("最初の倒壊まで（傾き始め）", report.firstTopple);
    line("最初の倒壊まで（倒れきる）", report.firstCrash);
    line("最初の30秒の販売数", report.first30);
    line("【締めを含む】最後の30秒の販売数", report.last30);
    line("【締めを含む】販売倍率", report.ratio);
    line("【通常プレイ】解体直前30秒の販売数", report.pre30);
    line("【通常プレイ】販売倍率", `${report.preRatio}　5倍未満の回 ${report.under5} / ${report.runs}`);
    line("無風時間の割合 %（全イベント）", report.calmAll);
    line("無風時間の割合 %（プレイヤー起因）", report.calmPlayer);
    line("ごほうびの間隔の最大値 秒", report.rewardGap);
    line("解体タイム（最後の一撃）秒", report.clear);
    line("締めの終了 秒", report.end);
    line("締めの長さ 秒", report.finaleLen);
    line("売り残して終わった回", `${report.unsoldRuns} / ${report.runs}（保険の精算が動いた回 ${report.settledRuns}）`);
    line("販売台数", report.sold);
    line("巻き込みボーナス 個", report.bonus);
    line("メダルの分布", JSON.stringify(report.medals));
    line("スタック検知件数", `${report.stallCount} 件（発生した回 ${report.stallRuns} / ${report.runs}）`);
    if (stalls.length) console.log(JSON.stringify(stalls.slice(0, 12)));
  }
}

// ================= tiers：腕前ごとのメダルの出方 =================
if (only.includes("tiers")) {
  const n = Math.max(10, Math.min(30, runs));
  const TIERS = [
    ["じょうず（迷わない）", {}],
    ["ふつう（2割5分は立ち止まる）", { slow: 2, hesitate: 0.25 }],
    ["ゆっくり（4割は立ち止まる）", { slow: 3, hesitate: 0.4 }],
    ["かなりゆっくり（5割5分）", { slow: 4, hesitate: 0.55 }],
    ["原っぱを狙わず機関車へ直行", { leave: 1 }],
  ];
  result.tiers = [];
  if (!asJson) console.log(`\n===== 腕前ごとのメダル（各 ${n} 回） =====`);
  for (const [name, o] of TIERS) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const opt = { ...o };
      // 「残す」ボット：原っぱの残りが指定の割合になったら、あとは機関車だけを相手にする
      if (o.leave != null) { opt.plan = {}; opt.target = (g) => { opt.plan.noField = g.fieldLeft <= g.fieldTotal * o.leave; }; }
      out.push(play(500 + i, { opt }));
    }
    const row = { name, clear: mid(out, (r) => r.clear), sold: mid(out, (r) => r.sold), soldMin: sorted(out, (r) => r.sold)[0], soldMax: sorted(out, (r) => r.sold).pop(), medals: tally(out, (r) => r.medal), cleared: out.filter((r) => r.over).length, unsold: out.filter((r) => !r.soldOut.ok).length, stalls: out.reduce((s, r) => s + r.stalls.length, 0) };
    result.tiers.push(row);
    if (!asJson) console.log(`${name.padEnd(16, "　")} 解体 ${row.clear.toFixed(1)}秒　販売 ${row.sold}台（${row.soldMin}〜${row.soldMax}）　${JSON.stringify(row.medals)}　クリア ${row.cleared}/${n}　売り残し ${row.unsold}　スタック ${row.stalls}`);
  }
}

// ================= routes：異常な進み方 =================
if (only.includes("routes")) {
  const checks = [];
  const add = (route, label, ok, detail = "") => checks.push({ route, label, ok: !!ok, detail });
  const mk = (seed, opt = {}) => { const g = new Game(0, [1, 0, 0, 0, 0, 0]); g.seed = 2000 + seed; const ev = {}; g.event = (n) => { ev[n] = (ev[n] || 0) + 1; }; return { g, opt, ev, bot: makeBot(g, seed, opt) }; };
  const run = (s, until, maxT) => { while (!s.g.over && s.g.time < maxT && !until()) { const [ix, iz] = s.bot(DT); s.g.tick(DT, ix, iz); } };
  const wheels = (g) => g.loco.parts.filter((p) => p.kind === "wheel"), bodies = (g) => g.loco.parts.filter((p) => p.kind === "body"), core = (g) => g.loco.parts[6];
  const finishNormally = (s, route) => {
    s.opt.target = null; s.opt.plan = {};
    run(s, () => false, 900);
    add(route, "そのあと普通に遊ぶと最後まで終わる", s.g.over && s.g.loco.done >= 0, `解体 ${s.g.clearTime?.toFixed(1)}秒・販売 ${s.g.sold}台・メダル ${s.g.medal || "なし"}`);
    add(route, "解体の時点で設備が動いている（締めが成立）", s.g.bought[2] >= 0 && s.g.bought[2] <= s.g.clearTime && s.ev.final === 1);
    add(route, "スタックなし", s.g.stalls.length === 0, `${s.g.stalls.length} 件`);
    const so = soldOut(s.g);
    add(route, "売れるものをすべて売り切って終わる", so.ok, `販売 ${s.g.sold}台＝出た素材 ${so.dropped}個÷${CFG.recipe}・余り ${so.spare}個・締め ${(s.g.time - s.g.clearTime).toFixed(1)}秒・保険の精算 ${so.settled}台`);
  };

  { // A：何も買わずに、素手で機関車から触る
    const R = "A 何も買わず素手で機関車へ", s = mk(1, { plan: { noBuy: true } });
    s.opt.target = (g) => wheels(g).find((p) => p.hp > 0);
    run(s, () => wheels(s.g).every((p) => !p.hp), 400);
    add(R, "車輪は素手でも壊せる（仕様：1つ40振り前後）", wheels(s.g).every((p) => !p.hp), `3つで ${s.ev.loco} 振り・${s.g.time.toFixed(1)}秒`);
    const b0 = bodies(s.g).map((p) => p.hp).join(), h0 = s.g.sealedHits || 0, t0 = s.g.time;
    s.opt.target = (g) => bodies(g)[1];
    run(s, () => s.g.time > t0 + 8, 900);
    add(R, "車体は叩いても弾かれて減らない（運搬担当が必要）", bodies(s.g).map((p) => p.hp).join() === b0 && (s.g.sealedHits || 0) > h0, `弾かれた回数 ${(s.g.sealedHits || 0) - h0}・車体の残り ${b0}`);
    add(R, "解体も締めも始まらない", s.g.loco.done < 0 && s.g.finale < 0 && !s.g.over);
    finishNormally(s, R);
  }
  { // B：最後まで何も買わない
    const R = "B 300秒間 何も買わない", s = mk(2, { plan: { noBuy: true } });
    run(s, () => false, 300);
    add(R, "ゲームは終わらず、機関車は解体されない", !s.g.over && s.g.loco.done < 0 && s.g.finale < 0 && s.g.rank === 0, `300秒時点：販売 ${s.g.sold}台・所持 ${s.g.coins}コイン`);
    add(R, "車体は無傷のまま", bodies(s.g).every((p) => p.hp === p.max), `車輪の残り ${wheels(s.g).map((p) => p.hp).join()}`);
    add(R, "スタックなし（ここまで）", s.g.stalls.length === 0);
    finishNormally(s, R);
  }
  { // C：お金をためて3つ続けて買う
    const R = "C ためてから3つ続けて買う", s = mk(3, { plan: { noBuy: true } });
    run(s, () => s.g.coins >= 420, 600);
    const t0 = s.g.time; s.opt.plan = {};
    run(s, () => s.g.rank === 3, 900);
    const b = s.g.bought;
    add(R, "斧→運搬→設備の順にしか買えない", s.g.rank === 3 && b[0] < b[1] && b[1] < b[2], `ため終わり ${t0.toFixed(1)}秒 → ${b.map((v) => v.toFixed(1)).join(" / ")}秒`);
    finishNormally(s, R);
  }
  { // D：斧だけ買って機関車へ
    const R = "D 斧だけ買って機関車へ", s = mk(4);
    run(s, () => s.g.rank === 1, 300);
    s.opt.plan = { noBuy: true }; s.opt.target = (g) => wheels(g).find((p) => p.hp > 0);
    const n0 = s.ev.loco || 0, t0 = s.g.time;
    run(s, () => wheels(s.g).every((p) => !p.hp), 600);
    add(R, "斧なら車輪は1つ5振り前後", wheels(s.g).every((p) => !p.hp), `3つで ${(s.ev.loco || 0) - n0} 振り・${(s.g.time - t0).toFixed(1)}秒`);
    const b0 = bodies(s.g).map((p) => p.hp).join(), h0 = s.g.sealedHits || 0, t1 = s.g.time;
    s.opt.target = (g) => bodies(g)[0];
    run(s, () => s.g.time > t1 + 6, 900);
    add(R, "車体は弾かれて減らない", bodies(s.g).map((p) => p.hp).join() === b0 && (s.g.sealedHits || 0) > h0, `弾かれた回数 ${(s.g.sealedHits || 0) - h0}`);
    finishNormally(s, R);
  }
  { // E：運搬まで買って、設備なしで最後の一撃を狙う（監査で指摘された経路）
    const R = "E 設備を買わずに最後の一撃を狙う", s = mk(5);
    run(s, () => s.g.rank === 2, 300);
    s.opt.plan = { noBuy: true };
    run(s, () => s.g.loco.parts.every((p) => p.kind === "core" || !p.hp), 900);
    add(R, "車輪と車体は壊しきれる（運搬担当まで購入済み）", s.g.loco.parts.every((p) => p.kind === "core" || !p.hp), `${s.g.time.toFixed(1)}秒`);
    const h0 = s.g.sealedHits || 0, t0 = s.g.time;
    s.opt.target = (g) => core(g);
    run(s, () => s.g.time > t0 + 10, 900);
    add(R, "最後の一撃は弾かれる（解体も締めも始まらない）", (s.g.sealedHits || 0) > h0 && s.g.loco.done < 0 && s.g.finale < 0 && s.g.loco.ready < 0 && !s.g.over, `弾かれた回数 ${(s.g.sealedHits || 0) - h0}`);
    s.opt.target = null; s.opt.plan = {};
    run(s, () => s.g.rank === 3, 900);
    const tb = s.g.time;
    run(s, () => s.g.loco.ready >= 0, tb + 1);
    add(R, "設備を買った直後に最後の一撃が解禁される", s.g.loco.ready >= 0, `設備 ${s.g.bought[2].toFixed(1)}秒`);
    finishNormally(s, R);
  }
  { // F：購入場所の順番飛ばし
    const R = "F 購入場所の順番を飛ばす", g = new Game(0, [1, 0, 0, 0, 0, 0]);
    g.coins = 1000;
    for (const k of [2, 1]) { g.p.x = PADS[k].x; g.p.z = PADS[k].z; for (let i = 0; i < 300; i++) g.tick(DT, 0, 0); }
    add(R, "お金があっても2番目・3番目には先に払えない", g.rank === 0 && g.coins === 1000 && g.paid === 0, `所持 ${g.coins}・段階 ${g.rank}`);
    g.p.x = PADS[0].x; g.p.z = PADS[0].z; for (let i = 0; i < 300; i++) g.tick(DT, 0, 0);
    add(R, "1番目（斧）だけが買える", g.rank === 1 && g.coins === 1000 - CFG.price[0], `所持 ${g.coins}・段階 ${g.rank}`);
  }
  { // G：放置
    const R = "G 240秒 何もしない", s = mk(7);
    for (let i = 0; i < 240 * 60; i++) s.g.tick(DT, 0, 0);
    add(R, "ゲームは終わらず壊れない", !s.g.over && s.g.sold === 0 && s.g.loco.done < 0, `${s.g.time.toFixed(0)}秒経過`);
    finishNormally(s, R);
    add(R, "180秒を過ぎた解体は金・銀にならない", s.g.medalRank <= 1, `メダル ${s.g.medal || "なし"}`);
  }
  { // H：魔法の一撃で封じられた部位を叩く（モデルを直接操作）
    const R = "H 魔法の一撃で封じを破ろうとする", g = new Game(0, [1, 0, 0, 0, 0, 0]);
    const ws = wheels(g), bs = bodies(g);
    ws[0].hp = 0; g.p.x = bs[0].x; g.p.z = bs[0].z + 1.2;
    const sw = (c, big) => g.hit(g.p, { c, big, tip: tipOf(g.p, c) });
    sw(bs[0], true);
    add(R, "車体：ダメージなし・一撃の回数も消費しない", bs[0].hp === bs[0].max && g.magicCount === 0 && g.cooldown === 0, `残り ${bs[0].hp}/${bs[0].max}`);
    g.rank = 2; sw(bs[0], true);
    add(R, "運搬担当を買ったあとは同じ一撃が通る", bs[0].hp < bs[0].max, `残り ${bs[0].hp}/${bs[0].max}`);
    for (const p of [...ws, ...bs]) p.hp = 0;
    g.p.x = 0; sw(core(g), true);
    add(R, "設備なしでは最後の一撃が通らない", g.loco.done < 0 && g.finale < 0);
    g.rank = 3; sw(core(g), false);
    add(R, "設備を買ったあとは最後の一撃が通る", g.loco.done >= 0 && g.finale >= 0);
  }
  // J：再監査で指摘された経路。正しい順番のまま、設備を買う前に壊し尽くして素材をためる
  //    斧 → 運搬担当 →（作業台に寄らず）原っぱと機関車の車輪・車体をすべて壊す → 作業台で設備の資金を作る → 設備 → すぐ最後の一撃
  for (let k = 1; k <= 5; k++) {
    const R = `J${k} 壊し尽くしてから設備を買い、すぐ最後の一撃`, s = mk(20 + k);
    run(s, () => s.g.rank === 2, 300);
    s.opt.plan = { noBuy: true };
    s.opt.target = (g) => g.closest(g.p, (o) => !g.sealed(o));
    run(s, () => !s.g.closest(s.g.p, (o) => !s.g.sealed(o)), 900);
    const tBroke = s.g.time, sold0 = s.g.sold;
    s.opt.plan = {}; s.opt.target = null;
    run(s, () => s.g.rank === 3, 900);
    s.opt.target = (g) => (g.finale < 0 ? core(g) : null);
    run(s, () => s.g.finale >= 0, 900);
    const waiting = s.g.backlog;
    let at20 = null;   // 旧判定（最後の一撃から20秒で終了）だったら何台で終わっていたか
    while (!s.g.over && s.g.time < 900) { const [ix, iz] = s.bot(DT); s.g.tick(DT, ix, iz); if (at20 == null && s.g.time - s.g.finale > 20) at20 = s.g.sold; }
    at20 ??= s.g.sold;
    const so = soldOut(s.g), b = s.g.bought;
    add(R, "購入は正しい順番・最後の一撃は設備のあと", b[0] < b[1] && b[1] < b[2] && b[2] <= s.g.clearTime && s.ev.final === 1, `壊し終わり ${tBroke.toFixed(1)}秒（それまでの販売 ${sold0}台）→ 設備 ${b[2].toFixed(1)}秒 → 最後の一撃 ${s.g.clearTime.toFixed(1)}秒`);
    add(R, "締めに完成前の分が大量に残る進め方になっている", waiting > 150, `最後の一撃の時点で未販売 ${waiting}台ぶん`);
    add(R, "売れるものをすべて売り切って終わる", so.ok, `販売 ${s.g.sold}台＝出た素材 ${so.dropped}個÷${CFG.recipe}・余り ${so.spare}個・締め ${(s.g.time - s.g.clearTime).toFixed(1)}秒・保険の精算 ${so.settled}台`);
    add(R, "（参考）旧判定の20秒打ち切りとの差", true, `旧判定なら ${at20}台で終了＝消失 ${s.g.sold - at20}台 → 修正後 ${s.g.sold}台・メダル ${s.g.medal || "なし"}`);
    add(R, "スタックなし", s.g.stalls.length === 0, `${s.g.stalls.length} 件`);
  }
  { // K：保険の精算（モデルを直接操作）。締めの途中で流れを止めても、残りを切り捨てずに数える
    const R = "K 締めが止まったときの保険", s = mk(31);
    run(s, () => s.g.finale >= 0 && s.g.time - s.g.finale > 1.5, 900);
    const g = s.g, want = g.sold + g.backlog;
    g.produce = () => {}; g.wait = 1e9;   // 加工と販売をわざと止める
    run(s, () => false, 900);
    add(R, "8秒進まなければ終了し、残りはすべて販売に数える", g.over && g.sold === want && g.settled > 0 && g.backlog === 0, `止めた時点の販売＋残り ${want}台 → 終了時 ${g.sold}台（うち保険の精算 ${g.settled}台）`);
  }
  { // L：素材が1個だけ余る場合（2個で1台）でも終われる
    const R = "L 素材が1個だけ余る", s = mk(32);
    run(s, () => s.g.finale >= 0, 900);
    s.g.stock += 1; s.g.dropped += 1;   // 素材を1個足して奇数／偶数を入れ替える
    const s2 = mk(32); run(s2, () => false, 900);
    run(s, () => false, 900);
    const a = s.g.dropped - CFG.recipe * s.g.sold, b2 = s2.g.dropped - CFG.recipe * s2.g.sold;
    add(R, "余りが1個の回でも締めが終わる", s.g.over && s2.g.over && [a, b2].includes(1) && [a, b2].includes(0) && s.g.settled === 0 && s2.g.settled === 0, `余り ${b2}個の回：販売 ${s2.g.sold}台／余り ${a}個の回：販売 ${s.g.sold}台（どちらも保険の精算 0台）`);
  }
  { // I：メダルの境界
    const R = "I メダルの境界", m = (sold, time) => { const g = new Game(); g.sold = sold; g.clearTime = time; return g.medal || "なし"; };
    const cases = [[260, 150, "金"], [260, 150.1, "銀"], [259, 100, "銀"], [180, 180, "銀"], [180, 180.1, "銅"], [179, 100, "銅"], [120, 999, "銅"], [119, 100, "なし"], [300, 400, "銅"]];
    for (const [n, t, want] of cases) { const got = m(n, t); add(R, `${n}台・${t}秒 → ${want}`, got === want, got); }
  }
  result.routes = checks;
  if (!asJson) {
    console.log("\n===== 異常な進み方のテスト =====");
    let last = "";
    for (const c of checks) { if (c.route !== last) console.log("■ " + (last = c.route)); console.log(`  ${c.ok ? "OK" : "NG"}　${c.label}${c.detail ? "　［" + c.detail + "］" : ""}`); }
    console.log(`合計 ${checks.length} 項目中 OK ${checks.filter((c) => c.ok).length}・NG ${checks.filter((c) => !c.ok).length}`);
  }
}

// ================= growth：育成のレベルごとの変化 =================
if (only.includes("growth")) {
  const seeds = [11, 12, 13, 14, 15];
  const avg = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
  // 同じ場所・同じ山に1振りしたときの結果（原っぱ中央の密集地。条件をそろえて比べるため）
  const bench = (hero, L, axe) => {
    const levels = [1, 0, 0, 0, 0, 0]; levels[hero] = L;
    const g = new Game(hero, levels); g.rank = axe ? 1 : 0;
    const c = g.cells.find((o) => Math.abs(o.x) < 0.01 && Math.abs(o.z + 7.44) < 0.01);
    g.p.x = 0; g.p.z = -6.4;
    let d; g.event = (n, v) => { if (n === "hit") d = v; };
    g.hit(g.p, { c, big: false, tip: tipOf(g.p, c) });
    return { got: d.got, cells: 1 + new Set([...d.chained, ...d.bolted].map((q) => q.x + "/" + q.z)).size, bolts: d.bolted.length, r: d.r, blades: d.blades };
  };
  // 1回通しで遊んで、その職人の効果が実際にどう出たかを数える（数字はすべてゲーム中の出来事から拾う）
  const observe = (hero, levels, seed) => {
    const o = { pick: [], cartPick: [], maxBag: 0, maxCart: 0, benchTime: 0, craftT: 0, saleT: 0, income: 0, m0: null, t0: 0, flow: 0 };
    const r = play(seed, { hero, levels, probe: {
      event(g, name, d) {
        if (name === "pick") o.pick.push(d.dist);
        if (name === "cartpick") o.cartPick.push(d.dist);
      },
      tick(g) {
        o.maxBag = Math.max(o.maxBag, g.p.parts); o.maxCart = Math.max(o.maxCart, g.cart.load);
        if (!o.craftT && g.time > 1) { o.craftT = g.craftTime; o.saleT = g.saleTime; }
        if (g.p.craft) o.benchTime += DT;
        o.remote = g.remoteMade || 0;
        // 設備が動いてから最後の一撃までの、設備の流れの速さ（台/秒）
        if (g.facility && o.m0 == null && g.time > g.bought[2] + 1) { o.m0 = g.sold; o.t0 = g.time; }
        if (o.m0 != null && g.finale < 0) o.flow = (g.sold - o.m0) / Math.max(1, g.time - o.t0);
        o.income = g.coins + g.spent;
      },
    } });
    return { ...o, clear: r.clear, sold: r.sold, medal: r.medal, buy3: r.buy[2], perk: perk(hero, levels[hero]), coinPer: o.income / Math.max(1, r.sold) };
  };
  // 職人ごとの指標：[種類, 名前, 値の取り出し方]。種類は 効率／見た目／行動。b＝同条件の1振り（素手 b0・斧 b1）、m＝通しプレイ
  const SPEC = [
    [0, "カンナ", [["効率", "素手の一振りで壊れる数", (m, b) => b[0].got], ["効率", "斧の一振りで壊れる数", (m, b) => b[1].got], ["見た目", "斧の衝撃の輪の半径", (m, b) => b[1].r], ["見た目", "三日月の軌跡 枚", (m, b) => b[1].blades], ["行動", "素手で一度に届く山の数", (m, b) => b[0].cells]]],
    [1, "ネジカ", [["効率", "手加工 台/秒", (m) => 1 / m.craftT], ["効率", "設備の流れ 台/秒（実測）", (m) => m.flow], ["見た目", "歯車 個", (m) => m.perk.gears], ["行動", "作業台を離れても歯車が回る秒数", (m) => m.perk.linger], ["行動", "作業台に立っていた秒数", (m) => m.benchTime]]],
    [2, "ルチカ", [["効率", "1台で入るコイン（実測）", (m) => m.coinPer], ["効率", "手売り 台/秒", (m) => 1 / m.saleT], ["効率", "設備を買えた秒", (m) => m.buy3], ["見た目", "光の柱・おまけコイン 本", (m) => m.perk.rays]]],
    [3, "オリネ", [["効率", "一度に持てた最大数", (m) => m.maxBag], ["効率", "カートに積めた最大数", (m) => m.maxCart], ["見た目", "背中に積み上がる段", (m) => Math.min(7 + Math.ceil(m.perk.bag / 4), Math.ceil(m.maxBag / 3))], ["見た目", "カートの囲い 段", (m) => m.perk.tiers]]],
    [4, "ネオ", [["効率", "自分の回収が届いた最大距離", (m) => Math.max(0, ...m.pick)], ["効率", "カートの回収が届いた最大距離", (m) => Math.max(0, ...m.cartPick)], ["見た目", "磁力の輪の半径（自分）", (m) => CFG.pickup + m.perk.magnet], ["見た目", "磁力の輪の半径（カート）", (m) => 1.9 + m.perk.cartMagnet]]],
    [5, "シエル", [["効率", "素手の一振りで壊れる数", (m, b) => b[0].got], ["効率", "斧の一振りで壊れる数", (m, b) => b[1].got], ["見た目", "連鎖の光 本", (m, b) => b[0].bolts], ["行動", "一度に割れる山の数", (m, b) => b[0].cells]]],
  ];
  result.growth = [];
  if (!asJson) console.log(`\n===== 育成：レベルごとの変化（操作キャラとして使用。通しプレイは各レベル ${seeds.length} 回の平均） =====`);
  for (const [hero, name, spec] of SPEC) {
    const rows = [];
    for (let L = 1; L <= 5; L++) {
      const levels = [1, 0, 0, 0, 0, 0]; levels[hero] = L;
      const ms = seeds.map((s) => observe(hero, levels, s)), b = [bench(hero, L, false), bench(hero, L, true)];
      rows.push({ L, values: spec.map(([, , f]) => avg(ms.map((m) => f(m, b)))), clear: avg(ms.map((m) => m.clear)), sold: avg(ms.map((m) => m.sold)), medals: tally(ms, (m) => m.medal) });
    }
    // 各レベルアップで「変わった種類」を数える（1%以上の差を変化とみなす）
    const steps = [];
    for (let k = 1; k < 5; k++) {
      const kinds = new Set();
      spec.forEach(([kind], i) => { const a = rows[k - 1].values[i], b = rows[k].values[i]; if (Math.abs(b - a) > Math.max(0.01, Math.abs(a) * 0.01)) kinds.add(kind); });
      steps.push([...kinds]);
    }
    const ok = steps.every((s) => s.includes("効率") && s.length >= 2);
    result.growth.push({ hero, name, indicators: spec.map(([kind, label]) => kind + "：" + label), rows, steps, ok });
    if (!asJson) {
      console.log(`■ ${name}　${ok ? "OK" : "NG"}（Lv.1→2→3→4→5 で変わった種類：${steps.map((s) => s.join("+") || "なし").join(" ／ ")}）`);
      spec.forEach(([kind, label], i) => console.log(`  ${(kind + "　" + label).padEnd(22, "　")}${rows.map((r) => r.values[i].toFixed(2).padStart(7)).join("")}`));
      console.log(`  ${"参考　解体タイム 秒".padEnd(22, "　")}${rows.map((r) => r.clear.toFixed(1).padStart(7)).join("")}`);
    }
  }
  // 運搬担当としてのオリネ（操作キャラはカンナ）：カートの積載
  {
    const rows = [];
    for (let L = 1; L <= 5; L++) { const g = new Game(0, [1, 0, 0, L, 0, 0]); rows.push({ L, cart: g.cartCap, tiers: g.aide.tiers }); }
    result.growth.push({ name: "オリネ（運搬担当として）", rows });
    if (!asJson) console.log(`■ オリネ（運搬担当として・操作はカンナ）　カートの積載 ${rows.map((r) => r.cart).join(" / ")}　囲いの段 ${rows.map((r) => r.tiers).join(" / ")}`);
  }
}
if (asJson) console.log(JSON.stringify(result, null, 1));
