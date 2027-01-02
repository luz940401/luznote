/* Keep the original note plain. Positions use the same offsets as textarea.selectionStart. */
window.AdventureLayout=(()=>{
  'use strict';
  // A single face for the entire book, including notes with older font overrides.
  const fonts={sans:'var(--adventure-font)'};
  const defaults={font:'sans',size:18,lineHeight:1.86,paragraphGap:.5,indent:0,align:'justify'};
  const limits={size:[14,28],lineHeight:[1.3,2.4],paragraphGap:[0,2],indent:[0,2]};
  const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  const list=value=>Array.isArray(value)?value:[];
  function valid(raw){
    const result={};
    if(!raw)return result;
    if(['justify','left','center','right'].includes(raw.align))result.align=raw.align;
    for(const [key,range] of Object.entries(limits)){
      if(raw[key]!==''&&raw[key]!=null&&Number.isFinite(+raw[key]))result[key]=clamp(+raw[key],...range);
    }
    return result;
  }
  function typography(raw){return {...defaults,...valid(raw)};}
  function setType(el,style,scale=1,continued=false){
    const s=typography(style);
    Object.assign(el.style,{fontFamily:fonts[s.font],fontSize:clamp(s.size*scale,12,40)+'px',textAlign:s.align,
      lineHeight:String(s.lineHeight),textIndent:(continued?0:s.indent)+'em'});
    el.style.setProperty('--paragraph-gap',s.paragraphGap+'em');
  }
  function lineStart(text,at){
    return at>0?text.lastIndexOf('\n',at-1)+1:0;
  }
  function normalize(layout,text){
    const pos=o=>clamp(Math.trunc(Number(o?.at)||0),0,text.length);
    const styles=new Map();
    for(const entry of list(layout?.styles)){
      const at=lineStart(text,pos(entry)),style=valid(entry);
      if(Object.keys(style).length)styles.set(at,{at,...style});
    }
    const inserts=[];
    for(const entry of list(layout?.inserts)){
      const at=pos(entry);
      if(entry?.kind==='break')inserts.push({at,kind:'break'});
      else if(entry?.kind==='art'){
        const urls=[...new Set(list(entry.urls).map(AdventureClues.safeUrl).filter(Boolean))];
        if(urls.length)inserts.push({at,kind:'art',urls,mode:entry.mode==='grid'?'grid':'pages',
          width:clamp(+entry.width||100,20,100),caption:String(entry.caption||'').slice(0,150)});
      }
    }
    return {styles:[...styles.values()],inserts:inserts.sort((a,b)=>a.at-b.at)};
  }
  function rebase(layout,before,after){
    if(!layout)return;
    if(before===after)return normalize(layout,after);
    let start=0,end=before.length,stop=after.length;
    while(start<end&&start<stop&&before[start]===after[start])start++;
    while(end>start&&stop>start&&before[end-1]===after[stop-1]){end--;stop--;}
    const relocate=o=>{
      const at=o.at;
      if(at<start || (at===start && start===end && !after.slice(start,stop).includes('\n')))return o;
      return {...o,at:at>=end?at+stop-end:start};
    };
    const old=normalize(layout,before);
    const deleted=s=>s.at>=start&&s.at<end&&stop===start&&before.slice(s.at,end).includes('\n');
    return normalize({styles:old.styles.filter(s=>!deleted(s)).map(relocate),
      inserts:old.inserts.map(relocate)},after);
  }
  function store(node,layout){
    if(layout?.styles.length||layout?.inserts.length)node.bookLayout=layout;
    else delete node.bookLayout;
  }
  function setNote(node,value){
    if(node.bookLayout)store(node,rebase(node.bookLayout,String(node.note||''),value));
    node.note=value;
  }
  function blocks(text,layout,hideDate=false){
    const {styles,inserts}=normalize(layout,text);
    const styleMap=new Map(styles.map(s=>[s.at,valid(s)]));
    const result=[];
    let offset=0,index=0;
    for(const line of text.split('\n')){
      const end=offset+line.length,style=styleMap.get(offset)||{};
      const date=hideDate&&/^格蘭[歷曆][：:]/.test(line);
      let cursor=offset;
      function add(until){
        const onLine=result.at(-1)?.at===offset;
        if(!date&&(until>cursor||(!line.length&&text.length&&!onLine))){
          result.push({kind:'text',raw:text.slice(cursor,until),at:cursor,style,continued:cursor!==offset});
        }
        cursor=until;
      }
      while(index<inserts.length && inserts[index].at<=end){
        const item=inserts[index++];
        if(item.at>cursor)add(item.at);
        result.push(item);
      }
      add(end);
      offset=end+1;
    }
    return result;
  }
  function remaining(urls,layout){
    const used=new Set(list(layout?.inserts).flatMap(i=>list(i?.urls)).map(AdventureClues.original));
    return urls.filter(url=>!used.has(AdventureClues.original(url)));
  }
  // Store visible text and UTF-16 intervals, never HTML from a browser or a
  // clipboard. Older [b] and [u] markup can span paragraphs and illustrations.
  function decode(raw,state={}) {
    let text='';
    const marks=[];
    for (const part of String(raw??'').split(/(\[\/?[bu]\])/gi)) {
      if (/^\[\/?b\]$/i.test(part)) state.bold=part[1]!=='/';
      else if (/^\[\/?u\]$/i.test(part)) state.underline=part[1]!=='/';
      else if(part){
        const start=text.length;
        text+=part;
        if(state.bold||state.underline)marks.push({start,end:text.length,bold:!!state.bold,underline:!!state.underline});
      }
    }
    return {raw:text,marks};
  }
  function runs(block,start=0,end=block.raw.length){
    const out=[];
    let pos=start;
    function add(a,b,style={}){
      if(b>a)out.push({raw:block.raw.slice(a,b),bold:!!style.bold,underline:!!style.underline});
    }
    for(const m of block.marks||[]){
      if(!m||!Number.isInteger(m.start)||!Number.isInteger(m.end)||m.end<=pos)continue;
      if(m.start>=end)break;
      add(pos,m.start);
      add(Math.max(pos,m.start),Math.min(m.end,end),m);
      pos=Math.max(pos,m.end);
    }
    add(pos,end);
    return out;
  }
  function join(parts){
    const clean={raw:'',marks:[]};
    for(const {raw,bold,underline} of parts){
      if(!raw)continue;
      const start=clean.raw.length;
      clean.raw+=raw;
      if(!bold&&!underline)continue;
      const prev=clean.marks.at(-1);
      if(prev && prev.end===start && prev.bold===!!bold && prev.underline===!!underline)prev.end=clean.raw.length;
      else clean.marks.push({start,end:clean.raw.length,bold:!!bold,underline:!!underline});
    }
    return clean;
  }
  return {valid,decode,runs,join,fonts,typography,setType,lineStart,normalize,rebase,store,setNote,blocks,remaining};
})();
