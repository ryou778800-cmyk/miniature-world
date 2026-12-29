// Ver.4.4 設計書（docs/spec-ver4.4.md）の数値の目安を確かめるための、粗い流量モデル。
// ゲーム本体ではない。歩く経路や当たり判定は扱わず、「振りの何割が満額で当たるか（e）」だけで腕前を表す。
// 使い方： node docs/spec-ver4.4-sim.mjs
const SELL = 0.1;                          // 素材1個の売値（G）。素材10個＝1G
const AXE = [                              // n＝一振りで倒れる本数の上限、y＝1本の取れ高、iv＝振りの間隔（秒）
  { name: "小さな斧", n: 1, y: 10, iv: 0.60 },
  { name: "大型の斧", n: 1, y: 30, iv: 0.55 },
  { name: "魔法の解体斧", n: 6, y: 30, iv: 0.50 },
];
const BAG = [90, 360];                     // 背負い袋の容量（素材）：開始／②のあと
const PRICES = {
  "監査の例示（8→20→50→125→300→750）": [8, 20, 50, 125, 300, 750],
  "本書の確定案（8→20→50→150→450→1800）": [8, 20, 50, 150, 450, 1800],
};
const ITEMS = [
  { id: "①大型の斧", axe: 1 },
  { id: "②大型の背負い袋", bag: 1 },
  { id: "③魔法の解体斧", axe: 2 },
  { id: "④自動回収・運搬設備", auto: 1 },
  { id: "⑤自動加工場", mult: 3 },
  { id: "⑥販売設備の拡張", mult: 3 },
];
const TRIP = 1.7, SELLTIME = 0.6;          // 工房までの往復で歩く秒数、売るのにかかる秒数
const TOWER_AT = 90, RUSH_AT = 150;        // 積み木の塔が倒せるようになる時刻、破壊ラッシュの開始

function run(e, prices, upto = RUSH_AT) {
  const QUEUE = ITEMS.map((q, i) => ({ ...q, cost: prices[i] }));
  let t = 0, axe = 0, bag = 0, auto = 0, mult = 1, g = 0, earned = 0, carry = 0, qi = 0, tower = 0;
  const buys = [], per10 = [], add = (v, at) => { g += v; earned += v; const k = Math.floor(Math.min(at, upto - 0.001) / 10); per10[k] = (per10[k] || 0) + v; };
  const walk = TRIP / (0.5 + 0.5 * e) ;    // 迷う人ほど往復も遅い
  const swingAt0 = AXE[0].n * AXE[0].y;
  let swing60 = 0;
  const tryBuy = () => { while (qi < QUEUE.length && g >= QUEUE[qi].cost) { const q = QUEUE[qi++]; g -= q.cost; if (q.axe) axe = q.axe; if (q.bag) bag = q.bag; if (q.auto) auto = 1; if (q.mult) mult *= q.mult; buys.push([q.id, t]); t += 0.8; } };   // 買うのはボタン1回（0.8秒は気づいて押すまで）
  while (t < upto) {
    if (t >= 60 && !swing60) swing60 = AXE[axe].n * AXE[axe].y;
    if (!tower && t >= TOWER_AT && qi >= 4) { tower = 1; t += 2 + 6 * AXE[axe].iv + 2.5; add(400 * SELL * mult, t); tryBuy(); continue; }   // 塔：歩く2秒＋6振り＋倒壊2.5秒。巻き込みで素材400
    const a = AXE[axe], per = a.n * a.y, eff = tower ? Math.min(1, e + 0.2) : e;                                                            // 塔のあとは大型素材があるので当てやすい
    if (auto) { const dt = 0.1; add((per / a.iv) * eff * SELL * mult * dt, t); t += dt; tryBuy(); continue; }                              // ④のあと：切ったぶんがそのまま売れる
    // ④の前：袋がいっぱいになるか、売れば次が買えるところまで切って、工房へ往復する
    const need = qi < QUEUE.length ? Math.max(0, (QUEUE[qi].cost - g) / (SELL * mult)) : 1e9;
    const target = Math.min(BAG[bag], Math.max(per, Math.ceil(need / per) * per));
    const swings = Math.ceil(target / (per * eff));
    t += swings * a.iv; carry = Math.min(BAG[bag], swings * per * eff);
    t += walk / 2 + SELLTIME; add(carry * SELL * mult, t); carry = 0; tryBuy(); t += walk / 2;
  }
  return { buys, per10: per10.map((v) => +(v / 10).toFixed(1)), earned: Math.round(earned), left: Math.round(g), swing: [swingAt0, swing60, AXE[axe].n * AXE[axe].y], mult };
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
for (const [name, prices] of Object.entries(PRICES)) for (const [label, e] of [["最短（e=0.85）", 0.85], ["ふつう（e=0.6）", 0.6], ["ゆっくり（e=0.45）", 0.45], ["かなりゆっくり（e=0.3）", 0.3]]) {
  const r = run(e, prices);
  console.log(`\n■ ${name}／${label}`);
  console.log("  購入：" + r.buys.map(([id, t]) => `${id} ${mmss(t)}`).join(" / "));
  console.log("  60秒までの購入回数：" + r.buys.filter(([, t]) => t <= 60).length);
  console.log(`  一振りの伐採量（開始→1:00→2:30）：${r.swing.join(" → ")}（${r.swing[2] / r.swing[0]}倍）　売値の倍率：×${r.mult}`);
  console.log("  10秒ごとのG/秒：" + r.per10.join(" "));
  console.log(`  2:30までの売上：${r.earned}G　2:30時点の所持：${r.left}G`);
  const last = r.buys.find(([id]) => id.startsWith("⑥"));
  console.log(last ? `  ⑥のあと、2:30まで買う物のない時間：${Math.round(RUSH_AT - last[1])}秒　／　⑥を買った時点で破壊を始めた場合の破壊の長さ：${Math.round(RUSH_AT - last[1]) + 30}秒` : "  ⑥には届かない");
}
