// リーダー向けの画面(フォロー・試算・分析・レポート・委任の申請・系列向けセミナー/お知らせ)。部品(h, api, ok, lockBox など)は app.html のものを使う。
// 試算の計算はサーバー(portal/rankplan.py)。この画面は仮の入力を送って結果を表示するだけ(保存しない)。
const LEAD = {};
// 試算の共通部品(ホームの「次のランクの目安」と #rsim #psim #ssim で同じ見た目)。計算はサーバー(portal/rankplan.py)だけで行い、ここは表示だけ
const SIM = {
  ul: a => h('ul', {style: 'margin:4px 0 0;padding-left:20px'}, a.map(x => h('li', {}, x))),
  blk: (t, ...k) => h('div', {class: 'simblk'}, h('h3', {}, t), k),
  kv: (l, v) => h('div', {class: 'simkv'}, h('span', {}, l), h('b', {}, v)),
  na: () => h('span', {class: 'na'}, '未取得'),
  rank: v => v ? h('span', {'data-noi18n': ''}, v) : SIM.na(),
  pt: v => v == null ? SIM.na() : v + '点',
  keep: () => h('div', {class: 'warn', role: 'note'}, h('b', {}, 'この試算は保存されません。'), h('span', {}, '参考の値で、受け取りを約束するものではありません。')),
  demo: () => h('p', {class: 'warn'}, 'デモ版では、はじめの入力の結果だけ見られます。入力を変えても結果は変わりません。'),
  hold: a => a && a.length ? h('div', {class: 'simhold'}, h('b', {}, '判定保留'), SIM.ul(a)) : null,
  src: r => h('small', {class: 'tip'}, '公式資料', h('span', {'data-noi18n': ''}, ': Compensation Plan ' + r.version + ' / p.' + r.page + ' / ' + r.checked + ' / ' + r.currency)),
  rules: rs => rs.map(r => h('div', {class: 'simrule'}, h('div', {class: 'row'}, h('b', {}, r.name), r.enabled ? null : h('span', {class: 'badge c'}, '計算していません')), SIM.src(r),
    r.enabled ? [h('small', {class: 'tip'}, '対象の期間', '： ', r.period), h('small', {class: 'tip'}, '上限・条件', '： ', r.cap), h('small', {class: 'tip'}, '端数', '： ', r.rounding)]
      : [h('small', {class: 'tip'}, r.message), h('small', {class: 'tip'}, '確認できなかった点', '： ', r.unclear)])),
  // 仮定／足りない情報／公式の根拠。c = {assumptions, missing, hold, rules}
  foot: (c, open) => { const dt = (t, ...k) => h('details', open ? {open: ''} : {}, h('summary', {}, t), k), r0 = c.rules[0];
    return h('div', {}, [SIM.hold(c.hold), SIM.blk('仮定', dt('この計算で置いた仮定（' + c.assumptions.length + '件）', SIM.ul(c.assumptions))), SIM.blk('足りない情報', dt('確かめられていないこと（' + c.missing.length + '件）', SIM.ul(c.missing))),
      SIM.blk('公式の根拠', h('p', {style: 'margin:0'}, '出典・版・確認日・通貨', h('span', {'data-noi18n': ''}, ': Compensation Plan ' + r0.version + ' / ' + r0.checked + ' / ' + r0.currency)), h('p', {class: 'dim', style: 'margin:4px 0'}, 'ランクや報酬の判定は公式マイページが正です。'),
        dt('使った規則（' + c.rules.length + '件）', SIM.rules(c.rules)))]); },
  tabs: cur => { const t = [['ssim', 'strategy_sim', 'ランク'], ['rsim', 'reward_sim', '報酬'], ['psim', 'placement_sim', '仮想配置']].filter(x => ok(x[1]));
    return t.length > 1 ? h('div', {class: 'seg', role: 'tablist', style: 'margin:0'}, t.map(([k, , l]) => h('button', {class: k === cur ? '' : 'sub', role: 'tab', 'aria-selected': String(k === cur), on: {click: () => { location.hash = k; }}}, l))) : null; },
  // 入力のたびにサーバーで計算し直す(少し待ってまとめて送る。古い応答は捨てる)。公開デモでは写し取った結果が返る
  live: (path, get, paint, out) => { let t, n = 0; return () => { clearTimeout(t); t = setTimeout(async () => { const k = ++n;
    try { const c = await api(path, {method: 'POST', json: get()}); if (c && k === n) paint(c, !!c.demo); } catch (e) { if (e.name !== 'AbortError' && k === n) out.replaceChildren(h('p', {class: 'err'}, '計算できませんでした。少し待ってから、もう一度お試しください。')); } }, 200); }; },
};
// 14機能の入口。4つの見出し(フォロー・戦略・分析・運営)。[ハッシュ, 機能キー, 名前, 説明]。ホーム・検索(#find)もこの一覧を使う
const LEAD_G = [['フォロー', [['follow', 'new_member_follow', '新規メンバーのフォロー', '入って30日以内の人と声かけの記録'], ['follow/all', 'branch_follow', '系列のフォロー', '配下の全員のフォロー記録']]],
  ['戦略', [['rsim', 'reward_sim', '報酬シミュレーション', '仮の数字で規定額を試算'], ['psim', 'placement_sim', '配置シミュレーション', '未配置の人を左右に置いた場合'], ['ssim', 'strategy_sim', '戦略シミュレーション', '人数を増やすとどのランクに届くか']]],
  ['分析', [['leaders', 'leader_analytics', 'リーダー分析', '配下を持つ人ごとの動き'], ['cands', 'rank_candidates', 'ランク候補者', '次のランクが近い人'], ['compare', 'branch_compare', '系列の比較', '直紹介の系列どうしを比べる'], ['integ', 'integrated_analytics', '統合分析', 'ランク・プラン・登録月の内訳'], ['exec', 'executive_dashboard', '経営ダッシュボード', '全体の状況と対応が必要な人'], ['reports', 'advanced_reports', '高度なレポート', '配下の一覧をCSVで出力']]],
  ['運営', [['deleg', 'delegation_request', '委任の申請', '系列向けの配信などの権限を申請'], ['bevent', 'branch_event_manage', '系列のセミナー管理', '自分の系列向けのセミナー'], ['bnotice', 'branch_notice', '系列へのお知らせ', '自分の系列へのお知らせ配信']]]];
const LEAD_ON = () => LEAD_G.some(g => g[1].some(i => ok(i[1])));   // リーダー機能が1つでも解禁されているか
(() => {
const back = () => h('a', {class: 'btn sub', href: '#lead'}, '← リーダー機能へ');
const nm = v => h('b', {'data-noi18n': ''}, v || '-');
const rk = v => h('span', {class: 'badge', 'data-noi18n': ''}, v || '-');
const usd = v => '$' + (Math.round(v * 100) / 100).toLocaleString('en-US');
const tbl = (heads, rows) => h('div', {class: 'scroll'}, h('table', {}, h('tr', {}, heads.map(x => h('th', {}, x))), rows.map(r => h('tr', {}, r.map(x => h('td', {}, x))))));
const num = (v, min = 0, max = 9999) => { const e = h('input', {type: 'number', min, max, value: v, inputmode: 'numeric', style: 'width:110px;margin:0'}); return e; };
const val = e => Math.max(+e.min || 0, Math.min(+e.max || 9999, Math.floor(+e.value || 0)));
const note = t => h('p', {class: 'dim', style: 'margin-top:10px'}, t);
const tile = (l, v, sub) => h('div', {class: 'tile'}, h('small', {}, l), h('div', {class: 'num'}, v == null ? h('span', {class: 'na'}, '未取得') : String(v)), sub ? h('small', {class: 'tip'}, sub) : null);
const bars = (rows, noi) => { const mx = Math.max(1, ...rows.map(r => r.n)); return rows.map(r => h('div', {style: 'margin:6px 0'}, h('div', {class: 'row', style: 'justify-content:space-between'}, h('span', noi ? {'data-noi18n': ''} : {}, r.key), h('b', {}, r.n + '人')), h('div', {class: 'bar'}, h('i', {style: 'width:' + Math.round(100 * r.n / mx) + '%'})))); };
const STL = {active: '有効', suspended: '停止', cancelled: '退会'};
// 解禁されていなければ、その機能の案内を出して止める
const gate = async (m, key) => { await feats(); if (ok(key)) return true; m.replaceChildren(back(), h('div', {style: 'height:12px'}), lockBox(key)); return false; };
const f = (l, e) => h('label', {class: 'row', style: 'justify-content:space-between;min-height:48px;border-bottom:1px solid #eef2f5'}, h('span', {style: 'flex:1 1 0'}, l), e);

LEAD.lead = async m => {
  await feats();
  const n = LEAD_G.reduce((a, g) => a + g[1].filter(i => ok(i[1])).length, 0);
  m.replaceChildren(backMore(), h('h2', {style: 'margin:16px 0 4px'}, 'リーダー機能'), h('p', {class: 'dim', style: 'margin:0 0 4px'}, '使える機能 ' + n + '個 ／ 全14個。', '機能の名前は、ホームの検索からも探せます。'),
    ...LEAD_G.map(([t, items]) => h('div', {}, h('h2', {style: 'margin:18px 0 0;font-size:17px'}, t), h('div', {class: 'quicks', style: 'margin-top:8px'}, items.map(([hash, key, label, sub]) => {
      const f = FM[key] || {}, on = ok(key);
      return h('a', {class: 'quick', href: '#' + hash, style: on ? '' : 'opacity:.6'}, h('b', {}, label), h('small', {}, on ? sub : (f.min_rank || '') + ' から利用できます'));
    })))), (w => w.length ? h('div', {}, h('h2', {style: 'margin:18px 0 0;font-size:17px'}, '準備中の機能'), h('p', {class: 'dim', style: 'margin:4px 0 0'}, '権利の確認が済んだ素材の登録を待っています。登録されるまで、この機能は使えません。'), h('div', {class: 'quicks', style: 'margin-top:8px'}, w.map(f => h('div', {class: 'quick', style: 'opacity:.7'}, h('b', {}, f.label), h('small', {}, f.desc), h('small', {style: 'display:block'}, '準備中（素材の登録待ち）'))))) : null)(Object.values(FM).filter(f => f.implemented === false)),
    note('利用できる機能は、公式データのランクで決まります。「委任が必要」な機能は、運営の承認があるときだけ使えます。'));
};

LEAD.follow = async (m, sub) => {
  const all = sub === 'all'; if (!await gate(m, all ? 'branch_follow' : 'new_member_follow')) return;
  const d = await api('/api/lead/follow?scope=' + (all ? 'all' : 'new')), re = () => LEAD.follow(m, sub);
  const row = x => {
    const f = x.follow || {}, st = sel([['todo', '未対応'], ['done', '声かけ済み'], ['hold', '保留']], f.status || 'todo'), nt = inp('メモ（自分だけが見られます）', f.note || ''), du = inp('', f.next_due || '', 'date');
    st.style.cssText = 'width:auto;margin:0'; du.style.cssText = 'width:auto;margin:0'; du.setAttribute('aria-label', '次回の予定日');
    return h('div', {class: 'ev'}, h('div', {class: 'row'}, nm(x.name), rk(x.rank), h('span', {class: 'badge', 'data-noi18n': ''}, x.plan || '-'), x.status !== 'active' ? h('span', {class: 'badge c'}, STL[x.status] || x.status) : null,
        h('small', {class: 'dim'}, '登録日(米時間) ' + x.join_date + '（' + x.days + '日前）')),
      h('div', {class: 'row'}, x.sponsor ? h('small', {class: 'dim'}, ['紹介者 ', h('span', {'data-noi18n': ''}, x.sponsor)]) : h('small', {class: 'dim'}, '直紹介'), x.placed === false ? h('small', {class: 'err'}, '未配置（期限の目安 ' + x.place_due + '）') : x.placed ? h('small', {class: 'ok'}, '配置済み') : null),
      nt, h('div', {class: 'row'}, st, du, h('button', {class: 'sub', on: {click: e => busy(e.target, async () => { await api('/api/lead/follow', {method: 'POST', json: {member: x.id, status: st.value, note: nt.value, next_due: du.value || null}}); e.target.textContent = '保存しました'; })}}, '保存')));
  };
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, all ? '系列のフォロー' : '新規メンバーのフォロー'),
    d.can_all ? h('div', {class: 'seg', style: 'margin-bottom:10px'}, h('button', {class: all ? 'sub' : '', on: {click: () => { location.hash = 'follow'; }}}, '新規（' + d.days + '日以内）'), h('button', {class: all ? '' : 'sub', on: {click: () => { location.hash = 'follow/all'; }}}, '全員')) : null,
    h('p', {class: 'dim'}, d.note), d.members.length ? d.members.map(row) : h('p', {class: 'dim'}, all ? '配下の人はまだいません。' : d.days + '日以内に入った人はいません。'),
    d.total > d.members.length ? note('先頭の' + d.members.length + '人を表示しています（全' + d.total + '人）。') : null));
};

LEAD.rsim = async m => {
  if (!await gate(m, 'reward_sim')) return; const d = await api('/api/lead/sim/reward'), o = d.calc.official;
  const ropt = d.ranks.map(r => [r, r]), rank = sel([['', 'ランクなし'], ...ropt], d.calc.hypo.rank || ''), below = sel([['', 'ランクなし'], ...ropt], ''), out = h('div', {});
  rank.setAttribute('data-noi18n', ''); below.setAttribute('data-noi18n', '');
  const I = {elite: num(0), turbo: num(0), vip: num(0), fast: num(0, 0, d.fast_start.max_times), team_elite: num(0), team_turbo: num(0)}, PL = {elite: 'Elite', turbo: 'Turbo', vip: 'VIP'};
  const paint = (c, demo) => { const r = c.result, line = (l, x, sub) => h('tr', {}, h('td', {}, l, sub ? h('small', {class: 'tip', 'data-noi18n': ''}, sub) : null), h('td', {style: 'text-align:right;white-space:nowrap'}, x));
    const who = {own: '（自分の登録）', team: '（配下の人の登録・差額）'};
    out.replaceChildren(SIM.blk('結果（参考）', demo ? SIM.demo() : null, h('table', {}, h('tr', {}, h('th', {colspan: 2}, '1回かぎりの報酬（規定額 × 仮の件数）')),
      r.once.map(x => line([x.name, who[x.who] || ''], usd(x.usd), x.parts.filter(p => p.n).map(p => PL[p.plan] + ' ' + p.n + ' × ' + usd(p.unit_usd)).join(' ＋ '))),
      h('tr', {}, h('td', {}, h('b', {}, '小計')), h('td', {style: 'text-align:right'}, h('b', {}, usd(r.once_total_usd)))),
      h('tr', {}, h('th', {colspan: 2}, 'デュアルチームの継続報酬の規定額（参考）')),
      r.residual ? [line('1日の規定額', usd(r.residual.daily_usd)), line('30日換算（参考）', usd(r.residual.monthly_usd))] : line('ランクなしのため、対象になりません', '-')),
      h('p', {class: 'dim'}, '継続報酬は毎日のランクで決まり、たまった額が $' + r.residual_min_usd + ' 以上になると支払われます。30日換算は参考で、支払いを約束するものではありません。'),
      h('p', {class: 'dim'}, 'カーボーナスは、条件を満たした月に上限 $' + r.car_max_usd + ' までです。受け取れる額ではないため、この試算の金額には入れていません。車種などの条件があります。'),
      c.hypo.rank && d.disclosure[c.hypo.rank] ? h('p', {class: 'warn', style: 'margin-top:12px'}, '公式の収入開示（2025年版）では、' + c.hypo.rank + ' の方が1年間に実際に受け取った額の中央値は ' + usd(d.disclosure[c.hypo.rank]) + ' です。試算の金額どおりになるとは限りません。') : null),
      SIM.blk('計算していない報酬', SIM.rules(r.excluded)), SIM.foot(c, true)); };
  const go = SIM.live('/api/lead/sim/reward', () => ({rank: rank.value, below_rank: below.value, ...Object.fromEntries(Object.entries(I).map(([k, e]) => [k, val(e)]))}), paint, out);
  m.replaceChildren(h('div', {class: 'row'}, back(), SIM.tabs('rsim')), h('section', {style: 'margin-top:12px'}, h('h2', {}, '報酬シミュレーション'), SIM.keep(),
    SIM.blk('公式データ（初期値）', SIM.kv('現在のランク', SIM.rank(o.rank)), SIM.kv('最高ランク', SIM.rank(o.life_rank))),
    SIM.blk('あなたが入れる仮の数字', fld('ランク（仮定）', rank), f('自分で登録した Elite の人数', I.elite), f('自分で登録した Turbo の人数', I.turbo), f('自分で登録した VIP の人数', I.vip), f('ファストスタートを達成した回数（最大' + d.fast_start.max_times + '回）', I.fast),
      f('配下の人が登録した Elite の人数', I.team_elite), f('配下の人が登録した Turbo の人数', I.team_turbo), fld('その登録をした人から自分までの間で、いちばん高いランク（仮定）', below)), out));
  m.querySelectorAll('input,select').forEach(e => e.addEventListener('input', go)); paint(d.calc);
};

LEAD.psim = async m => {
  if (!await gate(m, 'placement_sim')) return; const d = await api('/api/lead/sim/placement'), free = d.unplaced.filter(x => !x.side), fixed = d.unplaced.filter(x => x.side), pick = new Map(free.map(x => [x.id, d.calc.hypo.picks[x.id] || 'L'])), out = h('div', {}), list = h('div', {});
  const paint = (c, demo) => { const r = c.result, o = c.official, n = r.next, pts = (v, b) => v == null ? SIM.na() : v + '点（今 ' + b + '点）', need = v => v == null ? '判定保留' : v ? 'あと' + v + '点' : '条件を満たします';
    out.replaceChildren(SIM.blk('結果（参考）', demo ? SIM.demo() : null, tbl(['', '左', '右'], [['人数', r.left + '人（今 ' + o.left + '人）', r.right + '人（今 ' + o.right + '人）'], ['ポイント', pts(r.left_points, o.left_points), pts(r.right_points, o.right_points)],
      ...(n && n.dt_need_each ? [[['次のランク ', h('span', {'data-noi18n': ''}, n.rank), ' に必要（左右それぞれ ' + n.dt_need_each + '点）'], need(n.dt_short_left), need(n.dt_short_right)]] : [])]),
      n && !n.dt_need_each ? h('p', {class: 'dim'}, ['次のランク ', h('b', {'data-noi18n': ''}, n.rank), ' の条件は、エンロールポイントだけです（バイナリの条件はありません）。']) : null), SIM.foot(c, true)); };
  const go = SIM.live('/api/lead/sim/placement', () => ({picks: Object.fromEntries(pick)}), paint, out);
  const draw = () => list.replaceChildren(...free.map(x => { const s = sel([['L', '左'], ['R', '右']], pick.get(x.id)); s.style.cssText = 'width:auto;margin:0'; s.setAttribute('aria-label', '置く側'); s.addEventListener('change', () => { pick.set(x.id, s.value); go(); });
    return h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, nm(x.name), h('small', {class: 'dim'}, ' ' + x.points + '点・期限の目安 ' + x.place_due)), s); }));
  const setAll = fn => { free.forEach((x, i) => pick.set(x.id, fn(i))); draw(); go(); }, o = d.calc.official;
  m.replaceChildren(h('div', {class: 'row'}, back(), SIM.tabs('psim')), h('section', {style: 'margin-top:12px'}, h('h2', {}, '配置シミュレーション'), SIM.keep(), h('p', {class: 'dim'}, 'この画面の中だけの試算で、実際の配置やデータは変わりません。'),
    SIM.blk('公式データ（初期値）', SIM.kv('現在のランク', SIM.rank(o.rank)), SIM.kv('最高ランク', SIM.rank(o.life_rank)), SIM.kv('バイナリの人数', '左 ' + o.left + '人 ／ 右 ' + o.right + '人'), SIM.kv('バイナリの左のポイント', SIM.pt(o.left_points)), SIM.kv('バイナリの右のポイント', SIM.pt(o.right_points)),
      fixed.length ? h('details', {}, h('summary', {}, '入る側が決まっている未配置の人（' + fixed.length + '人）'), fixed.map(x => h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, nm(x.name), h('small', {class: 'dim'}, ' ' + x.points + '点')), h('span', {class: 'badge'}, x.side === 'L' ? '左' : '右')))) : null),
    SIM.blk('あなたが入れる仮の数字', free.length ? [h('p', {}, '左右を選べる人（' + free.length + '人）'), h('div', {class: 'row', style: 'margin-bottom:8px'}, h('button', {class: 'sub', on: {click: () => setAll(() => 'L')}}, 'すべて左'), h('button', {class: 'sub', on: {click: () => setAll(() => 'R')}}, 'すべて右'), h('button', {class: 'sub', on: {click: () => setAll(i => i % 2 ? 'R' : 'L')}}, '交互に置く')), list] : h('p', {class: 'dim'}, '左右を選べる未配置の人はいません。')), out));
  draw(); paint(d.calc);
};

LEAD.ssim = async m => {
  if (!await gate(m, 'strategy_sim')) return; const d = await api('/api/lead/sim/strategy'), adds = d.legs.map(() => num(0, 0, 999)), nl = num(0, 0, 50), np = num(1, 1, 999), la = num(0, 0, 9999), ra = num(0, 0, 9999), out = h('div', {}), o = d.calc.official;
  const paint = (c, demo) => { const r = c.result, n = r.next, row = (l, v) => h('tr', {}, h('td', {}, l), h('td', {}, v)), sh = (v, e) => v == null ? '判定保留' : v > 0 ? 'あと' + v + '点' + (e ? '（Elite 約' + e + '人分）' : '') : '条件を満たします';
    out.replaceChildren(SIM.blk('結果（参考）', demo ? SIM.demo() : null, h('table', {}, row('条件を満たすランクの目安', r.reach ? h('b', {'data-noi18n': ''}, r.reach) : 'ランクなし'),
      row('そのランクの継続報酬の規定額（参考）', r.residual ? '1日 ' + usd(r.residual.daily_usd) + '・30日換算 ' + usd(r.residual.monthly_usd) : '-'),
      row('エンロールポイントの合計', r.et_total + '点（' + r.leg_count + '系列）'), row('バイナリのポイント', ['左 ', SIM.pt(r.left), ' ／ 右 ', SIM.pt(r.right)]),
      ...(n ? [row(['次のランク ', h('b', {'data-noi18n': ''}, n.rank), ' のエンロールポイント'], sh(n.et_short, n.et_short_elite) + '。1系列で数えられるのは ' + n.et_cap + '点まで'),
        ...(n.dt_need_each ? [row('次のランクのバイナリ（左右それぞれ ' + n.dt_need_each + '点）', '左 ' + sh(n.dt_short_left) + ' ／ 右 ' + sh(n.dt_short_right))] : [])] : []),
      row('カーボーナスの条件（' + r.car.et_need + '点・1系列 ' + r.car.et_cap + '点まで）', sh(r.car.et_short, r.car.et_short_elite))),
      h('p', {class: 'dim'}, 'ここに出るランクは条件に当てはめた目安で、あなたの現在のランクとは別のものです。カーボーナスは条件を満たした月に上限 $' + r.car.max_usd + ' までで、受け取れる額ではありません。')), SIM.foot(c, true)); };
  const go = SIM.live('/api/lead/sim/strategy', () => ({adds: adds.map(val), new_legs: val(nl), new_size: val(np), left_add: val(la), right_add: val(ra)}), paint, out);
  m.replaceChildren(h('div', {class: 'row'}, back(), SIM.tabs('ssim')), h('section', {style: 'margin-top:12px'}, h('h2', {}, '戦略シミュレーション'), SIM.keep(), h('p', {class: 'dim'}, '系列ごとに Elite 会員が何人増えたら、どのランクの条件に届くかを試せます。1人＝6点で計算します。'),
    SIM.blk('公式データ（初期値）', SIM.kv('現在のランク', SIM.rank(o.rank)), SIM.kv('最高ランク', SIM.rank(o.life_rank)), SIM.kv('バイナリの左のポイント', SIM.pt(o.left_points)), SIM.kv('バイナリの右のポイント', SIM.pt(o.right_points)), SIM.kv('系列の数', d.legs.length + '系列')),
    SIM.blk('あなたが入れる仮の数字', h('p', {}, '今の系列に増やす人数'), d.legs.length ? d.legs.map((l, i) => f([h('span', {'data-noi18n': ''}, l.name), ' の系列（今 ' + l.points + '点）'], adds[i])) : h('p', {class: 'dim'}, '系列はまだありません。'),
      h('p', {style: 'margin-top:10px'}, '新しい系列'), f('新しく作る系列の数', nl), f('その系列1つあたりの人数', np), h('p', {style: 'margin-top:10px'}, 'バイナリに増やす人数'), f('左に増やす人数', la), f('右に増やす人数', ra)), out));
  m.querySelectorAll('input').forEach(e => e.addEventListener('input', go)); paint(d.calc);
};

LEAD.leaders = async m => {
  if (!await gate(m, 'leader_analytics')) return; const d = await api('/api/lead/leaders');
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, 'リーダー分析（' + d.total + '人）'), d.leaders.length ? tbl(['名前', 'ランク', '段', '直紹介', '配下', '有効', d.days + '日以内の新規', 'ポイント'],
    d.leaders.map(x => [nm(x.name), rk(x.rank), x.depth, x.direct + '人', x.team + '人', x.active + '人', x.new + '人', x.points + '点'])) : h('p', {class: 'dim'}, '配下を持つ人はまだいません。'), note(d.note)));
};

LEAD.cands = async m => {
  if (!await gate(m, 'rank_candidates')) return; const d = await api('/api/lead/candidates');
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, 'ランク候補者（' + d.total + '人）'), d.candidates.length ? d.candidates.map(x => { const n = x.next, pc = Math.round(100 * n.et_counted / n.et_need);
    return h('div', {class: 'ev'}, h('div', {class: 'row'}, nm(x.name), rk(x.rank), h('span', {}, '→'), h('b', {'data-noi18n': ''}, n.rank)), h('div', {class: 'bar', style: 'margin:8px 0'}, h('i', {style: 'width:' + pc + '%'})),
      h('small', {class: 'dim'}, 'エンロールポイント ' + n.et_counted + ' ／ ' + n.et_need + '点。' + (n.et_short ? 'あと' + n.et_short + '点（Elite 約' + x.people_short + '人分）' : '条件を満たしています') + (n.dt_need_each ? '。バイナリは' + (n.dt_short == null ? '未取得' : n.dt_short ? 'あと' + n.dt_short + '点' : '条件を満たしています') : ''))); }) : h('p', {class: 'dim'}, '候補の人はまだいません。'), note(d.note)));
};

LEAD.compare = async m => {
  if (!await gate(m, 'branch_compare')) return; const d = await api('/api/lead/compare'), mx = Math.max(1, ...d.series.map(x => x.points));
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, '系列の比較（' + d.series.length + '系列）'), d.series.length ? [d.series.map(x => h('div', {style: 'margin:8px 0'}, h('div', {class: 'row', style: 'justify-content:space-between'}, h('span', {}, nm(x.name), ' ', rk(x.rank)), h('b', {}, x.points + '点')), h('div', {class: 'bar'}, h('i', {style: 'width:' + Math.round(100 * x.points / mx) + '%'})))),
    h('div', {style: 'height:10px'}), tbl(['系列', '人数', '有効', 'Qualified', d.days + '日以内の新規', '停止', '退会', 'ランク保有者', '深さ'], d.series.map(x => [nm(x.name), x.total + '人', x.active + '人', x.qualified + '人', x.new + '人', x.suspended + '人', x.cancelled + '人', x.ranked + '人', x.depth + '段']))] : h('p', {class: 'dim'}, '系列はまだありません。'), note(d.note)));
};

LEAD.integ = async m => {
  if (!await gate(m, 'integrated_analytics')) return; const d = await api('/api/lead/integrated'), sec = (t, rows, noi) => h('section', {}, h('h2', {}, t), rows.length ? bars(rows, noi) : h('p', {class: 'dim'}, 'データがありません'));
  m.replaceChildren(back(), h('div', {class: 'grid four', style: 'margin:12px 0'}, tile('配下の人数', d.total), tile('有効', d.active), tile('Qualified', d.qualified), tile('停止', d.suspended), tile('退会', d.cancelled), tile('エンロールポイント', d.points), tile('バイナリ左', d.left_points), tile('バイナリ右', d.right_points)),
    sec('最高ランクの内訳', d.by_rank, true), sec('プランの内訳', d.by_plan, true), sec('登録月ごとの人数（直近12か月）', d.by_month, true), sec('段ごとの人数', d.by_depth), note(d.note));
};

LEAD.exec = async m => {
  if (!await gate(m, 'executive_dashboard')) return; const d = await api('/api/lead/executive'), n = d.next;
  const lst = (t, total, rows, f) => h('section', {}, h('h2', {}, t + '（' + total + '人）'), rows.length ? rows.map(f) : h('p', {class: 'dim'}, '該当する人はいません。'), total > rows.length ? h('small', {class: 'dim'}, 'ほか' + (total - rows.length) + '人') : null);
  m.replaceChildren(back(), h('div', {class: 'grid four', style: 'margin:12px 0'}, tile('配下の人数', d.team), tile('アクティブ率', d.active_rate + '%', '有効 ' + d.active + '人'), tile('Qualified の割合', d.qualified_rate + '%', d.qualified + '人'), tile('7日以内の新規', d.new7),
      tile('30日以内の新規', d.new30, 'その前の30日は ' + d.prev30 + '人'), tile('ランク保有者', d.ranked), tile('系列の数', d.series, d.top_series_pct == null ? null : '最大の系列がポイントの ' + d.top_series_pct + '%'), tile('エンロールポイント', d.points)),
    h('section', {}, h('h2', {}, '自分の次のランク（参考）'), n ? h('p', {}, h('b', {'data-noi18n': ''}, n.rank), ' まで、エンロールポイント ' + (n.et_short ? 'あと' + n.et_short + '点' : 'は条件を満たしています') + (n.dt_need_each ? '。バイナリは' + (n.dt_short == null ? '未取得' : n.dt_short ? 'あと' + n.dt_short + '点' : '条件を満たしています') : '')) : h('p', {}, 'いちばん上のランクです。'),
      h('p', {class: 'dim'}, 'バイナリ 左 ' + (d.left_points == null ? '未取得' : d.left_points + '点') + ' ／ 右 ' + (d.right_points == null ? '未取得' : d.right_points + '点'))),
    lst('配置の期限が近い人', d.unplaced_total, d.unplaced, x => h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, nm(x.name)), h('small', {class: x.days_left <= 7 ? 'err' : 'dim'}, x.days_left < 0 ? '期限を過ぎています' : 'あと' + x.days_left + '日（' + x.place_due + '）'))),
    lst('ランクが近い人', d.candidates_total, d.candidates, x => h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, nm(x.name)), h('small', {class: 'dim'}, ['次は ', h('span', {'data-noi18n': ''}, x.next)]))),
    lst('停止中の人', d.suspended_total, d.suspended, x => h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, nm(x.name)))), note(d.note));
};

LEAD.reports = async m => {
  if (!await gate(m, 'advanced_reports')) return;
  const dl = (kind, name) => h('button', {on: {click: e => busy(e.target, async () => { const r = await fetch('/api/lead/report.csv?kind=' + kind, SITE); if (!r.ok) throw new Error('出力できませんでした'); const a = h('a', {href: URL.createObjectURL(await r.blob()), download: name}); document.body.append(a); a.click(); a.remove(); })}}, 'CSVをダウンロード');
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, '高度なレポート'), h('p', {class: 'dim'}, '自分の配下の一覧を、表計算ソフトで開ける形式（CSV）で出力します。出力したことは記録に残ります。'),
    h('div', {class: 'ev'}, h('b', {}, '配下の一覧'), h('p', {class: 'dim'}, 'ID・氏名・ランク・プラン・状態・登録日(米時間)・系列・紹介者・配下の人数・ポイント'), dl('members', 'team_members.csv')),
    h('div', {class: 'ev'}, h('b', {}, '系列ごとの集計'), h('p', {class: 'dim'}, '直紹介の系列ごとの人数・有効・Qualified・ポイント・新規・停止・退会'), dl('series', 'team_series.csv')),
    h('div', {class: 'warn', style: 'margin-top:12px'}, '出力したファイルには会員の氏名が入ります。自分の活動のためだけに使い、他の人に渡したり、公開の場所に置いたりしないでください。')));
};

LEAD.deleg = async m => {
  if (!await gate(m, 'delegation_request')) return; const d = await api('/api/lead/delegation'), re = () => LEAD.deleg(m), k = sel(d.keys.map(x => [x.key, x.label])), rs = ta('申請の理由（例: 系列の勉強会を毎週開くため）');
  const ST = {pending: '審査中', approved: '承認', rejected: '見送り'};
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, '委任の申請'), h('p', {class: 'dim'}, '系列向けの機能は、運営の承認があるときだけ使えます。承認されると、期限つきで使えるようになります。'),
    d.keys.map(x => h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, h('b', {}, x.label), h('small', {class: 'dim'}, ' ' + x.desc)), h('span', {class: x.allowed ? 'ok' : 'dim'}, x.allowed ? '利用できます' : '未承認'))),
    h('h2', {style: 'margin-top:14px'}, '申請する'), fld('申請する機能', k), rs, h('button', {on: {click: e => busy(e.target, async () => { await api('/api/lead/delegation', {method: 'POST', json: {key: k.value, reason: rs.value}}); re(); })}}, '申請を送る')),
    h('section', {}, h('h2', {}, '申請の履歴'), d.requests.length ? d.requests.map(r => h('div', {class: 'ev'}, h('div', {class: 'row'}, h('b', {}, r.label), h('span', {class: 'badge' + (r.status === 'rejected' ? ' c' : '')}, ST[r.status]), h('small', {class: 'dim'}, jdt(r.at))), h('small', {class: 'dim', 'data-noi18n': ''}, r.reason))) : h('p', {class: 'dim'}, 'まだ申請はありません')));
};

LEAD.bevent = async m => {
  if (!await gate(m, 'branch_event_manage')) return; const l = await api('/api/lead/events'), re = () => LEAD.bevent(m), t = inp('タイトル'), st = inp('', '', 'datetime-local'), en = inp('', '', 'datetime-local'), z = inp('参加用のアドレス（https://…）'), cap = num(100, 1, 10000), kd = sel(Object.entries(EK));
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, '系列のセミナー管理'), h('p', {class: 'dim'}, 'ここで作ったセミナーは、自分と自分の配下の人だけに表示されます。日時は日本時間で入力します。'),
    fld('タイトル', t), fld('開始', st), fld('終了', en), fld('種別', kd), fld('参加用のアドレス（予約した人だけに表示）', z), fld('定員', cap),
    h('button', {on: {click: e => busy(e.target, async () => { await api('/api/lead/events', {method: 'POST', json: {title: t.value, starts_at: st.value, ends_at: en.value, zoom_url: z.value || null, capacity: val(cap), kind: kd.value}}); re(); })}}, 'セミナーを公開')),
    h('section', {}, h('h2', {}, '自分の系列向けのセミナー'), l.length ? l.map(x => h('div', {class: 'ev'}, h('div', {class: 'row'}, h('b', {'data-noi18n': ''}, x.title), h('span', {class: 'badge' + (x.status === 'published' ? '' : ' c')}, x.status === 'published' ? '公開中' : '停止中'), h('small', {class: 'dim'}, jdt(x.starts_at) + '・予約 ' + x.booked + ' ／ ' + x.capacity + '人')),
      h('button', {class: 'sub', style: 'margin-top:6px', on: {click: e => busy(e.target, async () => { await api('/api/lead/events/' + x.id + '/status', {method: 'POST', json: {publish: x.status !== 'published'}}); re(); })}}, x.status === 'published' ? '公開を止める' : 'もう一度公開'))) : h('p', {class: 'dim'}, 'まだセミナーはありません')));
};

LEAD.bnotice = async m => {
  if (!await gate(m, 'branch_notice')) return; const d = await api('/api/lead/notice'), re = () => LEAD.bnotice(m), t = inp('タイトル（80文字まで）'), b = ta('本文（1000文字まで）');
  m.replaceChildren(back(), h('section', {style: 'margin-top:12px'}, h('h2', {}, '系列へのお知らせ'), h('p', {class: 'dim'}, '自分の配下の有効な会員 ' + d.audience + '人の「お知らせ」に届きます。送れるのは24時間に' + d.per_day + '回まで（残り ' + d.left_today + '回）。送ったあとは取り消せません。'),
    fld('タイトル', t), b, h('div', {class: 'warn'}, '収入を約束する表現や、公式の資料にない条件は書かないでください。'),
    h('button', {on: {click: e => { if (confirm(d.audience + '人にお知らせを送ります。よろしいですか？')) busy(e.target, async () => { const r = await api('/api/lead/notice', {method: 'POST', json: {title: t.value, body: b.value}}); alert(r.sent + '人に送りました' + (r.skipped_by_cap ? '（1日の上限のため ' + r.skipped_by_cap + '人には送っていません）' : '')); re(); }); }}}, 'お知らせを送る')),
    h('section', {}, h('h2', {}, '送った記録'), d.history.length ? d.history.map(x => h('div', {class: 'lrow'}, h('span', {style: 'flex:1'}, jdt(x.at)), h('small', {class: 'dim', 'data-noi18n': ''}, x.result))) : h('p', {class: 'dim'}, 'まだ送っていません')));
};
})();

// 管理者: 委任の申請の一覧と承認(ランクと機能のタブに出す)
async function aDelegBox() {
  const box = h('section', {}, h('h2', {}, '委任の申請')), ST = {pending: '審査中', approved: '承認', rejected: '見送り'};
  const draw = async () => { const l = await api('/api/admin/delegation-requests').catch(() => null); if (!l) { box.remove(); return; }
    box.replaceChildren(h('h2', {}, '委任の申請'), h('p', {class: 'dim'}, '承認すると、その会員にその機能を期限つきで許可します（「個別の例外」に記録されます）。'), l.length ? l.map(r => { const days = h('input', {type: 'number', min: 1, max: 366, value: 90, 'aria-label': '許可する日数', style: 'width:90px;margin:0'});
      const act = ap => e => busy(e.target, async () => { await api('/api/admin/delegation-requests/' + r.id, {method: 'POST', json: {approve: ap, days: +days.value || 90}}); draw(); });
      return h('div', {class: 'ev'}, h('div', {class: 'row'}, h('b', {'data-noi18n': ''}, r.name), h('small', {class: 'dim'}, 'ID ' + r.member), h('span', {class: 'badge'}, r.label), h('span', {class: 'badge' + (r.status === 'rejected' ? ' c' : '')}, ST[r.status]), h('small', {class: 'dim'}, jdt(r.at))),
        h('small', {class: 'dim', 'data-noi18n': ''}, r.reason), r.status === 'pending' ? h('div', {class: 'row', style: 'margin-top:6px'}, days, h('span', {}, '日間'), h('button', {on: {click: act(true)}}, '承認'), h('button', {class: 'sub', on: {click: act(false)}}, '見送り')) : null); }) : h('p', {class: 'dim'}, '申請はありません')); };
  draw(); return box;
}

// 学習・資料の分類ページ: 説明 → 関連するデータ → 載っている資料 → これから載せる資料の枠
async function catPage(m, c) {
  const mem = MODE === 'member', get = p => mem ? api(p).catch(() => null) : Promise.resolve(null), row = (l, v) => h('tr', {}, h('td', {}, l), h('td', {}, v)), na = () => h('span', {class: 'dim'}, '未取得');
  const btn = (href, l) => h('a', {class: 'btn sub', href}, l), box = (t, ...k) => h('section', {}, h('h2', {}, t), ...k);
  const REL = {
    setup: async () => { const r = await get('/api/referral'); return r && box('あなたの設定', h('p', {}, r.url ? '紹介リンクは設定済みです。' : 'サイト名がまだ入っていません。ホームの「あなたの紹介リンク」で入力できます。'), btn('#home', 'ホームで確認')); },
    newcomer: async () => { const d = await get('/api/learning'); if (!d) return null; const nx = d.items.find(i => !i.done);
      return box('学習の進み具合 ' + d.percent + '%', h('div', {class: 'bar', style: 'margin-bottom:10px'}, h('i', {style: 'width:' + d.percent + '%'})), nx ? h('p', {}, ['次のステップ: ', h('a', {href: '#item/' + nx.id, 'data-noi18n': ''}, nx.title)]) : h('p', {class: 'ok'}, d.items.length ? '学習ステップはすべて完了しています。' : '学習ステップは準備中です'), btn('#learn', '学習ステップを見る')); },
    referral: async () => { const r = await get('/api/referral'); if (!r) return null; const u = r.url && h('input', {readonly: '', value: r.url, 'aria-label': '紹介リンク'});
      return box('あなたの紹介リンク', r.url ? h('div', {}, u, h('button', {style: 'margin-top:6px', on: {click: async e => { try { await navigator.clipboard.writeText(r.url); e.target.textContent = 'コピーしました'; } catch (_) { u.select(); } }}}, 'リンクをコピー')) : h('p', {}, 'サイト名を入力すると、紹介リンクを表示します。'), h('div', {style: 'margin-top:8px'}, btn('#home', 'グループの紹介リンクを探す'))); },
    team: async () => { const s = await get('/api/stats'); if (!s) return null; const t = (l, v) => h('div', {class: 'tile'}, h('small', {}, l), h('div', {class: 'num'}, v == null ? h('span', {class: 'na'}, '未取得') : v));
      return box('あなたの組織', h('div', {class: 'grid four', style: 'margin-bottom:10px'}, t('エンロールの総人数', s.enrollment_total), t('直紹介', s.direct), t('バイナリ左', s.binary_left), t('バイナリ右', s.binary_right)),
        s.binary_unplaced ? h('p', {}, 'まだ配置されていない人が ' + s.binary_unplaced + '人います。') : null, h('div', {class: 'row'}, btn('#org', '組織図を見る'), btn('#follow', '新規メンバーのフォロー'), btn('#psim', '配置シミュレーション'))); },
    comp: async () => { const d = await get('/api/next-rank'); const n = d && d.next;
      return box('あなたのランクと次の目安（参考）', d ? h('table', {}, row('現在のランク', d.rank ? h('b', {'data-noi18n': ''}, d.rank) : na()), n ? row('次のランク', h('b', {'data-noi18n': ''}, n.rank)) : null, n ? row('エンロールポイント', n.et_counted + ' ／ ' + n.et_need + '点（' + (n.et_short ? 'あと' + n.et_short + '点' : '条件を満たしています') + '）') : null) : h('p', {class: 'dim'}, '次のランクの目安は、ホームで確認できます。'),
        h('div', {class: 'row', style: 'margin-top:10px'}, btn('#home', 'ホームで詳しく見る'), btn('#rsim', '報酬シミュレーション'), btn('#ssim', '戦略シミュレーション'))); },
    payout: async () => { const r = await get('/api/referral'); return r && r.official ? box('出金の操作', h('p', {}, '出金の申請は公式マイページで行います。'), h('a', {class: 'btn sub', href: r.official, target: '_blank', rel: 'noopener'}, '公式マイページを開く')) : null; },
    fee: async () => { const s = await get('/api/stats'); if (!s) return null; let nx = null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(s.join_date || '')) { const day = +s.join_date.slice(8), now = new Date(), mk = (y, mo) => new Date(y, mo, Math.min(day, new Date(y, mo + 1, 0).getDate())); let d = mk(now.getFullYear(), now.getMonth()); if (d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d = mk(now.getFullYear(), now.getMonth() + 1); nx = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
      return box('あなたの会員情報', h('table', {}, row('プラン', s.plan ? h('b', {'data-noi18n': ''}, s.plan) : na()), row('登録日(米時間)', s.join_date || na()), row('次の更新日の目安', nx || na())), h('p', {class: 'dim', style: 'margin-top:8px'}, '更新日の目安は、登録日と同じ日（その日が無い月は月末）として計算しています。正確な日付は公式マイページで確認してください。')); },
    sales: async () => { const l = await get('/api/shares'); return mem ? box('外部共有リンク', h('p', {}, '発行している共有リンク: ' + (l ? l.filter(x => x.active).length : 0) + '件。資料の画面で「外部に共有」を押すと、72時間だけ開けるリンクを作れます。'), btn('#shares', '共有リンクを確認')) : null; },
    seminar: async () => { const [ev, at] = await Promise.all([get('/api/events'), get('/api/events/attended')]); if (!ev) return null;
      return box('これからのセミナー（' + ev.length + '件）', ev.length ? ev.slice(0, 8).map(e => h('a', {class: 'it', href: '#calendar'}, h('div', {class: 'row'}, h('span', {class: 'badge k-' + e.kind}, EK[e.kind] || e.kind), h('b', {'data-noi18n': ''}, e.title), e.mine ? h('span', {class: 'ok'}, '予約済み') : null), h('small', {class: 'dim'}, jdt(e.starts_at) + ' ／ 予約 ' + e.booked + ' ／ ' + e.capacity + '人'))) : h('p', {class: 'dim'}, '予定されているセミナーはありません。'),
        at && at.length ? h('p', {style: 'margin-top:10px'}, 'これまでに予約したセミナー ' + at.length + '件（うち参加 ' + at.filter(x => x.attended).length + '件）') : null, h('div', {style: 'margin-top:10px'}, btn('#calendar', '予定を見る・予約する'))); },
    support: async () => { const f = await get('/api/faq'); return mem ? box('よくある質問', f && f.length ? f.slice(0, 5).map(x => h('details', {}, h('summary', {}, x.question), h('p', {class: 'body', style: 'margin:4px 0 8px'}, x.answer))) : h('p', {class: 'dim'}, 'よくある質問は準備中です'), h('div', {style: 'margin-top:10px'}, btn('#faq', 'すべての質問・問い合わせ'))) : null; },
  };
  const [items, rel] = await Promise.all([api('/api/content?category=' + c.key), REL[c.key] ? REL[c.key]().catch(() => null) : null]), list = items.filter(i => i.kind !== 'lesson'), todo = c.slots.filter(s => !s.filled);
  m.replaceChildren(...[h('a', {class: 'btn sub', href: '#learn'}, '← 学習・資料へ'), h('section', {style: 'margin-top:12px'}, h('h2', {}, c.label), h('p', {}, c.desc)), rel,
    box('資料（' + list.length + '件）', list.length ? list.map(i => h('a', {class: 'it', href: '#item/' + i.id}, h('div', {class: 'row'}, h('span', {class: 'badge'}, KIND[i.kind] || i.kind), h('b', {}, i.title)), i.updated_at ? h('small', {class: 'dim'}, '更新 ' + i.updated_at) : null)) : h('p', {class: 'dim'}, 'この分類の資料はまだありません。')),
    todo.length ? box('これから載せる資料（' + todo.length + '件）', h('p', {class: 'dim'}, '権利の確認が済んだ素材の登録を待っています。登録されしだい、ここに載せます。'), todo.map(s => h('div', {class: 'ev'}, h('div', {class: 'row'}, h('b', {}, s.title), h('span', {class: 'badge'}, '準備中（素材の登録待ち）')), h('small', {class: 'dim'}, s.desc)))) : null,
    h('a', {class: 'btn sub', href: '#library'}, 'すべての資料・動画を探す')].filter(Boolean));
}
