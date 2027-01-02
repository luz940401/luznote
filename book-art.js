/* Illustration tools operate on book blocks only. The editor owns undo,
   drafts, publication, text selection and pagination. */
window.BookArt=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const clamp=(n,min,max)=>Math.max(min,Math.min(n,max));
  const placements={left:'置左',center:'置中',right:'置右',wrap:'文字環繞',page:'獨立全頁',spread:'跨雙頁'};
  const dimensions=new Map([['letter',480/270],['bridge',480/270]]);
  let api,selection,gesture,frame,bar,layout,size,preview,caret,waiting,turnTimer,turnDirection;
  const block=()=>selection && api.get(selection.id,selection.uid);
  const active=()=>api?.active()&&!document.querySelector('dialog[open]');
  const galleryOf=node=>node?.closest('#spread .gallery[data-uid][data-section]');
  const imagesOf=node=>node?.closest('.images') && galleryOf(node);
  const placement=b=>Object.hasOwn(placements,b.placement)?b.placement:'center';
  const limit=where=>where==='wrap'?65:100;
  const width=b=>clamp(Number(b.width)||80,5,limit(b.placement));

  // Ratios describe the actual image, not the controls or caption. An
  // existing book can omit them. As photos load, substitute natural sizes.
  function ratio(value,index=0){
    if(typeof value==='string')return dimensions.get(value)||0;
    const urls=value?.urls||[];
    const at=i=>dimensions.get(urls[i])||Number(value.ratios?.[i])||1.5;
    if(!urls.length)return 1.5;
    const start=clamp(index,0,urls.length-1);
    const count=value.mode==='grid'?Math.min(4,urls.length-start):1;
    if(count===1)return at(start);
    const tallest=Math.max(...urls.slice(start,start+count).map((_,i)=>1/at(start+i)));
    return 2/(Math.ceil(count/2)*tallest);
  }
  function remember(img){
    const url=img.dataset.url;
    if(!url||!img.naturalWidth||!img.naturalHeight)return;
    const n=img.naturalWidth/img.naturalHeight;
    const previous=dimensions.get(url);
    if(previous && Math.abs(previous/n-1)<.005)return;
    dimensions.set(url,n);
    if(galleryOf(img))scheduleReflow();
  }
  function scheduleReflow(){
    clearTimeout(waiting);
    waiting=setTimeout(()=>{
      if(gesture){scheduleReflow();return;}
      api.reflow();
    },70);
  }
  function withSizes(obj){
    const ratios=obj.urls.map((url,i)=>ratio(url)||Number(obj.ratios?.[i])||0);
    return {...obj,ratios};
  }
  function change(fields){
    const b=block();
    if(!b)return hide();
    const updated=withSizes({...b,...fields});
    updated.width=width(updated);
    api.update(selection.id,selection.uid,updated);
    refresh();
  }
  function arrange(b,where){
    let n=width(b);
    if(where!==placement(b)){
      if(where==='wrap')n=Math.min(n,44);
      if(where==='page'||where==='spread')n=100;
      if(['left','right'].includes(where)&&n===100)n=75;
    }
    return {placement:where,width:n};
  }

  function hasService(){
    if(api.demo)return false;
    try{
      return Boolean(AdventureUpload.serviceUrl()||localStorage.getItem('adventure-media-url')||
        localStorage.getItem('adventure-notes-gs-url')||localStorage.getItem('dnd-gs-url'));
    }catch{return false;}
  }
  function drive(pos,files,callback,cover=false){
    if(api.demo)return;
    const title=api.title(pos.id)||'冒險書';
    AdventureUpload.open({
      category:cover?'cover':'notes',groupId:cover?'book':pos.id,groupName:cover?'冒險書封面':title,
      title,multiple:!cover,files,
      onInsert(items){
        const urls=items.map(item=>AdventureClues.itemUrl(item,AdventureUpload.serviceUrl())).filter(Boolean);
        if(!urls.length)return false;
        callback(urls);
      }
    });
  }
  // Standalone books and demo pages work without Drive. Re-encode a bounded
  // raster, never a file path, blob URL or user-supplied HTML. Don't send it.
  async function localImage(file){
    if(!/^image\/(?:jpe?g|png|webp|gif|avif)$/i.test(file.type)||!file.size||file.size>15*1024*1024){
      throw Error('請使用 15 MB 以內的 JPG、PNG、WebP、GIF 或 AVIF。');
    }
    const source=URL.createObjectURL(file);
    const image=new Image(),canvas=document.createElement('canvas');
    try{
      image.src=source;
      await image.decode();
      const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
      const ctx=canvas.getContext('2d');
      for(const step of [1,.75,.5,.35]){
        canvas.width=Math.max(1,Math.round(image.naturalWidth*scale*step));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*scale*step));
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const url=canvas.toDataURL('image/webp',.88);
        if(url.length>24&&url.length<=270000){
          dimensions.set(url,canvas.width/canvas.height);
          return url;
        }
      }
    }finally{
      URL.revokeObjectURL(source);
      canvas.width=canvas.height=0;
    }
    throw Error('此圖無法嵌入本機書稿，請使用圖片連結或雲端服務。');
  }
  async function receive(files,pos,callback,cover=false){
    if(!files?.length)return;
    const source=Array.from(files);
    if(hasService()){
      drive(pos,source,callback,cover);
      return;
    }
    const urls=[];
    for(const file of cover?source.slice(0,1):source)urls.push(await localImage(file));
    callback(urls);
  }
  function insert(urls,pos){
    if(!pos||!api.active())return;
    const art=withSizes({kind:'art',urls:[...new Set(urls)],caption:'',placement:'center',width:80,mode:'pages'});
    api.insert(art,pos);
  }
  function files(source,pos){
    if(!pos||!api.active())return;
    receive(source,pos,urls=>insert(urls,pos)).catch(error=>api.status(error.message));
  }

  function button(label,action,cls=''){
    const b=document.createElement('button');
    b.type='button';b.className=cls;b.textContent=label;b.onclick=action;
    return b;
  }
  function setOptions(select,entries){
    for(const [key,name] of Object.entries(entries))select.add(new Option(name,key));
  }
  function panel(pos,original,coverAction){
    if(!pos||!api.active()||document.querySelector('dialog.ba-picker'))return;
    const cover=!!coverAction;
    const dialog=document.createElement('dialog');
    dialog.className='ba-picker';
    dialog.setAttribute('aria-labelledby','ba-heading');
    dialog.innerHTML='<header><h2 id="ba-heading"></h2><button type="button" class="tool" aria-label="關閉">×</button></header>'+
      '<div class="scroll"><div class="ba-sources"></div><input type="file" hidden accept="image/jpeg,image/png,image/gif,image/webp,image/avif">'+
      '<p class="ba-note"></p><div class="ba-thumbs"></div>'+
      '<label>圖片連結<textarea rows="2" id="w-urls" spellcheck="false" placeholder="貼上 Google 雲端硬碟連結或圖片網址，每行一張"></textarea></label>'+
      '<div class="ba-options"><label>版面<select aria-label="插圖版面"></select></label><label>多張圖片<select aria-label="多圖顯示"></select></label>'+
      '<label>寬度（%）<input type="number" min="5" max="100" aria-label="插圖寬度"></label></div>'+
      '<label>圖說<input type="text" aria-label="圖說" maxlength="150" placeholder="可直接在書頁修改"></label>'+
      '<p role="alert"></p></div><div class="ba-actions"></div>';
    const find=sel=>dialog.querySelector(sel);
    const address=find('textarea'),picker=find('[type=file]'),error=find('[role=alert]'),sources=find('.ba-sources');
    const [where,mode]=dialog.querySelectorAll('select');
    const caption=find('[type=text]'),n=find('[type=number]'),thumbs=find('.ba-thumbs');
    const initial=original?.urls||[];
    const kept=new Set(initial.filter(url=>!/^https?:\/\//i.test(url)));
    const showURL=url=>!kept.has(url);
    let urls=initial.slice(),delay;
    const close=()=>{clearTimeout(delay);dialog.close();dialog.remove();};
    find('header button').onclick=close;
    dialog.oncancel=e=>{e.preventDefault();close();};
    find('h2').textContent=cover?'封面插圖':original?'編輯插圖':'插入插圖';
    picker.multiple=!cover;
    if(cover){
      find('.ba-options').hidden=caption.closest('label').hidden=true;
      address.rows=1;address.placeholder='貼上完整圖片網址';
    }
    setOptions(where,placements);
    setOptions(mode,{pages:'逐張翻頁',grid:'一頁多格'});
    let place=original?placement(original):'center';
    where.value=place;
    mode.value=original?.mode||'pages';
    n.value=original?width(original):80;
    n.max=limit(place);
    caption.value=original?.caption||'';
    where.onchange=()=>{
      n.value=arrange({placement:place,width:n.value},where.value).width;
      place=where.value;n.max=limit(place);
    };
    function valid(url){
      return !!AdventureClues.safeUrl(url)&&(/^(https?:\/\/|data:image\/|\.\.?\/|\/)/i.test(url)||initial.includes(url));
    }
    function render(write=true){
      clearTimeout(delay);
      if(write)address.value=urls.filter(showURL).join('\n');
      thumbs.replaceChildren();
      urls.forEach((url,i)=>{
        const card=document.createElement('div'),img=document.createElement('img');
        img.alt='第 '+(i+1)+' 張';
        card.append(img);
        if(api.demo&&['bridge','letter'].includes(url)){
          const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use');
          svg.setAttribute('viewBox','0 0 480 270');
          use.setAttribute('href','#'+url);
          svg.append(use);img.replaceWith(svg);
        }else if(valid(url)){
          img.onload=()=>{if(img.naturalHeight)dimensions.set(url,img.naturalWidth/img.naturalHeight);};
          AdventureClues.showImage(img,url,()=>img.alt='無法預覽');
        }
        for(const [label,title,step] of [['←','往前移',-1],['→','往後移',1],['×','移除',0]]){
          if(cover&&step)continue;
          const b=button(label,()=>{
            if(step)[urls[i],urls[i+step]]=[urls[i+step],urls[i]];
            else urls.splice(i,1);
            render();
          });
          b.disabled=!!step&&!urls[i+step];
          b.setAttribute('aria-label','第 '+(i+1)+' 張，'+title);
          card.append(b);
        }
        thumbs.append(card);
      });
    }
    address.oninput=()=>{
      const lines=address.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      // Inline images stay represented by their thumbnail, not a giant
      // base64 string. Keep their positions while editing adjacent URLs.
      const mixed=urls.map(url=>kept.has(url)?url:lines.shift()).filter(Boolean);
      urls=[...new Set(cover&&lines.length?lines:[...mixed,...lines])];
      clearTimeout(delay);delay=setTimeout(()=>render(false),280);
    };
    function add(incoming){
      if(!dialog.open)return;
      for(const url of incoming)if(url.startsWith('data:'))kept.add(url);
      urls=cover?incoming.slice(0,1):[...new Set([...urls,...incoming])];
      render();
    }
    async function pick(fileList){
      if(!fileList?.length)return;
      apply.disabled=true;
      error.textContent='';
      try{
        await receive(fileList,pos,add,cover);
      }catch(e){error.textContent=e.message;}
      finally{apply.disabled=false;}
    }
    sources.append(button(hasService()?'上傳圖片／選素材':'從裝置選圖',()=>{
      if(hasService())drive(pos,[],add,cover);
      else picker.click();
    },'ba-source'));
    if(!api.demo)sources.append(button(hasService()?'上傳設定':'Google 雲端硬碟',()=>{
      if(hasService())AdventureUpload.settings();else drive(pos,[],add,cover);
    }));
    find('.ba-note').textContent=hasService()?'可在此拖入或貼上圖片，上傳前請確認分享範圍。':'可拖入或貼上圖片，裝置圖片會壓縮成靜態圖嵌入書稿。';
    picker.onchange=()=>{pick([...picker.files]);picker.value='';};
    dialog.ondragover=e=>e.preventDefault();
    dialog.ondrop=e=>{e.preventDefault();pick(e.dataTransfer.files);};
    dialog.onpaste=e=>{
      if(e.clipboardData?.files.length){e.preventDefault();pick(e.clipboardData.files);}
    };
    const actions=find('.ba-actions');
    if(cover&&initial.length)actions.append(button('使用預設插畫',()=>{close();coverAction('');},'ba-default'));
    const apply=button(cover||original?'套用':'插入書頁',()=>{
      if(!urls.length||!urls.every(valid)||(cover&&urls.length>1)){
        error.textContent=cover?'請選擇一張圖片或貼上一個完整網址。':'請選擇圖片或貼上完整的圖片網址。';
        address.focus();return;
      }
      if(!n.reportValidity())return;
      close();
      if(cover){coverAction(urls[0]);return;}
      const obj=withSizes({...original,kind:'art',urls,ratios:urls.map(url=>original?.ratios?.[initial.indexOf(url)]||0),
        placement:where.value,mode:mode.value,width:clamp(+n.value||80,5,+n.max),caption:caption.value.trim()});
      if(original){
        api.update(pos.id,pos.uid,obj);
        refresh();
      }else api.insert(obj,pos);
    },'ba-apply');
    actions.append(button('取消',close),apply);
    render();
    document.body.append(dialog);
    dialog.showModal();
  }
  function open(pos){panel(pos||api.cursor());}
  function openCover(url,callback){panel({id:'__cover__'},url?{urls:[url]}:null,callback);}

  function selectedNode(){
    if(!selection)return;
    return [...$('spread').querySelectorAll('.gallery[data-uid]')].find(node=>
      node.dataset.section===selection.id&&node.dataset.uid===selection.uid);
  }
  function rectOf(node){
    const area=node.querySelector('.images'),rect=area.getBoundingClientRect();
    const img=area.querySelector('img');
    const r=img?.naturalWidth/img?.naturalHeight;
    // A portrait image may be height-limited by the paper. Fit the outline
    // to the actual drawing instead of the transparent, letterboxed area.
    if(!r||area.children.length!==1)return rect;
    const w=Math.min(rect.width,rect.height*r),h=w/r;
    return new DOMRect(rect.left+(rect.width-w)/2,rect.top+(rect.height-h)/2,w,h);
  }
  function box(el,rect){
    Object.assign(el.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'});
  }
  function controls(rect){
    const w=bar.offsetWidth,h=bar.offsetHeight;
    const x=clamp(rect.left+(rect.width-w)/2,6,window.innerWidth-w-6);
    const y=rect.top-h-12>3?rect.top-h-12:rect.bottom+12;
    bar.style.left=x+'px';
    bar.style.top=clamp(y,4,window.innerHeight-h-4)+'px';
  }
  function hide(){
    if(!frame)return;
    selectedNode()?.classList.remove('ba-selected');
    selection=null;
    frame.hidden=bar.hidden=true;
  }
  function refresh(){
    if(!frame||!selection||gesture)return;
    const node=selectedNode(),b=block();
    if(!api.active()||!node||!b)return hide();
    node.classList.add('ba-selected');
    const rect=rectOf(node);
    frame.hidden=bar.hidden=!rect.width||!rect.height||rect.bottom<0||rect.top>window.innerHeight;
    if(frame.hidden)return;
    layout.value=placement(b);
    size.textContent=width(b)+'%';
    box(frame,rect);
    controls(rect);
  }
  function select(node){
    hide();
    api.hideTools?.();
    selection={id:node.dataset.section,uid:node.dataset.uid};
    document.getSelection()?.removeAllRanges();
    refresh();
  }
  function remove(){
    if(!selection)return;
    const {id,uid}=selection;
    hide();api.update(id,uid,null);
  }
  function mount(){
    frame=document.createElement('div');frame.className='ba-frame';
    for(const corner of ['nw','ne','se','sw']){
      const grip=button('',null,'ba-grip ba-'+corner);
      grip.dataset.corner=corner;
      grip.setAttribute('aria-label','縮放插圖');
      grip.title='拖曳縮放，或按左右鍵微調';
      grip.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        const b=block();
        if(b)change({width:width(b)+(['ArrowRight','ArrowUp'].includes(e.key)?1:-1)});
      };
      frame.append(grip);
    }
    bar=document.createElement('div');
    bar.className='ba-toolbar';
    bar.setAttribute('role','group');bar.setAttribute('aria-label','插圖工具');
    layout=document.createElement('select');layout.setAttribute('aria-label','插圖版面');
    setOptions(layout,placements);
    layout.onchange=()=>change(arrange(block(),layout.value));
    size=document.createElement('output');
    size.setAttribute('aria-label','目前寬度');
    const drag=button('',null,'ba-drag');
    drag.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7"><path d="M2 12h20M12 2v20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/></svg>';
    drag.title='拖曳調整位置，靠近書頁邊緣可翻頁';
    drag.setAttribute('aria-label','拖曳移動插圖');
    const edit=button('圖片',()=>panel({...selection},block()));
    edit.title='更換或編輯圖片';edit.setAttribute('aria-label','編輯插圖');
    const caption=button('圖說',()=>{
      const {id,uid}=selection;hide();api.caption(id,uid);
    });
    const close=button('×',hide,'ba-close');close.setAttribute('aria-label','關閉插圖工具');
    bar.append(drag,layout,size,edit,caption,button('移除',remove,'ba-remove'),close);
    preview=document.createElement('div');preview.className='ba-preview';
    caret=document.createElement('div');caret.className='ba-caret';
    for(const node of [frame,bar,preview,caret]){
      node.hidden=true;
      document.body.append(node);
    }
  }
  function near(x,y){
    const page=document.elementFromPoint(x,y)?.closest('#spread .paper:not(.toc)');
    if(!page)return;
    const targets=[...page.querySelectorAll('.flow>[data-uid][data-section]')];
    let result;
    for(const el of targets){
      const rect=el.getBoundingClientRect();
      const mid=rect.top+rect.height/2,before=y<mid;
      const top=before?rect.top:rect.bottom;
      const dx=Math.max(rect.left-x,0,x-rect.right);
      const score=Math.abs(top-y)+dx;
      if(!result||result.score>score)result={rect,el,score,before,top};
    }
    return result;
  }
  function showCaret(point){
    caret.hidden=!point;
    if(point)box(caret,new DOMRect(point.rect.left,point.top-1,point.rect.width,2));
  }
  function pageTurn(x,y){
    const rect=$('spread').getBoundingClientRect();
    const delta=y<rect.top||y>rect.bottom?0:x>rect.right-24?1:x<rect.left+24?-1:0;
    if(delta===turnDirection)return;
    clearTimeout(turnTimer);turnDirection=delta;
    if(!delta)return;
    turnTimer=setTimeout(()=>{
      if(!gesture||!api.active())return;
      api.step(delta);
      turnDirection=0;
      showCaret(null);
    },750);
  }
  function start(e,node,corner){
    if(e.button!==0||e.isPrimary===false||gesture)return;
    if(!node)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(!corner)select(node);
    const b=block();
    if(!b)return;
    const rect=rectOf(node);
    const flow=node.closest('.flow');
    gesture={...selection,node,pointer:e.pointerId,x:e.clientX,y:e.clientY,corner,rect,
      pageWidth:flow.clientWidth,pageHeight:flow.clientHeight,width:width(b),maximum:limit(placement(b)),moving:false};
    document.documentElement.setPointerCapture?.(e.pointerId);
  }
  function resize(g,dx,dy){
    const {rect,corner,pageWidth,pageHeight}=g;
    const west=corner.endsWith('w'),north=corner.startsWith('n');
    const r=rect.width/rect.height;
    const changeX=dx*(west?-1:1),changeY=dy*(north?-1:1);
    const delta=Math.abs(changeX)>=Math.abs(changeY)?changeX:changeY*r;
    const target=clamp(Math.round(100*(rect.width+delta)/pageWidth),5,g.maximum);
    const w=Math.min(target*pageWidth/100,pageHeight*r),h=w/r;
    const draw=new DOMRect(west?rect.right-w:rect.left,north?rect.bottom-h:rect.top,w,h);
    box(frame,draw);box(preview,draw);controls(draw);
    g.width=target;
    size.textContent=target+'%';
  }
  function move(e){
    const g=gesture;
    if(!g||g.pointer!==e.pointerId)return;
    e.preventDefault();e.stopImmediatePropagation();
    const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.moving){
      if(Math.hypot(dx,dy)<5)return;
      g.moving=true;
      g.node.classList.add('ba-moving');
      const thumb=g.node.querySelector('.images').cloneNode(true);
      thumb.querySelectorAll('button').forEach(b=>b.tabIndex=-1);
      preview.replaceChildren(thumb);preview.hidden=false;
      if(!g.corner)frame.hidden=bar.hidden=true;
    }
    if(g.corner)return resize(g,dx,dy);
    const w=Math.min(g.rect.width,125);
    const h=Math.min(g.rect.height,100);
    box(preview,new DOMRect(e.clientX-w/2,e.clientY-h/2,w,h));
    showCaret(near(e.clientX,e.clientY));
    pageTurn(e.clientX,e.clientY);
  }
  function finish(e,cancel=false){
    const g=gesture;
    if(!g||(e&&g.pointer!==e.pointerId))return;
    if(e){e.preventDefault();e.stopImmediatePropagation();}
    clearTimeout(turnTimer);turnDirection=0;gesture=null;
    g.node.classList.remove('ba-moving');
    preview.replaceChildren();preview.hidden=caret.hidden=true;
    if(!cancel&&g.moving&&api.active()){
      if(g.corner)change({width:g.width});
      else{
        const target=near(e.clientX,e.clientY);
        if(target){
          const {section:id,uid}=target.el.dataset;
          if(id!==g.id||uid!==g.uid){
            hide();
            api.move(g.id,g.uid,{id,uid,offset:0,edge:target.before?'before':'after'});
          }
        }
      }
    }
    refresh();
  }
  function pointer(e){
    if(!active()||gesture)return;
    const t=e.target;
    if(t.closest('.ba-grip'))return start(e,selectedNode(),t.dataset.corner);
    if(t.closest('.ba-drag'))return start(e,selectedNode());
    if(t.closest('.ba-toolbar'))return;
    const art=imagesOf(t);
    if(art)return start(e,art);
    if(!t.closest('.gallery-controls'))hide();
  }
  function drag(e){
    if(!active()||!e.target.closest('#spread'))return;
    const dt=e.dataTransfer;
    if(!dt||(!dt.types.includes('Files')&&!dt.types.includes('text/uri-list')))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.type==='dragover'){
      dt.dropEffect='copy';
      showCaret(near(e.clientX,e.clientY));
      return;
    }
    showCaret(null);
    const pos=api.position(e.clientX,e.clientY);
    if(!pos)return;
    if(dt.files.length){files(dt.files,pos);return;}
    const urls=dt.getData('text/uri-list').split(/\r?\n/).filter(s=>/^https?:\/\//i.test(s)&&AdventureClues.safeUrl(s));
    if(urls.length)insert(urls,pos);
  }
  function init(options){
    api=options;
    if(frame)return;
    mount();
    document.addEventListener('load',e=>{
      if(e.target.matches?.('#spread .gallery img[data-url]'))remember(e.target);
    },true);
    document.addEventListener('pointerdown',pointer,true);
    document.addEventListener('pointermove',move,true);
    document.addEventListener('pointerup',e=>finish(e),true);
    document.addEventListener('pointercancel',e=>finish(e,true),true);
    document.addEventListener('click',e=>{
      if(!active())return;
      const art=imagesOf(e.target);
      if(!art)return;
      e.preventDefault();e.stopImmediatePropagation();
      if(selectedNode()!==art)select(art);
    },true);
    document.addEventListener('keydown',e=>{
      if(!selection||!active()||e.isComposing||e.target.closest('input,select,textarea'))return;
      if(e.key==='Escape'){e.stopImmediatePropagation();e.preventDefault();hide();}
      if(e.key==='Delete'||e.key==='Backspace'){e.stopImmediatePropagation();e.preventDefault();remove();}
    },true);
    document.addEventListener('dragover',drag,true);
    document.addEventListener('drop',drag,true);
    document.addEventListener('dragleave',e=>{
      if(!$('spread').contains(e.relatedTarget))showCaret(null);
    });
    window.addEventListener('blur',()=>finish(null,true));
    window.addEventListener('resize',refresh);
    window.addEventListener('scroll',refresh,true);
    $('spread').querySelectorAll('.gallery img[data-url]').forEach(remember);
  }
  return {init,ratio,open,openCover,files,hide,refresh};
})();
