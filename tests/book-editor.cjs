// Run with Node and Playwright. A private loopback server, temporary browser
// contexts and intercepted test URLs keep this suite off the real campaign.
const {chromium}=require('playwright');
const http=require('node:http');
const fs=require('node:fs');
const paths=require('node:path');
const root=paths.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
  const file=new URL(req.url,'http://localhost').pathname.slice(1);
  const ext=paths.extname(file);
  const type={'.js':'text/javascript','.css':'text/css','.html':'text/html','.woff2':'font/woff2'}[ext];
  if(!type||!/^([\w-]+|fonts\/[\w-]+)\.[\w]+$/.test(file)||!fs.existsSync(paths.join(root,file))){
    res.statusCode=404;res.end();return;
  }
  res.setHeader('content-type',type);
  fs.createReadStream(paths.join(root,file)).pipe(res);
});
const assert=require('node:assert/strict');
const fixture={book:{title:'暮色下的冒險',players:'冒險團',subtitle:'邊境小鎮的來信',updatedAt:'2024-01-02'},rootIds:['a','d'],nodes:{a:{id:'a',title:'命運之夜',note:"天黑以前，冒險者們抵達邊境小鎮。最後一輛馬車剛駛過石橋，酒館「醉龍」門口的風燈就亮了。\n「你們走錯路了。」老人輕聲說。",children:['b','c']},b:{id:'b',title:'不速之客',note:'路上，千萬別把信交給穿紅衣的人。',imageUrls:['https://example.org/image.png']},c:{id:'c',title:'酒館「醉龍」',note:'老闆把銅鑰匙遞給我們。'},d:{id:'d',title:'北方的路標',note:'清晨，我們離開小鎮。'}},clues:[],entities:[]};
const key='adventure-notes-v1';
const errors=[];
const url='https://example.org/image.png';
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const site='http://127.0.0.1:'+server.address().port+'/';
  const browser=await chromium.launch({executablePath:process.env.BOOK_BROWSER||undefined,headless:true});
  let data;
try {
async function create(width=1280,height=900,seed=true,mobile=width<600){
 const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile});
 page.on('pageerror',e=>{errors.push(e.message);console.log('error:',e.stack?.slice(0,500))});
 await page.route('**/*',route=>route.request().url().startsWith(site)?route.continue():route.abort());
 page.setDefaultTimeout(4400);
 await page.route('https://example.org/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="280" height="150" viewBox="0 0 280 150"><path fill="#405d53" d="M0 0h280v150H0z"/><circle fill="gold" cx="150" cy="70" r="48"/></svg>'}));
 if(seed)await page.addInitScript(({data,key})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(data))},{data,key});
 return page;
}
const stored=async page=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
const wait=(n=120)=>new Promise(res=>setTimeout(res,n));
const go=async(p,s='book.html#node=a')=>{await p.goto(site+s,{timeout:15500});await p.waitForSelector('#write');await p.evaluate(()=>document.fonts.ready);await wait(420)};
const get=async p=>p.evaluate(()=>{const s=getSelection();return [s?.focusNode?.textContent.slice(0,38),s?.focusOffset,document.activeElement?.className,document.querySelector('#w-status')?.innerText,document.querySelector('#position')?.textContent]});
const choose=async(p,i,a,j=i,z=a)=>{await p.evaluate(([i,a,j,z])=>{
const paras=document.querySelectorAll('#spread .prose');function address(n,k){const t=document.createTreeWalker(n,4);let l;while(l=t.nextNode()){if(k<=l.length)return [l,k];k-=l.length;}return[n,0];}
document.querySelector('#spread').focus();getSelection().setBaseAndExtent(...address(paras[i],a),...address(paras[j],z));},[i,a,j,z]);await wait(45);};
const paste=async(p,txt)=>{await p.evaluate(txt=>{const dt=new DataTransfer();dt.setData('text/plain',txt);document.querySelector('#spread').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));},txt);await wait(100)};

const cases={
  testing:async()=>{
    const p=await create();await go(p);await p.click('#write');await choose(p,0,5);
    await p.keyboard.type('ABC');await wait();await p.keyboard.press('Backspace');await wait();
    assert.equal((await p.locator('#spread .prose').first().textContent()).slice(0,7),'天黑以前，AB');
    await p.keyboard.press('Enter');await wait();assert.equal((await get(p))[1],0);
    await p.keyboard.press('Backspace');await wait();
    assert.equal(await p.locator('#spread .prose').first().textContent(),data.nodes.a.note.split('\n')[0].replace('，','，AB'));
    await p.keyboard.press('Control+z');await wait();assert.equal((await get(p))[1],7);
    await p.keyboard.press('Control+y');await wait();
    await choose(p,0,3,1,4);await paste(p,'長文\n測試');await p.click('#w-save');await p.waitForSelector('#write');
    const result=await stored(p);assert.deepEqual(result.nodes,data.nodes);
    assert.deepEqual(result.book.edits.a.blocks.map(b=>b.raw),['天黑以長文','測試錯路了。」老人輕聲說。']);
  },
  ime:async()=>{
    const p=await create(1280,830);await go(p);await p.click('#write');await choose(p,0,5);const c=await p.context().newCDPSession(p);
    await p.evaluate(()=>{window.log=[];window.oldLine=document.querySelector('#spread .prose');for(const name of ['compositionstart','compositionupdate','beforeinput','input','compositionend'])document.addEventListener(name,e=>window.log.push([name,e.data,e.inputType,e.isComposing]));});
    for(const text of ['ㄓ','ㄓㄨ','ㄓㄨˋ','注音']){
    await c.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
    await p.evaluate(()=>dispatchEvent(new Event('resize')));await wait(230);
    assert(await p.evaluate(()=>oldLine.isConnected));}
    await c.send('Input.insertText',{text:'注音'});await wait(150);
    console.log(await get(p));assert.equal(await p.locator('#spread .prose').first().textContent(),data.nodes.a.note.split('\n')[0].replace('，','，注音'));
    await p.keyboard.press('Control+z');await wait();assert.equal(await p.locator('#spread .prose').first().textContent(),data.nodes.a.note.split('\n')[0]);await p.keyboard.press('Control+y');await wait();
    await p.selectOption('#w-kind','heading');await wait();assert.equal(await p.locator('#spread .book-heading').first().textContent(),data.nodes.a.note.split('\n')[0].replace('，','，注音'));
    await choose(p,1,2,1,5);await p.click('#w-bold');await wait();console.log('bold',await p.locator('#spread strong').allTextContents());
    await p.keyboard.press('Control+u');await wait(550);
    console.log('underline',await p.locator('#spread u').allTextContents());
    assert.deepEqual(await stored(p),data);await p.reload();await p.waitForSelector('#write');await p.click('#write');await p.waitForSelector('.book-heading');assert.equal(await p.locator('#spread strong').first().innerText(),'們走錯');console.log('IME + draft OK');
  },
  break:async()=>{
    for(const width of [1260,375]){
    const p=await create(width,860,false);await go(p,'book.html?demo=1#node=a');await p.click('#write');await choose(p,0,5);await p.keyboard.press('/');await p.locator('#w-commands button',{hasText:'換至下一個跨頁'}).click();await wait(240);
    console.log('reveal',await get(p));
    assert.equal(await p.locator('#spread .prose').first().textContent().then(t=>t.startsWith('冒險者')),true);
    await p.click('#previous');await wait(160);let first=await p.locator('#spread').innerText();assert(!first.includes('冒險者'));assert(first.includes('天黑以前，'));
    await p.click('#next');await wait(190);await choose(p,0,4);await p.keyboard.press('Control+Enter');await wait(200);
    await p.keyboard.insertText('夜幕降臨');await wait();await p.selectOption('#w-kind','heading');await wait();
    await p.keyboard.press('End');await p.keyboard.press('/');await p.locator('#w-commands button',{hasText:'分隔線'}).click();await wait();await p.click('#w-save');await p.waitForSelector('#write');
    await p.click('#contents');const link=p.locator('#directory .chapter-link',{hasText:'夜幕降臨'});console.log('toc',await link.innerText());await link.click();await wait(300);assert.equal(await p.locator('#spread .book-heading',{hasText:'夜幕降臨'}).count(),1);
    assert.equal(await stored(p),null);}
  },
  long:async()=>{

    for(const width of [1240,390]){
     const p=await create(width,820);await go(p);await p.click('#write');await choose(p,0,5);
     const long=Array.from({length:90},(_,i)=>'第'+i+'行「老樹下的火光閃了一下。」隨後眼前出現巨大的黑龍，這場戰役才剛開始。').join('');
     await paste(p,long);await wait(650);
     const check=async()=>{const [uid,offset,total]=await p.evaluate(()=>{
     const s=getSelection(),n=s.focusNode?.parentElement.closest('.prose');if(!n)return [null,null,null];const r=document.createRange();r.selectNodeContents(n);r.setEnd(s.focusNode,s.focusOffset);return [n.dataset.uid,Number(n.dataset.start)+r.toString().length,document.querySelector('#position').innerText]});
     console.log(width,uid,offset,total);
     assert.equal(uid,'b0');assert.equal(offset,5+long.length);
     };
     await check();
     if(width>800){await p.click('#layout');await wait(180);await check();}
     await p.setViewportSize({width:width-20,height:770});await wait(500);await check();
     await p.keyboard.insertText('終');await wait();await p.click('#w-save');await p.waitForSelector('#write');
     const expected=data.nodes.a.note.slice(0,5)+long+'終'+data.nodes.a.note.slice(5).split('\n')[0];
     const doc=await stored(p);assert.equal(doc.book.edits.a.blocks[0].raw,expected);assert.deepEqual(doc.nodes,data.nodes);
     for(const action of width>800?['#layout','#larger']:['#larger']){
     await p.click(action);await wait(270);await p.click('#contents');await p.locator('#directory .root').first().click();await wait(450);
     const result=await p.evaluate(()=>{const issues=[];let actual='',prev='';
     for(let i=0;i<160;i++){
     for(const n of document.querySelectorAll('#spread .prose[data-section="a"][data-uid="b0"]')){
     if(+n.dataset.start!==actual.length)issues.push('gap '+actual.length+':'+n.dataset.start);
     if(/^[，。！」]/.test(n.textContent)||/「$/.test(n.textContent))issues.push('punctuation');
     actual+=n.textContent;}
     for(const f of document.querySelectorAll('#spread .flow'))if(f.scrollHeight>f.clientHeight+1||f.scrollWidth>f.clientWidth+1)issues.push([i,f.clientHeight,f.scrollHeight]);
     const next=document.querySelector('#next');if(next.disabled)break;next.click();
     }return {actual,issues}});
     console.log('pages reconstruction',width,action,result.actual.length,expected.length,result.issues.slice(0,4));assert(result.actual===expected);assert.deepEqual(result.issues,[]);
     }
    }

  },
  checks:async()=>{
    const p=await create(1240,880,false);
    await go(p,'book.html?demo=1#node=a');await p.click('#write');await choose(p,0,6);
    await p.keyboard.press('Shift+Enter');await p.keyboard.insertText('這是新行');await wait(180);
    assert((await p.locator('#spread .prose').first().textContent()).includes('\n這是新行'));
    await p.keyboard.press('Enter');await p.keyboard.insertText('分段');await wait();await p.selectOption('#w-kind','dialogue');await wait();
    await p.click('#w-style');await p.locator('.w-dialog select').first().selectOption('19');await p.click('.w-dialog .w-primary');await wait(280);
    assert.equal(await p.locator('.book-dialogue').first().evaluate(n=>getComputedStyle(n).fontSize),'19px');
    assert.equal(await stored(p),null);
  },
  dragpara:async()=>{
    const p=await create(1200,905);await go(p);await p.click('#write');await choose(p,0,3);
    const r=await p.locator('#w-grip').boundingBox(),end=await p.locator('#spread .prose').nth(1).boundingBox();
    await p.mouse.move(r.x+15,r.y+12);await p.mouse.down();await p.mouse.move(end.x+50,end.y+end.height-6,{steps:15});await p.mouse.up();await wait(200);
    console.log('reordered',await p.evaluate(()=>BookWriter.record('a').blocks.map(b=>b.raw?.slice(0,10))));
    assert.equal(await p.locator('#spread .prose').first().textContent(),data.nodes.a.note.split('\n')[1]);
    await p.keyboard.press('Control+z');await wait(140);assert.equal(await p.locator('#spread .prose').first().textContent(),data.nodes.a.note.split('\n')[0]);
    await p.locator('#spread .mention').first().click();await wait(100);assert.equal(await p.locator('#details[open]').count(),0);
    await p.click('#w-cancel');await p.waitForSelector('#write');
    const ref=await p.locator('#position').innerText();await p.locator('#spread .mention').first().click();await p.waitForSelector('#details[open]');await p.keyboard.press('Escape');assert.equal(await p.locator('#position').innerText(),ref);
    console.log('drag undo, mention & modal ok');
  },
  art:async()=>{

    const p=await create(1240,900,false);await go(p,'book.html?demo=1#node=a');await p.click('#write');await choose(p,0,5);
    const draw=async(kind,width,height)=>{
      await p.evaluate(async({kind,width,height})=>{
        const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d');ctx.fillStyle='#66452a';ctx.fillRect(0,0,width,height);
        const dt=new DataTransfer();dt.items.add(new File([await new Promise(res=>c.toBlob(res))],'image.png',{type:'image/png'}));
        const node=document.querySelector('#spread .prose'),r=node.getBoundingClientRect();
        const event=kind==='paste'? new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}): new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+14});
        node.dispatchEvent(event);
      },{kind,width,height});
      await wait(450);
    };
    await draw('paste',480,228);
    const art=p.locator('#spread .gallery[data-section=a]').first();await art.locator('img').click();await p.waitForSelector('.ba-toolbar');
    const top=await p.locator('.ba-se').boundingBox();
    const start=await art.evaluate(n=>n.style.getPropertyValue('--art-width'));
    await p.mouse.move(top.x+5,top.y+5);await p.mouse.down();await p.mouse.move(top.x-48,top.y-15,{steps:8});await p.mouse.up();await wait(280);
    assert.notEqual(start,await art.evaluate(n=>n.style.getPropertyValue('--art-width')));
    for(const value of ['right','left','wrap','page','spread','center']){
     await p.locator('.ba-toolbar select').selectOption(value);await wait(195);
     console.log('placement',value,await art.getAttribute('class'));assert((await art.getAttribute('class')).includes(value));
    }
    await p.getByText('圖說',{exact:true}).first().click();await p.keyboard.insertText('整隊出發');await wait(230);assert.equal(await art.locator('.caption').textContent(),'整隊出發');
    await p.locator('#spread .prose').first().click();await draw('drop',160,480);
    assert(await p.locator('#spread .gallery img').evaluateAll(els=>els.some(n=>n.naturalWidth/n.naturalHeight<.5)));
    await p.click('#w-save');await p.waitForSelector('#write');await art.locator('img').click();await p.waitForSelector('#viewer[open]');await p.click('#viewer .close');assert.equal(await stored(p),null);
  },
  dragpic:async()=>{
    const p=await create(1240,840,false);await go(p,'book.html?demo=1#node=a');await p.click('#write');
    const art=p.locator('#spread .gallery').first();const pos=await art.locator('.images').boundingBox();const dest=await p.locator('#spread .prose').first().boundingBox();
    await p.mouse.move(pos.x+15,pos.y+15);await p.mouse.down();await p.mouse.move(dest.x+10,dest.y+2,{steps:17});await p.mouse.up();await wait(240);
    const block=await p.evaluate(()=>BookWriter.record('a').blocks[0]);assert.equal(block.kind,'art');assert.equal(block.urls[0],'letter');await p.keyboard.press('Control+z');await wait(200);
    assert.equal(await p.evaluate(()=>BookWriter.record('b').blocks[0].kind),'art');await p.click('#w-cancel');
    await p.locator('#spread .mention',{hasText:'黑暗密函'}).first().click();await p.waitForSelector('#details[open]');
    const caption=await p.locator('#details').innerText();assert(caption.includes('水聲消失'));await p.click('#details .illustration');await p.waitForSelector('#viewer[open]');await p.click('#viewer .close');await p.click('#details .close');console.log('art reorder, linked clues + viewer OK');
  },
  legacy:async()=>{

    const a={title:'舊書稿',blocks:[
    {kind:'text',raw:'在這段[b]舊有'},
    {kind:'text',raw:'粗體[/b] [u]與底線[/u]。',style:{size:20,font:'kai'}},
    {kind:'break'},{kind:'art',urls:[url,url+'?next'],caption:'多圖',placement:'before',width:45,mode:'pages'},
    {kind:'subheading',raw:'保留我的插圖'},{kind:'text',raw:'古老的地圖。'}],updatedAt:'2025-02-01'};
    data.book.edits={a};const p=await create(1280,910);await go(p);
    assert.deepEqual((await stored(p)).book.edits.a,a);
    assert.equal(await p.locator('#spread .prose strong').allTextContents().then(x=>x.join('')),'舊有粗體');
    await p.click('#spread .gallery-controls button:last-child');await wait(450);assert.equal(await p.locator('#spread .gallery-controls output').innerText(),'2 / 2');
    await p.click('#write');await choose(p,0,1);await p.keyboard.insertText('再');await wait(240);await p.click('#w-save');await p.waitForSelector('#write');
    let saved=(await stored(p));assert.deepEqual(saved.nodes,data.nodes);assert.equal(saved.book.edits.a.blocks[2].kind,'break');assert.equal(saved.book.edits.a.blocks[3].caption,'多圖');
    assert.equal(saved.book.edits.a.blocks[1].style.size,20);assert.equal(saved.book.edits.a.blocks[1].marks.length,2);
    await p.reload();await p.waitForSelector('#write');assert.equal(await p.locator('#spread .prose strong').allTextContents().then(x=>x.join('')),'舊有粗體');
    await p.click('#write');await choose(p,0,1,1,4);
    const copied=await p.evaluate(()=>{const dt=new DataTransfer();document.querySelector('#spread').dispatchEvent(new ClipboardEvent('copy',{clipboardData:dt,cancelable:true,bubbles:true}));return dt.getData('text/plain');});
    console.log('legacy and copied',copied);assert.equal(copied,'再這段舊有\n粗體 與');
    await p.click('#w-options');p.on('dialog',d=>d.accept());await p.click('#w-reset');await p.click('#w-save');await p.waitForSelector('#write');
    const restored=await stored(p);assert.deepEqual(restored.nodes,data.nodes);assert.equal(restored.book.edits.a.deleted,true);

  },
  cloud:async()=>{

    const cloudUrl='https://script.google.com/macros/s/TEST_BACKEND/exec';
    let cloud=JSON.parse(JSON.stringify(data)),posts=0,offline=false;
    async function hook(page){
     await page.addInitScript(url=>localStorage.setItem('adventure-notes-gs-url',url),cloudUrl);
     await page.route(cloudUrl,async r=>{
        if(offline)return r.abort();
        if(r.request().method()==='POST'){
          const params=new URLSearchParams(r.request().postData());
          cloud=JSON.parse(params.get('value'));posts++;
          return r.fulfill({json:{ok:true}});
        }else return r.fulfill({json:{ok:true,data:JSON.stringify(cloud)}});
     });
    }
    const p=await create(1200,840,false);await hook(p);await go(p);
    await p.click('#write');await choose(p,0,3);await p.keyboard.insertText('在地版');await wait(520);
    assert.equal(posts,0);assert(!cloud.book.edits);await p.reload();await p.waitForSelector('#write');await wait(400);
    assert(!(await p.innerText('#spread')).includes('在地版'));await p.click('#write');
    assert((await p.innerText('#spread')).includes('在地版'));
    cloud.nodes.a.note='剛更新的外部筆記';cloud.clues=[{id:'g',title:'測試線索'}];cloud.other='保留值';
    await p.click('#w-save');await p.waitForSelector('#write');assert.equal(posts,1);assert(cloud.book.edits.a.blocks[0].raw.includes('在地版'));assert.equal(cloud.other,'保留值');assert.equal(cloud.nodes.a.note,'剛更新的外部筆記');assert.equal(cloud.clues.length,1);
    await p.click('#write');await choose(p,0,4);await p.keyboard.insertText('離線變更');offline=true;await p.click('#w-save');await p.waitForSelector('#writer-retry');assert.equal(posts,1);
    offline=false;await p.reload();await p.waitForSelector('#writer-retry');assert((await p.innerText('#spread')).includes('離線變更'));await p.click('#writer-retry');await p.locator('#writer-retry').waitFor({state:'hidden'});
    assert.equal(posts,2);assert(cloud.book.edits.a.blocks[0].raw.includes('離線變更'));
    await p.click('#write');await choose(p,0,4);await p.keyboard.insertText('衝突修改');
    cloud.book.edits.a={title:'其他人剛更新的書',blocks:[{kind:'heading',raw:'乙'}],updatedAt:new Date().toISOString(),revisionId:'another'};
    await p.click('#w-save');await p.waitForSelector('#writer-export');assert.equal(posts,2);assert.equal(cloud.book.edits.a.title,'其他人剛更新的書');
    assert((await p.innerText('#spread')).includes('衝突修改'));
    console.log('cloud/formal + draft repair + conflict OK');
  },
  more:async()=>{

    for(const width of [1160,380]){
    const p=await create(width,860);
    await go(p,'book.html');await p.click('#write');
    await p.locator('#spread h1').click();await p.keyboard.press('End');await p.keyboard.insertText('新書名');await wait(260);
    console.log(await get(p),await p.locator('#spread h1').textContent());
    await p.click('#w-options');await p.click('#w-settings');await p.locator('.w-dialog select').first().selectOption('20');await p.click('.w-dialog .w-primary');await wait();await p.click('#next');if(width<600)await p.click('#next');await wait();
    console.log('after next',await get(p),await p.locator('#spread .prose').first().evaluate(n=>getComputedStyle(n).fontSize));await p.locator('#spread .prose').first().click();await p.keyboard.insertText('新篇');await wait(450);

    await p.click('#w-save');await p.waitForSelector('#write');const result=await stored(p);assert.equal(result.book.edits.__cover__.typography.size,20);assert.deepEqual(result.nodes,data.nodes);
    await p.reload();await p.waitForSelector('#write');assert.equal(await p.locator('#spread h1').innerText(),'暮色下的冒險新書名');
    }
  },
  search:async()=>{

    data.nodes.a.note='起始。看起來小路已經荒廢。'.repeat(195)+'烽火出現了。\n結尾。';const p=await create(1160,850);await go(p);
    await p.click('#contents');await p.fill('#toc-search','烽火');console.log('search found',await p.innerText('.toc-result'));
    await p.click('.toc-result');await wait(680);assert((await p.innerText('#spread')).includes('烽火'));
    const ref=await p.innerText('#position');
    await p.reload();await p.waitForSelector('#write');await p.click('#contents');await p.locator('#directory .entry',{hasText:'返回封面'}).click();await wait(350);
    await p.click('#write');await p.click('#contents');await p.fill('#toc-search','烽火');await p.click('.toc-result');await wait();
    await p.keyboard.insertText('又見');await wait();
    assert((await p.innerText('#spread')).includes('又見烽火'));await p.keyboard.press('Control+a');await wait();
    const copied=await p.evaluate(()=>{const dt=new DataTransfer();document.querySelector('#spread').dispatchEvent(new ClipboardEvent('copy',{clipboardData:dt,cancelable:true,bubbles:true}));return dt.getData('text/plain');});
    console.log('cross page copied',copied.length);assert(copied===data.nodes.a.note.replace('烽火','又見烽火'));
    await paste(p,'重新輸入\n第二段');await wait();assert.equal(await p.evaluate(()=>BookWriter.record('a').blocks.map(b=>b.raw).join('|')),'重新輸入|第二段');
  },
  fuzz:async()=>{

    const b=[];
    const modes=['left','center','right','wrap','page','spread'];
    for(let i=0;i<16;i++){
     b.push({kind:i%3===1?'heading':'subheading',raw:'神秘的傳說「風語者」 '+i});
     b.push({kind:'text',raw:'「就讓他過去吧！」老人微笑著說。'.repeat(1+i%7)});
     b.push({kind:'art',placement:modes[i%6],urls:[url],width:64,caption:'想像荒野的景色，山川的奧秘。'.repeat(i%4),ratios:[280/150]});
     b.push({kind:i%2?'text':'dialogue',raw:'這是第 '+i+' 段，當事人出示了文件。\n「好。」他答。'.repeat(8+i%3),style:{size:16+i%6}});
     if(i%4===2)b.push({kind:'break',spread:i%8===2});
    }
    data.book.edits={a:{title:'原有書稿測試',blocks:b}};data.nodes.a.children=[];data.rootIds=['a'];
    for(const [w,h] of [[320,650],[390,844],[834,1112],[1180,900],[1560,1020],[740,350]]){
     const p=await create(w,h);await go(p);
     const q=await p.evaluate(()=>{
     let n=0,actual='',issues=[],heading=[];
     do{
      n++;
      for(const f of document.querySelectorAll('#spread .flow')){
       if(f.scrollHeight>f.clientHeight+1||f.scrollWidth>f.clientWidth+1)issues.push([n,f.clientHeight,f.scrollHeight,f.clientWidth,f.scrollWidth,f.textContent.slice(-15)]);
       for(const el of f.querySelectorAll('.prose'))actual+=el.textContent;
       if(f.lastElementChild?.matches('h2,h3,header'))heading.push([n,f.lastElementChild.innerText.slice(-15)]);
      }
      const next=document.querySelector('#next');if(next.disabled)break;next.click();
     }while(n<200);return {n,actual,issues,heading}});
     assert(q.actual===b.map(t=>t.raw||'').join(''));assert.deepEqual(q.issues,[]);assert.deepEqual(q.heading,[]);
     await p.close();
    }
  },
};
for(const [name,fn] of Object.entries(cases)){
  if(process.argv.length>2&&!process.argv.slice(2).includes(name))continue;
  data=structuredClone(fixture);
  console.log('Testing',name);
  await fn();
  assert.deepEqual(errors,[]);
  await Promise.all(browser.contexts().map(c=>c.close()));
}
console.log('Book editor checks passed.');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
