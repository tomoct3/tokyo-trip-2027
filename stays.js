// 宿の情報（名前・住所・位置・泊まる日）を合言葉で暗号化して保存する仕組み
// 公開ファイル stays.enc.json には暗号化した中身だけが入る。合言葉を知らないと読めない。
// 暗号化：合言葉 → PBKDF2（SHA-256・60万回）で鍵を作る → AES-GCM で暗号化（すべてiPhoneの中で行う）
// 地図（index.html）と編集ページ（edit.html）の両方で使う
window.Stays = (function () {
  'use strict';
  const FILE = 'stays.enc.json';
  const KEY = 'tripmap-stay-key';   // この端末に覚えておく鍵（合言葉そのものは保存しない）
  const ITER = 600000;
  const AAD = new TextEncoder().encode('tripmap-stays-v1');
  const MIN_LEN = 10;

  const b64 = buf => { let s = ''; new Uint8Array(buf).forEach(b => s += String.fromCharCode(b)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  function supported() { return !!(window.crypto && crypto.subtle && window.isSecureContext !== false); }

  // 公開中の暗号化ファイルを読む（まだ無ければ null）
  function load(cache) {
    return fetch(FILE, { cache: cache || 'no-cache' })
      .then(r => (r.ok ? r.text() : null)).catch(() => null)
      .then(text => {
        if (!text) return { text: null, file: null };
        try { return { text, file: JSON.parse(text) }; } catch (e) { return { text, file: null }; }
      });
  }

  function derive(pass, saltB64, iter) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
      .then(base => crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: iter || ITER },
        base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']));
  }

  function decryptWith(key, file) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv), additionalData: AAD }, key, unb64(file.ct))
      .then(buf => normalize(JSON.parse(new TextDecoder().decode(buf))));
  }
  function normalize(d) { d = d && typeof d === 'object' ? d : {}; d.trips = d.trips && typeof d.trips === 'object' ? d.trips : {}; return d; }

  // 鍵をこの端末に覚えておく／取り出す
  function remember(key, salt) {
    return crypto.subtle.exportKey('raw', key).then(raw => {
      try { localStorage.setItem(KEY, JSON.stringify({ salt, k: b64(raw) })); } catch (e) { /* noop */ }
    });
  }
  function cached(salt) {
    let c = null;
    try { c = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { c = null; }
    if (!c || c.salt !== salt) return Promise.resolve(null);
    return crypto.subtle.importKey('raw', unb64(c.k), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']).catch(() => null);
  }
  function forget() { try { localStorage.removeItem(KEY); } catch (e) { /* noop */ } }
  function hasCached() { try { return !!localStorage.getItem(KEY); } catch (e) { return false; } }

  // 覚えている鍵で開く。開けなければ null（合言葉の入力が必要）
  function openCached(file) {
    if (!file || !supported()) return Promise.resolve(null);
    return cached(file.salt).then(key => key ? decryptWith(key, file).then(data => ({ key, data })).catch(() => null) : null);
  }
  // 合言葉で開く。違っていたら Error('wrong') になる
  function unlock(pass, file) {
    return derive(pass, file.salt, file.iter).then(key =>
      decryptWith(key, file).then(data => remember(key, file.salt).then(() => ({ key, data })),
        () => { throw new Error('wrong'); }));
  }

  // 新しい合言葉で鍵を作る（新規作成と合言葉の変更）
  function newKey(pass) {
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    return derive(pass, salt, ITER).then(key => remember(key, salt).then(() => ({ key, salt })));
  }
  // 暗号化して、保存するファイルの中身（文字）を作る。毎回新しい iv を使う
  function seal(key, salt, data) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(normalize(data)));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plain).then(ct =>
      JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt, iv: b64(iv), ct: b64(ct) }, null, 2) + '\n');
  }

  // 泊まる日（nights：その夜に泊まる日の「日」の数字）から、地図に宿を出す日を決める
  // 例：12日と13日の夜に泊まる → 12・13・14日に表示（14日はチェックアウトの日）
  function shownDays(stay, dayKeys) {
    const n = stay.nights || [];
    if (!dayKeys.length || !n.length) return dayKeys.slice();
    const out = new Set();
    dayKeys.forEach((k, i) => { if (n.includes(k)) { out.add(k); if (i + 1 < dayKeys.length) out.add(dayKeys[i + 1]); } });
    return dayKeys.filter(k => out.has(k));
  }

  return { FILE, MIN_LEN, supported, load, openCached, unlock, newKey, seal, forget, hasCached, shownDays };
})();
