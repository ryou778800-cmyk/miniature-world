// Ver.4.4 設計書（docs/spec-ver4.4-draft.md）の数値の目安を確かめるための、粗い流量モデル。
// ゲーム本体ではない。歩く経路や当たり判定は扱わず、「何割の振りが満額で当たるか（e）」だけで腕前を表す。
// 使い方： node docs/spec-ver4.4-sim.mjs
const AXE = [   // 本数＝一振りで倒れる上限、r＝斧の範囲、iv＝振りの間隔（秒）
  { name: "石", n: 1, r: 1.2, iv: 0.60 },
  { name: "木", n: 2, r: 1.8, iv: 0.60 },
  { name: "鉄", n: 5, r: 2.6, iv: 0.55 },
  { name: "鋼", n: 10, r: 3.6, iv: 0.50 },
  { name: "金", n: 20, r: 4.8, iv: 0.45 },
  { name: "伝説", n: 40, r: 7.0, iv: 0.40 },
];
const WOOD = [10, 25];                 // 1本の取れ高：手前の小さな木／奥の大きな木
const SUPPLY = [400, 1733];            // 生え直しで決まる供給の上限（素材/秒）：手前120本÷3秒×10／奥が開いた後は＋160本÷3秒×25
const PICKUP = 2.4;                    // 磁石を買う前の回収の輪
const QUEUE = [
  { id: "木の斧", cost: 50, axe: 1 },
  { id: "鉄の斧", cost: 150, axe: 2 },
  { id: "鋼の斧", cost: 500, axe: 3 },
  { id: "運搬の子", cost: 1200, carrier: 1 },
  { id: "金の斧", cost: 2000, axe: 4 },
  { id: "回収の磁石", cost: 3000, magnet: 1 },
  { id: "★塔の倒壊", tower: 1 },
  { id: "伝説の斧", cost: 15000, axe: 5 },
  { id: "解体の号令", cost: 80000, call: 1 },
];
const CAR_AT = [1000, 3000, 6000, 10000, 15000, 22000, 30000, 40000, 52000, 66000];   // 累計の伐採量がここに届くたびに客車が1両できる
const CAR_HP = [2000, 2000, 2000, 2000, 5000, 5000, 5000, 5000, 8000, 8000];
const LOCO_HP = [3000, 3000, 3000, 6000, 6000, 6000];                                 // 車輪3つ・車体3つ
const RUSH_AT = 150, FINAL_AT = 170, END = 180;

function run(e, startAxe = 0) {
  let t = 0, axe = startAxe, have = 0, total = 0, carrier = 0, magnet = 0, far = 0, qi = 0, busy = 0;
  const dt = 0.05, log = [], swing = () => AXE[axe].n * WOOD[far], y0 = swing();
  let y60 = 0, jumps60 = 0, rushAt = RUSH_AT, carLog = [];
  const income = () => {
    const a = AXE[axe], pick = magnet ? 1 : 0.5 + 0.5 * Math.min(1, PICKUP / a.r);   // 磁石の前は、斧が届く範囲のほうが広いぶん拾い歩きが要る
    return Math.min((a.n / a.iv) * e * pick * WOOD[far], SUPPLY[far]);
  };
  while (t < RUSH_AT) {
    if (t >= 60 && !y60) y60 = swing();
    if (busy > 0) { busy -= dt; t += dt; continue; }
    let q = QUEUE[qi];
    if (q && q.axe != null && q.axe <= axe) { qi++; continue; }        // 持ち越しで済んでいる斧は飛ばす
    if (q && q.tower) {                                                 // 塔まで歩く2秒＋6振り＋倒壊2.5秒。巻き込みで素材1,500
      busy = 2 + 6 * AXE[axe].iv + 2.5; have += 1500; total += 1500; far = 1; log.push([q.id, t + busy]); if (t + busy < 60) jumps60++; qi++; continue;
    }
    if (q && have >= q.cost) {
      have -= q.cost; busy = carrier ? 0.6 : 3.5;                       // 運搬の子が来るまでは工房まで往復する
      if (q.axe != null) { axe = q.axe; if (t + busy < 60) jumps60++; }
      if (q.carrier) carrier = 1; if (q.magnet) magnet = 1;
      log.push([q.id, t + busy]); qi++;
      if (q.call) { rushAt = t + busy; break; }
      continue;
    }
    const inc = income() * dt; have += inc; total += inc; t += dt;
    while (carLog.length < CAR_AT.length && total >= CAR_AT[carLog.length]) carLog.push(Math.round(t));
  }
  // 破壊ラッシュ：一撃のダメージ＝そのときの一振り量。連鎖は当て続けると伸び、的を移るときに (1-e) の確率で切れる
  const cars = CAR_AT.filter((v) => total >= v).length, targets = [...CAR_HP.slice(0, cars), ...LOCO_HP];
  let chain = 0, parts = 0, broken = 0, hp = targets[0], rt = rushAt + 1, a = AXE[axe], d = a.n * WOOD[1], best = 0, finalAt = FINAL_AT;
  while (rt < FINAL_AT && broken < targets.length) {
    rt += a.iv; chain++; best = Math.max(best, chain); hp -= d; parts += (d / 100) * Math.min(3, 1 + 0.05 * chain);
    while (hp <= 0 && broken < targets.length) { broken++; if (broken < targets.length) { hp += targets[broken]; rt += 0.6; if (Math.random() > e) chain = 0; } }
  }
  if (broken === targets.length) finalAt = rt;                           // 全部壊したら、その場で最終崩壊へ
  const rest = targets.slice(broken).reduce((s, v) => s + v, 0) - (broken < targets.length ? targets[broken] - Math.max(hp, 0) : 0);
  const end = Math.min(END, finalAt + 2.5 + 3.5), early = Math.max(0, END - end);
  const fin = (200 * 1.6 + Math.max(0, rest) / 200) * (1 + 0.02 * early);   // 最終崩壊：基本200×ためた強さ（1.0〜2.0、ここでは1.6）＋壊し残しは半額。早じまい1秒ごとに＋2%
  return { e, buys: log.map(([id, tt]) => `${id} ${Math.floor(tt / 60)}:${String(Math.floor(tt % 60)).padStart(2, "0")}`).join(" / "),
    swing: `${y0}→${y60}→${swing()}（${swing() / y0}倍）`, carsAt: carLog.join(","), jumps60, total: Math.round(total), cars, rushAt: Math.round(rushAt), broken: `${broken}/${targets.length}`,
    best, parts: Math.round(parts), fin: Math.round(fin), sum: Math.round(parts + fin), end: Math.round(end) };
}
const avg = (e, s, n = 200) => { let r, sum = 0, mn = 1e9, mx = 0; for (let i = 0; i < n; i++) { r = run(e, s); sum += r.sum; mn = Math.min(mn, r.sum); mx = Math.max(mx, r.sum); } return { ...r, 部品平均: Math.round(sum / n), 部品範囲: `${mn}〜${mx}` }; };
for (const [label, e, s] of [["最短（e=0.85）", 0.85, 0], ["ふつう（e=0.6）", 0.6, 0], ["ゆっくり（e=0.45）", 0.45, 0], ["かなりゆっくり（e=0.3）", 0.3, 0], ["ふつう・開始が木の斧", 0.6, 1], ["ふつう・開始が鉄の斧", 0.6, 2]])
  console.log(label, JSON.stringify(avg(e, s)));
