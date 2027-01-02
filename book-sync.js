/* Book-only writes. The working draft and the outbox are kept outside the
   campaign so that another page's ordinary notes sync cannot publish them. */
window.BookSync = (() => {
  'use strict';
  const keys=['adventure-notes-v1','dnd-v3'];
  const legacyKey='adventure-book-pending';
  const params=new URLSearchParams(location.search);
  const preview=params.get('local')==='1';
  const isolated=params.get('demo')==='1'||params.has('draft');
  const {mergeEdits}=AdventureClues;
  const own=(obj,id)=>obj!=null&&Object.hasOwn(obj,id);
  const uid=()=>window.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
  const empty=()=>Object.create(null);
  const cover='__cover__';
  let original, url, scope, queueKey, draftKey, observed, draftRev, draftBase;
  let accepted,authoritative;
  function endpoint(){
    try{return localStorage.getItem('adventure-notes-gs-url')||localStorage.getItem('dnd-gs-url')||'';}
    catch{return '';}
  }
  // Legacy campaigns have no global ID. Use their oldest identifiable root
  // so reordering chapters or editing the cover does not hide an autosave.
  function identity(data){
    if(data?.campaignId)return JSON.stringify(['campaign',data.campaignId]);
    const first=(data?.rootIds||[]).map(String).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))[0];
    const node=data?.nodes?.[first];
    return JSON.stringify([first??'',node?.created||node?.title||'']);
  }
  function checkTarget(){
    if(!original||isolated||url!==endpoint())throw Error('冒險書來源已變更，請先備份書稿，再重新開啟。');
  }
  function version(edit){
    if(!edit)return '';
    return edit.revisionId||edit.updatedAt||JSON.stringify(edit);
  }
  function revisions(edits,book){
    const result=empty();
    for(const [id,entry] of Object.entries(edits))result[id]=version(entry);
    result[cover]=JSON.stringify([result[cover]||'',book?.updatedAt||'']);
    return result;
  }
  function conflict(){
    return Object.assign(Error('其他分頁或裝置已更新相同的書稿，未覆寫新版本。請先下載備份，再重新載入比較。'),{conflict:true});
  }
  function readQueue(){
    if(!url)return {records:empty(),base:empty()};
    const raw=localStorage.getItem(queueKey);
    if(raw){
      const batch=JSON.parse(raw);
      if(!batch?.records||!batch.base)throw Error('待同步書稿格式異常，請先備份。');
      return batch;
    }
    const old=JSON.parse(localStorage.getItem(legacyKey)||'null');
    const records=empty(),base=empty();
    if(old?.url===url&&old.stamps){
      const cached=AdventureClues.read();
      if(scope===identity(cached)){
        for(const [id,stamp] of Object.entries(old.stamps)){
          const record=cached.book?.edits?.[id];
          if(record?.updatedAt===stamp)records[id]=record;
        }
      }
    }
    return {records,base};
  }
  function pendingRecords(){return readQueue().records;}
  function pending(){
    try{return !!url&&Object.keys(pendingRecords()).length>0;}
    catch{return true;}
  }
  function versions(batch){
    const data=accepted||original;
    const local=AdventureClues.read();
    const cache=scope===identity(local)?local.book:null;
    // After a successful GET, only the current deployment and this campaign's
    // outbox are authoritative. A different device's clock can run ahead.
    const book=(authoritative||accepted)?data.book:AdventureClues.latestBook(data.book,cache);
    const edits=Object.assign(mergeEdits(book?.edits),batch.records);
    return {edits,rev:revisions(edits,book)};
  }
  function load(data,cloudSource=false){
    if(isolated)return mergeEdits(data.book?.edits);
    if(original!==data||url!==endpoint()){
      original=data;accepted=null;url=endpoint();scope=identity(data);
      authoritative=cloudSource;
      const suffix=JSON.stringify([url,scope]);
      queueKey='adventure-book-outbox-v2:'+suffix;
      draftKey='adventure-book-draft-v2:'+suffix;
      draftRev=null;draftBase=null;
    }
    let batch;
    try{batch=readQueue();}catch{batch={records:empty()};}
    const {edits,rev}=versions(batch);
    observed=rev;
    return edits;
  }

  // Each draft remembers the versions it was based on, even across reloads.
  // A stale tab may not delete another tab's newer draft.
  function readDraft(){return JSON.parse(localStorage.getItem(draftKey)||'null');}
  function restore(){
    if(!original||isolated)return null;
    let stored;
    try{stored=readDraft();}catch{return null;}
    draftRev=stored?.rev||null;
    draftBase=stored?.base||null;
    return stored?.state||null;
  }
  function autosave(state){
    checkTarget();
    try{
      const stored=readDraft();
      if((stored?.rev||null)!==draftRev)throw conflict();
      const base=empty(),rev=uid();
      for(const id of Object.keys(state.records||{})){
        base[id]=own(draftBase,id)?draftBase[id]:observed[id]||'';
      }
      localStorage.setItem(draftKey,JSON.stringify({state,rev,base}));
      draftRev=rev;draftBase=base;
    }catch(error){
      if(error.conflict)throw error;
      throw Error('本機草稿儲存失敗，請下載備份並確認瀏覽器儲存空間。');
    }
  }
  function clearDraft(){
    if(!original||isolated)return;
    if(draftRev&&readDraft()?.rev===draftRev)localStorage.removeItem(draftKey);
    draftBase=null;draftRev=null;
  }
  function stage(batch){
    checkTarget();
    try{localStorage.setItem(queueKey,JSON.stringify(batch));}
    catch{throw Error('無法在本機保存待同步書稿，請下載備份並確認儲存空間。');}
  }

  // Touch only book.edits in both existing caches. Read again after network
  // waits so concurrent edits to notes/handouts are never taken from a snapshot.
  function install(records,batch,cloud){
    checkTarget();
    const rollback=new Map();
    try{
      const previous=localStorage.getItem(keys[0])||localStorage.getItem(keys[1]);
      const updates=[];
      for(const key of keys){
        const raw=localStorage.getItem(key)||previous;
        const data=raw?JSON.parse(raw):original;
        if(identity(data)!==scope){
          if((url&&cloud)||(key===keys[1]&&localStorage.getItem(keys[0])))continue;
          throw conflict();
        }
        const edits=Object.assign(empty(),cloud?.book?.edits,data.book?.edits,
          mergeEdits(cloud?.book?.edits,data.book?.edits));
        for(const [id,entry] of Object.entries(records)){
          if(entry)edits[id]=entry;
          else delete edits[id];
        }
        updates.push([key,JSON.stringify({...data,book:{...data.book,edits}})]);
      }
      if(batch){
        const current=readQueue();
        if(batch.rev!==current.rev)throw conflict();
        updates.push([queueKey,null]);
        const legacy=JSON.parse(localStorage.getItem(legacyKey)||'null');
        if(legacy?.url===url&&legacy.stamps&&Object.keys(legacy.stamps).every(id=>own(batch.records,id)))updates.push([legacyKey,null]);
      }
      for(const [key,value] of updates){
        const before=localStorage.getItem(key);
        if(before===value)continue;
        if(value===null)localStorage.removeItem(key);
        else localStorage.setItem(key,value);
        rollback.set(key,before);
      }
    }catch(error){
      for(const [key,before] of rollback){
        if(before===null)localStorage.removeItem(key);
        else localStorage.setItem(key,before);
      }
      if(error.conflict)throw error;
      throw Error('本機書稿保存失敗，請確認瀏覽器允許本機儲存且空間足夠。');
    }
    if(cloud)accepted=cloud;
  }
  async function request(body){
    checkTarget();
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    try{
      const options={cache:'no-store',signal:controller.signal};
      if(body)Object.assign(options,{method:'POST',body:new URLSearchParams({value:JSON.stringify(body)})});
      const response=await fetch(url,options);
      const result=await response.json();
      if(!response.ok||!result.ok)throw Error();
      if(body)return;
      const cloud=JSON.parse(result.data||'null');
      if(!Array.isArray(cloud?.rootIds)||!cloud.nodes||typeof cloud.nodes!=='object'||Array.isArray(cloud.nodes))throw Error();
      return cloud;
    }finally{clearTimeout(timer);}
  }
  const local=message=>({synced:false,localOnly:true,message});
  const done=()=>({synced:true,localOnly:false,message:'冒險書已儲存並同步，原始筆記未變更。'});
  const deferred=()=>local('書稿已保存在此裝置，雲端同步未完成，請重試。');
  function validateBatch(batch,cloud){
    if(cloud.campaignId&&original.campaignId&&cloud.campaignId!==original.campaignId)throw conflict();
    const updates=empty();
    const remote=cloud.book?.edits||{};
    const rev=revisions(remote,cloud.book);
    for(const [id,record] of Object.entries(batch.records)){
      if(id!==cover&&!own(cloud.nodes,id))throw conflict();
      const created=original.nodes?.[id]?.created;
      if(created&&cloud.nodes[id]?.created&&cloud.nodes[id].created!==created)throw conflict();
      if(own(remote,id)&&version(record)===version(remote[id]))continue;
      if(own(batch.base,id)){
        if((rev[id]||'')!==batch.base[id])throw conflict();
      }else if(own(remote,id)||id===cover&&cloud.book?.updatedAt){
        // Pre-upgrade outboxes stored timestamps only. No known base version
        // means it's unsafe to replace an existing cloud edition.
        throw conflict();
      }
      updates[id]=record;
    }
    return updates;
  }
  async function publish(batch,cloud){
    const updates=validateBatch(batch,cloud);
    if(readQueue().rev!==batch.rev)throw conflict();
    if(Object.keys(updates).length){
      const book={...cloud.book,edits:{...cloud.book?.edits,...updates}};
      await request({...cloud,book});
      // An old backend can return ok while silently stripping unknown fields.
      // Keep the outbox until the server returns the exact revisions sent.
      cloud=await request();
      const missing=validateBatch(batch,cloud);
      if(Object.keys(missing).length)return local('雲端尚未確認新版書稿，已保留本機版本。請重試或檢查同步服務。');
    }
    install(batch.records,batch,cloud);
    return {...done(),book:cloud.book||{}};
  }
  function exclusive(fn){
    return window.navigator?.locks?navigator.locks.request('adventure-book-sync',fn):fn();
  }
  async function retry(){
    return exclusive(async()=>{
      checkTarget();
      if(!url)return local('冒險書已儲存在此裝置。');
      if(preview)return local('請回到一般閱讀模式同步書稿。');
      if(!pending())return done();
      const batch=readQueue();
      try{return await publish(batch,await request());}
      catch(error){
        if(error.conflict)return {...local(error.message),conflict:true};
        return deferred();
      }
    });
  }
  async function acceptCloud(){
    return exclusive(async()=>{
      checkTarget();
      if(!url||preview||!pending())throw Error('請先開啟有待同步書稿的雲端版本。');
      const batch=readQueue();
      let cloud;
      try{cloud=await request();}
      catch{throw Error('無法取得最新雲端版本，仍保留待同步書稿。');}
      const records=empty();
      for(const id of Object.keys(batch.records))records[id]=cloud.book?.edits?.[id]||null;
      install(records,batch,cloud);
      return {...done(),book:cloud.book||{},message:'已採用雲端書稿，原始筆記未變更。'};
    });
  }

  function makeBatch(input,previous){
    const {edits,rev}=versions(previous);
    const batch={rev:uid(),records:{...previous.records},base:{...previous.base}};
    for(const [id,record] of Object.entries(input)){
      if(!id||(!record?.deleted&&!Array.isArray(record?.blocks)))throw Error('書稿格式不正確。');
      if(id!==cover&&!own(original.nodes,id))throw conflict();
      const expected=own(draftBase,id)?draftBase[id]:observed[id]||'';
      if((rev[id]||'')!==expected)throw conflict();
      if(!own(previous.records,id))batch.base[id]=expected;
      const last=Date.parse(edits[id]?.updatedAt)||0;
      const settings=id===cover?Date.parse((accepted||original).book?.updatedAt)||0:0;
      const updatedAt=new Date(Math.max(Date.now(),last+1,settings+1)).toISOString();
      batch.records[id]={...record,updatedAt,revisionId:uid()};
    }
    return batch;
  }
  async function saveAll(records){
    return exclusive(async()=>{
      checkTarget();
      const previous=readQueue();
      const batch=makeBatch(records,previous);
      if(!url){
        install(batch.records);
        return local('冒險書已儲存在此裝置，原始筆記未變更。');
      }
      let cloud;
      if(!preview){
        try{cloud=await request();}catch{}
        if(cloud)validateBatch(batch,cloud);
      }
      // Check for another tab's save during the preflight request. Once staged
      // the explicit save is durable, even if the browser closes during POST.
      if(readQueue().rev!==previous.rev)throw conflict();
      stage(batch);
      if(preview)return local('已儲存本機書稿，請在一般閱讀模式同步。');
      if(!cloud)return deferred();
      try{return await publish(batch,cloud);}
      catch(error){
        if(error.conflict)return {...local(error.message),conflict:true};
        return deferred();
      }
    });
  }
  const save=(id,record)=>saveAll({[id]:record});
  return {load,save,saveAll,pending,pendingRecords,retry,acceptCloud,autosave,restore,clearDraft};
})();
