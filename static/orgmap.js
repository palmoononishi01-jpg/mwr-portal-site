// 組織マップ(V5-2 描画の土台 ＋ V5-3 操作: 全画面・縮小図・検索ジャンプ・パンくず・絞り込み・詳細の引き出し・状態の復元)。素の DOM/SVG、依存なし。部品(h, api, st, flash, ok, feats, lockBox, upd, fresh, ME, MODE, GRAPH, ST)は app.html のものを使う。
// 構成: GA(GraphAdapter=APIを包む) / 店(store=読み込んだノードと開閉) / layout(座標) / カメラ(x,y,k) / 描画(画面内だけDOMに出す・意味的ズーム) / 3つのモード(概要・組織図・一覧)。
// 会員の情報は、このファイルの変数(メモリ)にだけ持つ。端末の保存領域には書かない。ログアウト・ポジション切替で ORGMAP.reset() が全部捨てる。
const ORGMAP = (() => {
  const RANKS = ['Lifestyle Ambassador', 'Silver', 'Gold', 'Platinum', 'Titanium', 'Jade', 'Pearl', 'Emerald', 'Ruby', 'Sapphire', 'Diamond', 'Double Diamond', 'Triple Diamond',
    'Blue Diamond', 'Black Diamond', 'Royal', 'Double Royal', 'Triple Royal', 'Blue Royal', 'Black Royal'];
  // ランクの色は補助(左の帯)。判別は文字ラベルで行う
  const RCOL = ['#7a8797', '#2f7fe0', '#d99200', '#0aa893', '#9b4dff', '#4a9d1f', '#b06a8e', '#0b6b8f', '#c62839', '#1f4fbf', '#e0457b', '#b83263', '#8c1f4b', '#2a6fb8', '#2b2b33', '#7d5a00', '#5e4300', '#4a2f6b', '#1c3f7a', '#111111'];
  const rix = r => RANKS.findIndex(x => x.toLowerCase() === String(r || '').trim().toLowerCase());     // -1=未取得・一覧にない表記、0=ランク前、1以上=タイトル保持者
  const rcol = r => { const i = rix(r); return i < 0 ? '#9aa7b6' : RCOL[i]; };
  const W = 180, H = 96;                    // カードの大きさ(倍率1のとき)。名前は16px
  const KMIN = 0.05, KMAX = 2;
  const KNAME = 14 / 16;                    // これ未満では名前が14pxを下回る → 名前を描かず「人数だけ」の集約カードに切り替える
  const KCHIP = 0.3;                        // これ未満では人数の文字も入らない → 形だけ(文字なし)＋起点・選択・系列の先頭にだけ大きさ固定の札
  const CAP = { detail: 250, chip: 500 };   // 同時にDOMへ出すカードの上限(実測は docs/upgrade/v5/V5_2_REPORT.md)。超えたら1段粗い表示にする
  const MAXITEMS = 1500;                    // 座標を計算する(開いている)カードの上限。超える分は開かず集約カードのまま
  const PAGE = 50, CHUNK = 40;
  const STI = { active: ['✓', '有効'], suspended: ['‖', '停止'], cancelled: ['×', '退会'] }, sti = s => STI[s] || ['？', '状態不明'];
  const SIDE = { L: '左', R: '右' };
  // カードの種類 → slot_state(03_MAP_SPEC)。空き枠の絵は confirmed_empty のときだけ。取得失敗・未展開・権限外は別の見た目にする
  const SLOT = { node: 'occupied', empty: 'confirmed_empty', agg: 'not_loaded', more: 'not_loaded', load: 'not_loaded', err: 'unknown', unknown: 'unknown', deny: 'unavailable' };
  const abortErr = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // 地図の上の「古い」の帯は1行に畳む(地図を狭めない。押すと全文)
  const cfresh = d => { const e = fresh(d); if (e) { e.classList.add('om-stale'); const t = () => e.classList.toggle('open'); e.tabIndex = 0; e.addEventListener('click', t); e.addEventListener('keydown', k => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); t(); } }); } return e; };
  const vis = (el, on) => { if (el) el.style.display = on ? '' : 'none'; };      // hidden 属性はボタンの display 指定に負けるので、style で消す
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- GraphAdapter: API を包む。メモリ内キャッシュ(キー=認証主体/ポジション/グラフ)、同時2本まで、通信失敗は1回だけ再試行、古い応答は捨てる ----------
  const GA = {
    cache: new Map(), gen: 0, ctl: new AbortController(), active: 0, queue: [], meta: {},
    key: g => [MODE, ME && ME.kind, ME && ME.role, ME && (ME.positions || [])[0] || '', ME && ME.position || '', g].join('|'),
    clear() { this.cache.clear(); this.gen++; this.ctl.abort(); this.ctl = new AbortController(); const q = this.queue; this.queue = []; this.active = 0; this.meta = {}; q.forEach(r => r()); },   // 待っていた分は起こして捨てさせる(gen が変わっている)
    async call(path, opt = {}) {
      const gen = this.gen, signal = this.ctl.signal;
      if (this.active >= 2) await new Promise(r => this.queue.push(r));
      if (gen !== this.gen) throw abortErr();
      this.active++;
      try {
        for (let i = 0; ; i++) {
          try { const d = await api(path, { ...opt, signal }); if (gen !== this.gen || d == null) throw abortErr(); return d; }   // 切替後に届いた応答は使わない(d==null は 401=ログイン画面へ)
          catch (e) { if (e.name === 'AbortError' || gen !== this.gen) throw abortErr(); if (i >= 1 || (e.status && e.status < 500)) throw e; await new Promise(r => setTimeout(r, 400)); }
        }
      } finally { if (gen === this.gen) { this.active--; const n = this.queue.shift(); n && n(); } }
    },
    // reqs=[{id(''=起点), offset}] → Map(id → 応答のノード1件)。未取得の分だけ、40件ずつまとめて取りに行く
    async children(graph, reqs) {
      const k = this.key(graph), ck = r => k + '|' + r.id + '|' + (r.offset || 0), miss = reqs.filter(r => !this.cache.has(ck(r)));
      for (let i = 0; i < miss.length; i += CHUNK) {
        const part = miss.slice(i, i + CHUNK);
        const p = this.call('/api/org/batch', { method: 'POST', json: { graph, nodes: part.map(r => ({ id: r.id, offset: r.offset || 0 })), limit: PAGE } })
          .then(d => { this.meta[k] = { updated_at: d.updated_at, stale: d.stale, total: d.scope_total, at: Date.now() }; return new Map(d.nodes.map(n => [n.id, n])); });
        part.forEach(r => { const c = ck(r); this.cache.set(c, p.then(m => m.get(r.id) || { id: r.id, slot_state: 'unavailable' })); this.cache.get(c).catch(() => this.cache.delete(c)); });
      }
      const out = new Map();
      for (const r of reqs) out.set(r.id, await this.cache.get(ck(r)));
      return out;
    },
    overview(graph, offset = 0) {
      const c = this.key(graph) + '|ov|' + offset;
      if (!this.cache.has(c)) { this.cache.set(c, this.call('/api/org/overview?graph=' + graph + '&offset=' + offset + '&limit=' + PAGE)); this.cache.get(c).catch(() => this.cache.delete(c)); }
      return this.cache.get(c);
    },
  };

  // ---------- 店(store): 読み込んだノードと開閉・選択・カメラ。グラフ×ポジションごとに1つ(画面を離れて戻っても続きから) ----------
  const STORES = new Map();
  const UI = { mode: 'overview', dir: 'h', lopen: false };      // dir: エンロールの向き h=横(親→子が右へ) / v=縦。バイナリは常に縦
  const blank = graph => ({ graph, nodes: new Map(), root: null, view: null, sel: null, cam: null, cams: new Map(), items: [], bounds: null, q: '', res: null, filter: { rank: '', status: '', series: '', gen: '' }, snap: null, depths: new Map() });   // q/res/filter/snap=検索と絞り込み(V5-3)。cams=表示の起点ごとのカメラ
  function store(graph) {
    const k = GA.key(graph); let s = STORES.get(k);
    if (!s) STORES.set(k, s = blank(graph));
    return s;
  }
  function upsert(s, c) {
    let n = s.nodes.get(c.id);
    if (!n) s.nodes.set(c.id, n = { id: c.id, kids: null, loaded: 0, total: null, open: false, st: '', parent: null, side: null, slots: null });
    n.member = c.member; n.name = c.name || ''; n.status = c.status; n.rank = c.rank || null; n.count = c.count || 0;
    return n;
  }
  function ingest(s, e, nid) {
    let n = s.nodes.get(nid);
    if (e.slot_state === 'unavailable') { if (n) n.st = 'unavailable'; return n; }
    if (e.node) { n = upsert(s, e.node); } else if (!n) { s.nodes.set('', n = { id: '', virtual: true, name: '全体', member: '', status: 'active', rank: null, count: 0, kids: null, loaded: 0, open: false, st: '', parent: null }); }
    if (nid === '' || s.root == null) s.root = n.id;
    n.total = e.total; n.st = ''; if (e.slots) n.slots = e.slots;
    n.kids = n.kids || [];
    for (const c of e.children) { const k = upsert(s, c); k.parent = n.id; k.side = c.side || null; if (c.slots) k.slots = c.slots; if (!n.kids.includes(k.id)) n.kids.push(k.id); }
    n.loaded = Math.max(n.loaded, e.offset + e.children.length);
    if (n.virtual) n.count = (GA.meta[GA.key(s.graph)] || {}).total || 0;
    return n;
  }
  const rid = (s, id) => id === s.root ? '' : id;       // サーバーへは起点を '' で聞く(管理者の最上位にも同じ形で使える)
  async function load(s, ids, more) {
    const reqs = [];
    for (const id of ids) { const n = s.nodes.get(id); if (n && n.kids && !more) continue; if (n) n.st = 'loading'; reqs.push({ id: rid(s, id), offset: more && n ? n.loaded : 0, nid: id }); }
    if (!reqs.length) return;
    redraw();
    try { const res = await GA.children(s.graph, reqs); for (const r of reqs) ingest(s, res.get(r.id), r.nid); }
    catch (e) { if (e.name === 'AbortError') throw e; for (const r of reqs) { const n = s.nodes.get(r.nid); if (n) n.st = 'error'; } if (!s.nodes.size) throw e; }
  }

  // ---------- レイアウト: 輪郭(各階層の端)を比べて重ならない最小の間隔に置く。再帰せず配列を後ろから処理(深い木でも落ちない) ----------
  // 旧版(mwr-manager)の binLayout/layout の考え方を移植。バイナリ=上→下で左右固定(空き枠も場所を取る)、エンロール=横(親は最初の子の高さ)か縦(親は子の中央)
  function build(s, lite) {
    const bin = s.graph === 'binary' && !s.flat, root = s.nodes.get(s.view != null ? s.view : s.root), all = [];
    if (!root) return all;
    const mk = (kind, n, par, extra) => { const T = { kind, n, par, kids: [], d: par ? par.d + 1 : 0, key: kind === 'node' ? n.id : par.n.id + '|' + kind + (extra && extra.side || ''), ...extra }; all.push(T); return T; };
    const stack = [mk('node', root, null)];
    while (stack.length) {
      const T = stack.pop(), n = T.n, P = (k, x) => T.kids.push(mk(k, n, T, x));
      if (lite && T.par) continue;                                   // 直紹介だけ解禁の人: 起点の直下まで
      if (n.st === 'unavailable') P('deny');
      else if (!n.kids) { if (n.st === 'loading') P('load'); else if (n.st === 'error') P('err'); else if (n.count > 0 || n.virtual) P('agg'); }
      else if (!n.open || all.length > MAXITEMS) { if (n.count > 0) P('agg'); }
      else if (bin && !n.virtual) {
        for (const sd of ['L', 'R']) { const k = n.kids.map(i => s.nodes.get(i)).find(x => x.side === sd); if (k) { const c = mk('node', k, T, { side: sd }); T.kids.push(c); stack.push(c); } else P(n.slots && n.slots[sd] === 'confirmed_empty' ? 'empty' : 'unknown', { side: sd }); }
      } else {
        for (const i of n.kids) { const c = mk('node', s.nodes.get(i), T); T.kids.push(c); stack.push(c); }
        if (n.total > n.kids.length) P(n.st === 'loading' ? 'load' : n.st === 'error' ? 'err' : 'more');
      }
    }
    return all;
  }
  function layout(s, lite) {
    const all = build(s, lite), vert = s.graph === 'binary' || UI.dir === 'v' || !!s.flat, B = vert ? W + 16 : H + 12, D = vert ? H + 48 : W + 56;
    for (let i = all.length - 1; i >= 0; i--) {                      // 子→親の順(all は親が先に並ぶ)
      const T = all[i], ks = T.kids;
      if (!ks.length) { T.lo = [0]; T.hi = [0]; continue; }
      const lo = [], hi = [];
      ks.forEach((k, j) => {
        let off = 0;
        if (j) for (let l = 0, m = Math.min(hi.length, k.lo.length); l < m; l++) off = Math.max(off, hi[l] - k.lo[l] + 1);
        k.off = off;
        for (let l = 0; l < k.lo.length; l++) { lo[l] = Math.min(lo[l] === undefined ? 1e9 : lo[l], k.lo[l] + off); hi[l] = Math.max(hi[l] === undefined ? -1e9 : hi[l], k.hi[l] + off); }
      });
      const mid = vert ? (ks[0].off + ks[ks.length - 1].off) / 2 : 0;
      for (const k of ks) k.rel = k.off - mid;
      T.lo = [0]; T.hi = [0];
      for (let l = 0; l < lo.length; l++) { T.lo.push(lo[l] - mid); T.hi.push(hi[l] - mid); }
    }
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const T of all) {                                           // 親→子の順に絶対位置
      T.b = T.par ? T.par.b + T.rel : 0;
      T.x = vert ? T.b * B : T.d * D; T.y = vert ? T.d * D : T.b * B;
      x0 = Math.min(x0, T.x); y0 = Math.min(y0, T.y); x1 = Math.max(x1, T.x + W); y1 = Math.max(y1, T.y + H);
      T.lo = T.hi = null;
    }
    s.items = all; s.vert = vert; s.bounds = all.length ? { x0, y0, x1, y1 } : null;
    const heads = all.filter(T => T.d === 1 && T.kind === 'node').map(T => T.b).sort((a, b) => a - b);
    s.headGap = heads.length > 1 ? Math.min(...heads.slice(1).map((v, i) => v - heads[i])) * B : 1e9;
    return all;
  }
  const linkPath = (T, vert) => {
    const P = T.par;
    if (vert) { const px = P.x + W / 2, py = P.y + H, tx = T.x + W / 2, my = py + (T.y - py) / 2; return 'M' + px + ' ' + py + 'V' + my + 'H' + tx + 'V' + T.y; }
    const px = P.x + W, py = P.y + H / 2, ty = T.y + H / 2, mx = px + (T.x - px) / 2;
    return 'M' + px + ' ' + py + 'H' + mx + 'V' + ty + 'H' + T.x;
  };
  // 名前の2行分割(旧版 nm2): 空白があれば、前後の長さが近くなる位置で分ける。空白が無ければ CSS の折り返し(2行まで)に任せる
  const nm2 = n => { const w = String(n).split(/\s+/).filter(Boolean); if (w.length < 2 || n.length <= 9) return [n]; let b = 1, best = 1e9; for (let i = 1; i < w.length; i++) { const d = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length); if (d < best) { best = d; b = i; } } return [w.slice(0, b).join(' '), w.slice(b).join(' ')]; };

  // ---------- 見た目 ----------
  const CSS = `
.om-top{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 8px}.om-top h1{margin:0 6px 0 0}.om-top .seg button{min-height:44px;padding:0 14px}.om-top>button,.om-tools>button,.om-panel button,.om-panel select{min-height:44px}
.om-tools{display:none;gap:8px;align-items:center}.om-back{display:none}.om-slot{display:contents}
.om-find{flex:1 1 150px;min-width:0;display:flex;gap:4px}.om-find input{flex:1 1 0;width:auto;min-width:0;min-height:44px;margin:0}.om-find .x{flex:0 0 44px;min-height:44px;padding:0}.om-find input::-webkit-search-cancel-button{display:none}
.om-menub{flex:0 0 48px;padding:0;font-size:20px}.om-menub.on,.om-filtb.on{box-shadow:inset 0 0 0 2px #b45f06}
.om-crumb{display:flex;align-items:center;flex:1 1 100%;min-width:0;min-height:44px;overflow-x:auto;white-space:nowrap;scrollbar-width:none;font-size:14px}.om-crumb::-webkit-scrollbar{display:none}
.om-crumb button{flex:0 0 auto;min-width:44px;min-height:44px;padding:0 8px;background:none;color:var(--teal);font-weight:700;max-width:10em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.om-crumb b{flex:0 0 auto;padding:0 6px;max-width:12em;overflow:hidden;text-overflow:ellipsis}.om-crumb i{font-style:normal;color:var(--mute)}.om-crumb button:first-child{position:sticky;left:0;z-index:1;background:var(--bg)}
.om-shell:not(.chart):not(.list) .om-crumb{display:none}
.om-main{position:relative}.om-stage{min-width:0;min-height:0}
.om-stat{display:block;color:var(--sub);font-size:var(--fs-s,14px);margin:0 0 8px;font-variant-numeric:tabular-nums}
.om-wrap .om-stat{position:absolute;left:10px;top:10px;margin:0;box-sizing:border-box;max-width:calc(100% - 20px);min-height:44px;display:flex;align-items:center;padding:4px 12px;background:color-mix(in srgb,var(--card) 96%,transparent);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-radius:12px;box-shadow:0 1px 4px rgba(13,32,52,.14);cursor:pointer}
.om-wrap .om-stat>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.om-wrap .om-stat .d{display:none}.om-wrap .om-stat.open>span{white-space:normal}.om-wrap .om-stat.open .d{display:inline}
.om-wrap{position:relative;border:1px solid var(--line);border-radius:14px;overflow:hidden;overflow:clip;background:var(--bg) radial-gradient(var(--line) 1px,transparent 1px) 0 0/20px 20px}
.om-view{position:relative;height:60dvh;min-height:340px;overflow:hidden;overflow:clip;touch-action:none;overscroll-behavior:contain;user-select:none;-webkit-user-select:none;cursor:grab;outline-offset:-3px}
.om-shell.chart .om-stage,.om-shell.chart .om-body{height:100%}.om-shell.chart .om-body{display:flex;flex-direction:column}.om-shell.chart .om-wrap{flex:1 1 0;min-height:0;display:flex}.om-shell.chart .om-view{flex:1 1 0;height:auto;min-height:0}
.om-view.drag{cursor:grabbing}
.om-shell .om-stale{cursor:pointer;margin:0 0 4px}.om-shell .om-stale:not(.open){flex-wrap:nowrap;align-items:center;padding:2px 10px}.om-shell .om-stale:not(.open)>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.om-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}.om-world svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.om-links{fill:none;stroke:#8fa0b4;stroke-width:1.5;vector-effect:non-scaling-stroke}.om-linkd{fill:none;stroke:#8fa0b4;stroke-width:2;stroke-dasharray:6 5;vector-effect:non-scaling-stroke}
.om-gap{position:absolute;transform:translate(-50%,-50%);white-space:nowrap;background:var(--card);color:var(--sub);border:1px dashed #8fa0b4;border-radius:8px;padding:0 6px;font-size:14px;line-height:1.4;pointer-events:none}
.om-tb[aria-pressed=true],.om-allb[aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--teal)}.om-ptog{display:grid;gap:8px;margin:4px 0 6px}.om-ptog button{width:100%}.om-sil{fill:#c9d3df;stroke:#8fa0b4;stroke-width:1;vector-effect:non-scaling-stroke}.om-silp{fill:none;stroke:#8fa0b4;stroke-width:1;stroke-dasharray:4 3;vector-effect:non-scaling-stroke}.om-silh{fill:#b45f06;stroke:#5c3000;stroke-width:2;vector-effect:non-scaling-stroke}.om-silc{stroke:var(--ink);stroke-opacity:.35;stroke-width:1;vector-effect:non-scaling-stroke}.om-silr{fill:var(--navy);stroke:var(--ink);stroke-width:2;vector-effect:non-scaling-stroke}
.om-leg{position:absolute;right:10px;top:10px;z-index:2;box-sizing:border-box;max-width:min(270px,calc(100% - 20px));max-height:max(120px,calc(100% - 300px));overflow:auto;background:color-mix(in srgb,var(--card) 96%,transparent);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-radius:12px;box-shadow:0 1px 4px rgba(13,32,52,.14);padding:0 10px 6px;font-size:14px}
.om-legb{width:100%;min-height:44px;padding:0 2px;background:none;color:var(--ink);font-weight:700;text-align:left}.om-leg ul{list-style:none;margin:0;padding:0}.om-leg li{display:flex;align-items:center;gap:6px;min-height:26px}.om-leg .sw{flex:0 0 14px;height:14px;border-radius:3px;border:1px solid var(--line3,#c5cfdb)}.om-leg li b{margin-left:auto;padding-left:8px;font-variant-numeric:tabular-nums}
.om-tip{position:absolute;z-index:3;pointer-events:none;box-sizing:border-box;max-width:240px;background:var(--card);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-radius:10px;box-shadow:0 4px 14px rgba(13,32,52,.22);padding:6px 10px;font-size:14px;line-height:1.4}.om-tip b{display:block;font-size:15px;overflow-wrap:anywhere}
.om-c{position:absolute;box-sizing:border-box;width:${W}px;height:${H}px;min-height:0;margin:0;padding:8px 8px;display:flex;flex-direction:column;justify-content:center;align-items:stretch;gap:2px;text-align:left;background:var(--card);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-radius:12px;box-shadow:0 1px 3px rgba(13,32,52,.08);font:inherit;line-height:1.25;overflow:hidden;cursor:pointer;touch-action:none}
.om-c b{font-size:16px;font-weight:700;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}.om-c b i{display:block;font-style:normal;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.om-c .om-rk{font-size:14px;font-weight:700;border-left:6px solid var(--rc);padding-left:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.om-c .om-rk.na{font-weight:400;color:var(--mute)}
.om-c .om-rk,.om-c small{line-height:1.2}.om-c small{font-size:14px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.om-c.root{background:var(--navy);color:#fff;border-color:var(--navy)}.om-c.root small,.om-c.root .om-rk.na{color:var(--onnavy)}
.om-c.sel,.om-ch.sel{outline:3px solid var(--teal);outline-offset:1px}.om-c.gone{background:#f1f3f6}.om-c.gone b{text-decoration:line-through;text-decoration-thickness:1px}
.om-c.hit,.om-ch.hit{outline:3px solid #b45f06;outline-offset:1px}.om-c.hit::after,.om-ch.hit::after{content:'★';position:absolute;right:5px;top:3px;color:#b45f06;font-size:14px;line-height:1;font-weight:700}.om-ch.hit::after{font-size:calc(13px*var(--ik));right:calc(4px*var(--ik));top:calc(3px*var(--ik))}
.om-c.sel.hit,.om-ch.sel.hit{outline-color:var(--teal);box-shadow:0 0 0 6px #f2c078}.om-c.dim,.om-ch.dim{opacity:.3}.om-c.via,.om-ch.via{opacity:.62}
.om-c.p{background:var(--bg);border-style:dashed;border-color:#8fa0b4;box-shadow:none;align-items:center;text-align:center}.om-c.p b{font-size:15px}
.om-c.p.agg,.om-c.p.more{background:var(--card);border-style:solid;border-color:var(--teal);box-shadow:3px 3px 0 var(--card),4px 4px 0 var(--line3,#c5cfdb)}.om-c.p.unknown,.om-c.p.deny{border-style:dotted;background:var(--cream);border-color:#b98a2a;color:var(--warn)}.om-c.p.unknown small,.om-c.p.deny small{color:var(--warn)}
.om-c.p.err{border-style:solid;background:var(--badbg);border-color:var(--bad);color:var(--bad)}.om-c.p.err small{color:var(--bad);white-space:normal}
.om-ch{position:absolute;box-sizing:border-box;width:${W}px;height:${H}px;display:flex;align-items:center;justify-content:center;background:var(--card);border:2px solid #8fa0b4;border-left:10px solid var(--rc,#8fa0b4);border-radius:12px;color:var(--ink);font-weight:700;font-size:calc(15px*var(--ik));line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden}
.om-ch.root{background:var(--navy);color:#fff;border-color:var(--navy)}.om-ch.p{border-style:dashed;border-left-width:2px;background:var(--bg);font-weight:400}.om-ch.gone{background:#e6e9ee}
.om-p1{width:1.5em;height:1.5em;fill:#5b6b7e}.om-ch.gone .om-p1{fill:#9aa7b6}
.om-lab{position:absolute;transform-origin:0 0;transform:scale(var(--ik));white-space:nowrap;background:var(--navy);color:#fff;border-radius:8px;padding:3px 8px;font-size:14px;font-weight:700;line-height:1.3;pointer-events:none;max-width:260px;overflow:hidden;text-overflow:ellipsis}.om-lab.h{background:var(--card);color:var(--ink);border:1px solid var(--line3,#c5cfdb)}.om-lab.s{background:var(--btn)}
.om-ctl{position:absolute;right:10px;bottom:min(calc(10px + var(--sb,0px) + var(--dh,0px)),calc(100% - 282px));display:flex;flex-direction:column;gap:8px}.om-ctl button,.om-minib{width:48px;height:48px;min-height:48px;padding:0;font-size:22px;background:var(--card);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-radius:12px;box-shadow:0 1px 4px rgba(13,32,52,.14)}
.om-minib{position:absolute;left:10px;bottom:calc(10px + var(--sb,0px) + var(--dh,0px))}.om-minib[aria-expanded=true]{background:var(--navy);color:#fff}
.om-mini{position:absolute;left:10px;bottom:min(calc(66px + var(--sb,0px) + var(--dh,0px)),calc(100% - 190px));background:color-mix(in srgb,var(--card) 96%,transparent);border:1px solid var(--line3,#c5cfdb);border-radius:12px;padding:6px 8px;box-shadow:0 1px 6px rgba(13,32,52,.18)}
.om-mini canvas{display:block;width:150px;height:100px;touch-action:none;cursor:pointer;border-radius:6px;background:var(--bg)}.om-mini small{display:block;font-size:14px;line-height:1.3;color:var(--sub);max-width:150px}
.om-lod{position:absolute;left:10px;top:62px;background:color-mix(in srgb,var(--card) 96%,transparent);border:1px solid var(--line);border-radius:10px;padding:4px 10px;font-size:14px;color:var(--sub);max-width:calc(100% - 20px);pointer-events:none}
.om-ov{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:12px 0}
.om-ov button{display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;min-height:120px;padding:14px 16px;background:var(--card);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-left:8px solid var(--rc,var(--teal));border-radius:14px;font:inherit;line-height:1.35;overflow-wrap:anywhere}
.om-ov.bin{grid-template-columns:1fr 1fr}@media(max-width:480px){.om-ov{grid-template-columns:1fr 1fr;gap:8px}.om-ov button{padding:10px 10px;min-height:104px}.om-ovroot{padding:12px 14px}.om-ovroot .n{font-size:28px}}
.om-ov button b{font-size:16px}.om-ov button .n{font-size:30px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.1}.om-ov button small{font-size:14px;color:var(--sub)}
.om-ov button.p{border-style:dashed;border-left-width:1px;background:var(--bg);cursor:default}.om-ovroot{background:var(--navy);color:#fff;border-radius:14px;padding:16px 18px;margin:0 0 4px}.om-ovroot b{font-size:18px;overflow-wrap:anywhere}.om-ovroot .n{font-size:32px;font-weight:700;font-variant-numeric:tabular-nums}.om-ovroot small{color:var(--onnavy);font-size:14px;display:block}
.om-list .node.sel>.l{background:var(--okbg,#e6f4f1);outline:2px solid var(--teal);border-radius:8px}.om-list .l{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:48px;padding:2px 4px}.om-list .rk{font-size:13px;font-weight:700;border-left:8px solid var(--rc);padding-left:6px}
.om-list .ps{color:var(--mute);font-size:14px;padding:6px 4px;min-height:32px}.om-list .node.hit>.l{background:var(--cream);border-radius:8px}.om-list .node.dim>.l>*{opacity:.5}.om-list .badge.h{background:#b45f06;color:#fff}
.om-left{display:none;position:absolute;z-index:6;left:8px;right:8px;top:0;box-sizing:border-box;max-height:min(62dvh,460px);overflow:auto;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line3,#c5cfdb);border-radius:14px;box-shadow:0 8px 28px rgba(13,32,52,.22);padding:6px 10px 10px}
.om-shell.resopen .om-left{display:block}.om-fold,.om-series{display:none}
.om-rh{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px}.om-rh .x{min-height:44px}
.om-hit{display:block;width:100%;box-sizing:border-box;text-align:left;background:var(--card);color:var(--ink);border:1px solid var(--line3,#c5cfdb);border-radius:10px;padding:8px 10px;margin:0 0 6px;min-height:56px;font:inherit;line-height:1.4}.om-hit b{font-size:16px;overflow-wrap:anywhere}.om-hit small{display:block;color:var(--sub);font-size:14px;overflow-wrap:anywhere}.om-hit .rk{font-weight:700;border-left:8px solid var(--rc);padding-left:6px;color:var(--ink)}
.om-ser{display:flex;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box;min-height:44px;align-items:center;background:none;color:var(--ink);border-bottom:1px solid var(--line);border-radius:0;padding:4px 2px;text-align:left;font:inherit}.om-ser span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.om-ser b{flex:0 0 auto;font-variant-numeric:tabular-nums}
.om-panel{display:none;position:absolute;z-index:7;right:8px;top:0;box-sizing:border-box;width:min(340px,calc(100% - 16px));max-height:min(78dvh,600px);overflow:auto;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line3,#c5cfdb);border-radius:14px;box-shadow:0 8px 28px rgba(13,32,52,.22);padding:8px 14px 14px}.om-shell.popen .om-panel{display:block}
.om-panel h2{font-size:16px;margin:10px 0 6px}.om-panel label{display:block;font-size:14px;color:var(--sub);margin:8px 0 2px}.om-panel select{width:100%;margin:0}.om-panel .seg{display:flex;margin:0 0 8px}.om-panel .seg button{flex:1;padding:0 6px}.om-panel .act{display:grid;gap:8px;margin-top:10px}
.om-right{display:none;position:fixed;z-index:60;left:0;right:0;bottom:0;box-sizing:border-box;max-height:88dvh;overflow:auto;overscroll-behavior:contain;background:var(--card);border-radius:16px 16px 0 0;box-shadow:0 -6px 24px rgba(13,32,52,.2);padding:0 16px calc(14px + env(safe-area-inset-bottom))}
.om-shell.ropen .om-right{display:block}.om-right>.om-fold{display:none}
.om-rhead{display:flex;align-items:center;gap:8px;position:sticky;top:0;background:var(--card);z-index:1}.om-grip{flex:1;height:44px;min-height:44px;padding:0;background:none;touch-action:none;cursor:ns-resize}.om-grip::before{content:'';display:block;width:48px;height:5px;border-radius:3px;background:#9aa7b6;margin:auto}
.om-rhead .x{flex:0 0 44px;min-height:44px;padding:0}
.om-right h2{margin:0 0 4px;font-size:18px;overflow-wrap:anywhere}.om-right .ln{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}.om-right .ln span{color:var(--sub)}.om-right .ln b{text-align:right;overflow-wrap:anywhere}
.om-right .act{display:grid;gap:8px;margin-top:12px}.om-right .act button{width:100%;min-height:44px}
.om-shell:not(.pc) .om-menub{order:1}.om-shell:not(.pc) .om-o2{order:2}.om-shell:not(.pc) .om-crumb{order:3}
.om-shell.pc .om-tools{display:flex}.om-shell.pc .om-menub{display:none}.om-shell.pc .om-top h1{margin-right:0;font-size:20px;white-space:nowrap}.om-shell.pc .om-top{gap:6px}.om-shell.pc .om-top .seg button,.om-shell.pc .om-tools>button{font-size:14px}.om-shell.pc .om-find{flex:1 1 120px;max-width:260px}.om-shell.pc .om-top .seg button,.om-shell.pc .om-tools>button{padding:0 11px}
.om-shell.dock .om-main{display:grid;grid-template-columns:var(--lw,260px) minmax(0,1fr) var(--rw,312px);gap:0;align-items:start}.om-shell.dock.chart .om-main{align-items:stretch;grid-template-rows:minmax(0,1fr)}
.om-shell.dock .om-left,.om-shell.dock .om-right{display:block;position:static;z-index:auto;box-shadow:none;border:1px solid var(--line);border-radius:14px;padding:8px 12px 12px;max-height:none;min-height:0;overflow:auto}
.om-shell.dock:not(.chart) .om-left,.om-shell.dock:not(.chart) .om-right{position:sticky;top:8px;max-height:calc(100dvh - 24px)}
.om-shell.dock .om-left>.om-fold{display:flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;margin:0 0 6px auto;padding:0 10px}.om-shell.dock .om-grip{visibility:hidden}.om-shell.dock .om-series{display:block}.om-shell.dock .om-rh .x{display:none}
.om-shell.dock .om-left{margin-right:12px}.om-shell.dock .om-right{margin-left:12px}.om-shell.dock.lclosed{--lw:0px}.om-shell.dock.rclosed{--rw:0px}.om-shell.dock.lclosed .om-left,.om-shell.dock.rclosed .om-right{margin:0;padding:0;border:0;overflow:hidden}.om-shell.dock.lclosed .om-left>*,.om-shell.dock.rclosed .om-right>*{display:none}
.om-row2{display:contents}.om-lopen,.om-ropen{display:none}.om-shell.dock .om-row2{display:flex;align-items:center;gap:8px;flex:1 1 100%;min-width:0}.om-shell.dock .om-row2 .om-crumb{flex:1 1 0}.om-shell.dock .om-lopen,.om-shell.dock.rclosed .om-ropen{display:inline-flex;align-items:center;flex:0 0 auto;min-height:44px;padding:0 12px}.om-lopen[aria-expanded=true]{box-shadow:inset 0 0 0 2px var(--teal)}
body.full{overflow:hidden;overscroll-behavior:none}
.om-shell.fs{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;height:100dvh;box-sizing:border-box;background:var(--bg);--sb:env(safe-area-inset-bottom);padding:calc(6px + env(safe-area-inset-top)) env(safe-area-inset-right) 0 env(safe-area-inset-left)}
.om-shell.fs .om-top{margin:0 0 6px;padding:0 8px;gap:6px}.om-shell.fs .om-top h1{display:none}.om-shell.fs .om-back{display:inline-flex;align-items:center;flex:0 0 auto;padding:0 10px}
.om-shell.fs:not(.pc) .om-crumb{flex:1 1 120px}.om-shell.fs .om-main{flex:1 1 0;min-height:0}.om-shell.fs:not(.dock) .om-wrap{border-radius:0;border-width:1px 0 0}.om-shell.fs.dock .om-main{padding:0 8px 8px}
@media(min-width:1024px){.om-mini canvas{width:200px;height:130px}.om-mini small{max-width:200px}}
@media(prefers-reduced-motion:no-preference){.om-c{transition:outline-color .15s}}`;
  let cssDone = false;
  const css = () => { if (!cssDone) { document.head.append(h('style', {}, CSS)); cssDone = true; } };
  const PSEUDO = {     // 見た目で区別する(色だけに頼らず、記号と文字)
    agg: T => ['▾ 配下 ' + T.n.count + '人', '未読込・タップして展開'],
    more: T => ['▾ ほか ' + (T.n.total - T.n.kids.length) + '人', '未読込・タップして読み込む'],
    empty: T => ['○ 空き枠', (SIDE[T.side] || '') + '（まだ誰もいません）'],
    unknown: T => ['？ 不明', (SIDE[T.side] || '') + '（確認できません）'],
    deny: () => ['⊘ 表示範囲外', 'この先は表示できません'],
    err: () => ['！ 取得失敗', '読み込めませんでした。タップで再試行'],
    load: () => ['… 読み込み中', ''],
  };
  // 縮小時の札: 配下が居る人=人数、居ない人=人の印(中身の無い白い札にしない)
  const NS = 'http://www.w3.org/2000/svg';
  const person = () => { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'om-p1'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5z'); s.append(p); return s; };
  const chipText = T => T.kind === 'node' ? (T.n.count ? T.n.count + '人' : person()) : T.kind === 'agg' ? '▾' + T.n.count + '人' : T.kind === 'more' ? '▾' + (T.n.total - T.n.kids.length) + '人' : { empty: '○', unknown: '？', deny: '⊘', err: '！', load: '…' }[T.kind];
  const nodeSub = (n, side) => { const [ic, tx] = sti(n.status); return [ic + ' ' + tx, SIDE[side || n.side], n.count ? '配下 ' + n.count + '人' : null].filter(Boolean).join(' ・ '); };
  function cardEl(T, s) {
    if (T.kind !== 'node') { const [a, b] = PSEUDO[T.kind](T); return h('button', { class: 'om-c p ' + T.kind, 'data-k': T.key, 'data-slot': SLOT[T.kind], ...(T.kind === 'empty' || T.kind === 'unknown' || T.kind === 'deny' || T.kind === 'load' ? { tabindex: '-1' } : {}) }, h('b', {}, a), b ? h('small', {}, b) : null); }
    const n = T.n, nm = nm2(n.name || '（名前なし）'), isRoot = !T.par;
    return h('button', { class: 'om-c' + (isRoot ? ' root' : '') + (n.status === 'cancelled' ? ' gone' : '') + (s.sel === n.id ? ' sel' : ''), 'data-k': T.key, style: '--rc:' + rcol(n.rank), title: n.name || '' },
      h('b', n.name ? { 'data-noi18n': '' } : {}, nm.length > 1 ? nm.map(x => h('i', {}, x)) : nm[0]),
      n.virtual ? null : n.rank ? h('span', { class: 'om-rk', 'data-noi18n': '' }, n.rank) : h('span', { class: 'om-rk na' }, 'ランク未取得'),
      h('small', {}, n.virtual ? '最上位から表示' : nodeSub(n, T.side)));
  }

  // ---------- 画面(マウント中の1つ) ----------
  let V = null;      // {m, s, shell, top, crumb, left, right, panel, body, view, world, links, sil, silp, silh, cards, els:Map, R, raf, lite, opts, ...}
  const guard = fn => (...a) => { try { const r = fn(...a); if (r && r.catch) r.catch(fail); return r; } catch (e) { fail(e); } };
  function fail(e) {
    if (!e || e.name === 'AbortError') return;
    if (e.status || /fetch|network|load failed/i.test(e.message || '')) { if (V) { const w = st('partial', e.status === 429 || e.status === 403 ? e.message : '読み込めませんでした。時間をおいて、もう一度お試しください。'); V.body.before(w); setTimeout(() => w.remove(), 6000); } return; }   // 通信や権限のエラーは知らせるだけ。プログラムの異常だけ前の表示へ切り替える
    console.error('orgmap', e); const v = V; if (v && v.opts.onError && !v.failed) { v.failed = true; v.opts.onError(e); } }
  const emit = (name, detail) => V && V.m.dispatchEvent(new CustomEvent('orgmap:' + name, { detail }));

  function setCam(c, animate) {
    const v = V; if (!v || !v.view) return;
    const to = { x: c.x, y: c.y, k: clamp(c.k, KMIN, KMAX) }, from = v.s.cam || to;
    cancelAnimationFrame(v.anim);
    if (!animate || reduced()) { v.s.cam = to; frame(); return; }
    const t0 = performance.now(), step = t => { const p = clamp((t - t0) / 160, 0, 1), e = 1 - (1 - p) * (1 - p); v.s.cam = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e }; frame(); if (p < 1 && V === v) v.anim = requestAnimationFrame(step); };
    v.anim = requestAnimationFrame(step);
  }
  const availH = v => v.vh - (v.dh || 0);      // 携帯で下の引き出しが開いているときは、その上だけを地図として使う
  function zoomAt(f, cx, cy, animate) { const c = V.s.cam, k = clamp(c.k * f, KMIN, KMAX), r = k / c.k; if (cx == null) { cx = V.vw / 2; cy = availH(V) / 2; } setCam({ x: cx - (cx - c.x) * r, y: cy - (cy - c.y) * r, k }, animate); }
  // 収めるときの余白: 上=件数の札と「縮小中」の札、右=右下のボタン群(凡例が出ていればその幅)、下=縮小図のボタン
  // 凡例(右上)は「右を空ける」か「上を空ける」かの、倍率が大きくなる方で避ける
  const pads = v => { const t = v.stat && v.stat.parentElement === v.wrap ? 110 : 24, base = { t, r: 70, b: 66, l: 24 }; if (!v.leg || v.leg.style.display === 'none') return [base];
    return [{ ...base, r: Math.max(70, v.leg.offsetWidth + 20) }, { ...base, t: Math.max(t, v.leg.offsetTop + v.leg.offsetHeight + 10) }]; };
  function fitBox(b, kmin, kmax, animate) {
    const v = V, ah = availH(v), kf = p => clamp(Math.min((v.vw - p.l - p.r) / (b.x1 - b.x0), (ah - p.t - p.b) / (b.y1 - b.y0)), kmin, kmax), best = () => pads(v).map(p => [kf(p), p]).sort((a, c) => c[0] - a[0])[0];
    let [k, p] = best();
    if (k < KNAME && v.leg && v.leg.style.display === 'none') { legendUI(true); [k, p] = best(); }     // 縮小の段になると凡例が出るので、その分も空ける
    setCam({ x: p.l + (v.vw - p.l - p.r) / 2 - (b.x0 + b.x1) * k / 2, y: p.t + (ah - p.t - p.b) / 2 - (b.y0 + b.y1) * k / 2, k }, animate); return k;
  }
  // 凡例(形だけ・人数の札の段のときだけ): 並べた木に実際に居るランクの色と人数。たためる(携帯は最初たたむ)
  function legendUI(show) {
    const v = V; if (!v || !v.leg) return; vis(v.leg, show); if (!show) return;
    const s = v.s; if (v.leg._items === s.items && v.leg._open === !!UI.legend) return; v.leg._items = s.items; v.leg._open = !!UI.legend;
    const cnt = new Map(); let other = 0, faint = 0, root = 0;
    for (const T of s.items) { if (T.kind !== 'node' || T.n.virtual) continue; if (!T.par) { root++; continue; } const i = rix(T.n.rank); if (i >= 1) cnt.set(i, (cnt.get(i) || 0) + 1); else other++; if (T.n.status !== 'active') faint++; }
    const row = (sw, label, n, nd) => h('li', {}, h('i', { class: 'sw', style: sw, 'aria-hidden': 'true' }), h('span', nd ? { 'data-noi18n': '' } : {}, label), h('b', {}, n + '人'));
    v.leg.replaceChildren(h('button', { class: 'om-legb', 'aria-expanded': String(!!UI.legend), on: { click: () => { UI.legend = !UI.legend; legendUI(true); } } }, (UI.legend ? '▾ 凡例（ランクの色）' : '▸ 凡例')),
      ...(UI.legend ? [h('ul', {}, [...cnt.keys()].sort((a, b) => b - a).map(i => row('background:' + RCOL[i], RANKS[i], cnt.get(i), 1)),
        other ? row('background:#c9d3df', 'ランク前・ランク未取得', other) : null, root ? row('background:var(--navy)', '起点', root) : null,
        faint ? row('background:#c9d3df;opacity:.35', '停止・退会（薄い色）', faint) : null)] : []));
  }
  const tipOff = v => { if (v && v.tip) { vis(v.tip, false); v.tip._id = null; } };
  function fit(animate = true) { const v = V; if (v && v.view && v.s.bounds) fitBox(v.s.bounds, KMIN, 1, animate); }      // 読み込んだ範囲を収める(名前が読めない倍率なら集約表示に切り替わる)。まだ読み込んでいない人は含まない
  function home(animate = true) {                                                                              // 起点と直下が読める倍率で見える位置へ
    const v = V, s = v && v.s; if (!s || !v.view || !s.items.length) return;
    const r = s.items[0], near = s.items.filter(T => T.d <= 1), b = { x0: Math.min(...near.map(T => T.x)), y0: Math.min(...near.map(T => T.y)), x1: Math.max(...near.map(T => T.x)) + W, y1: Math.max(...near.map(T => T.y)) + H };
    const k = clamp(Math.min((v.vw - 32) / (b.x1 - b.x0), (availH(v) - 32) / (b.y1 - b.y0)), KNAME, 1), top = 64;      // 左上の件数の札を避ける
    setCam(s.vert ? { x: v.vw / 2 - (r.x + W / 2) * k, y: top - r.y * k, k } : { x: 20 - r.x * k, y: top - r.y * k, k }, animate);   // 縦=起点を上の中央、横=起点を左上
  }
  function centerOn(id, k, animate = true) { const v = V, T = v && v.view && v.s.items.find(t => t.kind === 'node' && t.n.id === id); if (!T) return false; k = clamp(k || Math.max(v.s.cam.k, 1), KMIN, KMAX); setCam({ x: v.vw / 2 - (T.x + W / 2) * k, y: availH(v) / 2 - (T.y + H / 2) * k, k }, animate); return true; }
  function keepVisible(id) {                   // 選んだカードが下の引き出しに隠れるときだけ、見える位置まで地図をずらす
    const v = V, T = v && v.view && v.s.items.find(t => t.kind === 'node' && t.n.id === id), c = v && v.s.cam; if (!T || !c) return;
    const y = T.y * c.k + c.y, over = y + H * c.k - (availH(v) - 12); if (over > 0) setCam({ ...c, y: c.y - Math.min(over, Math.max(0, y - 64)) }, true);
  }

  // ---------- 絞り込み(ランク・状態・系列・世代)。件数と一覧はサーバー(/api/org/find)が全範囲で数える。地図の強調は、読み込んだ人をその場で判定＋サーバーが返した人 ----------
  const GEN = { 1: [1, 1], 2: [2, 2], 3: [3, 3], 4: [4, 4], '5+': [5, null] };
  const filtOn = s => !!(s.filter.rank || s.filter.status || s.filter.series || s.filter.gen);
  function depthOf(s, n) { let d = 0, x = n, g = 0; while (x && x.id !== s.root && g++ < 1e5) { const k = s.depths.get(x.id); if (k != null) return k + d; x = s.nodes.get(x.parent); d++; } return x ? d : null; }
  function headOf(s, n) { let x = n, g = 0; while (x && x.parent !== s.root && g++ < 1e5) x = s.nodes.get(x.parent); return x && x.id !== s.root ? x : null; }     // 起点の直下の誰の系列か(たどれなければ null)
  function matches(s, n) {
    const f = s.filter; if (!n || n.virtual || n.id === s.root) return false;
    if (s.res && !s.res.q && s.res.ids.has(n.id)) return true;
    if (f.rank && (f.rank === 'none' ? !!n.rank : String(n.rank || '').toLowerCase() !== f.rank.toLowerCase())) return false;
    if (f.status && n.status !== f.status) return false;
    if (f.gen) { const d = depthOf(s, n), [a, b] = GEN[f.gen]; if (d == null || d < a || (b != null && d > b)) return false; }
    if (f.series) { const t = headOf(s, n); if (!t || (f.series === 'L' || f.series === 'R' ? t.side !== f.series : t.id !== f.series)) return false; }
    return true;
  }
  function mark(s) {                           // 並べたカードに 一致(hit)・一致した人までの経路(via) を付ける
    const on = filtOn(s); s.nhit = 0;
    for (const T of s.items) { T.hit = on && T.kind === 'node' && matches(s, T.n); T.via = false; if (T.hit) s.nhit++; }
    if (on) for (const T of s.items) if (T.hit) for (let P = T.par; P && !P.via; P = P.par) P.via = true;
    s.marked = on;
  }
  const mcls = (s, T) => !s.marked || T.kind !== 'node' || !T.par ? '' : T.hit ? 'hit' : T.via ? 'via' : 'dim';

  const lodFor = (k, n) => k >= KNAME && n <= CAP.detail ? 'detail' : k >= KCHIP && n <= CAP.chip ? 'chip' : 'sil';
  function frame() { const v = V; if (!v || v.raf) return; v.raf = requestAnimationFrame(guard(() => { v.raf = 0; if (V !== v || !v.view) return; const c = v.s.cam; v.world.style.transform = 'translate(' + c.x + 'px,' + c.y + 'px) scale(' + c.k + ')'; const R = v.R, x0 = -c.x / c.k, y0 = -c.y / c.k, x1 = (v.vw - c.x) / c.k, y1 = (v.vh - c.y) / c.k; if (v.dirty || !R || x0 < R.x0 || y0 < R.y0 || x1 > R.x1 || y1 > R.y1 || c.k / R.k > 1.15 || R.k / c.k > 1.15 || (c.k >= KNAME) !== (R.k >= KNAME) || (c.k >= KCHIP) !== (R.k >= KCHIP)) render(); miniDraw(); emit('camera', { ...c }); })); }
  // 描画: 画面(＋まわり2割)に入っているカードだけ DOM に出す。倍率で 詳細 / 人数だけ / 形だけ を切り替える
  function render() {
    const v = V, s = v.s, c = s.cam, k = c.k, mx = v.vw * .2 / k, my = v.vh * .2 / k, x0 = -c.x / k - mx, y0 = -c.y / k - my, x1 = (v.vw - c.x) / k + mx, y1 = (v.vh - c.y) / k + my;
    const seen = s.items.filter(T => T.x < x1 && T.x + W > x0 && T.y < y1 && T.y + H > y0), lod = lodFor(k, seen.length);
    v.R = { x0, y0, x1, y1, k, lod }; v.dirty = false; v.world.style.setProperty('--ik', (1 / k).toFixed(3));
    let d = '', dd = '';
    for (const T of s.items) if (T.par) { const P = T.par; if (Math.min(T.x, P.x) < x1 && Math.max(T.x, P.x) + W > x0 && Math.min(T.y, P.y) < y1 && Math.max(T.y, P.y) + H > y0) { const l = linkPath(T, s.vert); if (s.flat && T.n.gap) dd += l; else d += l; } }   // タイトル保持者のみ: 間に人がいる(直接の親子でない)線は点線
    v.links.setAttribute('d', d); v.linkd.setAttribute('d', dd);
    let sp = '', sh = ''; const keep = new Set(), labs = [], bk = new Map();
    const lab = (T, cls) => labs.push(h('div', { class: 'om-lab ' + cls, style: 'left:' + T.x + 'px;top:' + T.y + 'px' }, h('span', T.n.name ? { 'data-noi18n': '' } : {}, T.n.name || '（名前なし）'), T.n.count ? ' ' + T.n.count + '人' : ''));
    const headLab = lod !== 'detail' && s.headGap * k >= (s.vert ? 150 : 26);
    for (const T of seen) {
      const isRoot = !T.par, isSel = T.kind === 'node' && s.sel === T.n.id, mc = mcls(s, T);
      if (lod === 'sil') { const r = 'M' + T.x + ' ' + T.y + 'h' + W + 'v' + H + 'h-' + W + 'z'; if (T.kind !== 'node') sp += r; else if (T.hit) sh += r; else { const key = (isRoot ? 'root' : rix(T.n.rank) >= 1 ? rcol(T.n.rank) : '') + (T.n.status !== 'active' && !isRoot ? '|f' : ''); bk.set(key, (bk.get(key) || '') + r); } }   // 形だけの段: タイトル保持者はランクの色、ランク前・未取得は灰色、起点は紺、停止・退会は薄く
      else {
        const key = lod + ':' + T.key; keep.add(key); let el = v.els.get(key);
        if (!el || el._t !== T || el._st !== T.n.st + '|' + T.n.count + '|' + (T.n.kids ? T.n.kids.length : '')) {
          if (el) el.remove();
          el = lod === 'detail' ? cardEl(T, s) : h('div', { class: 'om-ch' + (T.kind === 'node' ? (isRoot ? ' root' : '') + (T.n.status === 'cancelled' ? ' gone' : '') : ' p'), 'data-k': T.key, style: '--rc:' + rcol(T.kind === 'node' ? T.n.rank : '') }, isRoot || (headLab && T.d === 1 && T.kind === 'node') ? '' : chipText(T));
          el._t = T; el._st = T.n.st + '|' + T.n.count + '|' + (T.n.kids ? T.n.kids.length : ''); v.els.set(key, el); v.cards.append(el);
        }
        el.style.left = T.x + 'px'; el.style.top = T.y + 'px'; el.classList.toggle('sel', isSel);
        if (el._m !== mc) { if (el._m) el.classList.remove(el._m); if (mc) el.classList.add(mc); el._m = mc; }
      }
      if (lod !== 'detail' && T.kind === 'node') { if (isRoot) lab(T, ''); else if (isSel) lab(T, 's'); else if (headLab && T.d === 1) lab(T, 'h'); }
      else if (s.flat && T.kind === 'node' && T.par && T.n.gap) labs.push(h('div', { class: 'om-gap', style: 'left:' + (T.x + W / 2) + 'px;top:' + (T.y - 13) + 'px' }, '間に ' + T.n.gap + '人'));
    }
    for (const [key, el] of v.els) if (!keep.has(key)) { el.remove(); v.els.delete(key); }
    v.silc.replaceChildren(...[...bk].map(([key, d2]) => { const p = document.createElementNS(NS, 'path'), [c, f] = key.split('|'); p.setAttribute('d', d2); p.setAttribute('class', c === 'root' ? 'om-silr' : c ? 'om-silc' : 'om-sil'); if (c && c !== 'root') p.setAttribute('fill', c); if (f) p.setAttribute('opacity', '.35'); return p; }));
    legendUI(lod !== 'detail'); if (lod === 'detail') tipOff(v);
    v.silp.setAttribute('d', sp); v.silh.setAttribute('d', sh); v.labs.replaceChildren(...labs);
    v.mounted = lod === 'sil' ? 0 : seen.length; v.visible = seen.length;
    v.lodNote.textContent = lod === 'detail' ? '' : lod === 'chip' ? '縮小中: 人数だけ表示（人の印は配下なし。拡大すると名前）' : '縮小中: 形だけ表示（拡大すると人数・名前）';
    vis(v.lodNote, lod !== 'detail');
    status();
  }
  // 件数の帯: 地図の中では1行(押すと 未読込・画面に表示・最終更新 まで出る)。概要・一覧では全部を1行の文で
  function status() {
    const v = V; if (!v || !v.stat) return; const s = v.s, meta = GA.meta[GA.key(s.graph)] || {}, total = meta.total, r = s.res, ov = UI.mode === 'overview';
    if (s.flat) { const t = s.tt; v.statS.textContent = t.total ? 'タイトル保持者 ' + t.total + '人（全体 ' + t.scope + '人中）' : 'タイトル保持者は居ません'; v.statD.textContent = ' ・ Silver 以上のランクの人' + (t.more ? ' ・ 先頭 ' + (s.nodes.size - 1) + '人を表示' : '') + (s.allMsg ? ' ・ ' + s.allMsg : ''); return; }
    const loaded = [...s.nodes.values()].filter(n => !n.virtual && n.id !== s.root).length;
    const hit = !filtOn(s) || ov ? null : !r || r.loading ? '一致 集計中…' : r.err ? '一致 未取得' : '★ 一致 ' + r.total + '人';
    v.statS.textContent = total == null ? (hit || '') : [ov ? null : s.allMsg, hit, '全体 ' + total + '人', ov ? null : '読込 ' + loaded + '人'].filter(Boolean).join(' ・ ');
    v.statD.textContent = total == null ? '' : ' ・ ' + [ov ? null : '未読込 ' + Math.max(0, total - loaded) + '人', UI.mode === 'chart' ? '画面に表示 ' + (v.visible || 0) + '件' : null, '最終更新 ' + (meta.updated_at ? jdt(meta.updated_at, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未取得')].filter(Boolean).join(' ・ ');
  }
  // 並べ直して描く。anchor(ノードID)を渡すと、その人が画面の同じ場所に留まるようにカメラを直す
  function redraw(anchor) {
    const v = V; if (!v) return; const s = v.s;
    crumbs();
    if (UI.mode === 'list') return void drawList();
    if (UI.mode !== 'chart' || !v.view) return;
    const find = () => anchor != null && s.items.find(T => T.kind === 'node' && T.n.id === anchor), a = find(), ax = a && a.x, ay = a && a.y;
    layout(s, v.lite); mark(s); v.dirty = true;
    const b = find(); if (a && b && s.cam) s.cam = { ...s.cam, x: s.cam.x + (ax - b.x) * s.cam.k, y: s.cam.y + (ay - b.y) * s.cam.k };
    if (!s.cam) { s.cam = { x: 0, y: 0, k: 1 }; home(false); }
    frame(); emit('layout', bounds());
  }

  // ---------- 操作 ----------
  async function expand(id) { touch(); const v = V, s = v.s, n = s.nodes.get(id); if (!n) return; n.open = true; if (!n.kids) await load(s, [id]); if (V !== v) return; redraw(id); if (s.items.length > MAXITEMS) flash('一度に開ける数の上限です。ほかの枝を閉じるか、「この人を起点に表示」を使ってください。'); }
  // 複数の人の配下をまとめて開く(取得は40件ずつ1回にまとめる)
  async function expandMany(ids) { const v = V, s = v.s; await load(s, ids.filter(i => s.nodes.get(i) && !s.nodes.get(i).kids)); if (V !== v) return; for (const i of ids) { const n = s.nodes.get(i); if (n && n.kids) n.open = true; } redraw(); }
  function collapse(id) { touch(); const n = V.s.nodes.get(id); if (n) { n.open = false; redraw(id); } }
  const toggle = id => { const n = V.s.nodes.get(id); return n && n.open && n.kids ? collapse(id) : expand(id); };
  async function loadMore(id) { touch(); const v = V; await load(v.s, [id], true); if (V === v) redraw(id); }
  function select(id, quiet) {
    const v = V, s = v.s; s.sel = id; v.els && v.els.forEach(el => el.classList.toggle('sel', el._t.kind === 'node' && el._t.n.id === id));
    if (UI.mode === 'list') v.m.querySelectorAll('.om-list .node').forEach(e => e.classList.toggle('sel', e.dataset.id === id));
    if (v.R && v.R.lod !== 'detail') v.dirty = true, frame();
    crumbs(); miniDraw();
    emit('select', { id, node: id == null ? null : s.nodes.get(id) });
    if (!quiet) (v.opts.inspector || inspect)(id == null ? null : s.nodes.get(id));
  }
  // 起点(base)から path の順に親子をつなぎ、途中を開く。51人目以降の子でも、その人だけ先に並べる(残りは「ほかN人」)。範囲外で途切れたら見えるところまで。戻り: 最後の人まで届いたか
  function link(s, path, base) {
    let par = s.nodes.get(base);
    for (const id of path) { const n = s.nodes.get(id); if (!n || !par || !par.kids) return false; if (!par.kids.includes(id)) par.kids.push(id); n.parent = par.id; par.open = true; par = n; }
    return true;
  }
  // 起点から対象までのポジションIDの列(/api/org/find の path、または /api/org/path の戻り)を受け取り、途中の枝だけ開いて対象を選び、中央へ寄せる。
  // o.from=経路の出発点(省略=自分の起点。深すぎる経路は途中の人を出発点にする)、o.instant=動きを付けずに移す、o.select=false で詳細を出さない
  async function reveal(path, o = {}) {
    dropTitled(V); touch(); const v = V, pf = v.perf = { t0: performance.now() }; path = path || [];      // pf=内訳の実測用(取得待ち / 並べ直し / 描画)
    GA.children(v.s.graph, [{ id: '', offset: 0 }, ...(o.from != null ? [o.from] : []).concat(path).map(id => ({ id, offset: 0 }))]).catch(() => {});   // 起点と経路をまとめて1回で取りに行く(このあとの読み込みは同じ応答を使う)
    if (UI.mode !== 'chart' && o.mode !== false) { UI.mode = 'chart'; await draw(); } else await ensureRoot();
    if (V !== v) return false;
    const s = v.s, base = o.from != null ? o.from : s.root;
    await load(s, [base, ...path].filter(id => { const n = s.nodes.get(id); return !n || !n.kids; }));   // 足りない分だけ
    if (V !== v) return false;
    pf.api = performance.now() - pf.t0;
    if (!s.nodes.get(base)) return false;
    setView(s, base);
    if (!path.length) { redraw(); home(!o.instant); return true; }
    link(s, path, base);
    const target = path[path.length - 1], ok2 = s.nodes.has(target) && s.nodes.get(target).st !== 'unavailable';
    redraw(); if (ok2) { select(target, o.select === false); centerOn(target, 1, !o.instant); }
    pf.layout = performance.now() - pf.t0; requestAnimationFrame(() => { pf.frame = performance.now() - pf.t0; });
    return ok2;
  }
  function setView(s, id) {                    // 表示の起点を替える。カメラは起点ごとに覚えておき、戻ったら前の位置から
    if (id === s.view) return; if (s.cam && s.view != null) s.cams.set(s.view, s.cam);
    s.view = id; s.cam = s.cams.get(id) || null; const n = s.nodes.get(id); if (n) n.open = true;
  }
  function setRoot(id) { touch(); const v = V, s = v.s; setView(s, id == null ? s.root : id); const n = s.nodes.get(s.view); return (n && !n.kids ? load(s, [s.view]) : Promise.resolve()).then(guard(() => { if (V === v) redraw(); })); }
  // 自分(起点)へ戻る: 表示の起点を自分に戻し、選択を外して、起点が見える位置へ
  async function goHome() { const v = V, s = v.s; if (UI.mode === 'chart') { await setRoot(null); if (V !== v) return; home(); } select(null); }
  // 検索や絞り込みで地図を動かす前の状態(カメラ・開いた枝・選択・表示の起点・モード)。解除したときに1操作で戻す
  const snap = s => ({ view: s.view, sel: s.sel, cam: s.cam && { ...s.cam }, open: new Set([...s.nodes.values()].filter(n => n.open).map(n => n.id)), mode: UI.mode });
  async function restore() {
    const v = V, s = v.s, p = s.snap; s.snap = null; if (!p) return redraw();
    for (const n of s.nodes.values()) n.open = p.open.has(n.id);
    s.view = p.view; s.cam = p.cam; s.sel = p.sel;
    if (UI.mode !== p.mode) { UI.mode = p.mode; await draw(); } else { redraw(); select(s.sel, true); }
    if (V === v) inspect(s.sel == null ? null : s.nodes.get(s.sel), true);
  }

  // ---------- 検索・絞り込み(サーバーが範囲の全体を数える) ----------
  const params = (s, off, lim) => { const f = s.filter, p = new URLSearchParams({ graph: s.graph, offset: off, limit: lim }), g = GEN[f.gen]; if (s.q) p.set('q', s.q); if (f.rank) p.set('rank', f.rank); if (f.status) p.set('status', f.status); if (f.series) p.set('series', f.series); if (g) { p.set('gen_min', g[0]); if (g[1] != null) p.set('gen_max', g[1]); } return p; };
  async function query(more) {
    const v = V, s = v.s, fa = filtOn(s);
    v.fctl && v.fctl.abort(); v.fctl = null;                                       // 前の要求は中断する(古い結果で上書きしない)
    if (!s.q && !fa) { s.res = null; resUI(); return redraw(); }
    const ctl = v.fctl = new AbortController(), prev = more && s.res && !s.res.err ? s.res : null, items0 = prev ? prev.items : [];
    s.res = { ...(prev || { total: null }), q: s.q, items: items0, ids: new Set(items0.map(x => x.id)), loading: true, err: null }; resUI(); if (!prev) redraw();
    let d;
    try { d = await api('/api/org/find?' + params(s, items0.length, s.q ? 20 : 50), { signal: ctl.signal }); }
    catch (e) { if (e.name === 'AbortError' || V !== v || v.fctl !== ctl) return; s.res = { q: s.q, items: items0, ids: new Set(items0.map(x => x.id)), total: prev ? prev.total : null, has_more: !!prev, err: e }; resUI(); return redraw(); }   // 通信失敗(=未取得)。一致0件とは別の表示にする
    if (!d || V !== v || v.s !== s || v.fctl !== ctl) return;
    const items = items0.concat(d.results);
    for (const x of d.results) { s.depths.set(x.id, x.depth); if (!x.path_cut) x.path.forEach((p, i) => s.depths.set(p.id, x.depth - x.path.length + 1 + i)); }
    s.res = { q: s.q, items, ids: new Set(items.map(x => x.id)), total: d.total, has_more: d.has_more, scope: d.scope_total, loading: false, err: null };
    resUI();
    if (fa && !s.q && !more && UI.mode === 'chart' && !v.lite) return openMatches();
    redraw();
  }
  // 絞り込みに一致した人のうち先頭の20人までを、起点からの経路ごと地図に開く(まだ開いていない枝の人も見えるようにする)
  async function openMatches() {
    const v = V, s = v.s, need = new Set(), take = [];
    for (const x of s.res.items) { if (x.path_cut || take.length >= 20) continue; const add = x.path.slice(0, -1).map(p => p.id).filter(i => !need.has(i)); if (need.size + add.length > 120) break; add.forEach(i => need.add(i)); take.push(x); }
    if (!s.snap) s.snap = snap(s);
    await ensureRoot(); if (V !== v || v.s !== s) return;
    await load(s, [s.root, ...need].filter(id => { const n = s.nodes.get(id); return !n || !n.kids; })); if (V !== v || v.s !== s) return;
    setView(s, s.root);
    for (const x of take) { if (!s.nodes.has(x.id)) upsert(s, x).side = x.side || null; link(s, x.path.map(p => p.id), s.root); }
    redraw(); if (take.length && v.view && s.bounds) fitBox(s.bounds, KCHIP, 1, false);      // 一致した人に ★ が読める倍率まで(入りきらない分は縮小図で場所が分かる)
  }
  async function pick(x) {                                                           // 結果から1人選ぶ → 必要な枝だけ開いて、その人を中央・選択・強調
    const v = V, s = v.s; if (!s.snap) s.snap = snap(s);
    v.resShow = false; resUI();
    let path = x.path.map(p => p.id), from; if (x.path_cut) { from = path[0]; path = path.slice(1); }
    const t0 = performance.now(), ok2 = await reveal(path, { from, instant: true }); if (V !== v) return;
    v.lastJump = { ms: Math.round(performance.now() - t0), ok: !!ok2, perf: v.perf };
    if (!ok2) flash('この人までの経路を開けませんでした。');
    else if (!v.dock) v.view && v.view.focus({ preventScroll: true });
  }
  function clearSearch() {                                                           // 検索を解除(1操作): 入力・結果を消し、検索の前のカメラ・開いた枝・選択へ戻す。絞り込みの条件はそのまま
    const v = V, s = v.s; clearTimeout(v.ftimer); v.q.value = ''; s.q = ''; v.resShow = false;
    if (filtOn(s)) return query();
    v.fctl && v.fctl.abort(); v.fctl = null; s.res = null; resUI(); return restore();
  }
  function setFilter(k, val) { dropTitled(V); touch(); const v = V, s = v.s; s.filter[k] = val; panelUI(); if (!filtOn(s) && !s.q) { v.fctl && v.fctl.abort(); v.fctl = null; s.res = null; resUI(); return restore(); } return query(); }
  function clearFilter() { const s = V.s; s.filter = { rank: '', status: '', series: '', gen: '' }; return setFilter('rank', ''); }
  const hitEl = x => h('button', { class: 'om-hit', on: { click: guard(() => pick(x)) } },
    h('b', x.name ? { 'data-noi18n': '' } : {}, x.name || '（名前なし）'), ' ', h('span', { class: 'dim', 'data-noi18n': '' }, x.member),
    h('small', {}, x.rank ? h('span', { class: 'rk', 'data-noi18n': '', style: '--rc:' + rcol(x.rank) }, x.rank) : 'ランク未取得', ' ・ ' + sti(x.status).join(' ') + (x.count ? ' ・ 配下 ' + x.count + '人' : '')),
    h('small', {}, x.parent ? ['親: ', h('span', { 'data-noi18n': '' }, x.parent.name || x.parent.id), x.side ? '（' + SIDE[x.side] + '）' : ''] : x.depth ? '最上位' : '起点', x.depth ? ' ・ ' + x.depth + '世代目' : ''));
  function setL(open) { const v = V; if (!v) return; UI.lopen = open; v.shell.classList.toggle('lclosed', !open); v.lopenB.setAttribute('aria-expanded', String(open)); }   // PC の左の欄(検索・系列): 初期はたたむ。検索結果が出たときと利用者が開いたときだけ開く。状態は UI(メモリ内)に持つ
  function resUI() {
    const v = V; if (!v || !v.resBox) return; const s = v.s, r = s.res, fa = filtOn(s);
    vis(v.clr, !!(s.q || s.snap)); v.shell.classList.toggle('resopen', !!(r && v.resShow)); if (v.dock && r && v.resShow && !v.resWas) setL(true); v.resWas = !!(r && v.resShow);
    const closeB = h('button', { class: 'sub x', on: { click: () => { v.resShow = false; resUI(); } } }, '閉じる');
    if (!r) v.resBox.replaceChildren(h('p', { class: 'dim', style: 'margin:6px 0' }, '名前またはIDで探すと、ここに結果が出ます。'));
    else {
      const head = r.err && !r.items.length ? '' : r.total == null ? '検索中…' : (r.q ? '検索結果 ' : '絞り込みに一致 ') + r.total + '件';
      v.resBox.replaceChildren(...[h('div', { class: 'om-rh' }, h('b', { role: 'status', 'aria-live': 'polite' }, head), closeB),
        r.q && fa ? h('small', { class: 'dim' }, '絞り込みの条件に合う人の中から探しています。') : null,
        r.total === 0 ? st('empty', '該当する人はいません') : null, r.total === 0 ? h('small', { class: 'dim' }, '表示できる範囲の全体を探しました。', r.scope != null ? h('span', {}, ' 対象 ' + r.scope + '人') : null) : null,
        r.items.map(hitEl),
        r.err ? st('error', '通信に失敗しました。もう一度お試しください。', h('button', { class: 'sub', on: { click: guard(() => query(r.items.length > 0)) } }, 'もう一度')) : null,
        r.loading && r.total != null ? h('small', { class: 'dim', role: 'status' }, '読み込み中…') : null,
        !r.err && !r.loading && r.has_more ? h('button', { class: 'sub', style: 'width:100%;min-height:44px', on: { click: guard(() => query(true)) } }, 'もっと見る（ほか ' + (r.total - r.items.length) + '件）') : null].flat().filter(Boolean));
    }
    panelUI(); status();
  }
  function findBox(v) {
    const q = v.q = h('input', { type: 'search', enterkeyhint: 'search', autocomplete: 'off', placeholder: '名前・IDで検索', 'aria-label': '名前またはIDで検索（2文字以上）', style: 'margin:0' }); let composing = false;
    const run = guard(() => { const s = v.s, t = q.value.trim(); if (V !== v) return; if (t.length < 2) { if (!s.q) return; s.q = ''; v.resShow = false; return query(); } if (t === v.s.q && v.s.res && !v.s.res.err) { v.resShow = true; return resUI(); } dropTitled(v); v.s.q = t; v.resShow = true; return query(); });
    const later = ms => { clearTimeout(v.ftimer); v.ftimer = setTimeout(run, ms); };
    q.addEventListener('compositionstart', () => { composing = true; clearTimeout(v.ftimer); });               // 日本語入力の変換中は送らない
    q.addEventListener('compositionend', () => { composing = false; later(300); });
    q.addEventListener('input', e => { if (composing || e.isComposing) return; later(300); });                   // 打ち終わって0.3秒してから1回だけ送る
    q.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && !composing) later(0); });
    q.addEventListener('focus', () => { if (v.s.res && v.s.q) { v.resShow = true; resUI(); } });
    v.clr = h('button', { class: 'sub x', 'aria-label': '検索を解除', title: '検索を解除', style: 'display:none', on: { click: guard(clearSearch) } }, '✕');
    return h('div', { class: 'om-find', role: 'search' }, q, v.clr);
  }

  // ---------- パンくず(起点→選択中) ----------
  function crumbs() {
    const v = V; if (!v || !v.crumb) return; const s = v.s, chain = []; let n = s.nodes.get(s.sel != null ? s.sel : s.view), g = 0;
    while (n && n.id !== s.root && g++ < 500) { chain.unshift(n); n = s.nodes.get(n.parent); }
    const cut = !n || g >= 500, r = s.nodes.get(s.root), sep = () => h('i', { 'aria-hidden': 'true' }, '›'), out = [];
    out.push(h('button', { 'aria-label': '自分へ戻る', title: '自分へ戻る', on: { click: guard(goHome) } }, '⌂ ', MODE === 'member' ? '自分' : r && !r.virtual ? '起点' : '全体'));
    if (cut || chain.length > 3) out.push(sep(), h('i', {}, '…'));
    chain.slice(-3).forEach((x, i, a) => out.push(sep(), i === a.length - 1 ? h('b', { ...(x.name ? { 'data-noi18n': '' } : {}), 'aria-current': 'true', title: x.name || '' }, x.name || '（名前なし）')
      : h('button', { ...(x.name ? { 'data-noi18n': '' } : {}), title: x.name || '', on: { click: guard(() => focusNode(x.id)) } }, x.name || '（名前なし）')));
    v.crumb.replaceChildren(...out); v.crumb.scrollLeft = 1e5;
  }
  async function focusNode(id) {               // その人へ移動(地図に出ていれば寄せるだけ。出ていなければ、起点からの経路を開く)
    const v = V, s = v.s; if (UI.mode !== 'chart') return select(id);
    if (s.items.some(T => T.kind === 'node' && T.n.id === id)) { select(id); return void centerOn(id); }
    const path = []; let n = s.nodes.get(id), g = 0; while (n && n.id !== s.root && g++ < 500) { path.unshift(n.id); n = s.nodes.get(n.parent); }
    if (n) await reveal(path);
  }

  // ---------- 詳細(携帯=下からの引き出し、PC=右のペイン) ----------
  function setDh() { const v = V; if (!v) return; v.dh = v.shell.classList.contains('fs') && !v.dock && v.shell.classList.contains('ropen') ? Math.min(v.right.offsetHeight, v.vh ? v.vh - 120 : 1e4) : 0; v.shell.style.setProperty('--dh', v.dh + 'px'); }
  function closeDetail() {
    const v = V; if (!v) return; const had = v.right.contains(document.activeElement);
    if (v.dock) v.shell.classList.add('rclosed'); else v.shell.classList.remove('ropen');
    v.right.style.height = ''; setDh();
    if (had) { const p = v.prevFocus && v.prevFocus.isConnected && v.shell.contains(v.prevFocus) ? v.prevFocus : v.view; p && p.focus({ preventScroll: true }); }   // 閉じたら、開く前に居た場所(無ければ地図)へ焦点を戻す
  }
  function inspect(n, keep) {                  // keep=true: 画面を作り直したときの復元(開閉の状態は変えない)
    const v = V; if (!v) return; const s = v.s;
    if (!n || n.virtual) { v.rbody.replaceChildren(h('p', { class: 'dim' }, 'カードを選ぶと、ここに詳細が出ます。')); if (!v.dock) closeDetail(); return; }
    const a = document.activeElement; if (a && !v.right.contains(a) && v.shell.contains(a)) v.prevFocus = a;
    const ln = (a, b) => h('div', { class: 'ln' }, h('span', {}, a), h('b', {}, b)), nd = { 'data-noi18n': '', style: 'color:inherit' };
    const slot = x => ({ occupied: '人がいます', confirmed_empty: '空き枠', unknown: '不明（確認できません）' }[x] || '未読込'), par = s.nodes.get(n.parent), d = depthOf(s, n), isRoot = n.id === s.root;
    v.rbody.replaceChildren(...[h('h2', n.name ? { 'data-noi18n': '' } : {}, n.name || '（名前なし）'),
      s.marked && matches(s, n) ? h('p', { style: 'margin:0 0 4px;font-weight:700;color:#8a4a00' }, '★ 絞り込みに一致') : null,
      ln('ID', h('span', nd, n.member)), ln('状態', sti(n.status).join(' ')), ln('ランク', n.rank ? h('span', nd, n.rank) : 'ランク未取得'),
      isRoot ? null : ln('親', par && !par.virtual ? h('span', nd, par.name || par.id) : par ? '全体' : '未読込'), n.side ? ln('バイナリの位置', SIDE[n.side]) : null,
      s.flat ? (isRoot ? null : ln('上の保持者との間', n.gap ? '間に ' + n.gap + '人（直接の親子ではありません）' : '直接の親子')) : isRoot ? ln('位置', '起点') : d ? ln('世代', d + '世代目') : null, ln('配下の人数', (n.count || 0) + '人'),
      s.graph === 'binary' && n.slots ? [ln('左の枠', slot(n.slots.L)), ln('右の枠', slot(n.slots.R))] : null,
      h('div', { class: 'act' },
        n.count && !v.lite && !s.flat ? h('button', { class: 'sub', on: { click: guard(async () => { await toggle(n.id); if (V === v && s.sel === n.id) inspect(n, true); }) } }, n.open && n.kids ? '配下を閉じる' : '配下を開く') : null,
        UI.mode === 'list' ? h('button', { class: 'sub', on: { click: guard(async () => { await setMode('chart'); if (V === v) focusNode(n.id); }) } }, '組織図で見る') : null,
        v.lite || s.flat || n.id === s.view ? null : h('button', { on: { click: guard(async () => { if (UI.mode !== 'chart') await setMode('chart'); if (V !== v) return; await setRoot(n.id); if (V === v) inspect(n, true); }) } }, 'この人を起点に表示'),
        s.view !== s.root && s.view != null ? h('button', { class: 'sub', on: { click: guard(goHome) } }, '自分へ戻る') : null)].flat().filter(Boolean));
    if (keep && (v.dock ? v.shell.classList.contains('rclosed') : !v.shell.classList.contains('ropen'))) return;
    v.shell.classList.remove('rclosed'); v.shell.classList.add('ropen'); v.right.scrollTop = 0;
    if (!v.dock) { v.right.style.height = v.rh ? v.rh + 'px' : ''; if (!v.rh && v.right.offsetHeight > innerHeight * .46) v.right.style.height = Math.round(innerHeight * .46) + 'px'; }   // 携帯: 最初は画面の半分弱まで(つまみで変えた高さは次も使う)
    setDh(); if (!v.dock && UI.mode === 'chart') keepVisible(n.id);
  }
  function grip(v) {                           // 引き出しのつまみ: 上下に引いて高さを変える(離すと 小・中・大 のどれかに寄る。下まで引くと閉じる)。押すだけなら順に切り替え
    const el = h('button', { class: 'om-grip', 'aria-label': '詳細の高さを変える', title: '詳細の高さを変える' }); let d = null;
    const snaps = () => [140, Math.round(innerHeight * .5), Math.round(innerHeight * .86)], set = px => { v.right.style.height = px + 'px'; setDh(); };
    el.addEventListener('pointerdown', e => { d = { y: e.clientY, h: v.right.offsetHeight, moved: 0 }; try { el.setPointerCapture(e.pointerId); } catch (x) {} });
    el.addEventListener('pointermove', e => { if (!d) return; d.moved = Math.max(d.moved, Math.abs(e.clientY - d.y)); if (d.moved >= 6) set(clamp(d.h + d.y - e.clientY, 60, innerHeight * .9)); });
    const next = () => { const cur = v.right.offsetHeight, sn = snaps(), i = sn.findIndex(x => x > cur + 8); return sn[i < 0 ? 0 : i]; };
    let skip = false;
    el.addEventListener('pointerup', guard(() => { if (!d) return; const t = d, cur = v.right.offsetHeight; d = null; if (t.moved < 6) return;      // 動かしていない=押しただけ(下の click が順に切り替える)
      skip = true; setTimeout(() => { skip = false; }, 0); if (cur < 100) return closeDetail(); const sn = snaps(), dir = sn.filter(x => cur > t.h ? x > t.h + 8 : x < t.h - 8); v.rh = (dir.length ? dir : sn).reduce((a, b) => Math.abs(b - cur) < Math.abs(a - cur) ? b : a); set(v.rh); }));      // 引いた向きの段のうち、いちばん近い高さへ
    el.addEventListener('pointercancel', () => { if (d) { set(d.h); d = null; } });
    el.addEventListener('click', guard(() => { if (skip) return; v.rh = next(); set(v.rh); }));      // 押す・Enter/Space: 小→中→大→小
    return el;
  }

  // ---------- 縮小図(ミニマップ): 読み込んで並べた範囲と、いま画面に見えている範囲。押す・なぞると、そこへ移動。まだ読み込んでいない人・表示範囲外は描かない ----------
  function miniDraw() {
    const v = V, cv = v && v.mini; if (!cv || !UI.mini || !v.view) return; const t0 = performance.now(), b = bounds(); if (!b) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), cw = cv.clientWidth, ch = cv.clientHeight; if (!cw) return;
    if (cv.width !== cw * dpr) { cv.width = cw * dpr; cv.height = ch * dpr; }
    const g = cv.getContext('2d'), w = b.world, sc = Math.min((cw - 8) / (w.x1 - w.x0), (ch - 8) / (w.y1 - w.y0)), ox = (cw - (w.x1 - w.x0) * sc) / 2 - w.x0 * sc, oy = (ch - (w.y1 - w.y0) * sc) / 2 - w.y0 * sc, s = v.s;
    v.mm = { sc, ox, oy }; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
    const bw = Math.max(2, W * sc), bh = Math.max(1.5, H * sc);
    for (const T of s.items) { if (T.kind === 'deny' || T.kind === 'empty' || T.kind === 'unknown') continue; const x = T.x * sc + ox, y = T.y * sc + oy;
      if (T.kind !== 'node') { g.strokeStyle = '#8fa0b4'; g.lineWidth = 1; g.strokeRect(x + .5, y + .5, bw - 1, bh - 1); continue; }     // まだ読み込んでいない配下の束(中は描かない)
      g.fillStyle = !T.par ? '#14233b' : T.hit ? '#b45f06' : s.marked && !T.via ? '#d5dce5' : '#8fa0b4'; g.fillRect(x, y, bw, bh);
      if (s.sel === T.n.id) { g.strokeStyle = '#116a5b'; g.lineWidth = 2; g.strokeRect(x - 1.5, y - 1.5, bw + 3, bh + 3); } }
    if (b.view) { const q = b.view; g.fillStyle = 'rgba(17,106,91,.12)'; g.strokeStyle = '#116a5b'; g.lineWidth = 2; const x = clamp(q.x0 * sc + ox, 1, cw - 1), y = clamp(q.y0 * sc + oy, 1, ch - 1), x1 = clamp(q.x1 * sc + ox, 1, cw - 1), y1 = clamp(q.y1 * sc + oy, 1, ch - 1); g.fillRect(x, y, x1 - x, y1 - y); g.strokeRect(x, y, Math.max(2, x1 - x), Math.max(2, y1 - y)); }
    const meta = GA.meta[GA.key(s.graph)] || {}, loaded = [...s.nodes.values()].filter(n => !n.virtual && n.id !== s.root).length;
    const t = '読込 ' + loaded + '人' + (meta.total != null ? ' ／ 全体 ' + meta.total + '人' : ''); if (v.miniCap._t !== t) { v.miniCap.textContent = t; v.miniCap._t = t; }
    v.miniMs = performance.now() - t0;                                               // 実測用(1回の描き直しにかかった時間)
  }
  function miniBox(v) {
    const cv = v.mini = h('canvas', { 'aria-hidden': 'true' }); v.miniCap = h('small', {});
    const box = h('div', { class: 'om-mini', style: UI.mini ? '' : 'display:none' }, h('small', {}, '表示範囲'), cv, v.miniCap);
    const go = e => { const m = v.mm, c = v.s.cam; if (!m || !c) return; const r = cv.getBoundingClientRect(), wx = (e.clientX - r.left - m.ox) / m.sc, wy = (e.clientY - r.top - m.oy) / m.sc; setCam({ x: v.vw / 2 - wx * c.k, y: availH(v) / 2 - wy * c.k, k: c.k }); };
    let on = false;
    cv.addEventListener('pointerdown', guard(e => { on = true; try { cv.setPointerCapture(e.pointerId); } catch (x) {} go(e); }));
    cv.addEventListener('pointermove', guard(e => { if (on) go(e); }));
    const end = () => { on = false; }; cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    const btn = h('button', { class: 'om-minib', 'aria-label': '縮小図（表示範囲）を開閉', title: '縮小図（表示範囲）を開閉', 'aria-expanded': String(!!UI.mini), on: { click: guard(() => { UI.mini = !UI.mini; btn.setAttribute('aria-expanded', String(UI.mini)); vis(box, UI.mini); miniDraw(); }) } }, '▦');
    return [box, btn];
  }

  function act(T) {                                                  // カードを押したとき
    const id = T.n.id;
    if (T.kind === 'node') { if (V.R.lod === 'detail') select(id); else { select(id, true); centerOn(id, 1); } }
    else if (T.kind === 'agg') expand(id).catch(fail);
    else if (T.kind === 'more') loadMore(id).catch(fail);
    else if (T.kind === 'err') { T.n.st = ''; (T.n.kids ? loadMore(id) : expand(id)).catch(fail); }
  }
  // 1本指=移動、2本指=拡大縮小、ホイール=カーソル位置を中心に拡大縮小(地図を触った後・フォーカス中・全画面のときだけ)、ダブルタップ/ダブルクリック=その場所を拡大。5px未満の動き=タップ。
  // キーボード(地図にフォーカスがあるとき): 矢印=移動、＋/－=拡大縮小、Home=起点、Esc=詳細を閉じる
  function gestures(v) {
    const el = v.view, ps = new Map(); let d = null, pd = 0, last = 0, lx = 0, ly = 0; v.focusOn = false;
    const pt = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const tap = guard(e => {
      const [x, y] = pt(e), c = v.s.cam, wx = (x - c.x) / c.k, wy = (y - c.y) / c.k, now = performance.now();
      if (now - last < 320 && Math.hypot(x - lx, y - ly) < 24) { last = 0; return zoomAt(1.6, x, y, true); }      // ダブルタップ/ダブルクリック=その場所を拡大
      last = now; lx = x; ly = y;
      const T = v.s.items.find(t => wx >= t.x && wx <= t.x + W && wy >= t.y && wy <= t.y + H); if (T) act(T);
    });
    el.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button !== 0) return; v.focusOn = true; cancelAnimationFrame(v.anim); try { el.setPointerCapture(e.pointerId); } catch (x) {} ps.set(e.pointerId, e); if (ps.size === 2) { const [a, b] = [...ps.values()]; pd = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (d) d.moved = 99; } else if (ps.size === 1) d = { x: e.clientX, y: e.clientY, moved: 0 }; });
    el.addEventListener('pointermove', guard(e => {
      if (!ps.has(e.pointerId)) return; const prev = ps.get(e.pointerId); ps.set(e.pointerId, e); const c = v.s.cam;
      if (ps.size >= 2) { const [a, b] = [...ps.values()], n = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, r = el.getBoundingClientRect(), cx = (a.clientX + b.clientX) / 2 - r.left, cy = (a.clientY + b.clientY) / 2 - r.top, k = clamp(c.k * n / (pd || n), KMIN, KMAX), f = k / c.k; pd = n; v.s.cam = { x: cx - (cx - c.x) * f + (e.clientX - prev.clientX) / 2, y: cy - (cy - c.y) * f + (e.clientY - prev.clientY) / 2, k }; frame(); return; }
      if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; d.moved += Math.abs(dx) + Math.abs(dy); d.x = e.clientX; d.y = e.clientY;
      if (d.moved >= 5) { el.classList.add('drag'); v.s.cam = { ...c, x: c.x + dx, y: c.y + dy }; frame(); }
    }));
    const up = cancel => e => { if (!ps.has(e.pointerId)) return; ps.delete(e.pointerId); try { el.releasePointerCapture(e.pointerId); } catch (x) {} if (ps.size) { const o = [...ps.values()][0]; if (d) { d.x = o.clientX; d.y = o.clientY; } return; } el.classList.remove('drag'); const t = d; d = null; if (!cancel && t && t.moved < 5) tap(e); };
    el.addEventListener('pointerup', up(false)); el.addEventListener('pointercancel', up(true));       // pointercancel(着信・画面回転・ブラウザのジェスチャーに奪われた等): タップ扱いにせず、指の記録だけ捨てる
    el.addEventListener('pointermove', guard(e => {                // マウスを乗せると、縮小の段でも 名前・ランク・配下人数 の吹き出し(1枚)
      if (e.pointerType !== 'mouse' || e.buttons || !v.R || v.R.lod === 'detail') return tipOff(v);
      const [x, y] = pt(e), c = v.s.cam, wx = (x - c.x) / c.k, wy = (y - c.y) / c.k, T = v.s.items.find(t => t.kind === 'node' && wx >= t.x && wx <= t.x + W && wy >= t.y && wy <= t.y + H);
      if (!T || T.n.virtual) return tipOff(v); const n = T.n;
      if (v.tip._id !== n.id) { v.tip._id = n.id; v.tip.replaceChildren(h('b', n.name ? { 'data-noi18n': '' } : {}, n.name || '（名前なし）'), h('div', {}, n.rank ? h('span', { 'data-noi18n': '' }, n.rank) : 'ランク未取得'), h('div', {}, '配下 ' + (n.count || 0) + '人 ・ ' + sti(n.status).join(' '))); }
      vis(v.tip, true); v.tip.style.left = Math.max(4, Math.min(x + 14, v.vw - v.tip.offsetWidth - 6)) + 'px'; v.tip.style.top = Math.max(4, Math.min(y + 14, v.vh - v.tip.offsetHeight - 6)) + 'px';
    }));
    el.addEventListener('pointerleave', () => tipOff(v)); el.addEventListener('pointerdown', () => tipOff(v));
    el.addEventListener('wheel', guard(e => { tipOff(v); if (!(v.focusOn || e.ctrlKey || el.contains(document.activeElement) || document.body.classList.contains('full'))) return; e.preventDefault(); const [x, y] = pt(e); zoomAt(Math.exp(-clamp(e.deltaY, -240, 240) * .0016), x, y); }), { passive: false });   // 地図を触った後(またはフォーカス中・全画面)だけホイールを受け取る。それ以外はページのスクロール
    el.addEventListener('click', guard(e => { if (e.detail !== 0) return; const b = e.target.closest('[data-k]'), T = b && v.s.items.find(t => t.key === b.dataset.k); if (T) act(T); }));   // キーボード(Enter/Space)でカードを押したとき
    el.addEventListener('keydown', guard(e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; const c = v.s.cam, mv = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
      if (mv) setCam({ ...c, x: c.x + mv[0], y: c.y + mv[1] }); else if (e.key === '+' || e.key === '=' || e.key === ';') zoomAt(1.3, null, null, true); else if (e.key === '-' || e.key === '_') zoomAt(1 / 1.3, null, null, true); else if (e.key === 'Home') goHome(); else return;
      e.preventDefault();
    }));
    for (const x of [el, v.wrap]) x.addEventListener('scroll', () => { x.scrollTop = x.scrollLeft = 0; });      // カードへのフォーカス移動などで入れ物ごとずれないようにする(overflow:clip が効かないブラウザ向け)
    v.off = e => { if (!v.wrap.contains(e.target)) v.focusOn = false; }; document.addEventListener('pointerdown', v.off);
  }

  // ---------- V5-8 全体表示・タイトル保持者のみ ----------
  const touch = () => { if (V) V.act = (V.act || 0) + 1; return V && V.act; };      // 利用者の操作の通し番号。全体表示の取得中に別の操作があったら、届いた応答は使わない
  // 全体表示: いまの表示の起点の配下を、サーバーから1回(上限 MAXITEMS 人まで)で受け取り、全部開いて収める。もう一度押すと、押す前の開き具合とカメラに戻す
  function ingestAll(s, d) {
    if (d.node) upsert(s, d.node);
    const by = new Map();
    for (const x of d.nodes) { const n = upsert(s, x); n.parent = x.parent; n.side = x.side || null; if (x.slots) n.slots = x.slots; n.total = x.total; if (!x.total && !n.kids) n.kids = []; if (!by.has(x.parent)) by.set(x.parent, []); by.get(x.parent).push(n.id); }
    for (const [pid, ks] of by) { const p = s.nodes.get(pid); if (!p) continue; p.kids = p.kids || []; for (const k of ks) if (!p.kids.includes(k)) p.kids.push(k); p.loaded = Math.max(p.loaded || 0, ks.length); p.st = ''; }
  }
  async function expandAll() {
    const v = V; if (!v || v.allBusy || UI.mode !== 'chart' || !v.view) return; const s = v.s;
    if (s.allSnap) { const p = s.allSnap; s.allSnap = null; s.allMsg = ''; touch(); for (const n of s.nodes.values()) n.open = p.open.has(n.id); s.view = p.view; s.cam = p.cam; redraw(); allUI(); return; }
    const p0 = { open: new Set([...s.nodes.values()].filter(n => n.open).map(n => n.id)), view: s.view, cam: s.cam && { ...s.cam } }, a = touch();
    let total = null;
    if (!s.flat) {
      v.allBusy = true; allUI(); let d;
      try { d = await GA.call('/api/org/subtree?graph=' + s.graph + (s.view != null && s.view !== s.root && s.view !== '' ? '&node=' + encodeURIComponent(s.view) : '')); }
      catch (e) { if (e.name !== 'AbortError' && V === v) flash(e.status === 429 || e.status === 403 ? e.message : '全体を読み込めませんでした。時間をおいて、もう一度お試しください。'); return; }
      finally { if (V === v) { v.allBusy = false; allUI(); } }
      if (V !== v || v.s !== s || v.act !== a || UI.mode !== 'chart' || s.view !== p0.view) return;      // 待っている間に別の操作があった: 古い応答は使わない
      ingestAll(s, d); total = d.total; v.lastAll = { calls: 1, total: d.total, got: d.nodes.length };
    }
    const st = [s.nodes.get(s.view)], seen = new Set(); let cnt = 0;
    while (st.length) { const n = st.pop(); if (!n || seen.has(n.id)) continue; seen.add(n.id); if (n.kids) { n.open = true; for (const k of n.kids) { cnt++; st.push(s.nodes.get(k)); } } }
    if (total == null) total = cnt;
    s.allSnap = p0; redraw();
    const shown = s.items.filter(T => T.kind === 'node').length - 1;
    s.allMsg = shown < total ? '全体 ' + total + '人のうち ' + shown + '人を表示' : '';
    const k = s.bounds ? fitBox(s.bounds, KMIN, 1, true) : 1; allUI(); status();
    v.lastAll = { ...(v.lastAll || { calls: 0 }), total, shown, k: +k.toFixed(3) };
  }
  function allUI() {
    const v = V; if (!v) return; const on = !!v.s.allSnap, busy = !!v.allBusy, can = UI.mode === 'chart' && !v.locked && !v.lite, l = busy ? '全体を読み込み中' : on ? '全体表示を元に戻す' : '全体表示（配下をすべて開いて収める）';
    for (const b of [v.allB, v.allM, v.allC]) { if (!b) continue; const ic = b.classList.contains('ic'); b.textContent = busy ? (ic ? '…' : '読み込み中…') : ic ? (on ? '↺' : '⊞') : on ? '元に戻す' : '全体表示';
      b.disabled = busy; b.setAttribute('aria-busy', String(busy)); b.setAttribute('aria-pressed', String(on)); b.title = l; b.setAttribute('aria-label', l); vis(b, can); }
  }
  // タイトル保持者のみ: サーバーが範囲の全体から作った縮約の木(親=上にたどって最初の保持者、なければ起点)を、別の店(flat)に入れて表示を差し替える。元の店(開き具合・カメラ)は触らないので、切ると元に戻る
  function tstore(base, d) {
    const t = blank(base.graph), fin = n => Object.assign(n, { kids: [], loaded: 0, total: 0, open: true, st: '' }); t.flat = true; t.base = base; t.tt = { total: d.titled_total, scope: d.scope_total, more: d.has_more };
    let r; if (d.node) r = upsert(t, d.node); else t.nodes.set('', r = { id: '', virtual: true, name: '全体', member: '', status: 'active', rank: null, count: d.scope_total, parent: null });
    fin(r); t.root = t.view = r.id;
    for (const x of d.nodes) { const n = fin(upsert(t, x)), p = t.nodes.get(x.parent) || r; n.parent = p.id; n.side = x.side || null; n.gap = x.between || 0; p.kids.push(n.id); p.total = p.loaded = p.kids.length; }
    return t;
  }
  async function setTitled(on) {
    const v = V; if (!v || v.locked || v.lite) return; const base = v.s.flat ? v.s.base : v.s, g = v.tgen = (v.tgen || 0) + 1; touch();
    if (!on) { v.tbusy = false; if (v.s.flat) { v.s = base; tUI(); return draw(); } return tUI(); }
    if (v.s.flat) return;
    if (base.q || filtOn(base) || base.snap) { clearTimeout(v.ftimer); v.q.value = ''; base.q = ''; base.filter = { rank: '', status: '', series: '', gen: '' }; v.fctl && v.fctl.abort(); v.fctl = null; base.res = null; v.resShow = false; resUI(); await restore(); if (V !== v || v.tgen !== g) return; }   // 検索・絞り込みとは同時に使わない(外してから)
    v.tbusy = true; tUI(); let d;
    try { d = await GA.call('/api/org/titled?graph=' + base.graph + (base.view != null && base.view !== base.root && base.view !== '' ? '&node=' + encodeURIComponent(base.view) : '')); }
    catch (e) { if (V === v && v.tgen === g) { v.tbusy = false; tUI(); if (e.name !== 'AbortError') flash(e.status === 429 || e.status === 403 ? e.message : 'タイトル保持者を読み込めませんでした。もう一度お試しください。'); } return; }   // 通信失敗は「0人」とは別に知らせる
    if (V !== v || v.tgen !== g || v.s !== base) return;
    v.tbusy = false; v.s = tstore(base, d); v.lastTitled = { total: d.titled_total, scope: d.scope_total, got: d.nodes.length }; tUI(); return draw();
  }
  function dropTitled(v) {                     // 検索・絞り込み・経路ジャンプ・概要は全員の木で行う: 「タイトル保持者のみ」を自動で切る
    if (!v || !v.s.flat) return; v.s = v.s.base; v.tgen = (v.tgen || 0) + 1; v.tbusy = false; tUI(); inspect(v.s.sel == null ? null : v.s.nodes.get(v.s.sel), true);
    flash('「タイトル保持者のみ」を切りました（検索・絞り込みは全員から探します）');
  }
  function tUI() {
    const v = V; if (!v || !v.tB) return; const on = !!v.s.flat, busy = !!v.tbusy;
    v.tB.textContent = busy ? '読み込み中…' : on ? '✓ タイトル保持者のみ' : 'タイトル保持者のみ'; v.tB.setAttribute('aria-pressed', String(on)); v.tB.disabled = busy; v.tB.setAttribute('aria-busy', String(busy));
    vis(v.tB, !v.locked && !v.lite && UI.mode !== 'overview'); vis(v.dirB, UI.mode === 'chart' && v.s.graph !== 'binary' && !v.locked && !on); panelUI(); allUI(); status();
  }

  // ---------- 3つのモード ----------
  const seg = (cur, opts, set) => h('div', { class: 'seg' }, ...opts.map(([k, l]) => h('button', { class: k === cur ? '' : 'sub', ...(k === cur ? { 'aria-pressed': 'true' } : { 'aria-pressed': 'false' }), on: { click: guard(() => set(k)) } }, l)));
  async function drawOverview() {
    const v = V, s = v.s, box = v.body, bin = s.graph === 'binary';
    box.replaceChildren(st('load'));
    const d = await GA.overview(s.graph); if (V !== v) return;
    const grid = h('div', { class: 'om-ov' + (bin ? ' bin' : '') }), more = h('div', {});
    const openSeries = x => guard(() => reveal([x.id]));
    const card = x => h('button', { style: '--rc:' + rcol(x.rank), on: { click: openSeries(x) } }, h('b', {}, bin && x.side ? SIDE[x.side] + '系列' : h('span', { 'data-noi18n': '' }, x.name || '（名前なし）')), h('span', { class: 'n' }, x.total + '人'),
      x.active == null ? null : h('small', {}, '有効 ' + x.active + '人'), h('small', {}, bin ? ['先頭: ', h('span', { 'data-noi18n': '' }, x.name || '（名前なし）')] : null, x.rank ? [bin ? ' ・ ' : '', h('span', { 'data-noi18n': '' }, x.rank)] : (bin ? ' ・ ' : '') + 'ランク未取得'), h('small', {}, 'タップして組織図で開く'));
    const add = xs => { for (const x of xs) grid.append(card(x)); };
    if (bin && d.slots) for (const sd of ['L', 'R']) { const x = d.series.find(y => y.side === sd); if (x) grid.append(card(x)); else grid.append(h('button', { class: 'p', disabled: '' }, h('b', {}, SIDE[sd] + '系列'), h('span', {}, d.slots[sd] === 'confirmed_empty' ? '○ 空き枠' : '？ 不明'), h('small', {}, d.slots[sd] === 'confirmed_empty' ? 'まだ誰もいません' : '確認できません'))); }
    else add(d.series);
    let off = d.offset + d.series.length;
    const moreBtn = () => more.replaceChildren(off < d.series_total ? h('button', { class: 'sub', on: { click: guard(async e => { e.target.disabled = true; const p = await GA.overview(s.graph, off); off += p.series.length; add(p.series); moreBtn(); }) } }, 'もっと見る（ほか ' + (d.series_total - off) + '系列）') : '');
    moreBtn();
    GA.meta[GA.key(s.graph)] = { ...(GA.meta[GA.key(s.graph)] || {}), updated_at: d.updated_at, stale: d.stale, total: d.total };
    box.replaceChildren(...[cfresh(d), h('div', { class: 'om-ovroot' }, h('b', d.root ? { 'data-noi18n': '' } : {}, d.root ? d.root.name || '-' : '全体'), h('div', {}, h('span', { class: 'n' }, d.total + '人'), ' ', h('small', { style: 'display:inline' }, bin ? '配下（バイナリ）' : '配下（エンロール）')), d.active == null ? null : h('small', {}, 'うち有効 ' + d.active + '人')),
      h('small', { class: 'dim', style: 'display:block;margin-top:8px' }, (bin ? '左右の系列' : '直紹介の系列（人数の多い順） ' + d.series_total + '系列') + '。人数は系列の先頭の人を含みます。'),
      d.series_total || (bin && d.slots) ? grid : st('empty', '配下はありません'), more].filter(Boolean));
    status();
  }
  function drawList() {
    const v = V, s = v.s, all = build(s, v.lite), rows = [], lim = v.listLim || 300, on = filtOn(s);
    const walk = [all[0]].filter(Boolean);                           // 深さ優先で1列に(再帰しない)
    while (walk.length && rows.length < lim) { const T = walk.pop(); rows.push(T); for (let i = T.kids.length - 1; i >= 0; i--) walk.push(T.kids[i]); }
    s.marked = on;
    const row = T => {
      const n = T.n, pad = 'padding-left:' + Math.min(T.d, 12) * 18 + 'px';
      if (T.kind !== 'node') {
        if (T.kind === 'agg') return null;                            // 一覧では「＋」が展開の合図
        const [a, b] = PSEUDO[T.kind](T), go = T.kind === 'more' || T.kind === 'err';
        return h('div', { class: 'ps', style: pad }, go ? h('button', { class: 'sub', on: { click: guard(() => act(T)) } }, T.kind === 'more' ? 'もっと見る（ほか ' + (n.total - n.kids.length) + '人）' : b) : a + (b ? '（' + b + '）' : ''));
      }
      const can = n.count > 0 && !(v.lite && T.par), open = n.open && n.kids, hit = on && matches(s, n);
      return h('div', { class: 'node' + (s.sel === n.id ? ' sel' : '') + (hit ? ' hit' : on && T.par ? ' dim' : ''), 'data-id': n.id }, h('div', { class: 'l', style: pad },
        v.lite && T.par ? null : h('button', { class: 'tog', 'aria-label': '配下を開閉', 'aria-expanded': open ? 'true' : 'false', ...(can ? {} : { disabled: '' }), on: { click: guard(() => toggle(n.id)) } }, can ? (open ? '－' : '＋') : '・'),
        h('button', { class: 'nm', title: n.name || '', ...(n.name ? { 'data-noi18n': '' } : {}), on: { click: guard(() => select(n.id)) } }, n.name || '（名前なし）'), h('small', { 'data-noi18n': '' }, n.member),
        n.virtual ? null : n.rank ? h('span', { class: 'rk', 'data-noi18n': '', style: '--rc:' + rcol(n.rank) }, n.rank) : h('small', { class: 'dim' }, 'ランク未取得'),
        hit ? h('span', { class: 'badge h' }, '★ 一致') : null, s.flat && n.gap ? h('span', { class: 'badge' }, '間に ' + n.gap + '人') : null,
        (T.side || n.side) ? h('span', { class: 'badge' }, SIDE[T.side || n.side]) : null, n.count ? h('span', { class: 'badge' }, '配下' + n.count) : null, n.status !== 'active' ? h('span', { class: 'badge c' }, sti(n.status).join(' ')) : null));
    };
    v.body.replaceChildren(...[cfresh(GA.meta[GA.key(s.graph)]),
      on ? h('p', { class: 'dim', style: 'margin:0 0 6px' }, '一覧の ★ は、開いている行のうち条件に合う人です。まだ開いていない人も含めた全体の件数と一覧は、検索結果に出ます。') : null,
      h('section', { class: 'om-list' }, rows.map(row), walk.length ? h('button', { class: 'sub', on: { click: guard(() => { v.listLim = lim + 300; drawList(); }) } }, '続きを表示') : null),
      v.lite ? h('p', { class: 'dim' }, 'さらに下の階層は ' + ((FM.enrollment_detail || {}).min_rank || '') + ' から表示されます') : null].filter(Boolean));
    status();
  }
  async function drawChart() {
    const v = V, s = v.s;
    v.world = h('div', { class: 'om-world' }); v.cards = h('div', {}); v.labs = h('div', {});
    const svg = document.createElementNS(NS, 'svg'), mkp = c => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', c); svg.append(p); return p; };
    svg.setAttribute('width', 1); svg.setAttribute('height', 1); svg.setAttribute('aria-hidden', 'true'); v.links = mkp('om-links'); v.linkd = mkp('om-linkd'); v.silc = document.createElementNS(NS, 'g'); svg.append(v.silc); v.silp = mkp('om-silp'); v.silh = mkp('om-silh');
    v.world.append(svg, v.cards, v.labs); v.els = new Map(); v.R = null;
    v.view = h('div', { class: 'om-view', tabindex: '0', role: 'group', 'aria-label': '組織図。ドラッグや矢印キーで移動、ホイール・2本指・＋－キーで拡大縮小、Homeキーで起点へ戻ります。読み上げには「一覧」を使ってください。' }, v.world);
    v.lodNote = h('div', { class: 'om-lod', style: 'display:none', role: 'status' }); if (UI.legend == null) UI.legend = innerWidth >= 1024;
    v.leg = h('div', { class: 'om-leg', style: 'display:none', role: 'group', 'aria-label': '凡例（ランクの色）' }); v.tip = h('div', { class: 'om-tip', role: 'tooltip', style: 'display:none' });
    const btn = (t, l, fn) => h('button', { 'aria-label': l, title: l, on: { click: guard(fn) } }, t);
    v.wrap = h('div', { class: 'om-wrap' }, v.view, v.lodNote, v.leg, v.tip, miniBox(v),
      h('div', { class: 'om-ctl' }, btn('＋', '拡大', () => zoomAt(1.3, null, null, true)), btn('－', '縮小', () => zoomAt(1 / 1.3, null, null, true)), btn('⤢', '読み込んだ範囲を収める', () => fit()), v.allC = h('button', { class: 'om-allb ic', on: { click: guard(expandAll) } }), btn('◎', '現在位置（選択中の人。いなければ起点）へ', () => { const id = v.s.sel; if (id == null || !centerOn(id)) home(); })));
    v.wrap.append(v.stat); v.stat.setAttribute('role', 'button'); v.stat.setAttribute('tabindex', '0'); v.stat.setAttribute('aria-expanded', 'false'); v.stat.title = '件数の内訳';   // 組織図では件数を地図の中(左上)に1行で置く。押すと内訳
    v.body.replaceChildren(...[cfresh(GA.meta[GA.key(s.graph)]), h('button', { class: 'vh', on: { click: guard(() => setMode('list')) } }, '読み上げソフトをお使いの方へ: 同じ内容を「一覧」で表示します'), v.wrap, v.lite ? h('p', { class: 'dim' }, 'さらに下の階層は ' + ((FM.enrollment_detail || {}).min_rank || '') + ' から表示されます') : null].filter(Boolean));
    v.size = () => { if (!v.view || !v.view.isConnected) return; const mn = v.main; if (v.shell.classList.contains('fs')) return void (mn.style.height = '');
      const nv = document.getElementById('nav'), r = nv && nv.getBoundingClientRect(), under = r && r.height && r.width >= innerWidth - 2 && r.top > innerHeight / 2 ? innerHeight - r.top : 0;   // 画面の残りを地図に使う(下に固定のナビがあればその上まで)
      mn.style.height = Math.max(340, innerHeight - (mn.getBoundingClientRect().top + scrollY) - under - 8) + 'px'; };
    v.size(); addEventListener('resize', v.size);
    v.vw = v.view.clientWidth; v.vh = v.view.clientHeight;
    v.ro = new ResizeObserver(guard(() => { if (!v.view.isConnected) return; v.vw = v.view.clientWidth; v.vh = v.view.clientHeight; v.dirty = true; setDh(); frame(); })); v.ro.observe(v.view);
    const had = !!s.cam;                                            // 前のカメラが残っていれば、そのまま復元する(ページを離れて戻ったとき・モードを切り替えたとき)
    gestures(v); redraw(); allUI();
    if (!had && s.sel != null && s.items.some(T => T.kind === 'node' && T.n.id === s.sel)) centerOn(s.sel, Math.max(s.cam.k, KNAME), false);
  }
  async function ensureRoot() {
    const v = V, s = v.s;
    if (s.root == null || !s.nodes.get(s.root) || !s.nodes.get(s.root).kids) {
      const res = await GA.children(s.graph, [{ id: '', offset: 0 }]); if (V !== v) return;
      const e = res.get(''); if (e.slot_state === 'unavailable') throw Object.assign(new Error('forbidden'), { status: 403 });
      const r = ingest(s, e, ''); r.open = true; s.view = s.root;
      if (s.graph === 'binary' && !r.virtual && innerWidth >= 700) { const ks = r.kids.filter(i => s.nodes.get(i).count); if (ks.length) { await load(s, ks).catch(x => { if (x.name === 'AbortError') throw x; }); ks.forEach(i => { const k = s.nodes.get(i); if (k.kids) k.open = true; }); } }   // バイナリは最初から2段目まで(幅の狭い画面は1段目まで=名前が読める倍率で左右が収まる)
    }
    if (s.view == null) s.view = s.root;
  }
  async function draw() {
    const v = V; if (!v) return;
    try { await draw0(v); }
    catch (e) {                                                      // 通信・回数制限などで出せなかったときは、その場に理由と「もう一度」を出す(権限なしは呼び出し元がロック表示にする)
      if (e.name === 'AbortError' || !e.status || e.status === 401 || e.status === 403) throw e;
      if (V === v) v.body.replaceChildren(st('error', e.message || '読み込みに失敗しました。再読み込みしてください。', h('button', { class: 'sub', on: { click: guard(draw) } }, 'もう一度読み込む')));
    }
  }
  // 画面の幅とモードから、置き方を決める。pc=幅1024px以上、dock=左右のペインを並べる(PCの組織図・一覧)、fs=全画面(携帯の組織図は常に。PCは「全画面」を押したとき)
  function layoutMode() {
    const v = V; if (!v || !v.shell.isConnected) return; const sh = v.shell, pc = innerWidth >= 1024, chart = UI.mode === 'chart' && !v.locked, fs = chart && (!pc || !!UI.full), dock = pc && UI.mode !== 'overview' && !v.locked;
    v.pc = pc; v.dock = dock; sh.classList.toggle('pc', pc); sh.classList.toggle('dock', dock); sh.classList.toggle('fs', fs);
    for (const m of ['overview', 'chart', 'list']) sh.classList.toggle(m, UI.mode === m);
    fullscreen(fs);                                                  // app.html の全画面(ヘッダー・ナビを消す)。ページを移ると show() が必ず外す
    (!pc && fs ? v.pslot : v.mslot).append(v.modes); (pc ? v.dslot : v.pslot).append(v.dirB);
    v.backB.setAttribute('aria-label', pc ? '全画面を終了' : '全画面の地図を閉じて、概要へ戻る');
    if (v.fullB) { v.fullB.textContent = UI.full ? '全画面を終了' : '全画面'; vis(v.fullB, chart); }
    setDh();
  }
  function panelUI() {                                               // 絞り込みの引き出しの中身(条件・件数)。件数は全範囲をサーバーで数えたもの
    const v = V; if (!v || !v.pfilt) return; const s = v.s, f = s.filter, on = filtOn(s), r = s.res, n = Object.values(f).filter(Boolean).length;
    v.filtB.textContent = '絞り込み' + (n ? '（' + n + '）' : ''); v.filtB.classList.toggle('on', on); v.menuB.classList.toggle('on', on || !!s.flat); v.menuB.setAttribute('aria-label', on ? 'メニュー（表示・絞り込み）。絞り込み中' : 'メニュー（表示・絞り込み）');
    const sel = (k, lab, opts) => { const id = 'omf-' + k; return [h('label', { for: id }, lab), h('select', { id, on: { change: guard(e => setFilter(k, e.target.value)) } }, opts.map(([val, l, no]) => h('option', { value: val, ...(no ? { 'data-noi18n': '' } : {}), ...(val === f[k] ? { selected: '' } : {}) }, l)))]; };
    const ser = (v.series || []).map(x => s.graph === 'binary' && x.side ? [x.side, SIDE[x.side] + '系列'] : [x.id, x.name || '（名前なし）', 1]);
    if (f.series && !ser.some(x => x[0] === f.series)) ser.push([f.series, f.series, 1]);
    const tg = !v.locked && !v.lite && UI.mode !== 'overview';
    v.pfilt.replaceChildren(...[tg ? h('div', { class: 'om-ptog' }, h('button', { class: 'sub om-tb', 'aria-pressed': String(!!s.flat), ...(v.tbusy ? { disabled: '' } : {}), on: { click: guard(() => { v.shell.classList.remove('popen'); return setTitled(!V.s.flat); }) } }, v.tbusy ? '読み込み中…' : s.flat ? '✓ タイトル保持者のみ（押すと全員に戻す）' : 'タイトル保持者のみ'),
        h('small', { class: 'dim' }, 'タイトル保持者 = Silver 以上のランクの人（ランク未取得の人は含みません）'), UI.mode === 'chart' ? v.allM : null) : null,
      h('h2', {}, '絞り込み'),
      sel('rank', 'ランク', [['', 'すべて'], ...RANKS.map(x => [x, x, 1]), ['none', 'ランク未取得']]), sel('status', '状態', [['', 'すべて'], ['active', '✓ 有効'], ['suspended', '‖ 停止'], ['cancelled', '× 退会']]),
      sel('series', '系列（起点の直下）', [['', 'すべて'], ...ser]), sel('gen', '世代（起点から数えて）', [['', 'すべて'], ['1', '1世代目（直下）'], ['2', '2世代目'], ['3', '3世代目'], ['4', '4世代目'], ['5+', '5世代目より下']]),
      on ? h('p', { role: 'status', 'aria-live': 'polite', style: 'margin:10px 0 0;font-weight:700' }, !r || r.loading && r.total == null ? '一致 集計中…' : r.err ? '一致 未取得（通信に失敗しました）' : r.total === 0 ? '一致 0人（該当する人はいません）' : '★ 一致 ' + r.total + '人') : null,
      on ? h('small', { class: 'dim', style: 'display:block' }, '表示できる範囲の全体を、サーバーで数えています。まだ開いていない人も含みます。地図では一致した人に ★ と太い枠を付け、そこまでの経路を薄く残します。', r && r.scope != null ? h('span', {}, ' 対象 ' + r.scope + '人') : null) : h('small', { class: 'dim', style: 'display:block;margin-top:8px' }, '条件を選ぶと、表示できる範囲の全体から探します（まだ開いていない人も含みます）。'),
      on ? h('div', { class: 'act' }, r && r.err ? h('button', { on: { click: guard(() => query()) } }, 'もう一度') : null,
        r && r.total ? h('button', { class: 'sub', on: { click: () => { v.shell.classList.remove('popen'); v.resShow = true; resUI(); } } }, '一致した人の一覧を見る') : null,
        h('button', { class: 'sub', on: { click: guard(clearFilter) } }, '条件をすべて外す')) : null].flat().filter(Boolean));
  }
  async function seriesUI() {                                        // 左のペイン・絞り込みで使う「直下の系列」(概要と同じAPI。50系列まで)
    const v = V, s = v.s; v.series = null; v.serBox.replaceChildren();
    if (v.locked || v.lite) return;
    const d = await GA.overview(s.graph).catch(e => { if (e.name === 'AbortError') throw e; return null; }); if (V !== v || v.s !== s || !d) return;
    v.series = d.series; const bin = s.graph === 'binary';
    v.serBox.replaceChildren(h('h2', { style: 'font-size:16px;margin:12px 0 4px' }, '直下の系列'), ...d.series.map(x => h('button', { class: 'om-ser', on: { click: guard(() => reveal([x.id])) } }, h('span', bin && x.side ? {} : { 'data-noi18n': '' }, bin && x.side ? SIDE[x.side] + '系列' : x.name || '-'), h('b', {}, x.total + '人'))),
      d.has_more ? h('small', { class: 'dim' }, h('span', {}, 'ほか ' + (d.series_total - d.series.length) + '系列'), h('span', {}, '。続きは「概要」で見られます。')) : d.series.length ? '' : h('small', { class: 'dim' }, '配下はありません'));
    panelUI();
  }
  async function draw0(v) {
    teardown(v); v.view = null; v.els = null; v.mini = null; v.statS.textContent = v.statD.textContent = ''; v.stat.classList.remove('open'); v.top.after(v.stat); for (const a of ['role', 'tabindex', 'aria-expanded', 'title']) v.stat.removeAttribute(a);
    const s = v.s, g = s.graph, bin = g === 'binary';
    v.locked = bin && !ok('binary_detail'); v.lite = MODE === 'member' && !bin && !ok('enrollment_detail');
    v.modes.replaceChildren(seg(UI.mode, [['overview', '概要'], ['chart', '組織図'], ['list', '一覧']], setMode)); v.graphs.replaceChildren(seg(g, [['enrollment', 'エンロール'], ['binary', 'バイナリ']], setGraph));
    v.dirB.textContent = UI.dir === 'h' ? '縦向きにする' : '横向きにする'; vis(v.dirB, UI.mode === 'chart' && !bin && !v.locked);
    const can = !v.locked && !v.lite; vis(v.findEl, can); vis(v.filtB, can); vis(v.pfilt, can); if (!can) v.shell.classList.remove('resopen');
    layoutMode(); v.q.value = s.q || ''; resUI(); crumbs(); tUI(); seriesUI().catch(fail);
    if (v.locked) return void v.body.replaceChildren(lockBox('binary_detail'));
    if (UI.mode === 'overview') return drawOverview();
    v.body.replaceChildren(st('load'));
    await ensureRoot(); if (V !== v) return;
    UI.mode === 'list' ? drawList() : await drawChart();
    crumbs(); inspect(s.sel == null ? null : s.nodes.get(s.sel), true);
  }
  function setMode(m) { const v = V; touch(); if (m === 'overview' && v && v.s.flat) { v.s = v.s.base; v.tgen++; } UI.mode = m; if (m !== 'chart') UI.full = false; emit('mode', { mode: m }); return draw(); }
  function setGraph(g) { const v = V; touch(); v.tgen++; v.tbusy = false; GRAPH = g; v.fctl && v.fctl.abort(); v.fctl = null; v.s = store(g); v.resShow = false; v.shell.classList.remove('ropen'); return draw(); }
  function setDir(d) { UI.dir = d; const s = V.s; s.cam = null; s.cams.clear(); V.dirB.textContent = d === 'h' ? '縦向きにする' : '横向きにする'; redraw(); }

  async function mount(m, opts = {}) {
    css(); await feats();
    if (!ok('direct_members')) { m.replaceChildren(lockBox('direct_members')); return; }
    if (opts.mode) UI.mode = opts.mode;
    if (V) teardown(V);
    const v = V = { m, opts, s: store(GRAPH), body: h('div', { class: 'om-body' }), tgen: 0, act: 0 };
    v.statS = h('span', { role: 'status', 'aria-live': 'polite' }); v.statD = h('span', { class: 'd' });
    const stToggle = () => { if (v.stat.parentElement === v.wrap) v.stat.setAttribute('aria-expanded', String(v.stat.classList.toggle('open'))); };
    v.stat = h('div', { class: 'om-stat', on: { click: stToggle, keydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stToggle(); } } } }, h('span', {}, v.statS, v.statD));
    v.modes = h('div', { class: 'om-o2' }); v.graphs = h('div', { class: 'om-o2' }); v.mslot = h('div', { class: 'om-slot' }); v.dslot = h('div', { class: 'om-slot' }); v.pslot = h('div', {});
    v.dirB = h('button', { class: 'sub', on: { click: guard(() => setDir(UI.dir === 'h' ? 'v' : 'h')) } }, '');
    const pop = on => { v.shell.classList.toggle('popen', on == null ? undefined : on); if (v.shell.classList.contains('popen')) { v.resShow = false; v.shell.classList.remove('resopen'); panelUI(); } };
    v.filtB = h('button', { class: 'sub om-filtb', 'aria-haspopup': 'true', on: { click: () => pop() } }, '絞り込み');
    v.tB = h('button', { class: 'sub om-tb', 'aria-pressed': 'false', title: 'Silver 以上のランクの人だけを表示', on: { click: guard(() => setTitled(!v.s.flat)) } }, 'タイトル保持者のみ');
    v.allB = h('button', { class: 'sub om-allb', on: { click: guard(expandAll) } }); v.allM = h('button', { class: 'sub om-allb', on: { click: guard(() => { v.shell.classList.remove('popen'); return expandAll(); }) } });
    v.fullB = h('button', { class: 'sub', on: { click: guard(() => { UI.full = !UI.full; layoutMode(); v.size && v.size(); }) } }, '全画面');
    v.menuB = h('button', { class: 'sub om-menub', 'aria-haspopup': 'true', 'aria-label': 'メニュー（表示・絞り込み）', title: 'メニュー', on: { click: () => pop() } }, '☰');
    v.backB = h('button', { class: 'sub om-back', on: { click: guard(() => { if (v.pc) { UI.full = false; layoutMode(); v.size && v.size(); } else setMode('overview'); }) } }, '← 戻る');
    v.findEl = findBox(v);
    v.crumb = h('div', { class: 'om-crumb', role: 'navigation', 'aria-label': '起点から選択中の人までの経路' });
    const posTag = ME && ME.kind === 'member' && (ME.positions || []).length > 1 ? h('span', { class: 'pill om-pos', title: '表示中のポジション' }, 'ポジション ', h('b', { 'data-noi18n': '' }, ME.position)) : null;   // V5-4: 複数ポジションの人には、どのポジションの地図かを全画面でも出す
    v.lopenB = h('button', { class: 'sub om-lopen', 'aria-expanded': String(UI.lopen), on: { click: () => setL(!UI.lopen) } }, '検索・系列'); v.ropenB = h('button', { class: 'sub om-ropen', on: { click: () => v.shell.classList.remove('rclosed') } }, '詳細');
    v.top = h('div', { class: 'om-top' }, v.backB, h('h1', {}, '組織マップ'), posTag, v.findEl, v.mslot, v.graphs, h('div', { class: 'om-tools' }, v.dslot, v.allB, v.tB, v.filtB, v.fullB), v.menuB, h('div', { class: 'om-row2' }, v.lopenB, v.crumb, v.ropenB));
    v.resBox = h('div', { class: 'om-res' }); v.serBox = h('div', { class: 'om-series' });
    const foldL = h('button', { class: 'sub om-fold', on: { click: () => setL(false) } }, '‹ たたむ');
    v.left = h('aside', { class: 'om-left', 'aria-label': '検索結果と直下の系列' }, foldL, v.resBox, v.serBox);
    v.rbody = h('div', {});
    v.right = h('aside', { class: 'om-right om-drawer', role: 'region', 'aria-label': '選択中の会員の詳細' }, h('button', { class: 'sub om-fold', on: { click: () => { v.shell.classList.remove('rclosed'); } } }, '‹ 詳細'),
      h('div', { class: 'om-rhead' }, grip(v), h('button', { class: 'sub x', 'aria-label': '詳細を閉じる', title: '詳細を閉じる', on: { click: guard(closeDetail) } }, '✕')), v.rbody);
    v.pfilt = h('div', {});
    v.panel = h('div', { class: 'om-panel', role: 'group', 'aria-label': 'メニュー（表示・絞り込み）' }, h('div', { class: 'om-rh' }, h('b', {}, 'メニュー'), h('button', { class: 'sub x', on: { click: () => pop(false) } }, '閉じる')), v.pslot, v.pfilt,
      opts.onOld ? h('div', { class: 'act' }, h('button', { class: 'sub', on: { click: () => opts.onOld() } }, '前の表示に戻す')) : null);
    v.main = h('div', { class: 'om-main' }, v.left, h('div', { class: 'om-stage' }, v.body), v.right, v.panel);
    v.shell = h('div', { class: 'om-shell' + (UI.lopen ? '' : ' lclosed') + (v.s.sel == null ? ' rclosed' : '') }, v.top, v.stat, v.main);      // PC: 誰も選んでいない間は右の欄をたたんで地図を広く(選ぶと開く)
    // Esc: 開いているものを1つずつ閉じる(メニュー → 検索結果 → 詳細)。枠の外を押したら、メニューと検索結果は閉じる
    v.shell.addEventListener('keydown', guard(e => { if (e.key !== 'Escape') return; const c = v.shell.classList; if (c.contains('popen')) pop(false); else if (c.contains('resopen')) { v.resShow = false; resUI(); } else if (v.dock ? !c.contains('rclosed') && v.s.sel != null : c.contains('ropen')) closeDetail(); else return; e.preventDefault(); }));
    v.shell.addEventListener('pointerdown', e => { const c = v.shell.classList; if (c.contains('popen') && !v.panel.contains(e.target) && !v.menuB.contains(e.target) && !v.filtB.contains(e.target)) pop(false); if (c.contains('resopen') && !v.dock && !v.left.contains(e.target) && !v.findEl.contains(e.target)) { v.resShow = false; resUI(); } });
    v.onResize = () => { if (V === v && v.shell.isConnected) { layoutMode(); v.size && v.size(); } }; addEventListener('resize', v.onResize);
    m.replaceChildren(v.shell);
    await draw();
  }
  function teardown(v) { cancelAnimationFrame(v.anim); v.ro && v.ro.disconnect(); v.off && document.removeEventListener('pointerdown', v.off); v.size && removeEventListener('resize', v.size); v.size = null; }
  function reset() { GA.clear(); STORES.clear(); if (V) { teardown(V); V.fctl && V.fctl.abort(); clearTimeout(V.ftimer); removeEventListener('resize', V.onResize); } V = null; }
  // ミニマップ用: 読み込んで並べた範囲(world)、いま画面に見えている範囲(view=world座標)、カードの一覧。まだ読み込んでいない範囲は含まない
  function bounds() {
    const v = V; if (!v || !v.s.bounds) return null; const s = v.s, c = s.cam;
    return { world: { ...s.bounds }, view: c && v.view ? { x0: -c.x / c.k, y0: -c.y / c.k, x1: (v.vw - c.x) / c.k, y1: (v.vh - c.y) / c.k } : null, card: { w: W, h: H }, vertical: s.vert,
      items: s.items.map(T => ({ id: T.n.id, kind: T.kind, slot_state: SLOT[T.kind], x: T.x, y: T.y, depth: T.d, side: T.side || null, parent: T.par ? T.par.n.id : null, hit: !!T.hit })) };
  }
  const state = () => { const v = V; if (!v) return null; const s = v.s, meta = GA.meta[GA.key(s.graph)] || {}, r = s.res; return { graph: s.graph, mode: UI.mode, dir: UI.dir, root: s.root, view: s.view, selected: s.sel, camera: s.cam && { ...s.cam }, lod: v.R && v.R.lod, lite: !!v.lite,
    layout: { pc: !!v.pc, dock: !!v.dock, full: v.shell.classList.contains('fs'), detail: v.dock ? !v.shell.classList.contains('rclosed') : v.shell.classList.contains('ropen') },
    search: { q: s.q, filter: { ...s.filter }, total: r ? r.total : null, shown: r ? r.items.length : 0, loading: !!(r && r.loading), failed: !!(r && r.err), saved: !!s.snap, hits_on_map: s.nhit || 0, last_jump: v.lastJump || null },
    counts: { total: meta.total == null ? null : meta.total, loaded: [...s.nodes.values()].filter(n => !n.virtual && n.id !== s.root).length, items: s.items.length, visible: v.visible || 0, mounted: v.mounted || 0 }, mini: { open: !!UI.mini, draw_ms: v.miniMs == null ? null : +v.miniMs.toFixed(2) }, titled: s.flat ? { ...s.tt, shown: s.nodes.size - 1 } : null, all: { on: !!s.allSnap, busy: !!v.allBusy, msg: s.allMsg || '', last: v.lastAll || null }, updated_at: meta.updated_at || null, stale: !!meta.stale }; };

  return { mount, reset, state, bounds, adapter: GA,
    getCamera: () => V && V.s.cam && { ...V.s.cam }, setCamera: (c, animate) => setCam({ ...V.s.cam, ...c }, animate), zoomBy: (f, cx, cy) => zoomAt(f, cx, cy, true), fit, home, centerOn,
    select: (id, quiet) => select(id, quiet), node: id => V && V.s.nodes.get(id), expand, expandMany, collapse, toggle, loadMore, reveal, setRoot, setMode, setGraph, setDir,
    goHome, focusNode, closeDetail, expandAll, setTitled, search: t => { dropTitled(V); V.q.value = t; V.s.q = String(t || '').trim(); V.resShow = true; return query(); }, clearSearch, setFilter, clearFilter, pick,
    RANKS, SLOT, limits: { KMIN, KMAX, KNAME, KCHIP, CAP, MAXITEMS, W, H } };
})();
window.ORGMAP = ORGMAP;   // app.html は window.ORGMAP の有無で新旧を切り替える
