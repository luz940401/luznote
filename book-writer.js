/* The live book is the editing surface. DOM fragments carry UTF-16 offsets
   into stable logical blocks. Only structured records leave this module. */
window.BookWriter=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const L=AdventureLayout, spread=$('spread'), tools=$('w-tools'), commands=$('w-commands');
  const types={text:'內文',heading:'主標題',subheading:'副標題',dialogue:'對話'};
  const uid=()=>globalThis.crypto?.randomUUID?.()||'p'+Date.now().toString(36)+Math.random().toString(36).slice(2);
  const textBlock=b=>!!b&&Object.hasOwn(types,b.kind);
  const blank=(raw='')=>({kind:'text',raw,uid:uid(),marks:[],style:{}});
  const at=(id,uid,offset=0)=>({id,uid,offset});
  const collapsed=p=>({anchor:p,focus:p});
  const same=(a,b)=>a?.uid===b?.uid&&a?.id===b?.id;
  const empty=sel=>!sel||same(sel.anchor,sel.focus)&&sel.anchor.offset===sel.focus.offset;
  const clone=obj=>JSON.parse(JSON.stringify(obj));
  const editable='.prose[data-uid],.book-title,.w-cover-field,.caption[data-uid]';
  const host=node=>node?.nodeType===1?node:node?.parentElement;
  const rangeNodes=()=>[...spread.querySelectorAll(editable)];
  const section=p=>docs[p?.id];
  const index=p=>section(p)?.blocks.findIndex(b=>b.uid===p.uid)??-1;
  const block=p=>section(p)?.blocks[index(p)];
  const special=b=>b&&!textBlock(b);
  const notice=message=>api.notify(message);
  const front=p=>p?.id===api.coverId;
  const fields=['title','subtitle','players'];
  let api,docs,initial,dirty,reset,selection,ime,undo=[],redo=[],lastGroup,lastTime;
  let enabled=false,busy=false,restoring=false,saveTimer,frame,drag,projected=null,draftError=false;
  let commandsIndex=0,slash=false;
  const active=()=>enabled, composing=()=>!!ime;
  function el(tag,cls,text){
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text!=null)node.textContent=text;
    return node;
  }
  function button(label,fn,cls){
    const b=el('button',cls,label);b.type='button';b.onclick=fn;return b;
  }
  function clean(blocks){
    const state={},seen=new Set(['title','subtitle','players']),result=[];
    for(const [i,b] of (Array.isArray(blocks)?blocks:[]).entries()){
      if(!b)continue;
      let key=typeof b.uid==='string'&&/^[\w-]{1,90}$/.test(b.uid)?b.uid:'b'+i;
      while(seen.has(key))key+='_';
      seen.add(key);
      if(b.kind==='break')result.push({kind:b.kind,uid:key,spread:!!b.spread});
      else if(b.kind==='divider')result.push({kind:b.kind,uid:key});
      else if(b.kind==='art'&&Array.isArray(b.urls)){
        const urls=b.urls.map(AdventureClues.safeUrl).filter(Boolean);
        if(urls.length)result.push({kind:'art',uid:key,urls,caption:String(b.caption||''),
          mode:b.mode==='grid'?'grid':'pages',width:Math.max(5,Math.min(100,Number(b.width)||100)),
          ratios:urls.map((_,n)=>Number(b.ratios?.[n])>0?Number(b.ratios[n]):0),
          placement:['left','center','right','wrap','page','spread','before','after'].includes(b.placement)?b.placement:'center'});
      }else if(textBlock(b)){
        const text=Array.isArray(b.marks)?L.join(L.runs({raw:String(b.raw??''),marks:b.marks})):L.decode(b.raw,state);
        result.push({kind:b.kind,uid:key,...text,style:L.valid(b.style),continued:!!b.continued});
      }
    }
    return result;
  }
  function settings(b,type){
    const style={...type};
    if(['heading','subheading'].includes(b.kind)){
      const main=b.kind==='heading';
      Object.assign(style,{size:Math.min(28,Math.round(type.size*(main?1.5:1.2))),indent:0,
        lineHeight:1.5,align:main?'center':'left',paragraphGap:.8});
    }else if(b.kind==='dialogue'){
      Object.assign(style,{indent:0,align:'left',paragraphGap:.65});
    }
    return L.typography({...style,...b.style});
  }
  function format(node,b,type,zoom=1,continued=false){
    node.classList.add('book-'+b.kind);
    L.setType(node,settings(b,type),zoom,continued||b.continued);
  }
  // Materialise a private copy only when an edit session begins. History
  // snapshots share unchanged sections and never reference note objects.
  function record(id){return docs[id];}
  function bodyDoc(id,value){
    if(id===api.coverId)return {...initial[id],...value,blocks:[],typography:L.typography(value.typography)};
    const blocks=clean(value.blocks);
    if(!blocks.length)blocks.push(blank());
    return {title:String(value.title??''),blocks};
  }
  function records(){
    const result=Object.create(null);
    for(const id of dirty)result[id]=reset.has(id)?{deleted:true}:{...docs[id],version:2};
    return result;
  }
  function download(data){
    const edits=data||{...docs,...records()};
    const blob=new Blob([JSON.stringify({edits},null,2)],{type:'application/json'});
    const link=el('a');link.download='luznote-book-'+Date.now()+'.json';
    link.href=URL.createObjectURL(blob);link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }
  function status(label){
    $('w-status').textContent=label||(api.demo?'試讀編輯':dirty.size?'草稿尚未儲存':'編輯中');
    $('w-undo').disabled=!undo.length;$('w-redo').disabled=!redo.length;
    $('w-save').disabled=busy||!dirty.size;
  }
  function autosave(){
    clearTimeout(saveTimer);
    if(!enabled||api.demo||busy)return;
    try{
      if(dirty.size){
        BookSync.autosave({records:records(),selection,time:new Date().toISOString()});
        status('本機草稿已保存');
      }else {BookSync.clearDraft();status();}
      draftError=false;
    }catch(e){
      status('草稿保存失敗');
      if(!draftError)api.notify(e.message,true);
      draftError=true;
    }
  }
  function changed(){
    status();
    clearTimeout(saveTimer);
    if(!api.demo)saveTimer=setTimeout(autosave,380);
  }
  const snapshot=()=>({docs,dirty,reset,selection});
  function begin(ids,group=''){
    const now=Date.now();
    if(!group||lastGroup!==group||now-lastTime>800){
      undo.push(snapshot());
      if(undo.length>80)undo.shift();
    }
    lastTime=now;lastGroup=group;redo=[];
    docs=Object.assign(Object.create(null),docs);
    dirty=new Set(dirty);reset=new Set(reset);
    for(const id of new Set(ids)){
      const doc=docs[id];
      docs[id]={...doc,blocks:doc.blocks.map(b=>({...b}))};
      dirty.add(id);reset.delete(id);
    }
  }
  function restore(from,to){
    if(!from.length||ime||busy)return;
    to.push(snapshot());
    ({docs,dirty,reset,selection}=from.pop());
    lastGroup='';
    changed();draw(true);
  }
  function toMark(p){
    if(!p)return api.mark();
    if(front(p))return null;
    return {...p,paragraph:index(p)};
  }
  function point(node,offset){
    let element=host(node)?.closest(editable);
    if(!element&&node?.nodeType===1&&spread.contains(node)){
      const around=node.childNodes[offset]||node.childNodes[offset-1];
      const first=host(around)?.closest(editable)||around?.querySelector?.(editable);
      if(first)return point(first,node.childNodes[offset]?0:first.childNodes.length);
    }
    if(!element||!spread.contains(element))return null;
    const range=document.createRange();
    range.selectNodeContents(element);
    try{range.setEnd(node,offset);}catch{return null;}
    return at(element.dataset.section,element.dataset.uid,(+element.dataset.start||0)+range.toString().length);
  }
  function position(x,y){
    const here=document.elementFromPoint(x,y);
    const direct=here?.closest('[data-uid]');
    if(direct?.matches('.gallery,.book-divider,.book-break')){
      return {...at(direct.dataset.section,direct.dataset.uid),edge:y<direct.getBoundingClientRect().top+direct.offsetHeight/2?'before':'after'};
    }
    const r=document.caretPositionFromPoint?.(x,y),raw=r||document.caretRangeFromPoint?.(x,y);
    const p=raw&&point(raw.offsetNode||raw.startContainer,raw.offset??raw.startOffset);
    if(p&&(!direct||direct.dataset.uid===p.uid))return p;
    let best,dist=Infinity;
    for(const n of rangeNodes()){
      const b=n.getBoundingClientRect();
      const d=Math.max(0,b.left-x,x-b.right)*3+Math.max(0,b.top-y,y-b.bottom);
      if(d<dist){dist=d;best=point(n,y<b.top?0:n.childNodes.length);}
    }
    return best||selection?.focus||null;
  }
  function read(){
    const s=getSelection();
    if(!s.rangeCount)return null;
    if(projected&&projected.anchor===s.anchorNode&&projected.start===s.anchorOffset&&
      projected.focus===s.focusNode&&projected.end===s.focusOffset)return selection;
    projected=null;
    const anchor=point(s.anchorNode,s.anchorOffset),focus=point(s.focusNode,s.focusOffset);
    return anchor&&focus?{anchor,focus}:null;
  }
  function find(p){
    if(!p)return null;
    const items=rangeNodes().filter(n=>n.dataset.section===p.id&&n.dataset.uid===p.uid);
    return items.find(n=>+n.dataset.start===p.offset)||
      items.find(n=>(+n.dataset.start||0)<=p.offset&&(+n.dataset.start||0)+n.textContent.length>=p.offset)||
      items[0];
  }
  function address(p){
    const line=find(p);
    if(!line)return null;
    const walker=document.createTreeWalker(line,NodeFilter.SHOW_TEXT);
    let offset=Math.max(0,p.offset-(+line.dataset.start||0)),n;
    while((n=walker.nextNode())){
      if(offset<=n.length)return [n,offset];
      offset-=n.length;
    }
    return [line,line.childNodes.length&&line.firstChild.tagName!=='BR'?line.childNodes.length:0];
  }
  function place(focus=true){
    if(!enabled||!selection||ime||document.querySelector('dialog[open]'))return;
    const edge=address(selection.focus);
    if(!edge)return;
    const s=getSelection(),caption=find(selection.focus)?.closest('.caption');
    let start=address(selection.anchor);
    const first=find(selection.anchor);
    const outside=!start||selection.anchor.offset<+first.dataset.start||selection.anchor.offset>Number(first.dataset.end??Infinity);
    if(outside){
      const left=ordered()[0]===selection.anchor;
      const bound=left?rangeNodes()[0]:rangeNodes().at(-1);
      start=[bound,left?0:bound.childNodes.length];
    }
    if(focus)(caption||spread).focus({preventScroll:true});
    try{s.setBaseAndExtent(...start,...edge);}catch{s.collapse(...edge);}
    projected=outside?{anchor:s.anchorNode,start:s.anchorOffset,focus:s.focusNode,end:s.focusOffset}:null;
    syncTools();
  }
  function cursor(){return selection?.focus||null;}
  function ordered(sel=selection){
    const {anchor:a,focus:b}=sel;
    const sectionIndex=p=>api.sections.findIndex(item=>item.id===p.id);
    const sign=sectionIndex(a)-sectionIndex(b)||index(a)-index(b)||a.offset-b.offset;
    return sign>0?[b,a]:[a,b];
  }
  function mount(mark){
    if(!enabled)return;
    spread.contentEditable='true';
    spread.spellcheck=false;
    for(const node of spread.querySelectorAll('.running,footer,.chapter,.meta,.actions,.cover-art,.filigree,.gallery,.toc,.end,.book-divider,.book-break')){
      node.contentEditable='false';
    }
    for(const c of spread.querySelectorAll('.gallery[data-uid] .caption')){
      Object.assign(c.dataset,{section:c.parentElement.dataset.section,uid:c.parentElement.dataset.uid,start:'0'});
      c.contentEditable='true';c.setAttribute('aria-label','圖說');
    }
    for(const n of spread.querySelectorAll('.book-break,.book-divider')){
      n.title='點按移除'+(n.matches('.book-break')?'換頁':'分隔線');
    }
    if(!restoring){
      hideTools();BookArt.hide();
      const field=rangeNodes().find(n=>n.dataset.section===mark?.id&&n.dataset.uid===mark?.uid)||rangeNodes()[0];
      selection=field?collapsed(point(field,0)):null;
      if(field&&field.matches('.prose')&&document.activeElement===spread)place(false);
    }
  }
  function draw(focus=true){
    if(!enabled||ime)return;
    cancelAnimationFrame(frame);frame=null;
    restoring=true;
    try{api.refresh(toMark(cursor()));}finally{restoring=false;}
    if(focus)place();
    else if(document.activeElement===spread)place(false);
    else syncTools();
  }
  function reflow(){draw(spread.contains(document.activeElement)||document.activeElement===$('layout')||!!read());}
  function finish(p,immediate=false){
    selection=collapsed(p);changed();
    if(immediate)draw();
    else if(!frame)frame=requestAnimationFrame(()=>draw());
  }

  function content(p){
    const b=block(p);
    return String(b?(b.kind==='art'?b.caption:b.raw):section(p)?.[p.uid]??'');
  }
  function isBody(p){return textBlock(block(p));}
  function within(a,b){
    if(same(a,b))return [a.id];
    if(!isBody(a)||!isBody(b))return [];
    const ids=api.sections.map(s=>s.id);
    return ids.slice(ids.indexOf(a.id),ids.indexOf(b.id)+1);
  }
  function selectedText(){
    if(!selection)return '';
    const [a,b]=ordered();
    if(same(a,b))return content(a).slice(a.offset,b.offset);
    const lines=[];
    for(const id of within(a,b)){
      for(const piece of docs[id].blocks.slice(id===a.id?index(a):0,id===b.id?index(b)+1:undefined)){
        const p=at(id,piece.uid);
        if(textBlock(piece))lines.push(piece.raw.slice(same(a,p)?a.offset:0,same(b,p)?b.offset:undefined));
      }
    }
    return lines.join('\n');
  }
  function replace(value='',mode='input'){
    if(!selection||busy||ime)return;
    const [a,z]=ordered();
    if(!section(a)||!section(z))return;
    const ids=within(a,z);
    if(!ids.length){notice('章節書名與圖說請分開編輯。');place();return;}
    const parts=mode==='paste'||mode==='split'?value.split('\n'):[value];
    const group=mode==='input'&&empty(selection)?a.id+':'+a.uid:'';
    if(!isBody(a)){
      const b=block(a);
      if(!b&&!fields.includes(a.uid)||b&&b.kind!=='art')return;
      const raw=content(a),added=value.replace(/\n/g,' ');
      const next=raw.slice(0,a.offset)+added+raw.slice(z.offset);
      if(b&&next.length>Math.max(150,raw.length)){
        notice('圖說最多 150 字，較長的說明可放在圖片下方的段落。');draw();return;
      }
      begin(ids,group);
      if(b)block(a).caption=next;
      else section(a)[a.uid]=next;
      finish(at(a.id,a.uid,a.offset+added.length));return;
    }
    const orig=block(a),tail=block(z),left=L.runs(orig,0,a.offset),right=L.runs(tail,z.offset);
    const inherited=left.at(-1)||L.runs(orig,a.offset,a.offset+1)[0]||{};
    const first=index(a),last=index(z);
    begin(ids,group);
    let current=block(a);
    const list=[current];
    parts.forEach((raw,i)=>{
      if(i){
        const inherit=orig.kind==='text'||orig.kind==='dialogue';
        current={...blank(),kind:inherit?orig.kind:'text',style:inherit?orig.style:{}};
        list.push(current);
      }
      const addition=mode==='paste'?{raw}:{...inherited,raw};
      Object.assign(current,L.join([...(i?[]:left),addition,...(i===parts.length-1?right:[])]));
    });
    if(a.id===z.id)section(a).blocks.splice(first,last-first+1,...list);
    else{
      section(a).blocks.splice(first,section(a).blocks.length,...list);
      for(const id of ids.slice(1)){
        const blocks=docs[id].blocks;
        blocks.splice(0,id===z.id?last+1:blocks.length);
        if(!blocks.length)blocks.push(blank());
      }
    }
    const end=current.raw.length-(tail.raw.length-z.offset);
    finish(at(a.id,current.uid,end),mode!=='input');
  }
  function formatRange(key){
    if(empty(selection))return;
    const [a,z]=ordered(),ids=within(a,z);
    if(!ids.length||!isBody(a))return;
    const pieces=[];
    for(const id of ids){
      for(const b of docs[id].blocks.slice(id===a.id?index(a):0,id===z.id?index(z)+1:undefined)){
        if(!textBlock(b))continue;
        const p=at(id,b.uid),start=same(a,p)?a.offset:0,end=same(z,p)?z.offset:b.raw.length;
        pieces.push({p,left:L.runs(b,0,start),mid:L.runs(b,start,end),right:L.runs(b,end)});
      }
    }
    const on=pieces.some(part=>part.mid.some(run=>!run[key]));
    begin(ids);
    for(const {p,left,mid,right} of pieces)Object.assign(block(p),L.join([...left,...mid.map(r=>({...r,[key]:on})),...right]));
    changed();draw();
  }
  const graphemes=window.Intl?.Segmenter&&new Intl.Segmenter('zh-Hant');
  function erase(back,word=false){
    if(!selection)return;
    if(!empty(selection))return replace('','delete');
    const p=cursor(),raw=content(p);
    if(back?p.offset>0:p.offset<raw.length){
      let offset;
      if(word){
        const match=back?raw.slice(0,p.offset).match(/(?:[a-zA-Z0-9]+|.)\s*$/u):raw.slice(p.offset).match(/^\s*(?:[a-zA-Z0-9]+|.)/u);
        offset=p.offset+(back?-1:1)*(match?.[0]?.length||1);
      }else if(graphemes){
        const g=graphemes.segment(raw).containing(p.offset-(back?1:0));
        offset=g?(back?g.index:g.index+g.segment.length):p.offset;
      }else offset=p.offset+(back?-1:1);
      selection={anchor:p,focus:{...p,offset}};
      return replace('','delete');
    }
    if(!isBody(p))return;
    const n=index(p)+(back?-1:1),other=section(p).blocks[n];
    if(!other)return;
    if(special(other)){
      begin([p.id]);section(p).blocks.splice(n,1);return finish(p,true);
    }
    const q=at(p.id,other.uid,back?other.raw.length:0);
    selection={anchor:p,focus:q};
    replace('','delete');
  }
  function changeKind(kind){
    const p=cursor();
    if(!isBody(p))return;
    begin([p.id]);Object.assign(block(p),{kind,style:{},continued:false});
    changed();draw();
  }
  function enter(soft=false){
    const p=cursor();
    if(!p)return;
    if(front(p)){
      const next=fields[fields.indexOf(p.uid)+1];
      if(next){selection=collapsed(at(p.id,next));place();}
    }else if(isBody(p))replace('\n',soft?'soft':'split');
    else{
      const i=index(p)+1,list=section(p).blocks;
      if(textBlock(list[i])){selection=collapsed(at(p.id,list[i].uid));draw();}
      else{begin([p.id]);const b=blank();section(p).blocks.splice(i,0,b);finish(at(p.id,b.uid),true);}
    }
  }
  function put(b,p){
    const list=section(p).blocks;
    let i=index(p);
    if(isBody(p)&&!p.edge&&p.offset>0&&p.offset<block(p).raw.length){
      const original=list[i];
      const right={...original,uid:uid(),...L.join(L.runs(original,p.offset)),continued:b.kind==='art'};
      Object.assign(original,L.join(L.runs(original,0,p.offset)));
      list.splice(i+1,0,right);
    }
    if(p.edge==='after'||!p.edge&&(i<0||p.offset>0||!isBody(p)))i++;
    i=Math.max(0,i);
    list.splice(i,0,b);
    return i;
  }
  function insert(value,p=cursor()){
    if(!p||!enabled||front(p)||!section(p))return notice('請先點一下內文，選擇插入位置。');
    const b={...value,uid:uid()};
    begin([p.id]);
    const i=put(b,p),list=section(p).blocks;
    if(!list[i+1])list.push(blank());
    const selected=b.kind==='art'?b:list[i+1];
    if(b.kind==='art'){
      selection=collapsed(at(p.id,selected.uid));changed();draw(false);hideTools();
    }else finish(at(p.id,selected.uid),true);
  }
  function update(id,key,value){
    const p=at(id,key),i=index(p);
    if(!enabled||i<0)return;
    begin([id]);
    const list=docs[id].blocks;
    if(value)list[i]={...value,uid:key};
    else list.splice(i,1);
    if(!list.length)list.push(blank());
    selection=collapsed(at(id,(list[i]||list[i-1]).uid));
    changed();draw(false);
  }
  function move(id,key,target){
    const p=at(id,key);
    if(!target||front(target)||same(p,target)||!block(p)||!section(target))return;
    begin([id,target.id]);
    const list=docs[id].blocks;
    const [b]=list.splice(index(p),1);
    if(docs[target.id].blocks.some(n=>n.uid===key))b.uid=uid();
    put(b,target);
    if(!list.length)list.push(blank());
    selection=collapsed(at(target.id,b.uid));
    changed();draw(textBlock(b));
  }
  // Native IME owns the composing fragment until compositionend. No timers,
  // font events, image events or browser keyboard resizes can reflow it.
  function composingStart(){
    if(!enabled||ime)return;
    selection=read()||selection;
    if(!selection)return;
    const p=ordered()[0],node=find(p);
    if(!node)return;
    ime={selection,node,before:node.textContent,start:+node.dataset.start||0,p};
    cancelAnimationFrame(frame);frame=null;
    hideTools();
  }
  function reconcile(snapshot,fallback){
    const {before,node,p,start}=snapshot,after=node.textContent;
    selection=snapshot.selection;
    if(fallback!=null&&fallback!==''&&(before.slice(0,p.offset-start)+fallback+before.slice(p.offset-start)===after||!empty(selection))){
      replace(fallback,'composition');return;
    }
    let left=0,old=before.length,end=after.length;
    while(left<old&&left<end&&before[left]===after[left])left++;
    while(left<old&&left<end&&before[old-1]===after[end-1]){old--;end--;}
    if(before===after){
      if(fallback)replace(fallback,'composition');else draw();
      return;
    }
    selection={anchor:{...p,offset:start+left},focus:{...p,offset:start+old}};
    replace(after.slice(left,end),'composition');
  }
  let nativeEdit;
  spread.addEventListener('compositionstart',composingStart);
  spread.addEventListener('compositionend',e=>{
    if(!ime)return;
    const now=ime;
    // WebKit may issue a final input before leaving the composition task.
    queueMicrotask(()=>{
      if(ime!==now)return;
      ime=null;
      if(e.data===''&&now.node.textContent===now.before){selection=now.selection;draw();}
      else reconcile(now,e.data);
    });
  });
  spread.addEventListener('beforeinput',e=>{
    if(!enabled||busy||ime||e.isComposing||e.inputType==='insertCompositionText')return;
    if(!frame)selection=read()||selection;
    if(!selection){e.preventDefault();return;}
    if(!e.cancelable){
      const p=ordered()[0],node=find(p);
      if(node)nativeEdit={selection,node,before:node.textContent,start:+node.dataset.start||0,p};
      return;
    }
    e.preventDefault();
    switch(e.inputType){
      case 'insertText':case 'insertReplacementText':
        if(e.data==='/'&&isBody(cursor()))return openCommands(true);
        return replace(e.data??e.dataTransfer?.getData('text/plain')??'');
      case 'insertLineBreak':return enter(true);
      case 'insertParagraph':return enter();
      case 'deleteContentBackward':case 'deleteWordBackward':return erase(true,e.inputType.includes('Word'));
      case 'deleteContentForward':case 'deleteWordForward':return erase(false,e.inputType.includes('Word'));
      case 'historyUndo':return restore(undo,redo);
      case 'historyRedo':return restore(redo,undo);
      case 'formatBold':return formatRange('bold');
      case 'formatUnderline':return formatRange('underline');
    }
  });
  spread.addEventListener('input',e=>{
    if(!enabled||busy||ime||e.isComposing)return;
    if(nativeEdit){const snap=nativeEdit;nativeEdit=null;reconcile(snap,e.data);}
  });
  spread.addEventListener('paste',e=>{
    if(!enabled||ime||busy)return;
    e.preventDefault();
    const images=Array.from(e.clipboardData.files||[]).filter(f=>f.type.startsWith('image/'));
    if(images.length)return BookArt.files(images,cursor());
    const raw=e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n');
    if(raw)replace(raw,'paste');
  });
  for(const type of ['copy','cut'])spread.addEventListener(type,e=>{
    if(!enabled||ime||!e.clipboardData)return;
    selection=read()||selection;
    if(empty(selection))return;
    const text=selectedText();
    if(!text)return;
    e.preventDefault();e.clipboardData.setData('text/plain',text);
    if(type==='cut')replace('','delete');
  });
  function panel(name,applyLabel){
    const dialog=el('dialog','w-dialog'),content=el('div','scroll');
    const top=el('header'),bottom=el('div','w-bar');
    const header=el('h2',null,name);
    header.id='w-dialog-title';
    dialog.setAttribute('aria-labelledby',header.id);
    top.append(header,button('×',()=>dialog.close(),'tool'));
    const apply=button(applyLabel,null,'w-primary');
    bottom.append(button('取消',()=>dialog.close()),apply);
    dialog.append(top,content,bottom);
    document.body.append(dialog);
    dialog.onclose=()=>dialog.remove();
    return {dialog,content,apply};
  }
  function control(parent,label,choices,value){
    const row=el('label',null,label);
    const input=el('select');
    for(const [key,text] of Object.entries(choices))input.add(new Option(text,key));
    input.value=value;
    row.append(input);
    parent.append(row);
    return input;
  }
  function paragraphStyle(all=false){
    const p=cursor(),base=docs[api.coverId].typography;
    const b=all?{kind:'text',raw:'暮色漸深，最後一輛馬車駛過了石橋。'}:block(p);
    if(!textBlock(b))return;
    const s=settings(b,base);
    const {dialog,content,apply}=panel(all?'全書排版':'字級與段落','套用');
    const controls={};
    const sizes=el('div','w-sizes');
    content.append(sizes);
    for(const [key,label,min,max,step,unit] of [
      ['size','字級',14,28,1,' px'],['lineHeight','行距',1.3,2.4,.05,' 倍'],
      ['paragraphGap','段前間距',0,2,.1,' em'],['indent','首行縮排',0,2,.5,' 字']
    ]){
      const options={};
      for(let n=min;n<=max+.001;n+=step)options[+n.toFixed(2)]=+n.toFixed(2)+unit;
      options[s[key]]=s[key]+unit;
      const sorted=Object.keys(options).map(Number).sort((a,b)=>a-b);
      const select=control(sizes,label,{},s[key]);
      sorted.forEach(n=>select.add(new Option(options[n],n)));
      select.value=s[key];
      controls[key]=select;
    }
    const align=control(sizes,'對齊',{left:'靠左',justify:'左右對齊',center:'置中',right:'靠右'},s.align);
    const sample=el('div','w-sample',b.raw||'從這裡繼續寫下冒險的故事。');
    const read=()=>({...Object.fromEntries(Object.entries(controls).map(([k,input])=>[k,Number(input.value)])),align:align.value});
    sizes.onchange=()=>format(sample,{...b,style:read()},base);
    const finish=style=>{
      begin([all?api.coverId:p.id]);
      if(all)docs[api.coverId].typography=L.typography(style);
      else block(p).style=style;
      dialog.close();changed();draw();
    };
    sizes.onchange();
    content.append(sample,button(all?'恢復全書預設排版':'恢復這一段的預設排版',()=>finish({}),'w-default'));
    apply.onclick=()=>finish(read());
    dialog.showModal();
  }

  function float(node,rect,below=false){
    const v=window.visualViewport;
    const x=v?.offsetLeft||0,y=v?.offsetTop||0,w=v?.width||innerWidth,h=v?.height||innerHeight;
    const width=node.offsetWidth,height=node.offsetHeight;
    const left=Math.max(x+5,Math.min(x+w-width-5,rect.left+rect.width/2-width/2));
    const above=rect.top-height-10;
    const top=(!below&&above>=y+5)||rect.bottom+height+10>y+h?above:rect.bottom+10;
    Object.assign(node.style,{top:Math.max(y+4,Math.min(top,y+h-height-4))+'px',left:left+'px'});
  }
  function caretBox(){
    const s=getSelection();
    if(s.rangeCount&&spread.contains(s.focusNode)){
      const range=document.createRange();
      range.setStart(s.focusNode,s.focusOffset);range.collapse(true);
      const rect=range.getBoundingClientRect();
      if(rect.height)return rect;
    }
    return find(cursor())?.getBoundingClientRect();
  }
  function hideTools(){
    tools.hidden=true;commands.hidden=true;$('w-menu').hidden=true;
    slash=false;
  }
  function syncTools(){
    if(!enabled||ime||drag||busy||!commands.hidden||!$('w-menu').hidden)return;
    const p=cursor(),b=block(p);
    const node=find(p);
    if(!textBlock(b)||!node||!spread.contains(getSelection().focusNode)||document.querySelector('dialog[open]')){
      tools.hidden=true;return;
    }
    $('w-kind').value=b.kind;
    $('w-bold').disabled=$('w-underline').disabled=empty(selection);
    tools.hidden=false;
    const rect=caretBox();
    if(!rect)return;
    // Use the running header as a quiet margin for a collapsed caret.
    // Only put controls next to the text for a selection or short screen.
    const header=node.closest('.paper')?.querySelector('.running');
    const area=header?.getBoundingClientRect();
    const viewport=window.visualViewport;
    if(empty(selection)&&area&&area.top>(viewport?.offsetTop||0)+11&&area.bottom<((viewport?.offsetTop||0)+(viewport?.height||innerHeight))-50){
      const center=area.left+area.width/2;
      float(tools,{top:area.top+tools.offsetHeight+3,bottom:area.bottom,left:center,width:0});
    }else float(tools,rect);
  }
  function closeCommands(){
    commands.hidden=true;slash=false;
  }
  const actions=[
    ['內文','¶',()=>changeKind('text')],['主標題','H1',()=>changeKind('heading')],
    ['副標題','H2',()=>changeKind('subheading')],['對話','「 」',()=>changeKind('dialogue')],
    ['插入圖片','▧',()=>BookArt.open(cursor())],['分隔線','✦',()=>insert({kind:'divider'})],
    ['換行','↵',()=>enter(true)],['新增段落','¶',()=>enter()],
    ['換頁','↳',()=>insert({kind:'break'})],['換至下一個跨頁','↠',()=>insert({kind:'break',spread:true})],
    ['輸入 /','/',()=>replace('/')]
  ];
  function openCommands(typed=false){
    if(frame)draw();
    const rect=caretBox()||tools.getBoundingClientRect();
    slash=typed;tools.hidden=true;
    commandsIndex=0;commands.hidden=false;
    commands.replaceChildren(...actions.map(([label,symbol,fn],i)=>{
      const item=button(label,()=>{closeCommands();fn();});
      item.prepend(el('b',null,symbol));
      item.classList.toggle('highlight',i===0);
      return item;
    }));
    commands.scrollTop=0;float(commands,rect,true);
  }
  function menu(){
    const visible=$('w-menu').hidden;
    hideTools();
    if(!visible)return;
    const p=cursor();
    $('w-reset').hidden=!p||(!api.editFor(p.id)&&!dirty.has(p.id));
    $('w-reset').textContent=front(p)?'恢復原封面':'恢復本節筆記內容';
    $('w-discard').disabled=!dirty.size;
    $('w-menu').hidden=false;
    float($('w-menu'),$('w-options').getBoundingClientRect(),true);
  }
  function keydown(e){
    if(!enabled||busy||ime||e.isComposing||e.keyCode===229||document.querySelector('dialog[open]'))return;
    if(e.target.closest('input,textarea,select'))return;
    const ctrl=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
    if(ctrl&&key==='a'&&spread.contains(e.target)&&cursor()){
      const p=cursor(),list=section(p).blocks.filter(textBlock);
      e.preventDefault();
      if(!isBody(p)||!list.length){
        selection={anchor:{...p,offset:0},focus:{...p,offset:content(p).length}};
      }else{
        const first=list[0],last=list.at(-1);
        selection={anchor:at(p.id,first.uid),focus:at(p.id,last.uid,last.raw.length)};
      }
      draw();return;
    }
    if(!commands.hidden){
      if(key==='arrowdown'||key==='arrowup'){
        e.preventDefault();
        commands.children[commandsIndex].classList.remove('highlight');
        commandsIndex=(commandsIndex+(key==='arrowdown'?1:-1)+actions.length)%actions.length;
        const active=commands.children[commandsIndex];active.classList.add('highlight');active.scrollIntoView({block:'nearest'});
        return;
      }
      if(key==='enter'){e.preventDefault();commands.children[commandsIndex].click();return;}
      if(key==='escape'){e.preventDefault();closeCommands();place();return;}
      if(e.key.length===1){
        const literal=slash;closeCommands();if(literal)replace('/');
      }
    }
    if(ctrl&&['z','y','s'].includes(key)){
      e.preventDefault();
      if(key==='s')commit();
      else if(key==='y'||e.shiftKey)restore(redo,undo);
      else restore(undo,redo);
      return;
    }
    if(key==='escape'){hideTools();BookArt.hide();return;}
    if(!spread.contains(e.target)||!selection||e.target.closest('button'))return;
    if(frame&&['arrowleft','arrowright','arrowup','arrowdown','home','end'].includes(key))draw();
    if(!frame)selection=read()||selection;
    if(ctrl&&['b','u'].includes(key)){e.preventDefault();formatRange(key==='b'?'bold':'underline');}
    if(key==='enter'){
      e.preventDefault();
      if(ctrl)insert({kind:'break',spread:e.shiftKey});
      else enter(e.shiftKey);
    }else if(key==='backspace'||key==='delete'){
      e.preventDefault();erase(key==='backspace',ctrl||e.altKey);
    }else if(!ctrl&&key==='/'&&isBody(cursor())){
      e.preventDefault();openCommands(true);
    }else if(!e.shiftKey&&empty(selection)&&['arrowleft','arrowright'].includes(key)){
      const p=cursor(),line=find(p),right=key==='arrowright';
      const visible=rangeNodes();
      if(!line||line!==(right?visible.at(-1):visible[0]))return;
      const edge=(+line.dataset.start||0)+(right?line.textContent.length:0);
      if(p.offset!==edge||$(right?'next':'previous').disabled)return;
      e.preventDefault();
      api.step(right?1:-1);
      const target=right?rangeNodes()[0]:rangeNodes().at(-1);
      if(target){selection=collapsed(point(target,right?0:target.childNodes.length));place();}
    }
  }
  function dragStart(e){
    if(!isBody(cursor())||ime)return;
    e.preventDefault();
    const grip=e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    drag={source:cursor()};
    grip.onpointermove=event=>{
      if(!drag)return;
      const {clientX:x,clientY:y}=event;
      const closest=rangeNodes().filter(n=>n.classList.contains('prose')).map(n=>{
        const r=n.getBoundingClientRect();
        return {n,r,d:Math.max(0,r.left-x,x-r.right)*2+Math.max(0,r.top-y,y-r.bottom)};
      }).sort((a,b)=>a.d-b.d)[0];
      if(!closest)return;
      const {n,r}=closest;
      const after=y>r.top+r.height/2;
      drag.target={...point(n,0),edge:after?'after':'before'};
      Object.assign($('w-drop').style,{left:r.left+'px',width:r.width+'px',top:(after?r.bottom:r.top)+'px'});
      $('w-drop').hidden=false;
    };
    grip.onpointerup=grip.onpointercancel=event=>{
      const {source,target}=drag||{};drag=null;$('w-drop').hidden=true;
      if(target&&event.type==='pointerup')move(source.id,source.uid,target);
    };
  }
  function onSelect(){
    if(!enabled||ime||restoring||frame||drag)return;
    const sel=read();
    if(!sel)return;
    if(!same(sel.focus,selection?.focus)||sel.focus.offset!==selection?.focus.offset)lastGroup='';
    selection=sel;
    syncTools();
  }
  function resetSection(){
    const id=cursor()?.id;
    if(!id||!confirm('本節將恢復原來的內容。按「儲存書稿」後才會正式生效。'))return;
    begin([id]);reset.add(id);
    docs[id]=bodyDoc(id,api.manuscript(id,true));
    finish(at(id,'title'),true);
  }
  function openCover(){
    BookArt.openCover(docs[api.coverId].coverUrl,url=>{
      if(!enabled)return;
      begin([api.coverId]);docs[api.coverId].coverUrl=url;
      selection=collapsed(at(api.coverId,'title'));changed();draw(false);
    });
  }
  function init(options){
    api=options;
    BookArt.init({
      demo:api.demo,active:()=>enabled&&!busy&&!ime,position,cursor,update,insert,move,hideTools,
      get:(id,key)=>block(at(id,key)),title:id=>docs?.[id]?.title||'冒險書',
      status:notice,reflow:api.reflow,step:api.step,
      caption:(id,key)=>{
        hideTools();selection=collapsed(at(id,key,content(at(id,key)).length));place();
      }
    });
    if(!api.demo&&BookSync.restore()){
      $('write').title='繼續編輯本機草稿';
      $('source').textContent+=' · 有草稿';
    }
    $('w-options').onclick=menu;
    $('w-save').onclick=commit;
    $('w-cancel').onclick=()=>leave(false);
    $('w-discard').onclick=()=>{
      if(confirm('確定放棄所有尚未正式儲存的修改？'))leave(true);
    };
    $('w-undo').onclick=()=>restore(undo,redo);
    $('w-redo').onclick=()=>restore(redo,undo);
    $('w-download').onclick=()=>download();
    $('w-settings').onclick=()=>paragraphStyle(true);
    $('w-cover').onclick=openCover;
    $('w-reset').onclick=resetSection;
    $('w-style').onclick=()=>paragraphStyle();
    $('w-kind').onchange=e=>changeKind(e.target.value);
    $('w-bold').onclick=()=>formatRange('bold');
    $('w-underline').onclick=()=>formatRange('underline');
    $('w-grip').onpointerdown=dragStart;
    $('w-image').onclick=()=>{tools.hidden=true;BookArt.open(cursor());};
    $('w-plus').onclick=()=>openCommands();
    $('w-menu').addEventListener('click',()=>$('w-menu').hidden=true,true);
    $('writer').addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault();});
    document.addEventListener('keydown',keydown);
    document.addEventListener('selectionchange',onSelect);
    document.addEventListener('pointerdown',e=>{
      if(!enabled||ime)return;
      if(!e.target.closest('#writer,#w-options'))hideTools();
      if(e.target.closest('.gallery .images,.ba-frame,.ba-toolbar'))tools.hidden=true;
    },true);
    spread.addEventListener('click',e=>{
      if(!enabled||ime||busy)return;
      if(e.target.closest('.cover-art')){openCover();return;}
      const marker=e.target.closest('.book-break,.book-divider');
      if(marker){
        if(confirm('移除這個'+(marker.matches('.book-break')?'換頁':'分隔線')+'？'))update(marker.dataset.section,marker.dataset.uid,null);
        return;
      }
      if(e.target.closest('button,.gallery,.toc'))return;
      if(!e.target.closest(editable)&&getSelection().isCollapsed){
        const p=position(e.clientX,e.clientY);
        if(p&&find(p)){selection=collapsed(p);place();}
      }else onSelect();
    });
    window.addEventListener('pagehide',autosave);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)autosave();});
    window.addEventListener('beforeunload',e=>{
      if(!enabled||!dirty.size)return;
      autosave();
      if(api.demo||draftError||ime||busy){e.preventDefault();e.returnValue='';}
    });
    window.addEventListener('scroll',()=>{if(enabled)syncTools();},{passive:true});
    window.visualViewport?.addEventListener('resize',()=>{if(enabled)syncTools();});
  }

  function open(pos){
    if(enabled||busy)return;
    initial=Object.create(null);docs=Object.create(null);dirty=new Set();reset=new Set();
    for(const id of [api.coverId,...api.sections.map(s=>s.id)]){
      initial[id]=api.manuscript(id);
      docs[id]=bodyDoc(id,initial[id]);
    }
    const saved=!api.demo&&BookSync.restore();
    if(saved?.records)for(const [id,doc] of Object.entries(saved.records)){
      if(!docs[id])continue;
      if(doc.deleted)reset.add(id);
      docs[id]=bodyDoc(id,doc.deleted?api.manuscript(id,true):doc);
      dirty.add(id);
    }
    const mark=api.mark();
    selection=pos?collapsed(pos):null;
    if(!pos&&dirty.size&&docs[saved.selection?.focus?.id])selection=saved.selection;
    if(!selection&&mark&&docs[mark.id]){
      const b=docs[mark.id].blocks[mark.paragraph];
      selection=collapsed(at(mark.id,b?.uid||'title',mark.offset||0));
    }
    enabled=true;undo=[];redo=[];lastGroup='';
    document.body.classList.add('writing');
    $('writer').hidden=false;
    for(const name of ['w-save','w-options','w-status','w-cancel'])$(name).hidden=false;
    $('source').hidden=$('write').hidden=true;
    status(dirty.size?'已恢復本機草稿':'');
    if(selection)draw(!!pos||!!dirty.size);
    else api.refresh(mark);
    if(dirty.size)notice('已恢復此裝置的草稿。按「儲存書稿」才會更新正式版。');
  }
  function leave(discard,message,conflict){
    if(busy||ime)return;
    if(dirty.size&&!discard){
      if(api.demo&&!confirm('離開後將放棄未套用的試讀修改。確定離開？'))return;
      autosave();
      if(draftError&&!confirm('草稿尚未保存。仍要離開並放棄修改嗎？'))return;
      if(!api.demo)message='已保留本機草稿，按「編輯」可繼續。';
    }
    if(discard&&!api.demo){
      BookSync.clearDraft();
      $('source').textContent=$('source').textContent.replace(' · 有草稿','');
    }
    const mark=toMark(cursor());
    enabled=false;cancelAnimationFrame(frame);frame=null;clearTimeout(saveTimer);
    BookArt.hide();hideTools();getSelection().removeAllRanges();
    spread.removeAttribute('contenteditable');
    document.body.classList.remove('writing');
    $('writer').hidden=true;
    for(const name of ['w-save','w-options','w-status','w-cancel'])$(name).hidden=true;
    $('source').hidden=$('write').hidden=false;
    api.close(mark,message,conflict);
    docs=initial=null;selection=null;undo=[];redo=[];
  }
  async function commit(){
    if(!enabled||ime||busy||!dirty.size)return;
    const changes=records();
    for(const [id,doc] of Object.entries(changes)){
      if(!doc.deleted&&!doc.title.trim()){
        notice(id===api.coverId?'請填寫書名。':'請填寫章節標題。');
        selection=collapsed(at(id,'title'));draw();return;
      }
    }
    autosave();
    if(draftError)return;
    busy=true;status('正在儲存…');
    document.querySelector('.desk').inert=true;hideTools();BookArt.hide();
    let result;
    try{result=await api.persist(changes);}
    catch(error){api.notify(error.message,true);}
    finally{busy=false;document.querySelector('.desk').inert=false;status(result?'':'未儲存，草稿已保留');}
    if(result)leave(true,result.message,result.conflict);
  }
  function locate({id,uid,offset}){
    if(!enabled||ime)return;
    selection=collapsed(at(id,uid,offset));place();
  }
  return {active,composing,init,open,record,format,clean,mount,reflow,position,download,locate};
})();
