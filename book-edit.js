/* Per-note book layout. The draft exists only while this editor is open. */
window.BookEdit=(()=>{
  'use strict';
  const L=AdventureLayout, drafts=new WeakMap();
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const button=(text,action,cls)=>{
    const b=el('button',text,cls);b.type='button';b.onclick=action;return b;
  };
  const urls=field=>[...new Set(field.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean))];
  const aligns={left:'靠左',justify:'左右對齊',center:'置中',right:'靠右'};
  function panel(title,extra=''){
    const dialog=el('dialog',null,'be-panel '+extra);
    const top=el('div',null,'be-head');
    const close=button('×',()=>dialog.close(),'be-close');
    close.setAttribute('aria-label','關閉');
    top.append(el('h3',title),close);
    const body=el('div',null,'be-body');
    const actions=el('div',null,'be-actions');
    dialog.append(top,body,actions);
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    return {dialog,body,actions};
  }
  function select(parent,name,text,choices,selected,inherit=false){
    const label=el('label',text),field=el('select');
    field.name=name;
    if(inherit)field.add(new Option('依全書設定',''));
    for(const [value,caption] of Object.entries(choices))field.add(new Option(caption,value));
    field.value=selected??'';
    label.append(field);parent.append(label);
    return field;
  }
  function attach(input,options){
    if(!input||drafts.has(input))return;
    let text=input.value,layout=L.normalize(options.layout,text);
    const bar=el('div',null,'be-tools'),list=el('div',null,'be-list');
    const hint=el('span',null,'be-locator');
    const previous=input.previousElementSibling;
    previous.after(bar);
    input.after(list);
    function sync(){
      if(input.value===text)return;
      layout=L.rebase(layout,text,input.value);
      text=input.value;
      draw();
    }
    function location(at){
      const before=text.slice(0,at),row=before.split('\n').length;
      return '第 '+row+' 段'+(at>L.lineStart(text,at)?' · 第 '+(at-L.lineStart(text,at))+' 字後':'開頭');
    }
    function position(){
      sync();
      const start=input.selectionStart,end=input.selectionEnd;
      const first=L.lineStart(text,start);
      const last=L.lineStart(text,Math.max(start,end-1));
      const lines=[first];
      for(let i=first;i<last;){
        i=text.indexOf('\n',i)+1;
        if(!i)break;
        lines.push(i);
      }
      hint.textContent=lines.length>1?'已選取 '+lines.length+' 段':location(start);
      return {start,lines};
    }
    for(const name of ['input','focus','select','keyup','click','touchend'])input.addEventListener(name,position);
    input.addEventListener('selectionchange',position);
    input.closest('.edit-form,.child-form')?.addEventListener('change',()=>{sync();position()});
    function paragraphSettings(offsets){
      const {body,dialog,actions}=panel('段落排版');
      body.append(el('p',offsets.length>1?'這次會套用到選取的 '+offsets.length+' 個段落。':location(offsets[0])+'，每次換行為一段。','be-tip'));
      const fields=el('div',null,'be-fields');
      const current=layout.styles.find(s=>s.at===offsets[0])||{};
      const base=L.typography(options.book().typography);
      const range=(min,max,step,unit)=>Object.fromEntries(Array.from({length:Math.round((max-min)/step)+1},(_,i)=>{
        const v=+(min+i*step).toFixed(2);return [v,v+unit];
      }));
      const pick=(key,label,choices)=>select(fields,key,label,choices,current[key],true);
      const controls={
        size:pick('size','字級',range(14,28,1,' px')),
        align:pick('align','對齊方式',aligns),indent:pick('indent','首行縮排',range(0,2,.5,' 字')),
        lineHeight:pick('lineHeight','行距',{...range(1.3,2.4,.1,' 倍'),1.86:'1.86 倍'}),
        paragraphGap:pick('paragraphGap','段前間距',range(0,2,.1,' 字'))
      };
      if(offsets.length>1){
        const selected=offsets.map(at=>layout.styles.find(v=>v.at===at)||{});
        for(const [key,control] of Object.entries(controls)){
          if(selected.some(s=>s[key]!==current[key])){
            control.add(new Option('保留各段設定','keep'),0);control.value='keep';
          }
        }
      }
      const sample=el('div',null,'be-sample');
      const sampleText=text.slice(offsets[0]).split('\n')[0].replace(/\[\/?[bu]\]/gi,'').slice(0,180);
      sample.append(el('p','上一段的結尾。'),el('p',sampleText||'風一吹，桌上的密函翻開了一角。'));
      L.setType(sample.firstChild,base);
      const values=(before=current)=>Object.fromEntries(Object.entries(controls)
        .map(([k,v])=>[k,v.value==='keep'?before[k]:v.value])
        .filter(([,v])=>v!==''&&v!=null));
      function show(){L.setType(sample.lastChild,{...base,...values()});}
      fields.onchange=show;show();
      body.append(fields,sample);
      function commit(reset){
        const chosen=new Set(offsets);
        const styles=layout.styles;
        layout.styles=layout.styles.filter(s=>!chosen.has(s.at));
        if(!reset)for(const at of offsets)layout.styles.push({at,...values(styles.find(s=>s.at===at)||{})});
        layout=L.normalize(layout,text);
        draw();dialog.close();
      }
      actions.append(button('恢復全書設定',()=>commit(true)),button('套用段落',()=>commit(false),'be-primary'));
      dialog.showModal();
    }
    function artwork(at,old){
      const {body,dialog,actions}=panel(old?'編輯插圖':'在游標處插圖');
      body.append(el('p',location(at)+'，插圖會排在這裡，後方的文字接在圖下。','be-tip'));
      const label=el('label','圖片網址（每行一張）');
      const field=el('textarea');field.rows=3;field.id='be-image-urls';field.value=(old?.urls||[]).join('\n');
      field.placeholder='貼上 Google Drive 分享連結，或從下方選圖';
      label.append(field);body.append(label);
      AdventureFields.bind(field.id,options.target,{strip:true});
      const existing=urls(options.images);
      if(existing.length){
        const tiles=el('div',null,'be-tiles');
        body.append(el('p','或選取這則筆記的圖片。已插入的圖會從冒險書原圖組移到指定位置。','be-tip'),tiles);
        existing.forEach((src,i)=>{
          const choose=button('圖 '+(i+1),()=>{
            const values=urls(field);
            field.value=(values.includes(src)?values.filter(v=>v!==src):[...values,src]).join('\n');
            field.dispatchEvent(new Event('input'));
          });
          function highlight(){choose.setAttribute('aria-pressed',String(urls(field).includes(src)));}
          const img=el('img');img.alt='';img.loading='lazy';AdventureClues.showImage(img,src);
          choose.prepend(img);tiles.append(choose);highlight();field.addEventListener('input',highlight);
        });
      }
      const caption=el('label','圖說（選填）'),title=el('input');
      title.name='caption';title.maxLength=150;title.value=old?.caption||'';caption.append(title);body.append(caption);
      const fields=el('div',null,'be-fields');
      const mode=select(fields,'mode','多圖呈現',{pages:'翻頁顯示',grid:'一頁多格'},old?.mode||'pages');
      const width=select(fields,'width','插圖寬度',{40:'40%',60:'60%',80:'80%',100:'100%'},old?.width||100);
      const error=el('p',null,'be-error');error.setAttribute('role','alert');
      body.append(fields,error);
      actions.append(button('取消',()=>dialog.close()),button(old?'更新插圖':'放入書頁',()=>{
        const images=urls(field);
        if(!images.length||images.some(url=>!/^https?:\/\//i.test(url)||!AdventureClues.safeUrl(url))){
          error.textContent='請選擇圖片或輸入完整的圖片網址。';return;
        }
        add({kind:'art',at,urls:images,caption:title.value.trim(),width:+width.value,mode:mode.value},old);
        dialog.close();
      },'be-primary'));
      dialog.showModal();
    }
    function add(item,old){
      if(old)layout.inserts[layout.inserts.indexOf(old)]=item;
      else layout.inserts.push(item);
      layout=L.normalize(layout,text);draw();
    }
    function draw(){
      list.replaceChildren();
      const entries=[...layout.styles,...layout.inserts].sort((a,b)=>a.at-b.at);
      if(!entries.length)return;
      list.append(el('strong','冒險書排版'));
      for(const entry of entries){
        const row=el('div',null,'be-row'),art=entry.kind==='art';
        const desc=entry.kind==='break'?'另起新頁':art?'插圖 '+entry.urls.length+' 張 '+entry.caption:
          '段落排版 '+[entry.size&&entry.size+'px',aligns[entry.align]].filter(Boolean).join(' ');
        if(art){
          const img=el('img');img.alt='';img.loading='lazy';AdventureClues.showImage(img,entry.urls[0]);row.append(img);
        }
        const title=el('div',null,'be-description');
        title.append(el('strong',desc),el('small',location(entry.at)+'　'+(text.slice(entry.at,entry.at+22).split('\n')[0]||'段落結尾')));
        row.append(title);
        if(art)row.append(button('編輯',()=>artwork(entry.at,entry)));
        if(!entry.kind)row.append(button('調整',()=>paragraphSettings([entry.at])));
        if(entry.kind)row.append(button('移到游標',()=>{entry.at=input.selectionStart;layout=L.normalize(layout,text);draw()}));
        row.append(button('移除',()=>{
          layout.inserts=layout.inserts.filter(v=>v!==entry);
          layout.styles=layout.styles.filter(v=>v!==entry);draw();
        }));
        list.append(row);
      }
    }
    function preview(){
      sync();
      const {dialog,body}=panel('試讀這則筆記','be-reader');
      const frame=el('iframe');frame.title='尚未儲存的書頁試讀';
      const draft={...options.preview(),id:'draft',note:text,bookLayout:layout,imageUrls:urls(options.images),children:[]};
      const data=AdventureClues.read();
      frame.adventureDraft={book:options.book(),nodes:{draft},rootIds:['draft'],entities:data.entities,clues:data.clues};
      frame.src='./book.html?v=folio2&draft=1#node=draft';
      body.append(frame);dialog.showModal();
    }
    bar.append(button('段落排版',()=>paragraphSettings(position().lines)),button('＋ 插入插圖',()=>artwork(position().start),'be-primary'),
      button('另起新頁',()=>add({at:position().start,kind:'break'})),button('試讀這則',preview),hint);
    if(options.bookEdit&&!options.bookEdit.deleted){
      bar.append(el('span','已在冒險書另存的章節，請直接在書中編輯。','be-tip'));
    }
    drafts.set(input,node=>{
      sync();L.store(node,L.rebase(layout,text,node.note));
    });
    draw();position();
  }
  function save(input,node){drafts.get(input)?.(node);}
  return {attach,save};
})();
