/* A page is edited as an ordered set of paragraphs, illustrations and page
   breaks. Text inputs never contain HTML and no note is used as the draft. */
window.BookWriter=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const root=$('writer'), body=$('w-blocks'), title=$('w-title');
  const tools=$('w-tools'), kind=$('w-kind'), chooser=$('w-chapter');
  const types={text:'內文',heading:'主標題',subheading:'副標題'};
  const blank=()=>({kind:'text',raw:'',style:{}});
  function el(tag,cls,text){
    const child=document.createElement(tag);
    if(cls)child.className=cls;
    if(text!=null)child.textContent=text;
    return child;
  }
  function button(label,fn,cls){
    const b=el('button',cls,label);
    b.type='button';
    b.onclick=fn;
    return b;
  }
  const validPlacement=p=>['before','after','wrap','page','spread'].includes(p)?p:'';
  function clean(blocks){
    const result=[];
    for(const b of Array.isArray(blocks)?blocks:[]){
      if(b?.kind==='break')result.push({kind:'break'});
      else if(b?.kind==='art'&&Array.isArray(b.urls)){
        const urls=[...new Set(b.urls.map(AdventureClues.safeUrl).filter(Boolean))];
        if(urls.length)result.push({kind:'art',urls,caption:String(b.caption||'').slice(0,150),
          mode:b.mode==='grid'?'grid':'pages',width:Math.max(20,Math.min(100,Number(b.width)||100)),
          placement:validPlacement(b.placement)});
      }else if(Object.hasOwn(types,b?.kind)){
        const style=AdventureLayout.normalize({styles:[{...b.style,at:0}]},'').styles[0]||{};
        delete style.at;
        result.push({kind:b.kind,raw:String(b.raw??''),style,continued:!!b.continued});
      }
    }
    return result;
  }
  function settings(block,type){
    const style={...type};
    if(block.kind!=='text'){
      const main=block.kind==='heading';
      Object.assign(style,{size:Math.min(28,Math.round(type.size*(main?1.5:1.2))),indent:0,
        lineHeight:1.5,align:main?'center':'left',paragraphGap:1});
    }
    return AdventureLayout.typography({...style,...block.style});
  }
  function format(node,block,type,zoom=1,continued=false){
    node.classList.add('book-'+block.kind);
    AdventureLayout.setType(node,settings(block,type),zoom,continued||block.continued);
  }

  let api,id,doc,front,selected,baseline,blocked=false;
  let undo=[],redo=[],lastInput='',lastTime=0;
  const snapshot=()=>JSON.stringify(doc);
  const dirty=()=>!root.hidden && snapshot()!==baseline;
  const current=()=>doc.blocks[selected];
  const field=i=>i<0?title:body.children[i]?.querySelector('textarea');
  const main=()=>front?$('w-front-title'):title;
  function status(){
    $('w-status').textContent=(dirty()?'尚未儲存　':'')+(api.demo?'範例試編，重新整理後還原':'只修改冒險書，原筆記不變');
    $('w-undo').disabled=!undo.length;
    $('w-redo').disabled=!redo.length;
  }
  function remember(key=''){
    const now=Date.now();
    if(!key || key!==lastInput || now-lastTime>750){
      undo.push({data:snapshot(),index:selected});
      if(undo.length>60)undo.shift();
    }
    lastInput=key;lastTime=now;
    redo=[];
  }
  function restore(from,to){
    if(!from.length)return;
    to.push({data:snapshot(),index:selected});
    const record=from.pop();
    doc=JSON.parse(record.data);
    lastInput='';
    render(record.index);
    if(!front)focus(selected);
  }
  function resize(t){
    if(!t || !t.isConnected)return;
    t.style.height='0';
    t.style.height=Math.ceil(t.scrollHeight+2)+'px';
  }
  function fit(){
    if(root.hidden||front)return;
    const fields=[title,...body.querySelectorAll('textarea')];
    fields.forEach(t=>t.style.height='0');
    const heights=fields.map(t=>t.scrollHeight);
    fields.forEach((t,i)=>t.style.height=heights[i]+2+'px');
  }
  function select(i){
    body.querySelector('.w-selected')?.classList.remove('w-selected');
    selected=i;
    const b=current();
    if(b)body.children[i].classList.add('w-selected');
    const isText=!!b && Object.hasOwn(types,b.kind);
    kind.disabled=!isText;
    kind.value=isText?b.kind:'text';
    $('w-style').disabled=!isText;
    $('w-newline').disabled=!isText;
    $('w-help').textContent=front?'':i<0?'章節標題':isText?'Enter 分段　Shift + Enter 換行':b.kind==='art'?'插圖':'手動換頁';
  }
  function focus(index,offset){
    select(index);
    const t=field(index);
    if(t){
      t.focus({preventScroll:true});
      const at=offset??t.value.length;
      t.setSelectionRange(at,at);
    }
    const target=t||body.children[index];
    target?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function track(field,obj,key,name){
    field.value=obj[key]||'';
    field.oninput=()=>{
      remember(name);
      obj[key]=field.value;
      if(field.tagName==='TEXTAREA')resize(field);
      status();
    };
  }
  function paragraph(b,i){
    const node=el('div','w-line');
    const t=el('textarea','w-text');
    t.rows=1;
    t.enterKeyHint='enter';
    t.placeholder=b.kind==='text'?'輸入內文…':'輸入'+types[b.kind]+'…';
    t.setAttribute('aria-label',types[b.kind]+'，第 '+(i+1)+' 段');
    format(t,b,api.type);
    track(t,b,'raw','p'+i);
    t.onfocus=()=>select(i);
    t.onkeydown=e=>{
      if(e.isComposing||e.keyCode===229)return;
      if(e.key==='Enter'){e.preventDefault();e.shiftKey?newline():split();}
      else if(e.key==='Backspace' && !t.selectionStart&&!t.selectionEnd){
        e.preventDefault();
        merge(i);
      }else if(e.key==='Delete' && t.selectionStart===t.value.length && field(i+1)){
        e.preventDefault();merge(i+1);
      }else if(e.key==='ArrowUp' && !t.selectionEnd && field(i-1)){
        e.preventDefault();focus(i-1);
      }else if(e.key==='ArrowDown' && t.selectionStart===t.value.length && field(i+1)){
        e.preventDefault();focus(i+1,0);
      }
    };
    t.onbeforeinput=e=>{
      if(!e.isComposing && e.cancelable && (e.inputType==='insertParagraph'||e.inputType==='insertLineBreak')){
        e.preventDefault();split();
      }else if(!e.isComposing&&e.cancelable&&e.inputType==='deleteContentBackward'&&!t.selectionStart&&!t.selectionEnd){
        e.preventDefault();merge(i);
      }
    };
    node.append(t);
    return node;
  }
  function merge(i){
    const a=doc.blocks[i-1],b=doc.blocks[i];
    if(!a||!b||!Object.hasOwn(types,b.kind))return;
    if(!Object.hasOwn(types,a.kind)){
      if(b.raw||doc.blocks.length<2){select(i-1);return;}
      remember();doc.blocks.splice(i,1);render(i-1);focus(i-1);return;
    }
    remember();
    const pos=a.raw.length;
    if(!pos)doc.blocks[i-1]=b;
    else a.raw+=b.raw;
    doc.blocks.splice(i,1);
    render(i-1);focus(i-1,pos);
  }
  function split(added){
    const i=selected,t=field(i),b=current();
    remember();
    let index=i+1;
    if(i>=0 && t){
      const start=t.selectionStart,end=added?start:t.selectionEnd;
      const left=t.value.slice(0,start),right=t.value.slice(end);
      if(!added){
        b.raw=left;
        const next=b.kind==='text'?{...b,continued:false}:blank();
        doc.blocks.splice(index,0,{...next,raw:right});
      }else if(!left && right){
        index=i;
        doc.blocks.splice(index,0,added);
      }else{
        b.raw=left;
        const next=right?{...b,raw:right,continued:true}:blank();
        doc.blocks.splice(index,0,added,...(right||index===doc.blocks.length?[next]:[]));
      }
    }else{
      doc.blocks.splice(index,0,added||blank());
      if(added&&index===doc.blocks.length-1)doc.blocks.push(blank());
    }
    render(index);
    focus(index,0);
  }
  function shift(i,step){
    remember();
    const [b]=doc.blocks.splice(i,1);
    if(step)doc.blocks.splice(i+step,0,b);
    if(!doc.blocks.length)doc.blocks.push(blank());
    const index=Math.min(i+step,doc.blocks.length-1);
    render(index);focus(index);
  }
  function other(b,i){
    const art=b.kind==='art';
    const node=el('div','w-special'),buttons=el('div','w-options');
    if(art){
      const figure=api.gallery({imageUrls:b.urls,imageMode:b.mode},b.caption||doc.title);
      figure.style.width=(b.placement==='wrap'?44:b.width)+'%';
      node.append(figure);
      if(b.caption)node.append(el('div','w-caption',b.caption));
      buttons.append(button('編輯插圖',()=>{select(i);picture(i);}));
    }else buttons.append(el('span',null,'換頁'));
    const up=button('上移',()=>shift(i,-1)),down=button('下移',()=>shift(i,1));
    up.disabled=i===0;down.disabled=i===doc.blocks.length-1;
    buttons.append(up,down,button('移除',()=>shift(i,0),'w-red'));
    node.append(buttons);
    node.onpointerdown=()=>select(i);
    return node;
  }
  function drawCover(){
    const card=api.cover();
    card.querySelector('.actions').remove();
    const shell=card.querySelector('.emboss');
    shell.querySelectorAll('h1,p,.filigree').forEach(e=>e.remove());
    const actions=el('div','w-options');
    actions.append(button(doc.coverUrl?'更換封面圖':'加入封面圖',()=>picture()));
    if(doc.coverUrl)actions.append(button('使用預設插畫',()=>{remember();doc.coverUrl='';render();}));
    shell.append(actions);
    const art=shell.querySelector('.cover-art');
    if(doc.coverUrl)art.replaceChildren(api.illustration([doc.coverUrl],doc.title,0));
    else art.replaceChildren($('cover').content.querySelector('.cover-art svg').cloneNode(true));
    for(const [key,label] of [['title','書名'],['subtitle','副標題'],['players','冒險團／玩家']]){
      const t=el('input');
      t.id='w-front-'+key;
      t.placeholder=label;
      t.setAttribute('aria-label',label);
      track(t,doc,key,key);
      if(key==='players')shell.append(el('div','filigree','✦'));
      shell.append(t);
    }
    $('w-cover').replaceChildren(card);
  }
  function render(index=-1){
    $('w-paper').hidden=front;
    $('w-cover').hidden=!front;
    tools.classList.toggle('w-front',front);
    body.replaceChildren();
    $('w-cover').replaceChildren();
    if(front)drawCover();
    else{
      track(title,doc,'title','title');
      const fragment=document.createDocumentFragment();
      doc.blocks.forEach((b,i)=>fragment.append(Object.hasOwn(types,b.kind)?paragraph(b,i):other(b,i)));
      body.append(fragment);
      api.reveal(body);
      fit();
    }
    select(index);
    status();
  }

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
  function paragraphStyle(){
    const b=current(),s=settings(b,api.type);
    const {dialog,content,apply}=panel('字級與段落','套用');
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
    sizes.onchange=()=>format(sample,{...b,style:read()},api.type);
    const finish=style=>{
      remember();b.style=style;dialog.close();render(selected);focus(selected);
    };
    sizes.onchange();
    content.append(sample,button('恢復這一段的預設排版',()=>finish({}),'w-default'));
    apply.onclick=()=>finish(read());
    dialog.showModal();
  }
  function picture(i){
    const original=Number.isInteger(i)?doc.blocks[i]:null;
    const {dialog,content,apply}=panel(front?'封面插圖':original?'編輯插圖':'插入插圖',original||front?'套用':'插入書頁');
    const label=el('label',null,front?'圖片連結':'圖片連結，每行一張');
    const urls=el(front?'input':'textarea');
    urls.id='w-urls';
    if(!front)urls.rows=3;
    urls.placeholder='貼上 Google 雲端硬碟或圖片網址';
    urls.value=front?doc.coverUrl:(original?.urls||[]).join('\n');
    label.append(urls);content.append(label);
    if(!api.demo){
      AdventureFields.bind('w-urls',()=>{
        if(front)return {category:'cover',groupId:'book',groupName:'冒險書封面',title:doc.title};
        const item=api.sections.find(x=>x.id===id);
        const parent=api.sections.find(x=>!x.depth && x.chapter===item.chapter);
        return {category:'notes',groupId:parent.id,groupName:parent.title,title:doc.title};
      },{strip:!front});
    }
    let caption,mode,width,placement;
    if(!front){
      caption=el('input');caption.maxLength=150;
      caption.placeholder='圖說（可留空）';caption.value=original?.caption||'';
      caption.setAttribute('aria-label','圖說');
      const sizes=el('div','w-sizes');
      content.append(caption,sizes);
      mode=control(sizes,'多圖顯示',{pages:'逐張翻頁',grid:'一頁多格'},original?.mode||'pages');
      const widths={30:'30%',50:'50%',65:'65%',80:'80%',100:'100%'};
      if(original)widths[original.width]=original.width+'%';
      width=control(sizes,'圖片寬度',widths,original?.width||80);
      const placements={'':'內文插圖',wrap:'文繞圖',page:'獨立一頁',spread:'跨頁'};
      if(['before','after'].includes(original?.placement))placements[original.placement]='沿用原圖大小';
      placement=control(sizes,'版面',placements,original?.placement||'');
      placement.onchange=()=>width.disabled=['wrap','page','spread'].includes(placement.value);
      placement.onchange();
    }
    const error=el('div','w-red');
    error.setAttribute('role','alert');
    content.append(error);
    apply.onclick=()=>{
      const lines=[...new Set(urls.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))];
      const acceptable=s=>AdventureClues.safeUrl(s) && (/^(https?:\/\/|data:image\/|\.\.?\/|\/)/i.test(s)||original?.urls.includes(s)||s===doc.coverUrl);
      if(!lines.length||!lines.every(acceptable)){
        error.textContent='請加入圖片或貼上完整的圖片網址。';
        urls.focus();return;
      }
      dialog.close();
      if(front){
        remember();doc.coverUrl=lines[0];render();
      }else{
        const block={kind:'art',urls:lines,mode:mode.value,width:+width.value,caption:caption.value.trim(),placement:placement.value};
        if(original){remember();doc.blocks[i]=block;render(i);focus(i);}
        else split(block);
      }
    };
    dialog.showModal();
  }
  function loadSection(next,index,direct=false){
    id=next;
    chooser.value=id;
    doc=api.manuscript(id);
    front=id===api.coverId;
    if(!front && !doc.blocks.length)doc.blocks.push(blank());
    baseline=snapshot();
    undo=[];redo=[];lastInput='';
    $('w-error').hidden=true;
    $('w-reset').hidden=!api.editFor(id);
    $('w-reset').textContent=front?'恢復原封面':'恢復筆記內容';
    if(!front){
      const item=api.sections.find(x=>x.id===id);
      if(!item.edit){
        if(index===1e9)index=doc.blocks.length-1;
        else if(index>=0 && ['before','wrap'].includes(doc.blocks[0]?.placement))index++;
      }
      $('w-running').textContent=api.sections.find(x=>x.chapter===item.chapter&&!x.depth).title;
      $('w-meta').textContent='第 '+item.chapter+' 章'+(item.depth?'　·　小節':'');
    }
    if(!Number.isInteger(index)||index<0||index>=doc.blocks.length){
      index=direct?-1:doc.blocks.findIndex(b=>Object.hasOwn(types,b.kind));
    }
    render(index);
    window.scrollTo(0,0);
    if(direct){
      if(front)main().focus();
      else focus(index);
    }else if(index>0)body.children[index]?.scrollIntoView({block:'nearest'});
  }
  function leave(message){
    const close=api.close;
    root.hidden=true;
    document.querySelector('.desk').hidden=false;
    $('w-cover').replaceChildren();
    body.replaceChildren();
    title.oninput=null;
    window.scrollTo(0,0);
    close(id,selected,message);
    api=null;doc=null;undo=[];redo=[];
  }
  async function commit(reset=false){
    if(blocked)return;
    if(!reset&&!doc.title.trim()){
      $('w-error').textContent=front?'請填寫書名。':'請填寫章節標題。';
      $('w-error').hidden=false;main().focus();return;
    }
    if(reset&&!confirm(front?'要恢復書籍設定中的原封面嗎？':'要放棄本節的獨立書稿，重新使用目前的筆記內容嗎？原筆記會保留。'))return;
    const record=reset?{deleted:true}:{...doc,title:doc.title.trim(),blocks:clean(doc.blocks)};
    blocked=true;
    $('w-save').textContent='儲存中…';
    root.inert=true;
    let result;
    try{
      result=await api.persist(id,record);
    }catch(error){
      $('w-error').textContent=error.message||'儲存失敗，請保留畫面並重試。';
      $('w-error').hidden=false;
      return;
    }finally{
      blocked=false;root.inert=false;$('w-save').textContent='儲存書頁';
    }
    leave(result.message||'已儲存冒險書。');
  }
  function open(options){
    if(!root.hidden)return;
    api=options;
    const entries=[new Option('封面　'+api.manuscript(api.coverId).title,api.coverId)];
    for(const item of api.sections){
      entries.push(new Option((item.depth?'　'.repeat(Math.min(item.depth,4))+'↳ ':'第 '+item.chapter+' 章　')+item.title,item.id));
    }
    chooser.replaceChildren(...entries);
    document.querySelector('.desk').hidden=true;
    root.hidden=false;
    loadSection(api.id,api.paragraph,api.direct);
  }
  function discard(){return !dirty()||confirm('尚有未儲存的書頁內容。要放棄這次修改嗎？');}
  chooser.onchange=()=>{
    if(discard())loadSection(chooser.value);
    else chooser.value=id;
  };
  function newline(){
    const t=field(selected);
    if(!current()||!t)return;
    const pos=t.selectionStart;
    remember();
    t.setRangeText('\n',pos,t.selectionEnd,'end');
    current().raw=t.value;
    resize(t);focus(selected,pos+1);status();
  }
  title.onfocus=()=>select(-1);
  title.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault();
      if(field(0))focus(0,0);else split();
    }
  };
  kind.onchange=()=>{
    const t=field(selected),pos=t.selectionStart;
    remember();
    Object.assign(current(),{kind:kind.value,style:{},continued:false});
    render(selected);focus(selected,pos);
  };
  $('w-style').onclick=paragraphStyle;
  $('w-image').onclick=()=>picture();
  $('w-newline').onclick=newline;
  $('w-paragraph').onclick=()=>split();
  $('w-break').onclick=()=>split({kind:'break'});
  $('w-append').onclick=()=>{
    remember();doc.blocks.push(blank());render(doc.blocks.length-1);focus(selected,0);
  };
  $('w-undo').onclick=()=>restore(undo,redo);
  $('w-redo').onclick=()=>restore(redo,undo);
  $('w-reset').onclick=()=>commit(true);
  $('w-save').onclick=()=>commit();
  $('w-cancel').onclick=()=>{if(discard())leave();};
  window.addEventListener('beforeunload',e=>{
    if(dirty()){e.preventDefault();e.returnValue='';}
  });
  root.addEventListener('keydown',e=>{
    if(blocked||e.isComposing||!(e.metaKey||e.ctrlKey))return;
    const key=e.key.toLowerCase();
    if(key==='s'){e.preventDefault();commit();}
    if(key==='z'||key==='y'){
      e.preventDefault();
      if(key==='y'||e.shiftKey)restore(redo,undo);
      else restore(undo,redo);
    }
  });
  window.addEventListener('resize',fit);
  document.fonts?.addEventListener('loadingdone',fit);
  return {open,clean,format};
})();
