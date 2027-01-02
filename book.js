(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const template = id => $(id).content.firstElementChild.cloneNode(true);
  const list = value => Array.isArray(value) ? value : [];
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(label, action) {
    const node = el('button', '', label);
    node.addEventListener('click', action);
    return node;
  }
  function read(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  const L=AdventureLayout;
  const draft=new URLSearchParams(location.search).has('draft') && window.frameElement?.adventureDraft;
  const pref = 'adventure-book-';
  function save(key, value) {
    if(draft)return;
    try { localStorage.setItem(pref + key, value); } catch { /* Private storage may be disabled. */ }
  }

  // A standalone preview never reads or writes the player's campaign or bookmark.
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  function sample() {
    $('source').textContent = '範例試讀';
    const rows = [
      ['a','命運之夜','天黑以前，冒險者們抵達邊境小鎮。最後一輛馬車剛駛過石橋，酒館「醉龍」門口的風燈就亮了。',['b','c']],
      ['b','不速之客','窗邊坐著一位戴兜帽的老人。他推開桌上的空酒杯，露出底下一封用黑蠟封好的信。\n「帶著這封[b]黑暗密函[/b]去北方廢墟。路上，千萬別把信交給穿紅衣的人。」'],
      ['c','酒館「醉龍」','老闆把銅鑰匙遞給我們。鑰匙上綁著褪色的紅絲線，和老人袖口露出的那一截一模一樣。'],
      ['d','北方的路標','清晨，我們離開小鎮。走到第一個岔路時，Talia 發現路標上的刻痕和黑暗密函的封蠟十分相似。',['e']],
      ['e','石橋下的約定','橋下的河水已乾，露出一排刻在石壁上的文字。Talia 依次念出聲，對岸的霧裡便傳來三下回應。\n[u]下一次冒險，從這座橋開始。[/u]']
    ];
    return {
      book:{title:'冒險筆記',subtitle:'邊境小鎮的來信',players:'醉龍酒館冒險團'},rootIds:['a','d'],
      nodes:Object.fromEntries(rows.map(([id,title,note,children])=>[id,{id,title,note,children,
        imageUrls:id==='b'?['letter']:id==='d'?['bridge']:[],imagePlacement:id==='b'?'wrap':'before'}])),
      entities:[{name:'黑暗密函',type:'物品',note:'一封用黑蠟封住的信，背面留有指印。',clueIds:['seal']}],
      clues:[{id:'seal',kind:'信件',title:'封蠟上的字',location:'醉龍酒館',images:['letter','bridge'],note:'水聲消失時，橋下的誓言才會被聽見。'}]
    };
  }
  // Loading and reading pages never publish changes.
  let cloudSource=false;
  async function load() {
    if(draft){
      $('source').textContent='未儲存試讀';
      document.querySelector('.toolbar a').hidden=true;
      return draft;
    }
    if (demo) return sample();
    const local = AdventureClues.read() || {};
    const url = read('adventure-notes-gs-url') || read('dnd-gs-url');
    let status = '本機預覽';
    if (url && new URLSearchParams(location.search).get('local') !== '1') {
      if (read('adventure-notes-dirty') === '1') status = '本機未同步';
      else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          $('source').textContent = '讀取雲端…';
          const response = await fetch(url, {cache:'no-store', signal:controller.signal});
          const result = await response.json();
          if (!response.ok || !result.ok) throw Error();
          const cloud = result.data ? JSON.parse(result.data) : {rootIds:[], nodes:{}};
          if (!Array.isArray(cloud.rootIds) || !cloud.nodes) throw Error();
          $('source').textContent = '雲端閱讀';
          cloudSource=true;
          return cloud;
        } catch {
          status = '雲端連線失敗，顯示本機資料';
        } finally { clearTimeout(timer); }
      }
    }
    $('source').textContent = status;
    if (!list(local.entities).length) {
      try { local.entities = JSON.parse(read('adventure-notes-entities-v1') || read('dnd-entities') || '[]'); } catch {}
    }
    return local;
  }

  const sections = [], byId = new Map(), terms = new Map(), clues = new Map();
  const writing=()=>BookWriter.active();
  const artPages=new Map();
  const artIndex=(id,uid)=>artPages.get(id+'|'+uid)||0;
  let book, wordPattern, bookmark, currentMark, campaign;
  let editions = Object.create(null);
  const coverId = '__cover__';
  function editFor(id) {
    const entry = Object.hasOwn(editions,id) && editions[id];
    if (!entry || entry.deleted || !Array.isArray(entry.blocks)) return null;
    if (id === coverId && String(entry.updatedAt||'') <= String(campaign.book?.updatedAt||'')) return null;
    return entry;
  }
  function indexData(data) {
    campaign=data;
    sections.length=0;
    byId.clear(); terms.clear(); clues.clear();
    wordPattern=null;
    if (!demo && !draft) editions=BookSync.load(data,cloudSource);
    const front=editFor(coverId);
    book = {...data.book};
    if (front) for (const key of ['title','subtitle','players','coverUrl']) book[key]=String(front[key]||'');
    if(front?.typography)book.typography=front.typography;
    type=L.typography(book.typography);
    const saved=read(pref+'zoom');
    zoom=draft||!saved?1:Math.min(3,Math.max(.4,Number(saved)||1));
    fontSize=Math.min(36,Math.max(12,Math.round(type.size*zoom)));
    zoom=fontSize/type.size;
    book.title = String(book.title || '').trim() || '冒險筆記';
    document.title = book.title + '・冒險書';
    let chapter = 0;
    function add(id, depth) {
      id = String(id);
      const node = data.nodes?.[id];
      if (!node || typeof node !== 'object' || byId.has(id)) return;
      if (!depth) chapter++;
      const edit=editFor(id);
      const item = {id, depth, chapter, node, edit, title:String(edit?.title || node.title || '未命名筆記')};
      byId.set(id, item);
      sections.push(item);
      for (const child of list(node.children)) add(child, depth + 1);
    }
    for (const id of list(data.rootIds)) add(id, 0);
    for (const item of list(data.clues)) if (item?.id && !item.deletedAt) clues.set(String(item.id), item);
    for (const item of list(data.entities)) {
      if (!item) continue;
      const aliases = item.labels || item.tags || [];
      const names = [item.name || item.title, ...(Array.isArray(aliases) ? aliases : String(aliases).split(/[,，、]/))];
      for (const label of names) {
        const name = String(label || '').trim();
        if (name && !terms.has(name)) terms.set(name, item);
      }
    }
    for (const {title, node} of sections) if (title.length > 1 && !terms.has(title)) terms.set(title, node);
    const escaped = [...terms.keys()].sort((a,b) => b.length-a.length)
      .map(s => s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'));
    if (escaped.length) wordPattern = new RegExp(escaped.join('|'), 'g');
    try { bookmark = JSON.parse(read(pref + (demo?'demo-bookmark':'bookmark'))); } catch {}
    if (draft||!byId.has(bookmark?.id)) bookmark = null;
  }

  // Preserve formatting across paragraphs and page breaks without injecting note HTML.
  function paragraphs(note, owner, blocks=null) {
    const result = [];
    let bold = false, underline = false;
    for (const block of blocks||String(note||'').replace(/\r\n?/g,'\n').split('\n').map(raw=>({raw,kind:'text'}))) {
      if(block.kind==='art'||block.kind==='break'||block.kind==='divider'){result.push(block);continue;}
      const line=block.raw;
      let text = '';
      const spans = [];
      function append(part, term) {
        if (!part) return;
        const start = text.length;
        text += part;
        spans.push({start, end:text.length, bold, underline, term});
      }
      if(Array.isArray(block.marks)){
        const fragments=[];
        let last=0;
        if(wordPattern)for(const match of line.matchAll(wordPattern)){
          if(terms.get(match[0])===owner)continue;
          fragments.push({start:last,end:match.index},{start:match.index,end:match.index+match[0].length,term:match[0]});
          last=match.index+match[0].length;
        }
        fragments.push({start:last,end:line.length});
        let i=0;
        for(const part of L.runs(block)){
          const end=text.length+part.raw.length;
          bold=part.bold;underline=part.underline;
          while(text.length<end){
            const segment=fragments[i];
            if(segment.end<=text.length){i++;continue;}
            append(line.slice(text.length,Math.min(end,segment.end)),segment.term);
          }
        }
        result.push({...block,text,spans});
        continue;
      }
      for (const part of line.split(/(\[\/?[bu]\])/gi)) {
        if (/^\[\/?b\]$/i.test(part)) bold = part[1] !== '/';
        else if (/^\[\/?u\]$/i.test(part)) underline = part[1] !== '/';
        else {
          let last = 0;
          if (wordPattern) for (const match of part.matchAll(wordPattern)) {
            if (terms.get(match[0]) === owner) continue;
            append(part.slice(last, match.index));
            append(match[0], match[0]);
            last = match.index + match[0].length;
          }
          append(part.slice(last));
        }
      }
      result.push({...block,text,spans});
    }
    return result;
  }
  function paint(p, line, start, end) {
    const content = document.createDocumentFragment();
    for (const span of line.spans) {
      if (span.start >= end) break;
      if (span.end <= start) continue;
      let part = document.createTextNode(line.text.slice(Math.max(span.start,start),Math.min(end,span.end)));
      for (const tag of [span.bold && 'strong', span.underline && 'u', span.term && 'a']) {
        if (!tag) continue;
        const mark = el(tag);
        if (tag === 'a') {
          mark.className = 'mention';
          if(!writing())mark.href = '#details';
          mark.dataset.term = span.term;
        }
        mark.append(part);
        part = mark;
      }
      content.append(part);
    }
    if(!content.hasChildNodes())content.append(el('br'));
    p.replaceChildren(content);
  }

  // No image is requested until its page becomes visible. Each gallery reserves
  // its final rectangle so a slow photo cannot move a chapter or its bookmark.
  function imagesOf(item) {
    const all = [...list(item.imageUrls), ...list(item.images)].filter(s => typeof s === 'string' && s.trim());
    return all.length ? all : item.imageUrl ? [item.imageUrl] : [];
  }
  const galleries = new WeakMap(),galleryData=new WeakMap();
  function sampleArt(container, name) {
    if(!demo || !['letter','bridge'].includes(name))return false;
    const space='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(space,'svg'),use=document.createElementNS(space,'use');
    svg.setAttribute('viewBox','0 0 480 270');
    svg.setAttribute('role','img');
    svg.setAttribute('aria-label',name==='letter'?'封蠟密函':'山谷中的石橋');
    use.setAttribute('href','#'+name);
    svg.append(use);container.replaceChildren(svg);
    return true;
  }
  function illustration(urls, title, i) {
    const node = button('', () => {
      if(!writing()||!$('spread').contains(node))showViewer(urls, title, i);
    });
    node.className = 'illustration';
    node.setAttribute('aria-label', '放大「' + title + '」第 ' + (i+1) + ' 張');
    if(sampleArt(node,urls[i]))return node;
    const img = el('img');
    img.alt = title;
    img.dataset.url=urls[i];
    node.append(img);
    AdventureClues.showImage(img, urls[i], () => node.replaceChildren('點此重試原圖'));
    return node;
  }
  function gallery(item, name, placement = '') {
    const box = el('div', 'gallery ' + placement);
    const urls = imagesOf(item);
    const step = item.imageMode === 'grid' ? 4 : 1;
    const tiles = el('div', 'images');
    const controls = el('div', 'gallery-controls');
    let index;
    function render() {
      if(index==null){
        const previous=artIndex(box.dataset.section,box.dataset.uid);
        index=previous<urls.length?Math.floor(previous/step)*step:0;
      }
      const last = Math.min(index + step, urls.length);
      tiles.classList.toggle('grid', last-index > 1);
      tiles.classList.toggle('rows', last-index > 2);
      tiles.replaceChildren();
      for (let i = index; i < last; i++) tiles.append(illustration(urls, name, i));
      if (urls.length > step) {
        controls.firstChild.disabled = index === 0;
        controls.lastChild.disabled = last === urls.length;
        controls.querySelector('output').textContent = (index+1) + (step > 1 ? '–'+last : '') + ' / ' + urls.length;
      }
    }
    box.append(tiles);
    if (urls.length > step) {
      const back = $('prev-art').cloneNode(true), next = $('next-art').cloneNode(true);
      for (const control of [back, next]) {
        control.removeAttribute('id');
        control.removeAttribute('class');
        control.onclick = () => { index += control === back ? -step : step; render();
          if(box.dataset.uid){
            artPages.set(box.dataset.section+'|'+box.dataset.uid,index);
            reflowSoon();
          } };
      }
      controls.append(back, el('output'), next);
      box.append(controls);
    }
    galleryData.set(box,{urls,mode:step,name});
    galleries.set(box, render);
    return box;
  }
  function reveal(container) {
    for (const box of container.querySelectorAll('.gallery')) {
      const render = galleries.get(box);
      if (render) { render(); galleries.delete(box); }
    }
  }

  let viewer;
  function showViewer(urls, title, index) {
    if (index < 0 || index >= urls.length) return;
    viewer = {urls, title, index};
    const stage = $('viewer').querySelector('.enlarged');
    const img = el('img');
    img.alt = title;
    stage.replaceChildren(img);
    $('image-title').textContent = title;
    $('image-ref').textContent = (index+1) + ' / ' + urls.length;
    $('prev-art').disabled = index === 0;
    $('next-art').disabled = index === urls.length-1;
    if(!sampleArt(stage,urls[index])) AdventureClues.showImage(img, urls[index], () => {
      if (!stage.contains(img)) return;
      const notice = el('div', '', '圖片暫時無法載入');
      const href = AdventureClues.original(urls[index]);
      if (href) {
        const link = el('a', '', '開啟原始連結');
        Object.assign(link, {href, target:'_blank', rel:'noopener noreferrer'});
        notice.append(link);
      }
      stage.replaceChildren(notice);
    }, {large:true});
    if (!$('viewer').open) $('viewer').showModal();
  }
  function changeImage(delta) { showViewer(viewer.urls, viewer.title, viewer.index + delta); }
  $('prev-art').onclick = () => changeImage(-1);
  $('next-art').onclick = () => changeImage(1);

  function showDetails(item) {
    const panel = $('details').querySelector('.scroll');
    const section = sections.find(entry=>entry.node===item && entry.edit);
    const name = section?.title || item.name || item.title;
    $('detail-title').textContent = name;
    panel.replaceChildren(el('div', 'meta', item.type || item.tag || '詞條'));
    if (!section && imagesOf(item).length) panel.append(gallery(item, name));
    const blocks=section?BookWriter.clean(section.edit.blocks):null;
    for (const line of paragraphs(item.note, item, blocks)) {
      if(line.kind==='break'||line.kind==='divider')continue;
      if(line.kind==='art'){
        panel.append(gallery({imageUrls:line.urls,imageMode:line.mode},line.caption||name));
        if(line.caption)panel.append(el('p','meta',line.caption));
        continue;
      }
      const p = el('p', 'note');
      if(section)BookWriter.format(p,line,type,zoom);
      paint(p, line, 0, line.text.length);
      panel.append(p);
    }
    for (const id of list(item.clueIds)) {
      const clue = clues.get(String(id));
      if (!clue) continue;
      const title = clue.title || '未命名線索';
      panel.append(el('h3', '', title),el('div', 'meta', [clue.kind || '線索', clue.location].filter(Boolean).join('・')));
      if (imagesOf(clue).length) panel.append(gallery(clue, title));
      panel.append(el('p', 'note', clue.note));
    }
    reveal(panel);
    panel.scrollTop = 0;
    if (!$('details').open) $('details').showModal();
  }
  document.addEventListener('click', e => {
    const link = e.target.closest('.mention');
    if (link) {
      e.preventDefault();
      if(!writing()||!$('spread').contains(link))showDetails(terms.get(link.dataset.term));
    }
  });
  for (const dialog of document.querySelectorAll('dialog')) {
    if(dialog.querySelector('.close'))dialog.querySelector('.close').onclick = () => dialog.close();
    dialog.addEventListener('click', event => {
      if (event.target === dialog) {
        const box = dialog.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
      }
    });
  }

  const narrow = matchMedia('(max-width:780px)');
  let single, fontSize, type, zoom;
  let layout = read(pref+'layout'), pages, current = 0;
  const pageFor = new Map();
  function paper(title, number) {
    const node = template('paper');
    node.querySelector('.running span').textContent = title;
    node.querySelector('footer').textContent = number;
    return node;
  }
  function cover() {
    const node = template('cover');
    node.querySelector('h1').textContent = book.title;
    if(writing())for(const [key,sel] of [['title','h1'],['subtitle','.subtitle'],['players','.players']]){
      const element=node.querySelector(sel);
      Object.assign(element.dataset,{section:coverId,uid:key,start:0});
      element.classList.add('w-cover-field');
    }
    for (const key of ['subtitle','players']) {
      const text = node.querySelector('.'+key);
      if (book[key]) text.textContent = book[key];
      else if(!writing())text.remove();
    }
    if (book.coverUrl) node.querySelector('.cover-art').replaceChildren(illustration([book.coverUrl], book.title, 0));
    const actions = node.querySelector('.actions');
    if (sections.length) {
      actions.append(button('翻開本書', () => turn(2)));
      if (bookmark) actions.append(button('接續閱讀', () => jump(bookmark)));
    } else {
      const link = el('a', '', '返回筆記');
      const example = el('a', '', '試讀範例');
      example.href = './book.html?v=folio2&demo=1';
      link.href = './index.html';
      actions.append(link,example);
      node.querySelector('.filigree').after(el('p', '', '尚無章節，請先新增或同步冒險筆記。'));
    }
    return node;
  }
  function tableOfContents(full) {
    const fragment = document.createDocumentFragment();
    if (full) {
      const home = button('返回封面', () => { $('directory').close(); turn(0); });
      home.className = 'entry';
      fragment.append(home);
      if (bookmark) {
        const resume = button('接續閱讀　' + byId.get(bookmark.id).title, () => { $('directory').close(); jump(bookmark); });
        resume.className = 'entry';
        fragment.append(resume);
      }
    }
    for (const item of sections) {
      const row = button('', () => {
        if (full) $('directory').close();
        const mark={id:item.id,uid:'title',paragraph:-1,offset:0};
        jump(mark);locate(mark);
      });
      row.className = 'entry ' + (item.depth ? 'child' : 'root');
      if (!item.depth) row.append(el('i', '', String(item.chapter).padStart(2,'0')), el('b', '', item.title));
      else {
        row.style.setProperty('--indent', Math.min(5, item.depth + 1) + 'em');
        row.append(document.createTextNode(item.title));
      }
      row.append(el('span'), el('em', '', item.start - 1));
      const active=full && currentMark?.id===item.id;
      const sub=active && item.headings.filter(h=>h.mark.paragraph<=currentMark.paragraph).at(-1);
      if (active&&!sub) row.setAttribute('aria-current', 'true');
      fragment.append(row);
      for(const entry of item.headings){
        const line=button('',()=>{
          if(full)$('directory').close();
          jump(entry.mark);locate(entry.mark);
        });
        line.className='entry child chapter-link '+entry.kind;
        line.style.setProperty('--indent',Math.min(5,item.depth+(entry.kind==='heading'?2:3))+'em');
        line.append(document.createTextNode(entry.label),el('span'),el('em','',pageAt(entry.mark)-1));
        if(entry===sub)line.setAttribute('aria-current','true');
        fragment.append(line);
      }
    }
    return fragment;
  }
  function updateDirectory() {
    const panel = $('directory').querySelector('.scroll');
    const query=$('toc-search').value.trim().toLocaleLowerCase();
    if(!query){
      panel.replaceChildren(tableOfContents(true));
      panel.querySelector('[aria-current]')?.scrollIntoView({block:'center'});
      return;
    }
    const matches=document.createDocumentFragment();
    for(const item of sections){
      const lines=[{uid:'title',raw:item.title},...(writing()?BookWriter.record(item.id):manuscript(item.id)).blocks];
      lines.forEach((line,i)=>{
        const text=line.raw||line.caption||'';
        const offset=text.toLocaleLowerCase().indexOf(query);
        if(offset<0)return;
        const mark={id:item.id,uid:line.uid,paragraph:i-1,offset};
        const row=button('',()=>{
          $('directory').close();
          jump(mark);
          locate(mark);
        });
        row.className='entry toc-result';
        const cut=Math.max(0,offset-8);
        const label=el('div');
        label.append(el('small','',item.title),(cut?'…':'')+text.slice(cut,offset),el('mark','',text.slice(offset,offset+query.length)),text.slice(offset+query.length,offset+query.length+22));
        row.append(label,el('span'),el('em','',pageAt(mark)-1));
        matches.append(row);
      });
    }
    if(!matches.childNodes.length)matches.append(el('p','','沒有找到符合的章節或段落。'));
    panel.replaceChildren(matches);panel.scrollTop=0;
  }
  function locate(mark){
    const line=[...$('spread').querySelectorAll('[data-uid]')].reverse().find(n=>
      n.dataset.section===mark.id && n.dataset.uid===mark.uid && (+n.dataset.start||0)<=mark.offset);
    if(!line)return;
    if(writing())BookWriter.locate(mark);
    else if(!matchMedia('(prefers-reduced-motion:reduce)').matches){
      line.animate?.([{backgroundColor:'#f1ce8273'},{backgroundColor:'transparent'}],{duration:1900,delay:320});
    }
  }
  $('toc-search').oninput=updateDirectory;

  function heading(item) {
    const node = el('header');
    node.dataset.section=item.id;
    if (!item.depth) node.append(el('div', 'chapter', '第 ' + item.chapter + ' 章'));
    const name=el(item.depth?'h3':'h2','book-title',item.title);
    Object.assign(name.dataset,{section:item.id,uid:'title',block:-1,start:0,end:item.title.length});
    if(!item.title)name.append(el('br'));
    node.append(name);
    const meta = [item.node.tag, item.node.granDate && '格蘭歷 ' + item.node.granDate].filter(Boolean);
    if (meta.length) node.append(el('div', 'meta', meta.join('・')));
    return node;
  }

  function linesFor(item) {
    const doc=writing()?BookWriter.record(item.id):manuscript(item.id);
    item.blockIndex=new Map(doc.blocks.map((b,i)=>[b.uid,i]));
    return paragraphs('',item.node,doc.blocks);
  }
  function paginate() {
    pages=[null,null];
    pageFor.clear();
    BookPagination.paginate({sections,book,fontSize,type,zoom,single,paper,heading,paint,tableOfContents,el,gallery,
      pageFor,pages,editing:writing(),linesFor,artIndex});
  }

  function pageAt(mark) {
    const item = byId.get(mark?.id);
    if (!item) return 0;
    if(mark.uid&&mark.uid!=='title'){
      const i=item.blockIndex?.get(mark.uid);
      if(i>=0)mark={...mark,paragraph:i};
    }
    let target = item.start;
    for (const leaf of pageFor.get(item.id)) {
      const {paragraph, offset} = leaf.mark;
      if (paragraph > mark.paragraph || (paragraph === mark.paragraph && offset > mark.offset)) break;
      target = leaf.number;
    }
    return target;
  }
  function jump(mark, animate = true) { turn(pageAt(mark), animate, mark); }

  function page(index) {
    const node = pages[index]?.node || pages[index]?.render?.() || paper(book.title, '');
    if (!pages[index]) {
      node.classList.add('end');
      if (index >= pages.length) node.querySelector('.flow').append(el('div','filigree','✦'), el('div','','完'));
      else node.querySelector('.flow').append(el('div','filigree','✦'));
    }
    node.classList.toggle('right', index%2 === 1);
    return node;
  }
  function animateTurn(old, forward) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !Element.prototype.animate) return;
    const fold = $('fold');
    const sheet = el('div','sheet');
    const face = forward ? old.at(-1) : old[0];
    const double = !single && old.length === 2 && $('spread').children.length === 2;
    if (double) {
      const still = forward ? old[0] : old[1];
      still.classList.add('still');
      still.style[forward ? 'left' : 'right'] = '0';
      const back = (forward ? $('spread').firstChild : $('spread').lastChild).cloneNode(true);
      fold.append(still);
      sheet.append(face, back);
    } else {
      sheet.style.width = '100%';
      if (forward) sheet.append(face);
      else sheet.append($('spread').firstChild.cloneNode(true));
      if (!forward) {
        face.style.position = 'absolute';
        face.style.inset = '0';
        fold.append(face);
      }
    }
    sheet.style[forward || !double ? 'right' : 'left'] = '0';
    sheet.style.transformOrigin = forward || !double ? 'left' : 'right';
    fold.append(sheet);
    const start = double || forward ? 0 : -92;
    const end = double ? (forward ? -180 : 180) : forward ? -92 : 0;
    const motion = sheet.animate([
      {transform:'rotateY('+start+'deg)', filter:'brightness(1)'},
      {transform:'rotateY('+((start+end)/2)+'deg)', filter:'brightness(.78)'},
      {transform:'rotateY('+end+'deg)',filter:'brightness(1)'}
    ], {duration:double?530:370, easing:'cubic-bezier(.4,0,.24,1)'});
    motion.onfinish = () => { if (sheet.parentNode) fold.replaceChildren(); };
  }
  function turn(number, animate=true, mark=null) {
    if(BookWriter.composing())return;
    const step = single ? 1 : 2;
    const index = Math.floor(Math.max(0,Math.min(pages.length-1,number))/step)*step;
    const previous = current;
    const old = [...$('spread').children];
    // Keep live pages in the page model. Only the temporary animation layer
    // receives copies, so interrupted turns can't strand a page in the fold.
    $('fold').replaceChildren();
    current = index;
    if (!index) pages[0] = {node:cover()};
    const visible = [page(index)];
    if (!single && !pages[index]?.wide) visible.push(page(index+1));
    if(writing()&&previous===current){
      // Keep the bound pages and already loaded pictures mounted when typing.
      // Only replace the affected lines. No detached image reload or flash.
      visible.forEach((leaf,i)=>{
        const live=old[i];
        if(!live||!live.matches('.paper:not(.toc,.end)')||leaf.className!==live.className)return;
        const flow=live.querySelector('.flow');
        const next=[...leaf.querySelector('.flow').children];
        const pool=new Map([...flow.querySelectorAll(':scope > .gallery')].map(n=>[n.dataset.section+'|'+n.dataset.uid,n]));
        for(let k=0;k<next.length;k++){
          const node=next[k],before=flow.children[k];
          if(node.matches('.gallery')){
            const prev=pool.get(node.dataset.section+'|'+node.dataset.uid);
            const source=prev&&galleryData.get(prev),target=galleryData.get(node);
            if(source&&target&&source.mode===target.mode&&source.name===target.name&&
                source.urls.length===target.urls.length&&source.urls.every((url,j)=>url===target.urls[j])){
              prev.className=node.className;
              prev.style.cssText=node.style.cssText;
              prev.dataset.block=node.dataset.block;
              const caption=prev.querySelector('.caption');
              if(caption.textContent!==node.querySelector('.caption').textContent)caption.textContent=node.querySelector('.caption').textContent;
              if(prev!==before)flow.insertBefore(prev,before||null);
              continue;
            }
          }
          if(!before)flow.append(node);
          else if(!before.isEqualNode(node))flow.replaceChild(node,before);
        }
        while(flow.children.length>next.length)flow.lastElementChild.remove();
        for(const name of ['.running span','footer']){
          const value=leaf.querySelector(name).textContent,field=live.querySelector(name);
          if(field.textContent!==value)field.textContent=value;
        }
        visible[i]=live;
      });
    }
    if(old.length!==visible.length||visible.some((node,i)=>node!==old[i]))$('spread').replaceChildren(...visible);
    reveal($('spread'));
    if (animate && !writing() && previous !== current) animateTurn(old.map(node => node.cloneNode(true)), current > previous);
    currentMark = mark || pages[index]?.mark || null;
    if (currentMark&&!writing()) {
      bookmark = currentMark;
      save(demo?'demo-bookmark':'bookmark', JSON.stringify(bookmark));
    }
    $('previous').disabled = current === 0;
    $('next').disabled = current+step >= pages.length;
    const count = pages.length - 2;
    const first = current-1, last = Math.min(count, current+step-2);
    $('position').textContent = current < 2 ? (current ? '目錄' : single ? '封面' : '封面・目錄') :
      (first === last ? first : first + '–' + last) + ' / ' + count + ' 頁';
    const progress = $('progress');
    progress.disabled = !count;
    progress.max = Math.floor((pages.length-1)/step);
    progress.value = current/step;
    progress.setAttribute('aria-valuetext', $('position').textContent);
    if(writing())BookWriter.mount(currentMark);
    BookArt.refresh();
  }
  function stepBy(delta) { turn(current + delta*(single?1:2)); }
  $('next').onclick = () => stepBy(1);
  $('previous').onclick = () => stepBy(-1);
  $('progress').oninput = event => turn(+event.target.value*(single?1:2),false);
  $('contents').onclick = () => {
    $('toc-search').value='';
    $('directory').showModal();
    updateDirectory();
  };
  function refresh(mark = currentMark) {
    if(BookWriter.composing())return;
    if(writing()){
      const front=BookWriter.record(coverId);
      Object.assign(book,front);
      type=L.typography(front.typography);
      fontSize=Math.min(36,Math.max(12,Math.round(type.size*zoom)));
      for(const item of sections)item.title=BookWriter.record(item.id).title;
    }
    single = narrow.matches || layout === 'single' || (writing() && matchMedia('(pointer:coarse) and (max-width:1100px)').matches);
    document.body.classList.toggle('single',single);
    document.documentElement.style.setProperty('--body-size',fontSize+'px');
    document.documentElement.style.setProperty('--reading-font',L.fonts[type.font]);
    document.documentElement.style.setProperty('--reading-line',type.lineHeight);
    $('smaller').disabled = fontSize <= 12 || !sections.length;
    $('larger').disabled = fontSize >= 36 || !sections.length;
    $('layout').disabled = !sections.length;
    $('layout').hidden=writing()&&matchMedia('(pointer:coarse) and (max-width:1100px)').matches;
    $('layout').querySelector('span').textContent = single?'雙頁':'單頁';
    $('contents').disabled = !sections.length;
    if (narrow.matches && !sections.length) single = true;
    paginate();
    if (mark && byId.has(mark.id)) jump(mark,false);
    else turn(current === 1 && single ? 1 : 0,false);
    if ($('directory').open) updateDirectory();
  }
  $('layout').onclick = () => {
    layout = single ? 'double' : 'single';
    save('layout',layout);
    reflowNow();
  };
  function setFont(delta) {
    fontSize = Math.min(36,Math.max(12,fontSize+delta));
    zoom=fontSize/type.size;
    save('zoom',zoom);
    reflowNow();
  }
  $('smaller').onclick = () => setFont(-1);
  $('larger').onclick = () => setFont(1);
  document.addEventListener('keydown', event => {
    if (!pages || event.altKey || event.ctrlKey || event.metaKey || event.target.matches('input,textarea,select') ||
        (!$('writer').hidden && !$('viewer').open)) return;
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!direction) return;
    if ($('viewer').open) changeImage(direction);
    else if (!document.querySelector('dialog[open]')) stepBy(direction);
    else return;
    event.preventDefault();
  });
  function swipe(target, action) {
    let start;
    target.addEventListener('touchstart', e => {
      if(writing()&&target===$('binding')){start=null;return;}
      start = e.touches.length === 1 && !e.target.closest('.gallery-controls') ? e.touches[0] : null;
    }, {passive:true});
    target.addEventListener('touchend', e => {
      if (!start || e.touches.length || !pages || window.visualViewport?.scale > 1.05) return;
      const dx = e.changedTouches[0].clientX - start.clientX;
      const dy = e.changedTouches[0].clientY - start.clientY;
      if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy)*1.5) action(dx < 0 ? 1 : -1);
      start = null;
    }, {passive:true});
  }
  swipe($('binding'),stepBy);
  swipe($('viewer').querySelector('.enlarged'),changeImage);

  function linkedMark() {
    const id = new URLSearchParams(location.hash.slice(1)).get('node');
    return byId.has(id) ? {id, paragraph:-1,offset:0} : null;
  }
  // The editor receives a copy of a single section, including its original
  // gallery. An edition never holds references to the note's layout or arrays.
  function manuscript(id,original=false) {
    if(id===coverId){
      const source=original?campaign.book||{}:book;
      return {title:source.title||'冒險筆記',subtitle:source.subtitle||'',players:source.players||'',
        coverUrl:source.coverUrl||'',typography:L.typography(source.typography),blocks:[]};
    }
    const {node:n,edit,title}=byId.get(id);
    if(edit&&!original) return {title,blocks:BookWriter.clean(edit.blocks)};
    const raw=String(n.note||'').replace(/\r\n?/g,'\n');
    const blocks=L.blocks(raw,n.bookLayout,!!n.granDate);
    const urls=L.remaining(imagesOf(n),n.bookLayout);
    if(urls.length){
      const placement=n.imagePlacement||'before';
      const art={kind:'art',urls,mode:n.imageMode,width:placement==='wrap'?44:n.imageWidth||100,placement};
      if(['page','spread','after'].includes(placement)) blocks.push(art);
      else blocks.unshift(art);
    }
    return {title:original?String(n.title||'未命名筆記'):title,blocks:BookWriter.clean(blocks)};
  }
  function initWriter() {
    const localPreview=new URLSearchParams(location.search).get('local')==='1';
    const pending=()=>!demo && BookSync.pending();
    let locked=!demo && !!(read('adventure-notes-gs-url')||read('dnd-gs-url')) &&
      matchMedia('(pointer:coarse) and (max-width:900px)').matches;
    const authorize=run=>{
      if(!locked) return run();
      AdventureUpload.authorize(()=>{locked=false;run();});
    };
    let timer;
    function notify(message,conflict=false) {
      clearTimeout(timer);
      $('writer-notice').hidden=false;
      $('writer-notice').querySelector('span').textContent=message;
      $('writer-retry').hidden=!pending()||localPreview||writing();
      $('writer-export').hidden=!conflict;
      $('writer-cloud').hidden=!conflict||writing();
      if(!pending()&&!conflict)timer=setTimeout(()=>$('writer-notice').hidden=true,4800);
    }
    $('writer-dismiss').onclick=()=>$('writer-notice').hidden=true;
    $('writer-export').onclick=()=>BookWriter.download(writing()?null:BookSync.pendingRecords());
    function sync(action){
      if(writing())return;
      authorize(async()=>{
        $('writer-retry').disabled=$('writer-cloud').disabled=true;
        try{
          const result=await action();
          if(result.book){campaign={...campaign,book:result.book};cloudSource=true;}
          if(!writing()){indexData(campaign);refresh();}
          notify(result.message,result.conflict);
        }catch(error){notify(error.message,true);}
        finally{$('writer-retry').disabled=$('writer-cloud').disabled=false;}
      });
    }
    $('writer-retry').onclick=()=>sync(BookSync.retry);
    $('writer-cloud').onclick=()=>{
      if(confirm('將以雲端版本取代這台裝置所有待同步的書稿。請先下載備份。確定要繼續嗎？'))sync(BookSync.acceptCloud);
    };
    if(pending())notify(localPreview?'有書稿尚未同步，請在一般閱讀模式重試。':'此裝置有書稿尚未同步。');
    BookWriter.init({
      demo,coverId,sections,manuscript,editFor,notify,step:stepBy,
      refresh, mark:()=>currentMark, reflow:reflowSoon,
      async persist(records){
        if(!demo){
          const result=await BookSync.saveAll(records);
          if(result.book){campaign={...campaign,book:result.book};cloudSource=true;}
          return result;
        }
        for(const [id,record] of Object.entries(records))editions[id]={...record,updatedAt:new Date().toISOString()};
        return {message:'試讀書稿已套用，重新整理即可還原範例。'};
      },
      close(mark,message,conflict){
        indexData(campaign);
        refresh(mark);
        if(message)notify(message,conflict);
        else if(pending())notify('此裝置有書稿尚未同步。');
      }
    });
    function open(pos){
      authorize(()=>{
        $('writer-notice').hidden=true;
        BookWriter.open(pos);
      });
    }
    $('write').hidden=false;
    $('write').onclick=()=>open();
    $('spread').addEventListener('dblclick',e=>{
      if(writing()||e.target.closest('a,button'))return;
      if(e.target.closest('[data-section],.cover'))open(BookWriter.position(e.clientX,e.clientY));
    });
  }
  let timer;
  function reflowNow(){
    if(!pages||BookWriter.composing())return;
    if(writing())BookWriter.reflow();
    else refresh();
  }
  function reflowSoon(){
    clearTimeout(timer);
    timer=setTimeout(reflowNow,135);
  }
  async function start() {
    const data = await load();
    indexData(data);
    await document.fonts?.ready;
    if(!draft)initWriter();
    else BookArt.init({active:()=>false,reflow:reflowSoon});
    refresh(linkedMark());
    window.addEventListener('resize',reflowSoon);
    document.fonts?.addEventListener('loadingdone',reflowSoon);
    window.addEventListener('hashchange', () => {
      if(writing())return;
      const mark = linkedMark();
      if (mark) jump(mark);
    });
  }
  start().catch(error => {
    console.error(error);
    $('source').textContent = '無法載入';
    const link = el('a','','返回冒險筆記');
    link.href = './index.html';
    const notice = el('div','loading','無法開啟冒險書，請確認筆記資料或重新整理。');
    notice.append(link);
    $('spread').replaceChildren(notice);
  });
})();
