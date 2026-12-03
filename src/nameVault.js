// 【v8_7_88】先生の氏名と管理者のメールアドレスに鍵をかける（学校の外の Supabase に置かない）
//
// しくみ：
//   - 保存する前に、このブラウザの中で、先生の氏名（teachers[].name）と管理者のメールアドレス（adminEmails）を
//     暗号化（AES-GCM）して data.enc に入れる。teachers[].name には先生の ID を入れ、adminEmails は空にする
//   - 鍵は、管理者のブラウザ（localStorage）と、配る閲覧 URL の # のうしろ（#k=…）だけに置く。
//     # のうしろはサーバーに送られないので、Supabase も Vercel も鍵を知らない
//   - 読み込んだあと、鍵で氏名にもどす。鍵がないときは、先生の欄に ID（T01 など）が出る
//
// 時間割の計算（ドラッグ・重複検出など）は ID で動くので、さわらない。

export const NAME_KEY_STORAGE = 'komanavi-name-key';

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64u(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64u(s) {
  const b64 = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** 鍵の形（32バイトを base64url にした43文字） */
export function isNameKey(k) {
  return typeof k === 'string' && /^[A-Za-z0-9_-]{43}$/.test(k);
}

/** 新しい鍵を作る（だれにも当てられない、ランダムな43文字） */
export function newNameKey() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toB64u(b);
}

/** URL の # のうしろから鍵を取り出す（なければ null） */
export function nameKeyFromHash(hash) {
  const h = String(hash || '').replace(/^#/, '');
  const k = new URLSearchParams(h).get('k');
  return isNameKey(k) ? k : null;
}

/** 閲覧 URL に鍵をつける */
export function withNameKey(url, key) {
  return isNameKey(key) ? `${url}#k=${key}` : url;
}

/** このブラウザに覚えた鍵（管理者だけ） */
export function loadNameKey() {
  try {
    const k = localStorage.getItem(NAME_KEY_STORAGE);
    return isNameKey(k) ? k : null;
  } catch (_) {
    return null;
  }
}

export function saveNameKey(key) {
  try {
    if (isNameKey(key)) localStorage.setItem(NAME_KEY_STORAGE, key);
  } catch (_) {}
}

async function importKey(key) {
  return crypto.subtle.importKey('raw', fromB64u(key), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * 保存する形にする。先生の氏名と管理者のアドレスを data.enc に暗号化して入れ、元の欄は ID・空にする。
 * 元の data は変えない（新しいオブジェクトを返す）。
 */
export async function sealData(data, key) {
  if (!data || typeof data !== 'object') return data;
  if (!isNameKey(key)) throw new Error('氏名の鍵がありません');
  const teachers = Array.isArray(data.teachers) ? data.teachers : [];
  const names = {};
  for (const t of teachers) if (t && t.id != null) names[t.id] = t.name ?? '';
  const payload = { names, adminEmails: Array.isArray(data.adminEmails) ? data.adminEmails : [] };
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(key), enc.encode(JSON.stringify(payload))),
  );
  return {
    ...data,
    teachers: teachers.map((t) => (t && t.id != null ? { ...t, name: String(t.id) } : t)),
    adminEmails: [],
    enc: { v: 1, iv: toB64u(iv), ct: toB64u(ct) },
  };
}

/**
 * 読み込んだデータを、画面で使う形にもどす。
 * state：
 *   'plain' … 鍵のかかっていない古いデータ（そのまま）
 *   'ok'    … 鍵で氏名にもどせた
 *   'nokey' … 鍵がない（先生の欄は ID のまま）
 *   'badkey'… 鍵がちがう（先生の欄は ID のまま）
 */
export async function unsealData(data, key) {
  if (!data || typeof data !== 'object' || !data.enc) return { data, state: 'plain' };
  const { enc: box, ...rest } = data;
  if (!isNameKey(key)) return { data: rest, state: 'nokey' };
  let payload;
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64u(box.iv) },
      await importKey(key),
      fromB64u(box.ct),
    );
    payload = JSON.parse(dec.decode(pt));
  } catch (_) {
    return { data: rest, state: 'badkey' };
  }
  const names = payload && typeof payload.names === 'object' && payload.names ? payload.names : {};
  return {
    data: {
      ...rest,
      teachers: (Array.isArray(rest.teachers) ? rest.teachers : []).map((t) =>
        t && Object.prototype.hasOwnProperty.call(names, t.id) ? { ...t, name: names[t.id] } : t,
      ),
      adminEmails: Array.isArray(payload.adminEmails) ? payload.adminEmails : [],
    },
    state: 'ok',
  };
}
