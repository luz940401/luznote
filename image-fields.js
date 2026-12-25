/* Shared adapters for the existing URL fields. No upload on a normal paste. */
window.AdventureFields = (() => {
  function button(text,action) {
    const el=document.createElement('button');
    el.type='button';
    el.textContent=text;
    el.onclick=action;
    return el;
  }
  function lines(input) {
    return input.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  }
  function update(input,values) {
    input.value=values.join('\n');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function bind(id, getOptions, {strip=false}={}) {
    const input=document.getElementById(id);
    if(!input || input.dataset.mediaBound) return;
    input.dataset.mediaBound='1';
    const row=document.createElement('div');
    row.className='adv-field-actions';
    const upload=button('＋ 上傳圖片／選素材',()=>{
      const options=getOptions();
      const multiple=input.tagName==='TEXTAREA';
      AdventureUpload.open({...options,multiple,onInsert(items) {
        if(!input.isConnected) throw new Error('編輯畫面已更新，請在素材庫重新選取。');
        const endpoint=AdventureUpload.serviceUrl();
        const incoming=items.map(item=>AdventureClues.itemUrl(item,endpoint));
        if(!incoming.length) return false;
        const values=multiple?lines(input):[];
        for(const url of incoming){
          const pos=values.findIndex(v=>AdventureClues.original(v)===AdventureClues.original(url));
          if(pos===-1) values.push(url);
          else values[pos]=url;
          if(!multiple) break;
        }
        update(input,values);
      }});
    });
    row.append(upload,button('上傳設定',()=>AdventureUpload.settings()));
    const anchor=input.closest('label')||input;
    anchor.after(row);
    if(!strip) return;
    const pages=document.createElement('div');
    pages.className='adv-field-strip';
    row.after(pages);
    function render(){
      const urls=lines(input);
      pages.replaceChildren();
      urls.forEach((url,i)=>{
        const card=document.createElement('div'), image=document.createElement('img');
        image.alt='第 '+(i+1)+' 張';
        image.loading='lazy';
        AdventureClues.showImage(image,url);
        const label=document.createElement('span');
        label.textContent='第 '+(i+1)+' 張';
        card.append(image,label);
        for(const [text,title,step] of [['←','往前移',-1],['→','往後移',1],['×','移除這張圖片',0]]){
          const control=button(text,()=>{
            if(step) [urls[i+step],urls[i]]=[urls[i],urls[i+step]];
            else urls.splice(i,1);
            update(input,urls);
            pages.children[i+step]?.scrollIntoView({block:'nearest',inline:'nearest'});
          });
          control.disabled=!!step&&!urls[i+step];
          control.title=title;
          control.setAttribute('aria-label',label.textContent+'，'+title);
          card.append(control);
        }
        pages.append(card);
      });
    }
    input.addEventListener('input',render);
    render();
  }
  function noteTarget(nodes,id,title,isChild=false) {
    let root=nodes[id];
    const visited=new Set();
    while(root?.parentId && nodes[root.parentId] && !visited.has(root.id)){
      visited.add(root.id);
      root=nodes[root.parentId];
    }
    title=title.trim()||'未命名插圖';
    return {category:'notes',groupId:root?.id||id,groupName:(!isChild && root?.id===id)?title:(root?.title||'未命名章節'),title};
  }
  function entityTarget(title, id){
    const name=title.trim()||'未命名詞條';
    return {category:'entities',groupId:id||name,groupName:name,title:name};
  }
  return {bind,noteTarget,entityTarget};
})();
