/* A chapter is a book-only overlay. Never send the reader's cached document
   to the notes service. Its story, handouts and settings may all be stale. */
window.BookSync = (() => {
  'use strict';
  const keys = ['adventure-notes-v1', 'dnd-v3'];
  const queueKey = 'adventure-book-pending';
  const preview = new URLSearchParams(location.search).get('local') === '1';
  const {mergeEdits} = AdventureClues;
  let original, url;

  function endpoint() {
    try { return localStorage.getItem('adventure-notes-gs-url') || localStorage.getItem('dnd-gs-url') || ''; }
    catch { return ''; }
  }
  function load(data) {
    original = data;
    url = endpoint();
    return mergeEdits(data.book?.edits, AdventureClues.read().book?.edits);
  }
  function queued() {
    const queue = JSON.parse(localStorage.getItem(queueKey) || 'null');
    return url && queue?.url === url ? queue.stamps : {};
  }
  function pending() {
    try { return Object.keys(queued()).length > 0; }
    catch { return false; }
  }

  // Keep only timestamps in the outbox. Drafts are already in the two local
  // copies used by the notes app, including its JSON export/backup feature.
  function persist(edits, stamps) {
    if (url !== endpoint()) throw Error('雲端連結已變更，請重新開啟冒險書。');
    const previous = new Map();
    function write(key, value) {
      const before = localStorage.getItem(key);
      if (before === value) return;
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      previous.set(key, before);
    }
    try {
      const baseline = localStorage.getItem(keys[0]) || localStorage.getItem(keys[1]);
      for (const key of keys) {
        // Re-read after every await, preserving any unsynced notes in other tabs.
        const raw = localStorage.getItem(key) || baseline;
        const data = raw ? JSON.parse(raw) : original;
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error();
        const book = {...data.book, edits:mergeEdits(edits, data.book?.edits)};
        write(key, JSON.stringify({...data, book}));
      }
      if (url) write(queueKey, Object.keys(stamps).length ? JSON.stringify({url, stamps}) : null);
    } catch {
      for (const [key, before] of previous) {
        if (before === null) localStorage.removeItem(key);
        else localStorage.setItem(key, before);
      }
      throw Error('書稿尚未儲存，請確認瀏覽器允許本機儲存且空間足夠。');
    }
  }
  async function request(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const options = {cache:'no-store', signal:controller.signal};
      if (body) Object.assign(options, {method:'POST', body:new URLSearchParams({value:JSON.stringify(body)})});
      const response = await fetch(url, options);
      const result = await response.json();
      if (!response.ok || !result.ok) throw Error();
      return result;
    } finally { clearTimeout(timer); }
  }

  const local = message => ({synced:false, localOnly:true, message});
  const complete = () => ({synced:true, localOnly:false, message:'冒險書已儲存並同步，原始筆記未變更。'});
  async function sync() {
    if (!url) return local('冒險書已儲存在此裝置，原始筆記未變更。');
    if (preview) return local('已儲存本機書稿，請在一般閱讀模式同步。');
    if (!pending()) return complete();
    try {
      const result = await request();
      const cloud = JSON.parse(result.data || 'null');
      if (!cloud?.nodes || typeof cloud.nodes !== 'object' || Array.isArray(cloud.nodes) || !Array.isArray(cloud.rootIds)) {
        return local('已儲存本機書稿，請先在冒險筆記確認雲端資料。');
      }
      const stamps = queued();
      const cached = AdventureClues.read();
      const drafts = cached.book?.edits || {};
      const edits = Object.assign(Object.create(null), cloud.book?.edits);
      const done = [];
      let changed = false, newer = false;
      for (const [id, stamp] of Object.entries(stamps)) {
        const entry = drafts[id];
        if (id !== '__cover__' && !Object.hasOwn(cloud.nodes, id)) {
          // An unsynced new chapter may appear later. Removed chapters won't.
          if (!Object.hasOwn(cached.nodes || {}, id) || entry?.deleted) done.push(id);
          continue;
        }
        if (!entry || entry.updatedAt < stamp) continue;
        // A notes save may have carried this edit (or a newer reset) already.
        if (!edits[id] || edits[id].updatedAt < entry.updatedAt) {
          edits[id] = entry;
          changed = true;
        } else if (edits[id].updatedAt > stamp) newer = true;
        done.push(id);
      }
      if (url !== endpoint()) throw Error();
      if (changed) await request({...cloud, book:{...cloud.book, edits}});
      const remaining = queued();
      for (const id of done) if (remaining[id] === stamps[id]) delete remaining[id];
      persist(edits, remaining);
      if (pending()) return local('尚有書稿待同步，請確認對應的原始筆記已同步後重試。');
      if (newer) return {...complete(), message:'已載入較新的雲端書稿，原始筆記未變更。'};
      return complete();
    } catch {
      return local('書稿已保存在此裝置，雲端同步未完成，請重試。');
    }
  }
  function retry() {
    return window.navigator?.locks ? navigator.locks.request('adventure-book-sync', sync) : sync();
  }
  async function save(id, record) {
    if (!id || (!record?.deleted && !Array.isArray(record?.blocks))) throw Error('書稿格式不正確。');
    const edits = mergeEdits(original.book?.edits, AdventureClues.read().book?.edits);
    // Multiple saves in one millisecond must remain ordered, including resets.
    const last = Date.parse(edits[id]?.updatedAt) || 0;
    const settings = id === '__cover__' ? Date.parse(original.book?.updatedAt) || 0 : 0;
    const updatedAt = new Date(Math.max(Date.now(), last + 1, settings + 1)).toISOString();
    edits[id] = {...record, updatedAt};
    let stamps;
    try { stamps = queued(); }
    catch { throw Error('無法讀取此裝置的書稿，請確認瀏覽器允許本機儲存。'); }
    persist(edits, {...stamps, [id]:updatedAt});
    return retry();
  }
  return {load, save, pending, retry};
})();
