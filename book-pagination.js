/* Layout is a series of offsets into the manuscript, not a second copy of the
   text. Cache geometry per chapter. Never cache mutable contenteditable DOM. */
window.BookPagination=(()=>{
  'use strict';
  let cache=new Map();
  let fontEpoch=0;
  document.fonts?.addEventListener('loadingdone',()=>fontEpoch++);
  const segmenter=window.Intl?.Segmenter && new Intl.Segmenter('zh-Hant');
  function offsets(s){
    const result=[];
    if(segmenter){
      for(const part of segmenter.segment(s))result.push(part.index);
    }else{
      let offset=0;
      for(const ch of s){result.push(offset);offset+=ch.length;}
    }
    result.push(s.length);
    return result;
  }
  const noStart=/[，。、；：！？）》」』】〉〕］〗…％,.!?;:%\])}’”]/u;
  const noEnd=/[（《「『【〈〔［〖[({‘“]/u;
  function allowed(text,at){
    return at===text.length||text[at-1]==='\n'||(!noEnd.test(text[at-1])&&!noStart.test(text[at]));
  }
  const isHeading=b=>b.kind==='heading'||b.kind==='subheading'||b.kind==='title';
  function paginate(api){
    const {sections,book,fontSize,type,zoom,single,paper,heading,paint,tableOfContents,
      el,gallery,pageFor,pages,editing,linesFor,artIndex}=api;
    const spread=document.getElementById('spread');
    const probe=paper(book.title,'1');
    probe.setAttribute('aria-hidden','true');
    probe.contentEditable='false';
    Object.assign(probe.style,{position:'absolute',inset:'0 auto auto 0',width:single?'100%':'50%',visibility:'hidden',pointerEvents:'none'});
    spread.append(probe);
    const flow=probe.querySelector('.flow');
    flow.style.overflow='hidden';
    const {width,height}=flow.getBoundingClientRect();
    const config=JSON.stringify([single,editing,width,height,innerWidth,innerHeight,fontSize,type,zoom,fontEpoch]);
    const textLimit=Math.max(640,Math.ceil(width*height/(fontSize*fontSize)*4));
    const fits=()=>flow.scrollHeight<=flow.clientHeight;
    const fresh=new Map();

    // The descriptor is serialisable. Its source unit is resolved against the
    // current manuscript, so reverting a change never reuses a stale text node.
    function build(unit,d){
      const {item,line,index}=unit;
      const {start=0,end=line.text?.length}=d;
      if(index<0){
        const h=heading(item),name=h.querySelector('h2,h3');
        name.textContent=line.text.slice(start,end);
        if(!name.hasChildNodes())name.append(el('br'));
        Object.assign(name.dataset,{start,end});
        if(start){h.querySelector('.chapter')?.remove();h.dataset.carry='';}
        if(end<line.text.length)h.querySelector('.meta')?.remove();
        return h;
      }
      let node;
      if(line.kind==='art'){
        node=gallery({imageUrls:line.urls,imageMode:line.mode},line.caption||item.title,line.placement||'center');
        node.append(el('div','caption',line.caption||''));
        node.style.setProperty('--art-width',d.width+'%');
        node.style.setProperty('--art-height',d.height+'px');
        if(d.capSize)node.style.setProperty('--cap-size',d.capSize+'px');
      }else if(line.kind==='break'||line.kind==='divider'){
        node=el(line.kind==='break'?'span':'div','book-'+line.kind);
        if(line.kind==='break')node.dataset.spread=!!line.spread;
      }else{
        node=el(line.kind==='heading'?'h2':line.kind==='subheading'?'h3':'p','prose');
        BookWriter.format(node,line,type,zoom,start>0);
        Object.assign(node.dataset,{start,end});
        paint(node,line,start,end);
        if(start)node.dataset.carry='';
        if(end===line.text.length&&line.text.endsWith('\n'))node.append(el('br'));
      }
      Object.assign(node.dataset,{section:item.id,block:index,uid:line.uid});
      return node;
    }
    function compose(units,first){
      const plans=[];
      let parts=[];
      function add(d){parts.push(d);}
      function finish(){
        if(!parts.length)return;
        plans.push({parts});
        parts=[];
        flow.replaceChildren();
      }
      function nextSpread(){
        if(!single&&(first+plans.length)%2)plans.push(null);
      }
      function show(i,d){
        const node=build(units[i],d);
        flow.append(node);
        return node;
      }
      // A caption or pager is measured with the exact final text width, not
      // subtracted as a fixed rectangle. Portrait art shrinks to fit its page.
      function figure(i){
        const {line,ratio}=units[i];
        const plate=line.placement==='page'||line.placement==='spread';
        const wide=line.placement==='spread'&&!single;
        const wrap=line.placement==='wrap';
        const d={i,width:Math.max(5,Math.min(wrap?65:100,+line.width||100)),height:1};
        if(plate){
          finish();
          if(wide){
            nextSpread();
            probe.style.width='100%';
          }
          probe.classList.add('plate');
        }
        const node=show(i,d);
        function scale(){
          const box=node.getBoundingClientRect();
          const natural=Math.min(box.width/ratio,height);
          const limit=height-(box.height-d.height)-2;
          d.height=Math.max(1,Math.floor(Math.min(natural,limit)));
          node.style.setProperty('--art-height',d.height+'px');
          return limit;
        }
        const controls=node.querySelector('.gallery-controls');
        if(controls || line.caption){
          const minWidth=Math.min(flow.clientWidth,Math.max(controls?.scrollWidth||0,line.caption?Math.min(260,Math.sqrt(line.caption.length)*22):0));
          if(node.getBoundingClientRect().width<minWidth){
            d.width=Math.min(wrap?65:100,Math.max(d.width,Math.ceil(100*minWidth/flow.clientWidth)));
            node.style.setProperty('--art-width',d.width+'%');
          }
        }
        if(scale()<64){
          d.width=wrap?65:100;
          node.style.setProperty('--art-width',d.width+'%');
          for(let s=14;scale()<64&&s>9;){
            d.capSize=--s;
            node.style.setProperty('--cap-size',s+'px');
          }
        }
        if(plate){
          plans.push({parts:[d],wide,plate:true});
          if(wide)plans.push(null);
          flow.replaceChildren();
          probe.classList.remove('plate');
          probe.style.width=single?'100%':'50%';
          return;
        }
        if(!fits()&&parts.length){
          // Keep the first picture under its title if the remaining height
          // accommodates it without reducing its scale dramatically.
          const room=flow.getBoundingClientRect().bottom-node.getBoundingClientRect().bottom+d.height-2;
          const last=units[parts.at(-1).i];
          if(!wrap&&isHeading(last.line)&&room>=Math.min(d.height*.65,130)){
            d.height=Math.floor(room);
            node.style.setProperty('--art-height',d.height+'px');
          }
          if(!fits()){
            node.remove();
            finish();
            flow.append(node);
          }
        }
        add(d);
      }
      function paragraph(i){
        const {line,index}=units[i],text=line.text;
        let start=0,from=0,bounds;
        do{
          const d={i,start,end:Math.min(start+textLimit,text.length)};
          let node=show(i,d);
          if(d.end===text.length&&fits()){
            if(isHeading(line)&&parts.length&&needsCompany(i)){
              node.remove();
              finish();
              continue;
            }
            add(d);
            return;
          }
          // Prefer moving a whole heading over splitting it between leaves.
          if(parts.length&&isHeading(line)){
            node.remove();finish();continue;
          }
          bounds??=offsets(text);
          const last=bounds.length-1;
          const leading=parseFloat(getComputedStyle(node.querySelector('.book-title')||node).lineHeight);
          function trial(k){
            d.end=bounds[k];
            if(index<0){
              const next=build(units[i],d);node.replaceWith(next);node=next;
            }else paint(node,line,start,d.end);
          }
          function search(hi,maxHeight=Infinity){
            let lo=from;
            while(lo<hi){
              const mid=Math.ceil((lo+hi)/2);
              trial(mid);
              if(fits()&&node.getBoundingClientRect().height<=maxHeight)lo=mid;
              else hi=mid-1;
            }
            return lo;
          }
          let end=search(Math.min(last,from+textLimit));
          while(end>from&&!allowed(text,bounds[end]))end--;
          if(end===from&&parts.length){
            node.remove();finish();continue;
          }
          end=Math.min(last,Math.max(end,from+1));
          trial(end);
          if(index>=0&&end<last){
            const ownHeight=node.getBoundingClientRect().height;
            const tail=show(i,{i,start:bounds[end],end:bounds[Math.min(last,end+textLimit)]});
            const tailHeight=tail.getBoundingClientRect().height;
            tail.remove();
            const widow=tailHeight<leading*1.5;
            if(parts.length && ownHeight<leading*(widow?2.5:1.5)){
              node.remove();finish();continue;
            }
            if(widow&&ownHeight>2.5*leading){
              let earlier=search(end-1,ownHeight-leading*.5);
              while(earlier>from&&!allowed(text,bounds[earlier]))earlier--;
              if(earlier>from)end=earlier;
              trial(end);
            }
          }
          add(d);finish();
          start=bounds[end];from=end;
        }while(start<text.length);
      }
      // Look through consecutive headings and the first two lines of the
      // following prose, using the actual font metrics and paragraph margins.
      function needsCompany(i){
        const temp=[];
        let linesLeft=2;
        try{
          for(let n=i+1;n<units.length&&linesLeft>0;n++){
            const {line}=units[n];
            if(line.kind==='break')break;
            if(line.kind==='art'||line.kind==='divider'){
              if(linesLeft<2)break;
              if(['page','spread'].includes(line.placement))break;
              const room=flow.getBoundingClientRect().bottom-flow.lastChild.getBoundingClientRect().bottom;
              return room<(line.kind==='divider'?48:Math.min(height*.46,150));
            }
            const node=show(n,{end:Math.min(256,line.text.length)});
            temp.push(node);
            const box=node.getBoundingClientRect();
            if(isHeading(line)){
              if(!fits())return true;
            }else{
              const leading=parseFloat(getComputedStyle(node).lineHeight);
              const lineCount=Math.max(1,Math.round(box.height/leading));
              // A three-line paragraph cannot be divided 2+1. Reserve all
              // three lines here so the widow rule won't orphan this heading.
              const used=lineCount===3?3:Math.min(linesLeft,lineCount);
              if(box.top+used*leading>flow.getBoundingClientRect().bottom+.3)return true;
              linesLeft-=used;
            }
          }
          return false;
        }finally{temp.forEach(node=>node.remove());}
      }

      for(let i=0;i<units.length;i++){
        const {line}=units[i];
        if(line.kind==='art'){figure(i);continue;}
        if(line.kind==='break'){
          if(parts.length){add({i});finish();}
          else plans.slice().reverse().find(Boolean)?.parts.push({i});
          if(line.spread)nextSpread();
          continue;
        }
        if(line.kind==='divider'){
          const node=show(i,{});
          if(parts.length&&!fits()){node.remove();finish();flow.append(node);}
          add({i});continue;
        }
        paragraph(i);
      }
      finish();
      return plans;
    }

    function chapter(items){
      const units=[];
      for(const item of items){
        const lines=linesFor(item);
        pageFor.set(item.id,[]);
        item.headings=[];
        units.push({item,index:-1,line:{kind:'title',uid:'title',text:item.title}});
        lines.forEach((line,index)=>{
          const u={item,index,line};
          units.push(u);
          if(isHeading(line)&&line.text.trim()){
            item.headings.push({kind:line.kind,label:line.text.trim(),
              mark:{id:item.id,uid:line.uid,paragraph:index,offset:0}});
          }
          if(line.kind==='art'){
            const ratio=BookArt.ratio(line,artIndex(item.id,line.uid));
            u.ratio=ratio>0&&Number.isFinite(ratio)?ratio:1.5;
          }
        });
      }
      const id=items[0].id;
      const key=JSON.stringify([config,pages.length%2,items.map(t=>[t.id,t.depth,t.chapter,t.node.tag,t.node.granDate]),
        units.map(u=>[u.line,u.ratio])]);
      const saved=cache.get(id);
      const plans=saved?.key===key?saved.plans:compose(units,pages.length);
      fresh.set(id,{key,plans});
      for(const plan of plans){
        if(!plan){pages.push(null);continue;}
        const {parts,plate,wide}=plan;
        const {item,index,line}=units[parts[0].i];
        const mark={id:item.id,paragraph:index,uid:line.uid,offset:parts[0].start||0};
        const number=pages.length;
        // Materialise the visible leaves only. Editing one word should not
        // instantiate a whole book's worth of DOM, captions and controls.
        const leaf={mark,number,wide:!!wide};
        pages.push(leaf);pageFor.get(item.id).push(leaf);
        for(const part of parts){
          const u=units[part.i];
          if(u.index===-1&&!part.start)u.item.start=number;
        }
        leaf.render=()=>{
          const node=paper(plate?item.title:items[0].title,wide?(number-1)+' – '+number:number-1);
          if(plate)node.classList.add('plate');
          if(wide)node.classList.add('wide');
          const area=node.querySelector('.flow');
          for(const part of parts)area.append(build(units[part.i],part));
          return node;
        };
      }
    }
    try{
      let group=[];
      for(const item of sections){
        if(!item.depth&&group.length){chapter(group);group=[];}
        group.push(item);
      }
      if(group.length)chapter(group);
      cache=fresh;
    }finally{probe.remove();}
    const toc=paper(book.title,'i');
    toc.classList.add('toc');
    const list=toc.querySelector('.flow');
    list.append(el('h2','','目錄'),tableOfContents(false));
    if(!sections.length)list.append(el('p','prose','在冒險筆記建立主線後，章節與小節就會出現在這裡。'));
    pages[1]={node:toc};
  }
  return {paginate};
})();
