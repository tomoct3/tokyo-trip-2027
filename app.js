// 旅行マップ：旅行の一覧は trips.json、各旅行のスポットは trips.json の data に書いたファイル（東京は spots.json）
(function () {
  'use strict';

  const TYPES = {
    venue:     { label: '会場',          char: '会', color: 'var(--venue)' },
    stay:      { label: '宿',            char: '宿', color: 'var(--stay)' },
    art:       { label: '美術館・建築',  char: '美', color: 'var(--art)' },
    sight:     { label: '観光',          char: '観', color: 'var(--sight)' },
    food:      { label: '食事',          char: '食', color: 'var(--food)' },
    shop:      { label: 'お店',          char: '店', color: 'var(--shop)' },
    station:   { label: '駅',            char: '駅', color: 'var(--station)' },
    transport: { label: '空港',          char: '空', color: 'var(--transport)' }
  };
  let trip = null;        // 表示中の旅行（trips.json の1件）
  let tripList = null;    // trips.json 全体
  let dayList = [];       // 旅行の日付（Trips.days の結果）
  const DAY_LABEL = {};   // 12 → '12日(土)'

  const state = { day: 'all', fixedOnly: false, pair: null }; // pair: null | {from} | {from,to}
  let spots = [];
  let legacyHome = null;  // 古い形式：公開ファイルに置いた宿のピン（暗号化に移すまでの間だけ）
  let docs = [];
  const markers = {};

  // 前回の表示設定を覚えておく（使えない環境では無視）
  // 東京旅行はこれまでと同じ保存場所、ほかの旅行は旅行ごとに分けて覚える
  const viewKey = () => (trip && trip.id !== 'tokyo-2027-06' ? 'tripmap-view:' + trip.id : 'tripmap-view');
  function loadView() {
    try {
      const raw = localStorage.getItem(viewKey());
      const saved = JSON.parse(raw || '{}');
      if (saved.day && (saved.day === 'all' || DAY_LABEL[saved.day])) state.day = saved.day;
      if (saved.fixedOnly) state.fixedOnly = true;
      // 過去の旅行は、はじめて開いたときは「確定だけ」（行った場所だけ）にする
      if (raw === null && Trips.isPast(trip)) state.fixedOnly = true;
    } catch (e) { /* noop */ }
  }
  function saveView() {
    try { localStorage.setItem(viewKey(), JSON.stringify({ day: state.day, fixedOnly: state.fixedOnly })); } catch (e) { /* noop */ }
  }

  const map = L.map('map', { zoomControl: false, tap: true }).setView([35.70, 139.74], 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);

  // ---------- 行き方リンク ----------
  // 古い形式の宿（公開ファイルのおおよそのピン）は、この端末に保存した正確な住所で行き方を開く
  function stayAddress() { try { return (trip && localStorage.getItem(Trips.stayKey(trip))) || ''; } catch (e) { return ''; } }
  // 住所が分かっているスポットは、行き方を住所で開く（ピンの位置より正確）
  const ll = s => (legacyHome && s.id === legacyHome.id && stayAddress()) ? encodeURIComponent(stayAddress())
    : s.address ? encodeURIComponent(s.address) : s.lat + ',' + s.lng;

  // 「宿から」に使う宿：日付を選んでいればその夜に泊まる宿（なければ朝に出る宿）、
  // 「全部」のときはそのスポットの日程に泊まっている宿（複数あれば全部）
  function homesFor(s) {
    const st = spots.filter(x => x.type === 'stay' && x.id !== s.id);
    if (st.length <= 1) return st;
    if (state.day !== 'all') {
      const d = Number(state.day);
      const h = st.find(x => (x.nights || []).includes(d)) || st.find(x => (x.days || []).includes(d));
      return h ? [h] : [];
    }
    const sd = s.days || [];
    const rel = sd.length ? st.filter(x => !(x.days || []).length || x.days.some(k => sd.includes(k))) : st;
    return (rel.length ? rel : st).slice(0, 4);
  }
  function appleUrl(from, to) {
    let u = 'https://maps.apple.com/?daddr=' + ll(to) + '&dirflg=r';
    if (from) u += '&saddr=' + ll(from);
    return u;
  }
  function googleUrl(from, to) {
    let u = 'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + ll(to);
    if (from) u += '&origin=' + ll(from);
    return u;
  }
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // メモ中のURLをリンクにする
  function linkify(text) {
    return esc(text).replace(/https?:\/\/[^\s<>"']+/g, u => {
      const shown = u.length > 40 ? u.slice(0, 38) + '…' : u;
      return '<a href="' + u + '" target="_blank" rel="noopener">' + shown + '</a>';
    });
  }
  function popupHtml(s) {
    const t = TYPES[s.type] || TYPES.art;
    const days = (s.days || []).map(d => DAY_LABEL[d] || d).join('・');
    let h = '<p class="p-name">' + esc(s.name) + '</p>';
    h += '<div class="p-meta"><span class="p-badge ' + (s.status === 'fixed' ? 'fixed' : '') + '">' +
      (s.status === 'fixed' ? '確定' : '候補') + '</span>' + esc(t.label) +
      (days ? '　' + esc(s.status === 'fixed' ? days : days + ' に行けそう') : '') + '</div>';
    if (s.memo) h += '<p class="p-memo">' + linkify(s.memo) + '</p>';
    if (stampable(s)) {
      const v = visited[s.id];
      h += locked(s)
        ? '<div class="stampBtn on fixedStamp"><span>✓ 行った！（' + esc(md(v)) + '）</span></div><p class="p-memo" style="font-size:12px;color:#6e6e73">取り消し・日付の修正は編集ページからできます。</p>'
        : v
        ? '<button class="stampBtn on" data-id="' + esc(s.id) + '"><span>✓ 行った！（' + esc(md(v)) + '）</span><span class="undo">取り消す</span></button>'
        : '<button class="stampBtn" data-id="' + esc(s.id) + '">行ったよスタンプを押す</button>';
    }
    if (s.enc) {
      if (s.address) h += '<p class="p-memo">' + esc(s.address) + '</p>';
      h += '<p class="p-memo" style="font-size:12px;color:#6e6e73">合言葉を知っている人の地図にだけ表示されます（公開ファイルには暗号化して保存）。</p>';
    } else if (legacyHome && s.id === legacyHome.id) {
      h += '<p class="p-memo" style="font-size:12px;color:#6e6e73">' + (stayAddress()
        ? '行き方は、このiPhoneに保存した正確な住所で開きます。'
        : 'このピンはおおよその位置です。宿の情報は「確定・日程・宿を編集する」から合言葉で守って保存できます。') + '</p>';
    }
    h += '<div class="p-actions">';
    h += '<a class="btn primary" target="_blank" rel="noopener" href="' + appleUrl(null, s) + '">現在地から（Appleマップ）</a>';
    const homes = homesFor(s);
    homes.forEach(hm => {
      h += '<a class="btn secondary" target="_blank" rel="noopener" href="' + appleUrl(hm, s) + '">' +
        (homes.length > 1 ? esc(hm.name) + 'から' : '宿から') + '（Appleマップ）</a>';
    });
    h += '<a class="sub" target="_blank" rel="noopener" href="' + googleUrl(null, s) + '">Googleマップで開く（現在地から）</a>';
    if (s.url) h += '<a class="p-link" target="_blank" rel="noopener" href="' + esc(s.url) + '">公式サイト ↗</a>';
    h += '</div>';
    return h;
  }

  // stamped が true のときは、スタンプを押した瞬間の動きを付ける
  function iconFor(s, selected, stamped) {
    const t = TYPES[s.type] || TYPES.art;
    const cand = s.status !== 'fixed';
    return L.divIcon({
      className: 'pin' + (s.type === 'venue' ? ' big' : '') + (selected ? ' sel' : ''),
      html: '<span class="' + dotClass(s) + (stamped ? ' pop' : '') + '" style="--c:' + t.color + '">' + t.char + '</span>',
      iconSize: s.type === 'venue' ? [40, 40] : [30, 30], iconAnchor: s.type === 'venue' ? [20, 20] : [15, 15], popupAnchor: [0, -14]
    });
  }

  // ピンとリストの丸の見た目：行った（スタンプ）＞候補（薄い色）＞確定（濃い色）
  function dotClass(s) {
    return 'dot' + (visited[s.id] ? ' stamp' : s.status !== 'fixed' ? ' cand' : '');
  }

  function visible(s) {
    if (state.fixedOnly && s.status !== 'fixed') return false;
    if (state.day !== 'all' && !(s.days || []).includes(Number(state.day))) return false;
    return true;
  }

  function isSelected(s) {
    return !!state.pair && ((state.pair.from && state.pair.from.id === s.id) || (state.pair.to && state.pair.to.id === s.id));
  }

  function render(fit) {
    const shown = [];
    spots.forEach(s => {
      const m = markers[s.id];
      if (!m) return; // 位置が未設定の宿
      m.setIcon(iconFor(s, isSelected(s)));
      m.setZIndexOffset(s.type === 'venue' ? 3000 : s.type === 'stay' ? 2000 : (s.status === 'fixed' || visited[s.id]) ? 1000 : 0);
      if (visible(s)) { if (!map.hasLayer(m)) m.addTo(map); shown.push(m.getLatLng()); }
      else if (map.hasLayer(m)) map.removeLayer(m);
    });
    renderList();
    if (fit && shown.length) map.fitBounds(L.latLngBounds(shown), { padding: [40, 40], maxZoom: 15 });
  }

  // ---------- リスト ----------
  const drawer = document.getElementById('drawer');
  const backdrop = document.getElementById('backdrop');
  const listBtn = document.getElementById('listBtn');
  const GROUP_ORDER = ['venue', 'stay', 'transport', 'station', 'art', 'sight', 'food', 'shop'];

  function renderList() {
    const box = document.getElementById('spotList');
    const vis = spots.filter(visible);
    const dayText = state.day === 'all' ? '全部' : DAY_LABEL[state.day];
    document.getElementById('drawerTitle').textContent = 'スポット ' + vis.length + '件' + (state.fixedOnly ? '（確定だけ）' : '');
    if (!vis.length && !docs.length) { box.innerHTML = '<p class="empty">' + (spots.length ? '表示できるスポットがありません' : 'この旅行にはまだスポットがありません') + '</p>'; return; }
    // 確定は日程別（複数日のスポットは各日に出す）、候補はまとめて
    const fixed = vis.filter(s => s.status === 'fixed');
    const dayKeys = state.day === 'all' ? dayList : dayList.filter(d => d.key === Number(state.day));
    const groups = dayKeys.map(d => ({ label: '確定・' + d.label, cls: d.cls, items: fixed.filter(s => (s.days || []).includes(d.key)) }));
    // 日付が付いていない確定スポット（旅行の日付にない日だけが付いているものも含む）
    groups.push({ label: '確定・日程未定', items: fixed.filter(s => !(s.days || []).some(k => DAY_LABEL[k])) });
    groups.push({ label: '候補', items: vis.filter(s => s.status !== 'fixed') });
    let h = '';
    // 資料（作成してもらったページへのリンク）
    if (docs.length) {
      h += '<div class="grp doc"><span>資料</span><span class="cnt">' + docs.length + '</span></div>';
      docs.forEach(d => {
        h += '<a class="item doc" href="' + esc(d.url) + '" target="_blank" rel="noopener"><span class="docIcon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/></svg></span><span><div class="t">' +
          esc(d.title) + ' ↗</div>' + (d.note ? '<div class="m">' + esc(d.note) + '</div>' : '') + '</span></a>';
      });
    }
    groups.forEach(g => {
      if (!g.items.length) return;
      g.items = g.items.slice().sort((a, b) => GROUP_ORDER.indexOf(a.type) - GROUP_ORDER.indexOf(b.type));
      h += '<div class="grp ' + (g.label === '候補' ? 'cand' : 'fixed') + (g.cls ? ' ' + g.cls : '') + '"><span>' + g.label + '</span><span class="cnt">' + g.items.length + '件</span></div>';
      g.items.forEach(s => {
        const t = TYPES[s.type] || TYPES.art;
        const tag = state.pair && state.pair.from && state.pair.from.id === s.id ? '出発'
          : state.pair && state.pair.to && state.pair.to.id === s.id ? '到着' : '';
        h += '<button class="item' + (tag ? ' picked' : '') + '" data-id="' + esc(s.id) + '"><span class="' + dotClass(s) +
          '" style="--c:' + t.color + '">' + t.char + '</span><span><div class="t">' + esc(s.name) + (tag ? '<span class="tag">' + tag + '</span>' : '') +
          (visited[s.id] ? '<span class="vtag">行った ' + esc(md(visited[s.id])) + '</span>' : '') + '</div>' +
          (s.memo ? '<div class="m">' + esc(s.memo) + '</div>' : '') + '</span></button>';
      });
    });
    box.innerHTML = h;
  }

  function openDrawer(open) {
    drawer.classList.toggle('open', open);
    drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
    backdrop.hidden = !open;
    listBtn.classList.toggle('on', open);
    if (open) {
      document.getElementById('legend').hidden = true;
    } else {
      openPicker(false);
    }
  }
  listBtn.addEventListener('click', () => openDrawer(!drawer.classList.contains('open')));
  backdrop.addEventListener('click', () => openDrawer(false));
  document.getElementById('drawerClose').addEventListener('click', () => openDrawer(false));

  document.getElementById('spotList').addEventListener('click', e => {
    const item = e.target.closest('.item');
    if (!item) return;
    const s = spots.find(x => x.id === item.dataset.id);
    if (!s) return;
    if (state.pair) { pickPair(s); return; }
    if (!markers[s.id]) { window.open(appleUrl(null, s), '_blank'); return; } // 位置が未設定の宿は行き方だけ開く
    openDrawer(false);
    map.closePopup();
    map.flyTo([s.lat, s.lng], 16, { duration: 0.8 });
    map.once('moveend', () => markers[s.id].openPopup());
  });

  // 左へスワイプで閉じる
  let sx = null;
  drawer.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  drawer.addEventListener('touchend', e => {
    if (sx !== null && sx - e.changedTouches[0].clientX > 60) openDrawer(false);
    sx = null;
  }, { passive: true });

  // ---------- 2地点モード ----------
  const pairPanel = document.getElementById('pairPanel');
  const pairMsg = document.getElementById('pairMsg');
  const pairActions = pairPanel.querySelector('.pairActions');
  const pairBtn = document.getElementById('pairBtn');

  function updatePair() {
    const p = state.pair;
    pairPanel.hidden = !p;
    pairBtn.classList.toggle('on', !!p);
    updateListPair();
    if (!p) { render(false); return; }
    if (!p.from) { pairMsg.textContent = '出発地のピンを押してください'; pairActions.hidden = true; }
    else if (!p.to) { pairMsg.textContent = '出発：' + p.from.name + '\n目的地のピンを押してください'; pairActions.hidden = true; }
    else {
      pairMsg.textContent = p.from.name + ' → ' + p.to.name;
      document.getElementById('pairApple').href = appleUrl(p.from, p.to);
      document.getElementById('pairGoogle').href = googleUrl(p.from, p.to);
      pairActions.hidden = false;
    }
    pairMsg.style.whiteSpace = 'pre-line';
    render(false);
  }
  // リスト側の2地点表示
  function updateListPair() {
    const p = state.pair;
    document.getElementById('listPairBtn').classList.toggle('on', !!p);
    document.getElementById('listPair').hidden = !p;
    document.querySelector('.editLink').hidden = !!p;
    if (!p) return;
    const msg = document.getElementById('listPairMsg');
    const acts = document.getElementById('listPairActions');
    if (!p.from) { msg.textContent = '出発地を選んでください'; acts.hidden = true; }
    else if (!p.to) { msg.textContent = '出発：' + p.from.name + '\n到着地を選んでください'; acts.hidden = true; }
    else {
      msg.textContent = p.from.name + ' → ' + p.to.name;
      document.getElementById('listPairApple').href = appleUrl(p.from, p.to);
      document.getElementById('listPairGoogle').href = googleUrl(p.from, p.to);
      acts.hidden = false;
    }
  }
  document.getElementById('listPairBtn').addEventListener('click', () => {
    state.pair = state.pair ? null : {};
    map.closePopup();
    updatePair();
  });
  document.getElementById('listPairClear').addEventListener('click', () => { state.pair = null; updatePair(); });
  document.getElementById('listPairSwap').addEventListener('click', () => {
    if (state.pair && state.pair.from && state.pair.to) { state.pair = { from: state.pair.to, to: state.pair.from }; updatePair(); }
  });

  pairBtn.addEventListener('click', () => {
    state.pair = state.pair ? null : {};
    map.closePopup();
    document.getElementById('legend').hidden = true;
    updatePair();
  });
  document.getElementById('pairClose').addEventListener('click', () => { state.pair = null; updatePair(); });

  function pickPair(s) {
    if (!state.pair.from || state.pair.to) state.pair = { from: s };
    else if (state.pair.from.id !== s.id) state.pair.to = s;
    updatePair();
  }
  function onMarker(s, m) {
    if (state.pair) { pickPair(s); return; }
    m.openPopup();
  }

  // ---------- 上部の切り替え ----------
  // 日付のボタンは旅行の日付から作る（地図の上とリストの中の2か所）
  function buildTabs() {
    let top = '<button data-day="all">全部</button>', inList = top;
    dayList.forEach(d => {
      top += '<button data-day="' + d.key + '">' + d.key + '日<span class="wd"> ' + d.wd + '</span></button>';
      inList += '<button data-day="' + d.key + '" class="' + d.cls + '">' + d.key + '日<span class="wd">(' + d.wd + ')</span></button>';
    });
    document.getElementById('mapTabs').innerHTML = top;
    document.getElementById('listTabs').innerHTML = inList;
  }
  function syncTabs() { document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.day === String(state.day))); }
  ['mapTabs', 'listTabs'].forEach(id => document.getElementById(id).addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.day = b.dataset.day; syncTabs(); saveView(); render(true);
  }));

  // ---------- 旅行の切り替え ----------
  const tripBtn = document.getElementById('tripBtn');
  const tripPicker = document.getElementById('tripPicker');
  function showTrip() {
    document.getElementById('tripName').textContent = trip.title;
    document.getElementById('tripPeriod').textContent = Trips.periodText(trip);
    document.title = trip.title + 'の地図';
  }
  function renderPicker() {
    const now = tripList.trips.filter(t => !Trips.isPast(t));
    const past = tripList.trips.filter(t => Trips.isPast(t)).reverse(); // 新しい順
    let h = '';
    [['これからの旅行', now], ['過去の旅行', past]].forEach(([label, arr]) => {
      if (!arr.length) return;
      h += '<div class="grp ' + (label === '過去の旅行' ? 'past' : 'doc') + '"><span>' + label + '</span><span class="cnt">' + arr.length + '件</span></div>';
      arr.forEach(t => {
        h += '<a class="item trip' + (t.id === trip.id ? ' picked' : '') + '" href="./?trip=' + encodeURIComponent(t.id) + '" data-id="' + esc(t.id) + '"><span><div class="t">' + esc(t.title) +
          (t.id === trip.id ? '<span class="tag">表示中</span>' : '') + '</div><div class="m">' + esc(Trips.periodText(t)) + '</div></span></a>';
      });
    });
    tripPicker.innerHTML = h;
  }
  function openPicker(open) {
    tripPicker.hidden = !open;
    tripBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    tripBtn.classList.toggle('on', open);
    document.getElementById('spotList').hidden = open;
    document.getElementById('listTabs').hidden = open;
    document.getElementById('tripInfo').hidden = open || !tripInfoShown;
  }
  tripBtn.addEventListener('click', () => { if (tripList) { renderPicker(); openPicker(tripPicker.hidden); } });
  tripPicker.addEventListener('click', e => {
    const a = e.target.closest('a.trip'); if (!a) return;
    e.preventDefault();
    if (a.dataset.id === trip.id) { openPicker(false); return; }
    Trips.remember(a.dataset.id);
    // リストから過去の旅行を選んだときは、いつも「確定だけ」で開く
    const picked = tripList.trips.find(t => t.id === a.dataset.id);
    if (picked && Trips.isPast(picked)) {
      const key = 'tripmap-view:' + picked.id;
      try {
        const v = JSON.parse(localStorage.getItem(key) || '{}');
        v.fixedOnly = true;
        localStorage.setItem(key, JSON.stringify(v));
      } catch (err) { /* noop */ }
    }
    location.href = './?trip=' + encodeURIComponent(a.dataset.id);
  });
  const fixedOnly = document.getElementById('fixedOnly');
  fixedOnly.addEventListener('change', () => { state.fixedOnly = fixedOnly.checked; saveView(); render(true); });

  document.getElementById('legendBtn').addEventListener('click', () => {
    const lg = document.getElementById('legend');
    lg.hidden = !lg.hidden;
    if (!lg.hidden && state.pair) { state.pair = null; updatePair(); }
  });

  // ---------- 更新ボタン（新しい版があるときだけ表示） ----------
  // 起動時と、アプリに戻ってきたときに、公開中の最新ファイルと手元のファイルを比べる。
  // 中身が1つでも違えば「新しい版があります」と更新ボタンを出す。
  // spots.json は edit.html からも書き換わるので、スポットの変更も「新しい版」に含める。
  const APP_FILES = [location.pathname.endsWith('/') ? './' : 'index.html', 'app.js', 'style.css'];
  const ALL_FILES = ['./', 'index.html', 'app.js', 'style.css', 'trips.js', 'stays.js', 'trips.json', 'manifest.webmanifest', 'edit.html', Stays.FILE];
  let loadedSpotsText = null;
  let loadedTripsText = null;   // 今の旅行一覧（trips.json）
  let loadedStaysText = null;   // 暗号化した宿のファイル（stays.enc.json）
  let loadedAppTexts = null;    // 手元に覚えているアプリのファイル
  let lastCheck = 0, checking = false;
  const updateBar = document.getElementById('updateBar');

  function getText(f, cache) {
    return fetch(f, { cache }).then(r => (r.ok ? r.text() : null)).catch(() => null);
  }
  function checkForUpdate(force) {
    if (checking || !loadedSpotsText || updateBar.hidden === false) return;
    if (!force && Date.now() - lastCheck < 60 * 1000) return;
    checking = true; lastCheck = Date.now();
    const appTexts = loadedAppTexts
      ? Promise.resolve(loadedAppTexts)
      : Promise.all(APP_FILES.map(f => getText(f, 'force-cache'))).then(t => (loadedAppTexts = t));
    appTexts
      .then(mine => Promise.all([...APP_FILES, trip.data, 'trips.json', Stays.FILE].map(f => getText(f, 'no-store')))
        .then(latest => {
          const mineAll = [...mine, loadedSpotsText, loadedTripsText, loadedStaysText];
          // 通信できなかったファイル（null）は比べない
          const changed = latest.some((t, i) => t !== null && mineAll[i] !== null && t !== mineAll[i]);
          if (changed) updateBar.hidden = false;
        }))
      .finally(() => { checking = false; });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { checkForUpdate(false); if (spots.length) renderTripInfo(); }
  });
  window.addEventListener('pageshow', e => { if (e.persisted) checkForUpdate(true); });

  // ホーム画面のアプリは古いファイルを覚えていることがあるので、取り直してから開き直す
  document.getElementById('refresh').addEventListener('click', () => {
    const btn = document.getElementById('refresh');
    btn.textContent = '更新中…'; btn.disabled = true;
    Promise.all(ALL_FILES.concat(trip.data).map(f => fetch(f, { cache: 'reload' }).catch(() => null)))
      .then(() => { location.reload(); });
  });

  // ---------- 行ったよスタンプ ----------
  // 押したスポットと日付を、この端末の中に旅行ごとに保存する（{ スポットのid: "2027-06-13" }）
  // データファイルのスポットに "visited": "日付" があれば、最初からスタンプ済み（みんなの端末で同じ）。
  // この端末で取り消したときは、端末側に false を覚えておく。
  // 過去の旅行では、押してあるスタンプは取り消せない（押し直しで日付が変わらないように）
  // 編集ページでデータのスタンプ（押印・取り消し・日付）を直したら、そちらを優先する。
  // そのため、端末で押したときのデータの値（base）を覚えておき、データが変わっていたら端末側の分は捨てる。
  let visited = {};   // 画面に出すスタンプ（データ＋この端末）
  let mine = {};      // この端末で押した・取り消した分
  let base = {};      // この端末で押した・取り消したときの、データ側の値
  const visitKey = () => 'tripmap-visited:' + trip.id;
  const baseKey = () => 'tripmap-visited-base:' + trip.id;
  function loadVisited() {
    try { mine = JSON.parse(localStorage.getItem(visitKey()) || '{}') || {}; } catch (e) { mine = {}; }
    try { base = JSON.parse(localStorage.getItem(baseKey()) || '{}') || {}; } catch (e) { base = {}; }
    let dirty = false;
    Object.keys(mine).forEach(id => {
      const s = spots.find(x => x.id === id);
      const dv = (s && s.visited) || '';
      if (!(id in base)) { base[id] = dv; dirty = true; }                        // 以前からある分は今のデータを基準にする
      else if (base[id] !== dv) { delete mine[id]; delete base[id]; dirty = true; } // 編集ページで直された
    });
    Object.keys(base).forEach(id => { if (!(id in mine)) { delete base[id]; dirty = true; } });
    if (dirty) saveVisited();
    visited = {};
    spots.forEach(s => { if (s.visited) visited[s.id] = s.visited; });
    Object.keys(mine).forEach(id => { if (mine[id]) visited[id] = mine[id]; else delete visited[id]; });
  }
  // スポットを訪れた日：スポットの日程のうち旅行の最初の日（日程がなければ旅行の初日）
  function tripDay(s) {
    const ds = trip.dates || [];
    const hit = ds.find(d => (s.days || []).includes(Number(d.split('-')[2])));
    return hit || ds[0] || Trips.today();
  }
  const locked = s => stampable(s) && !!visited[s.id] && Trips.isPast(trip);
  function saveVisited() {
    try { localStorage.setItem(visitKey(), JSON.stringify(mine)); localStorage.setItem(baseKey(), JSON.stringify(base)); } catch (e) { /* noop */ }
  }
  // 宿・駅・空港はスタンプの対象外
  const stampable = s => !['stay', 'station', 'transport'].includes(s.type);
  const md = d => { const [, m, dd] = String(d).split('-').map(Number); return m + '/' + dd; };

  function toggleStamp(id) {
    const s = spots.find(x => x.id === id);
    if (!s || !stampable(s) || locked(s)) return;
    if (visited[id]) { delete visited[id]; mine[id] = s.visited ? false : undefined; }
    else { visited[id] = Trips.isPast(trip) ? tripDay(s) : Trips.today(); mine[id] = visited[id]; }
    if (mine[id] === undefined) { delete mine[id]; delete base[id]; } else base[id] = s.visited || '';
    saveVisited();
    const m = markers[id];
    m.setIcon(iconFor(s, isSelected(s), !!visited[id]));
    m.setZIndexOffset(s.type === 'venue' ? 3000 : (s.status === 'fixed' || visited[id]) ? 1000 : 0);
    if (m.isPopupOpen()) m.getPopup().update();
    renderList();
    renderTripInfo();
  }
  // ポップアップの中のボタン（ポップアップは開くたびに作り直されるので、まとめて受け取る）
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.stampBtn');
    if (!b) return;
    e.preventDefault();
    toggleStamp(b.dataset.id);
  });

  // ---------- カウントダウンと達成率（リストの上と地図の左下） ----------
  let tripInfoShown = false;
  // 旅行の日付と、旅行の目玉（trips.json の event）までの日数から表示する文を作る
  function countdownInfo() {
    const ds = trip.dates || [];
    if (!ds.length) return null;            // 日程未定
    const t = Trips.today();
    const toStart = Trips.dayDiff(t, ds[0]);
    const toEnd = Trips.dayDiff(t, ds[ds.length - 1]);
    if (toEnd < 0) return null;             // 旅行は終わった
    const ev = trip.event && trip.event.date ? trip.event : null;
    const toEv = ev ? Trips.dayDiff(t, ev.date) : null;
    const evName = ev ? esc(ev.name) : '';
    if (toStart > 0) {
      return {
        mode: 'before',
        main: toStart === 1 ? '明日出発！' : '出発まで あと<b>' + toStart + '</b>日',
        sub: ev && toEv > 0 ? evName + ' まで あと' + toEv + '日' : ''
      };
    }
    const n = 1 - toStart;
    if (ev && toEv === 0) return { mode: 'event', main: '今日は' + evName + '！', sub: '旅行' + n + '日目' };
    return {
      mode: 'during',
      main: '旅行' + n + '日目' + (toEnd === 0 ? '（最終日）' : ''),
      sub: ev && toEv === 1 ? '明日は' + evName + '！' : ev && toEv > 1 ? evName + ' まで あと' + toEv + '日' : ''
    };
  }
  // 行った数と、確定スポットのうち行った割合
  function stampInfo() {
    const all = spots.filter(s => stampable(s) && visited[s.id]).length;
    const targets = spots.filter(s => stampable(s) && s.status === 'fixed');
    const done = targets.filter(s => visited[s.id]).length;
    const ds = trip.dates || [];
    const started = ds.length > 0 && Trips.dayDiff(Trips.today(), ds[0]) <= 0;
    // 旅行が始まる前と、スタンプのない過去の旅行では出さない
    if (!all && (!started || Trips.isPast(trip))) return null;
    return { all, done, total: targets.length };
  }
  function renderTripInfo() {
    const c = countdownInfo();
    const st = stampInfo();
    const cd = document.getElementById('countdown');
    const ss = document.getElementById('stampStat');
    const pill = document.getElementById('countPill');
    cd.hidden = !c; pill.hidden = !c;
    if (c) {
      const html = '<div class="cdMain">' + c.main + '</div>' + (c.sub ? '<div class="cdSub">' + c.sub + '</div>' : '');
      cd.className = c.mode; cd.innerHTML = html;
      pill.className = c.mode; pill.innerHTML = html;
    }
    ss.hidden = !st;
    if (st) {
      const pct = st.total ? Math.round(st.done / st.total * 100) : 0;
      let h = '<div class="stTop"><span class="dot stamp" style="--c:var(--venue)">行</span><span>行ったよスタンプ <b>' + st.all + '</b>か所</span></div>';
      if (st.total) {
        h += '<div class="stRate">確定スポット ' + st.done + ' / ' + st.total + '（' + pct + '%）' + (st.done === st.total ? '　ぜんぶ行った！🎉' : '') + '</div>' +
          '<div class="sbar"><i style="width:' + pct + '%"></i></div>';
      }
      ss.innerHTML = h;
    }
    tripInfoShown = !!(c || st);
    document.getElementById('tripInfo').hidden = !tripInfoShown || !tripPicker.hidden;
  }
  document.getElementById('countPill').addEventListener('click', () => openDrawer(true));

  // ---------- 現在地 ----------
  let meMarker = null;
  document.getElementById('locate').addEventListener('click', () => {
    if (!navigator.geolocation) { alert('この端末では現在地を取得できません'); return; }
    navigator.geolocation.getCurrentPosition(pos => {
      const p = [pos.coords.latitude, pos.coords.longitude];
      if (meMarker) meMarker.setLatLng(p);
      else meMarker = L.circleMarker(p, { radius: 8, color: '#fff', weight: 3, fillColor: '#0a84ff', fillOpacity: 1 }).addTo(map);
      map.setView(p, Math.max(map.getZoom(), 15));
    }, () => alert('現在地を取得できませんでした。設定 → プライバシー → 位置情報サービスで、Safariの許可を確認してください。'),
    { enableHighAccuracy: true, timeout: 10000 });
  });

  function addMarker(s) {
    if (typeof s.lat !== 'number' || typeof s.lng !== 'number') return;
    const m = L.marker([s.lat, s.lng], { icon: iconFor(s, false), title: s.name, keyboard: true });
    m.bindPopup(() => popupHtml(s), { maxWidth: 280, autoPanPaddingTopLeft: [10, 80] });
    m.off('click', m._openPopup); // 自前でクリックを処理する
    m.on('click', () => onMarker(s, m));
    markers[s.id] = m;
  }

  // ---------- 宿（合言葉で暗号化） ----------
  // stays.enc.json を読み、この端末に鍵があればそのまま開く。なければリストに合言葉の欄を出す
  let staysFile = null;
  const stayLock = document.getElementById('stayLock');
  function showStays(data) {
    const keys = dayList.map(d => d.key);
    const list = (data.trips[trip.id] || []).map(st => ({
      id: 'enc:' + st.id, name: st.name || '宿', type: 'stay', status: 'fixed', enc: true,
      nights: st.nights || [], days: Stays.shownDays(st, keys),
      lat: st.lat, lng: st.lng, address: st.address || '', memo: st.memo || ''
    }));
    spots = spots.filter(s => !s.enc).concat(list);
    list.forEach(addMarker);
    stayLock.hidden = true;
    render(false);
  }
  function loadStays() {
    if (!window.Stays || !Stays.supported()) return null;
    return Stays.load().then(({ text, file }) => {
      loadedStaysText = text;
      staysFile = file;
      if (!file) return;
      return Stays.openCached(file).then(r => {
        if (r) showStays(r.data);
        else stayLock.hidden = false;
      });
    });
  }
  function tryUnlock() {
    const input = document.getElementById('stayPass');
    const err = document.getElementById('stayErr');
    const btn = document.getElementById('stayOpen');
    if (!input.value || !staysFile) return;
    btn.disabled = true; err.textContent = '確認中…';
    Stays.unlock(input.value, staysFile)
      .then(r => { input.value = ''; err.textContent = ''; showStays(r.data); })
      .catch(() => { err.textContent = '合言葉が違うようです。'; })
      .finally(() => { btn.disabled = false; });
  }
  document.getElementById('stayOpen').addEventListener('click', tryUnlock);
  document.getElementById('stayPass').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); tryUnlock(); } });

  // ---------- データ読み込み ----------
  fetch('trips.json', { cache: 'no-cache' })
    .then(r => (r.ok ? r.text() : null)).catch(() => null)
    .then(text => {
      loadedTripsText = text;
      tripList = Trips.fromText(text);
      trip = Trips.pick(tripList);
      dayList = Trips.days(trip);
      dayList.forEach(d => { DAY_LABEL[d.key] = d.label; });
      loadView();
      buildTabs();
      showTrip();
      if (trip.center) map.setView(trip.center, trip.zoom || 12);
      return fetch(trip.data, { cache: 'no-cache' });
    })
    .then(r => r.text())
    .then(text => {
      loadedSpotsText = text;
      const data = JSON.parse(text);
      spots = data.spots;
      legacyHome = spots.find(s => s.id === data.home && s.type === 'stay') || null;
      docs = data.docs || [];
      loadVisited();
      spots.forEach(addMarker);
      fixedOnly.checked = state.fixedOnly;
      syncTabs();
      document.getElementById('updated').textContent = 'データ更新日：' + data.updated;
      render(true);
      renderTripInfo();
      return loadStays();
    })
    .then(() => checkForUpdate(true))
    .catch(e => { console.error(e); alert('スポットのデータを読み込めませんでした。通信状況を確認して開き直してください。'); });
})();
