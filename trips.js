// 旅行の一覧（trips.json）を読み込み、今どの旅行を表示するかを決める共通の処理
// 地図（index.html）と編集ページ（edit.html）の両方で使う
window.Trips = (function () {
  'use strict';
  const KEY = 'tripmap-trip';
  const WD = ['日', '月', '火', '水', '木', '金', '土'];

  // trips.json が読めないときは、これまでの東京旅行だけで動かす
  const FALLBACK = {
    default: 'tokyo-2027-06',
    trips: [{ id: 'tokyo-2027-06', title: '東京・Radiohead', dates: ['2027-06-12', '2027-06-13', '2027-06-14'], event: { name: 'Radiohead', date: '2027-06-13' }, data: 'spots.json', center: [35.70, 139.74], zoom: 11 }]
  };

  // trips.json の中身（文字）から一覧を作る。壊れていたら東京旅行だけにする
  function fromText(text) {
    try {
      const j = JSON.parse(text);
      return j && Array.isArray(j.trips) && j.trips.length ? j : FALLBACK;
    } catch (e) { return FALLBACK; }
  }
  function load(cache) {
    return fetch('trips.json', { cache: cache || 'no-cache' })
      .then(r => (r.ok ? r.text() : ''))
      .catch(() => '')
      .then(fromText);
  }

  function saved() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function remember(id) { try { localStorage.setItem(KEY, id); } catch (e) { /* noop */ } }

  // 優先順位：URLの ?trip= → このiPhoneで前回見ていた旅行 → trips.json の default
  function pick(list) {
    const byId = id => list.trips.find(t => t.id === id);
    const q = new URLSearchParams(location.search).get('trip');
    const t = (q && byId(q)) || byId(saved()) || byId(list.default) || list.trips[0];
    remember(t.id);
    return t;
  }

  // 日付 "2027-06-12" → 日のキー（12）と表示用の文字
  function days(trip) {
    return (trip.dates || []).map(s => {
      const [y, m, d] = s.split('-').map(Number);
      const wd = new Date(y, m - 1, d).getDay();
      return { key: d, month: m, wd: WD[wd], cls: wd === 6 ? 'sat' : wd === 0 ? 'sun' : 'wkd', label: d + '日(' + WD[wd] + ')' };
    });
  }

  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // 2つの日付（"2027-06-12" の形）が何日離れているか。b が a より後なら正の数
  function dayDiff(a, b) {
    const f = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    return Math.round((f(b) - f(a)) / 86400000);
  }
  // 「過去の旅行」かどうか：archive の指定があるか、最終日が過ぎていれば過去
  function isPast(trip) {
    if (trip.archive) return true;
    const ds = trip.dates || [];
    return ds.length > 0 && ds[ds.length - 1] < today();
  }

  // 一覧に出す期間の文字（例：2027/6/12–14）
  function periodText(trip) {
    if (trip.period) return trip.period;
    const ds = trip.dates || [];
    if (!ds.length) return '';
    const f = s => s.split('-').map(Number);
    const [y1, m1, d1] = f(ds[0]), [y2, m2, d2] = f(ds[ds.length - 1]);
    if (ds.length === 1) return y1 + '/' + m1 + '/' + d1;
    return y1 + '/' + m1 + '/' + d1 + '–' + (y1 !== y2 ? y2 + '/' + m2 + '/' : m1 !== m2 ? m2 + '/' : '') + d2;
  }

  // 宿の正確な住所（この端末だけに保存）。東京旅行はこれまでと同じ場所を使う
  function stayKey(trip) { return trip.id === FALLBACK.default ? 'tripmap-stay-address' : 'tripmap-stay-address:' + trip.id; }

  return { load, fromText, pick, remember, days, isPast, periodText, stayKey, today, dayDiff };
})();
