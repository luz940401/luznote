/* Player handouts are independent of story nodes. Tombstones prevent stale tabs
   from bringing deleted handouts back. All pages retain them when saving. */
window.AdventureClues = (() => {
  const key = 'adventure-notes-v1';
  function read() {
    let data={};
    try { data=JSON.parse(localStorage.getItem(key)||localStorage.getItem('dnd-v3')||'{}'); } catch {}
    try { data.clues=merge(data.clues,JSON.parse(localStorage.getItem('adventure-clues-pending')||'[]')); } catch {}
    return data;
  }
  function merge(...lists) {
    const records = new Map();
    for (const list of lists) for (const item of Array.isArray(list) ? list : []) {
      if (!item || typeof item.id !== 'string') continue;
      const old = records.get(item.id);
      if (!old || String(item.updatedAt || '') >= String(old.updatedAt || '')) records.set(item.id, item);
    }
    return [...records.values()];
  }
  // Page drafts (including resets) are versioned separately from cover and
  // typography settings. A stale notes tab mustn't discard newer chapters.
  function mergeEdits(...sources) {
    const edits = Object.create(null);
    for (const source of sources) {
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      for (const [id, edit] of Object.entries(source)) {
        if (!edit || (!edit.deleted && !Array.isArray(edit.blocks))) continue;
        if (!edits[id] || String(edit.updatedAt || '') > String(edits[id].updatedAt || '')) edits[id] = edit;
      }
    }
    return edits;
  }
  function latestBook(first, other) {
    const latest = !first || String(other?.updatedAt || '') > String(first.updatedAt || '') ? other : first;
    if (!first?.edits && !other?.edits) return latest || {};
    return {...latest, edits:mergeEdits(first?.edits, other?.edits)};
  }
  function preserve(data) {
    const local = read();
    return {...data, book:latestBook(data.book, local.book), clues:merge(data.clues, local.clues)};
  }
  async function prepareSave(data, url) {
    const next = preserve(data);
    // Retrieve the latest handouts and book before legacy full-document saves.
    // Do not POST an old collection if the prerequisite read fails.
    const response = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});
    const result = await response.json();
    if (!result.ok) throw new Error(result.error || '無法確認最新線索資料，請重試同步');
    const cloud = result.data ? JSON.parse(result.data) : {};
    next.clues = merge(next.clues, cloud.clues);
    const local = read();
    next.book = latestBook(latestBook(next.book, cloud.book), local.book);
    const cached = {...local, book:latestBook(local.book,next.book), clues:merge(next.clues,local.clues)};
    localStorage.setItem(key,JSON.stringify(cached));
    localStorage.setItem('dnd-v3',JSON.stringify(cached));
    return next;
  }
  // Extra metadata lives in a URL fragment. Existing notes still contain a
  // normal Drive link and old readers can continue to open the original.
  const driveId = /^[\w-]+$/;
  function media(value) {
    try {
      const url = new URL(String(value).trim());
      if (url.protocol !== 'https:' || !['drive.google.com','lh3.googleusercontent.com','drive.usercontent.google.com'].includes(url.hostname)) return null;
      const id = url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ||
        (url.hostname === 'lh3.googleusercontent.com' && url.pathname.match(/^\/d\/([^/=]+)/)?.[1]) || url.searchParams.get('id');
      if (!id || !driveId.test(id)) return null;
      const resource = url.searchParams.get('resourcekey') || '';
      const suffix = resource ? '&resourcekey=' + encodeURIComponent(resource) : '';
      const info = new URLSearchParams(url.hash.slice(1));
      const previewId = info.get('advPreview') || '', service = info.get('advSource') || '';
      if (info.has('advPreview')) url.hash = '';
      const view = 'https://drive.google.com/file/d/'+id+'/view?usp=sharing'+suffix;
      return {id, resource, view, original:url.href, previewId:driveId.test(previewId)?previewId:'',
        previewKey:info.get('advKey') || '', service:driveId.test(service)?service:'',
        previews:driveSources(id,resource,1600)};
    } catch { return null; }
  }
  function safeUrl(value) {
    const raw=String(value||'').trim();
    if (!raw) return '';
    try {
      const url = new URL(raw,location.href);
      if (['https:','http:'].includes(url.protocol) || /^data:image\/(?:jpeg|jpg|png|gif|webp|avif);base64,/i.test(raw)) return raw;
    } catch {}
    return '';
  }
  function original(value) { return media(value)?.view || safeUrl(value); }
  function itemUrl(item, endpoint) {
    const data=media(item.viewUrl), preview=media(item.previewUrl);
    if (!data) throw new Error('沒有收到有效的原圖連結，請重新選擇圖片。');
    const id=item.previewId || preview?.id;
    if (!id || !driveId.test(id)) return data.original;
    const info=new URLSearchParams({advPreview:id});
    if (preview?.resource) info.set('advKey',preview.resource);
    const service=String(endpoint||'').match(/^https:\/\/script\.google\.com\/macros\/s\/([\w-]+)\/exec(?:\?|$)/);
    if (service) info.set('advSource',service[1]);
    return data.original.split('#')[0]+'#'+info;
  }
  function driveSources(id, resource, size) {
    const key = resource ? 'resourcekey='+encodeURIComponent(resource) : '';
    const suffix = key ? '&'+key : '';
    return [
      'https://drive.google.com/thumbnail?id='+id+'&sz=w'+size+suffix,
      'https://lh3.googleusercontent.com/d/'+id+'=w'+size+(key?'?'+key:''),
      'https://drive.google.com/uc?export=view&id='+id+suffix,
      'https://drive.usercontent.google.com/download?id='+id+'&export=view'+suffix,
      'https://drive.google.com/uc?export=download&id='+id+suffix
    ];
  }
  const previewCache = new Map(), requests = new WeakMap();
  function publicPreview(data) {
    // Only request a published JPEG. No admin token or cookies are sent.
    const url='https://script.google.com/macros/s/'+data.service+'/exec?action=adventurePreview&id='+data.previewId;
    if(!previewCache.has(url)){
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),15000);
      const request=fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal})
        .then(res=>res.json()).then(res=>{
          if(!res.ok || typeof res.base64!=='string' || !res.base64 || res.base64.length>1500000) throw Error('無法讀取預覽圖');
          return 'data:image/jpeg;base64,'+res.base64;
        }).catch(()=>{previewCache.delete(url);return '';}).finally(()=>clearTimeout(timer));
      if(previewCache.size>=12) previewCache.delete(previewCache.keys().next().value);
      previewCache.set(url,request);
    }
    return previewCache.get(url);
  }
  function showImage(img, value, onFail, {large=false}={}) {
    if(!img) return onFail?.();
    const request={}, data=media(value), raw=safeUrl(value);
    requests.set(img,request);
    const sources=[];
    if(data){
      const full=driveSources(data.id,data.resource,large?2400:1200);
      if(large) sources.push(...full.splice(0,2));
      if(data.previewId){
        sources.push(...driveSources(data.previewId,data.previewKey,large?1600:1000).slice(0,2));
        if(data.service) sources.push(()=>publicPreview(data));
      }
      sources.push(...full);
    }else if(raw) sources.push(raw);
    img.referrerPolicy='no-referrer';
    img.decoding='async';
    img.hidden=false;
    const advance=async ()=>{
      if(requests.get(img)!==request) return;
      if(!sources.length){img.onerror=null;img.hidden=true;onFail?.();return;}
      let source=sources.shift();
      if(typeof source==='function'){
        img.onerror=null;
        source=await source();
        if(requests.get(img)!==request) return;
        if(!source) return advance();
      }
      img.onerror=advance;
      img.src=source;
    };
    advance();
  }
  function image(img, value, fallback, options) {
    if (fallback) fallback.hidden=true;
    showImage(img,media(value)?value:'',()=>{if(fallback)fallback.hidden=false;},options);
  }
  function replaceCover(node, url) {
    const other=Array.isArray(node.imageUrls)?node.imageUrls.slice(1):[];
    node.imageUrls=[...new Set([url,...other].filter(Boolean))];
    node.imageUrl=node.imageUrls[0]||'';
  }
  return {read, merge, mergeEdits, latestBook, preserve, prepareSave, media, image, showImage, itemUrl, original, safeUrl, replaceCover};
})();
