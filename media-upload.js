/* Shared Google Drive image picker. Only the service URL is saved locally.
   The credential is bound to the checked deployment and lives in this page. */
window.AdventureUpload = (() => {
  'use strict';
  const URL_KEY = 'adventure-media-url';
  const MB = 1024 * 1024;
  const categories = { notes: '冒險筆記', clues: '線索庫', entities: '詞條', cover: '封面', slides: '投影片' };
  let account = null;
  let verifiedURL = '';

  function defaultURL() {
    if (account) return account.url;
    try {
      return localStorage.getItem(URL_KEY) || localStorage.getItem('adventure-notes-gs-url') ||
        localStorage.getItem('dnd-gs-url') || '';
    } catch { return ''; }
  }

  async function request(url, fields) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), fields?.action === 'adventureUpload' ? 120000 : 30000);
    const options = { signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };
    // Only the capability probe may contact an unverified notes deployment.
    if (fields) Object.assign(options, { method: 'POST', body: new URLSearchParams(fields) });
    else url += '?action=adventureMediaInfo';
    let result;
    try {
      const response = await fetch(url, options);
      if (!response.ok) throw new Error();
      result = await response.json();
    } catch {
      throw new Error(controller.signal.aborted ? '連線逾時，請重試。' : '無法連線，請確認網路、部署網址與存取權限。');
    } finally { clearTimeout(timer); }
    if (!fields && (result?.ok !== true || result.service !== 'adventure-media-v1')) {
      throw new Error('這個網址尚未啟用圖片服務，請先部署新版 Apps Script。');
    }
    if (result?.ok !== true) throw new Error(result?.error || '圖片服務未完成要求，請重試。');
    return result;
  }

  function base64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(new Error('無法讀取檔案，請重新選取。'));
      reader.readAsDataURL(file);
    });
  }

  // Decode one image at a time. Keep only a lightweight preview in the DOM.
  async function prepare(file) {
    if (!file.size || file.size > 15 * MB) throw new Error('請選擇非空白且不超過 15 MB 的圖片。');
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const header = String.fromCharCode(...bytes);
    const mimeType = header.startsWith('\xff\xd8\xff') ? 'image/jpeg' :
      header.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' :
      /^GIF8[79]a/.test(header) ? 'image/gif' :
      header.startsWith('RIFF') && header.slice(8) === 'WEBP' ? 'image/webp' : '';
    if (!mimeType || (file.type && file.type !== mimeType && !(file.type === 'image/jpg' && mimeType === 'image/jpeg'))) {
      throw new Error('請選擇 JPG、PNG、WebP 或 GIF 圖片。');
    }
    const image = new Image();
    const canvas = document.createElement('canvas');
    const src = URL.createObjectURL(file);
    try {
      image.src = src;
      await image.decode();
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [.85, .72, .55, .35]) {
        const preview = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (preview?.size && preview.size <= MB) return { mimeType, preview };
      }
    } catch {
      throw new Error('無法讀取圖片，請確認檔案完整，或另存為 JPG。');
    } finally {
      URL.revokeObjectURL(src);
      image.removeAttribute('src');
      canvas.width = canvas.height = 0;
    }
    throw new Error('無法產生手機預覽，請縮小圖片後再試。');
  }

  function thumbnail(item) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    const source = AdventureClues.itemUrl(item, verifiedURL);
    AdventureClues.showImage(img, source, () => img.replaceWith('無縮圖'));
    return img;
  }

  function open(options = {}) {
    if (document.querySelector('dialog.media-upload[open]')) return;
    const { category = 'notes', groupId = '', groupName = '', title = '', multiple = true, onInsert, onAuthorize } = options;
    const settingsOnly = !onInsert;
    const dialog = document.createElement('dialog');
    dialog.className = 'media-upload';
    dialog.setAttribute('aria-labelledby', 'mu-heading');
    dialog.innerHTML = `
      <div class="mu-head">
        <div><small></small><h2 id="mu-heading">${onAuthorize ? '驗證編輯權限' : settingsOnly ? '圖片服務設定' : '新增圖片'}</h2></div>
        <button type="button" class="mu-close" aria-label="關閉">×</button>
      </div>
      <div class="mu-body">
        <details class="mu-config">
          <summary>圖片服務設定</summary>
          <label>Google Apps Script 網址
            <input type="url" class="mu-url" placeholder="https://script.google.com/macros/s/…/exec" spellcheck="false" autocomplete="off" autocapitalize="off">
          </label>
          <label>圖片管理碼
            <input type="password" class="mu-code" placeholder="請輸入管理碼" autocomplete="off" spellcheck="false">
          </label>
          <p>請使用自己部署的圖片服務。網址儲存在這台裝置，管理碼只在本頁有效，重新整理後需再輸入。</p>
          <div class="mu-tools">
            <button type="button" class="mu-connect">${onAuthorize ? '驗證並開始編輯' : '驗證並儲存設定'}</button>
            <button type="button" class="mu-forget">清除管理碼</button>
          </div>
        </details>
        <div class="mu-picker">
          <div class="mu-tabs" role="group" aria-label="圖片來源">
            <button type="button" class="mu-local" aria-pressed="true">本機上傳</button>
            <button type="button" class="mu-cloud" aria-pressed="false">雲端素材庫</button>
          </div>
          <div class="mu-device">
            <input class="mu-files" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden>
            <button type="button" class="mu-drop"><strong>＋ 選擇圖片${multiple ? '（可多選）' : ''}</strong>
              <span>或拖曳到這裡 · JPG、PNG、WebP、GIF，每張最多 15 MB</span>
            </button>
          </div>
          <div class="mu-library" hidden>
            <input class="mu-find" type="search" placeholder="搜尋已載入的檔名、標題或分類" aria-label="搜尋已載入的圖片">
            <div class="mu-grid"></div>
            <button type="button" class="mu-more" hidden>載入更多</button>
          </div>
          <p class="mu-notice">原圖與手機預覽會存入 Google 雲端硬碟，<strong>任何取得連結的人都能查看。</strong>原圖可能包含拍攝位置等資訊。</p>
          <div class="mu-selection" hidden>
            <h3>插入順序</h3>
            <p>移除只會取消這次選取，已上傳的圖片仍可從素材庫取用。</p>
            <ol class="mu-queue"></ol>
          </div>
        </div>
      </div>
      <div class="mu-foot">
        <progress hidden></progress>
        <div class="mu-status" role="status" aria-live="polite"></div>
        <div class="mu-tools">
          <button type="button" class="mu-stop" hidden>這張完成後暫停</button>
          <button type="button" class="mu-cancel">${settingsOnly ? '關閉' : '取消'}</button>
          <button type="button" class="mu-submit" hidden></button>
        </div>
      </div>`;
    const el = name => dialog.querySelector('.mu-' + name);
    const queue = [];
    const library = new Map();
    const urlField = el('url'), codeField = el('code'), config = el('config');
    const body = el('body'), status = el('status'), submit = el('submit');
    const progress = dialog.querySelector('progress');
    let busy = false, stop = false, nextCursor = '', libraryLoaded = false;
    let checkedURL = defaultURL();
    dialog.querySelector('small').textContent = settingsOnly ? 'Google 雲端硬碟' :
      [categories[category], groupName || title].filter(Boolean).join(' ／ ');
    urlField.value = checkedURL;
    codeField.value = account?.token || '';
    config.open = settingsOnly || !account;
    config.querySelector('summary').hidden = settingsOnly;
    el('picker').hidden = settingsOnly;
    el('files').multiple = multiple;

    function message(text = '', error = false) {
      status.textContent = text;
      status.classList.toggle('mu-error', error);
    }

    function resetLibrary() {
      library.clear();
      libraryLoaded = false;
      nextCursor = '';
      el('find').value = '';
      showLibrary(false);
      el('grid').replaceChildren();
    }

    function changeCredentials() {
      resetLibrary();
      message();
      if (urlField.value.trim() !== checkedURL) {
        codeField.value = '';
        checkedURL = urlField.value.trim();
      }
    }
    urlField.oninput = changeCredentials;
    codeField.oninput = () => { resetLibrary(); message(); };
    el('forget').onclick = () => {
      account = null;
      codeField.value = '';
      resetLibrary();
      render();
      message('已清除本頁的管理碼。');
    };

    async function connect() {
      const url = urlField.value.trim();
      const token = codeField.value.trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
        throw new Error('請填入以 /exec 結尾的 Google Apps Script 部署網址。');
      }
      if (token.length < 24) throw new Error('請填入至少 24 個字元的圖片管理碼。');
      await request(url);
      return { url, token };
    }

    async function readLibrary(connection, more = false) {
      const result = await request(connection.url, {
        action: 'adventureLibrary', adminToken: connection.token, cursor: more ? nextCursor : ''
      });
      if (!Array.isArray(result.items)) throw new Error('無法讀取素材庫，請確認部署版本。');
      if (!more) library.clear();
      for (const item of result.items) library.set(item.id, item);
      nextCursor = result.nextCursor || '';
      libraryLoaded = true;
      remember(connection);
    }

    function remember(connection) {
      account = connection;
      verifiedURL = connection.url;
      try { localStorage.setItem(URL_KEY, connection.url); } catch {}
      config.open = settingsOnly;
    }

    async function run(task) {
      if (busy) return;
      busy = true;
      body.inert = true;
      el('close').disabled = el('cancel').disabled = submit.disabled = true;
      message('正在驗證圖片服務…');
      try {
        await task();
      } catch (err) {
        config.open = true;
        body.scrollTop = 0;
        message(err.message, true);
      } finally {
        busy = false;
        body.inert = false;
        el('stop').hidden = progress.hidden = true;
        el('close').disabled = el('cancel').disabled = false;
        render();
      }
    }

    function remove(entry) {
      if (entry.src) URL.revokeObjectURL(entry.src);
      queue.splice(queue.indexOf(entry), 1);
    }

    function action(row, label, text, handler, disabled = false) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.textContent = text;
      button.disabled = disabled;
      button.onclick = () => { message(); handler(); render(); };
      row.append(button);
    }

    function render() {
      if (!dialog.open) return;
      el('forget').hidden = !account;
      // One insertion can carry only one deployment's public preview source.
      urlField.disabled = queue.some(entry => entry.item);
      el('selection').hidden = !queue.length;
      el('queue').replaceChildren();
      queue.forEach((entry, index) => {
        const row = document.createElement('li');
        row.innerHTML = '<div class="mu-thumb"></div><div class="mu-info"><b></b><span></span></div><div class="mu-actions"></div>';
        if (entry.src) {
          const img = document.createElement('img');
          img.src = entry.src;
          img.alt = '';
          row.firstChild.append(img);
        } else if (entry.item) row.firstChild.append(thumbnail(entry.item));
        row.querySelector('b').textContent = (index + 1) + '. ' + (entry.item?.fileName || entry.file?.name || '未命名圖片');
        const state = row.querySelector('span');
        state.textContent = entry.error || (entry.item ? '已存入雲端' : '待上傳');
        state.classList.toggle('mu-error', !!entry.error);
        const controls = row.lastChild;
        if (entry.error) action(controls, '重試上傳', '重試', () => upload([entry]));
        function move(offset) {
          queue.splice(index, 1);
          queue.splice(index + offset, 0, entry);
        }
        if (multiple && queue.length > 1) {
          action(controls, '上移', '↑', () => move(-1), index === 0);
          action(controls, '下移', '↓', () => move(1), index === queue.length - 1);
        }
        action(controls, '移除', '×', () => remove(entry));
        el('queue').append(row);
      });
      const pending = queue.filter(entry => !entry.item);
      submit.hidden = settingsOnly || !queue.length;
      submit.disabled = busy;
      submit.textContent = pending.length ?
        (pending.every(entry => entry.error) ? '重試 ' : '上傳 ') + pending.length + ' 張' : '插入 ' + queue.length + ' 張';
      el('notice').hidden = !el('library').hidden && !pending.length;
      if (!el('library').hidden) renderLibrary();
    }

    function showLibrary(show) {
      el('local').setAttribute('aria-pressed', String(!show));
      el('cloud').setAttribute('aria-pressed', String(show));
      el('library').hidden = !show;
      el('device').hidden = show;
      // Keep the sharing warning visible for queued local files on either tab.
      el('notice').hidden = show && !queue.some(entry => !entry.item);
    }

    function renderLibrary() {
      const grid = el('grid');
      const query = el('find').value.trim().toLowerCase();
      grid.replaceChildren();
      for (const item of library.values()) {
        const description = [categories[item.category], item.groupName, item.title, item.fileName].filter(Boolean).join(' ／ ');
        if (!description.toLowerCase().includes(query)) continue;
        const selected = queue.find(entry => entry.item?.id === item.id);
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.title = description;
        tile.setAttribute('aria-pressed', String(!!selected));
        tile.innerHTML = '<div class="mu-thumb"></div><b></b><span></span>';
        tile.firstChild.append(thumbnail(item));
        tile.querySelector('b').textContent = (selected ? '✓ ' : '') + item.fileName;
        tile.lastChild.textContent = item.groupName || categories[item.category] || item.title;
        tile.onclick = () => {
          message();
          if (selected) remove(selected);
          else {
            if (!multiple && queue.length) remove(queue[0]);
            queue.push({ item });
          }
          render();
        };
        grid.append(tile);
      }
      if (!grid.children.length) grid.textContent = query ? '找不到符合的圖片。' : '目前沒有圖片。';
      el('more').hidden = !nextCursor;
    }

    function loadLibrary(more = false, verify = false) {
      return run(async () => {
        const connection = await connect();
        await readLibrary(connection, more);
        if (onAuthorize) {
          close();
          onAuthorize();
          return;
        }
        if (!verify) showLibrary(true);
        message(verify ? '已連線，管理碼只在本頁有效。' : '');
      });
    }
    el('connect').onclick = () => loadLibrary(false, true);
    codeField.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        el('connect').click();
      }
    };
    el('local').onclick = () => { showLibrary(false); message(); };
    el('cloud').onclick = () => {
      if (!libraryLoaded) return loadLibrary();
      showLibrary(true);
      message();
      renderLibrary();
    };
    el('more').onclick = () => loadLibrary(true);
    el('find').oninput = renderLibrary;

    function addFiles(files) {
      if (!files.length || busy) return;
      showLibrary(false);
      return run(async () => {
        const rejected = [];
        for (const file of multiple ? files : files.slice(0, 1)) {
          message('正在產生預覽… ' + file.name);
          try {
            const { preview, mimeType } = await prepare(file);
            if (!multiple && queue.length) remove(queue[0]);
            const uploadId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
            queue.push({ file, preview, mimeType, uploadId, src: URL.createObjectURL(preview) });
          } catch (err) { rejected.push(file.name + '：' + err.message); }
        }
        message(rejected.length ? rejected[0] + (rejected.length > 1 ? ' 共 ' + rejected.length + ' 張未加入。' : '') :
          !multiple && files.length > 1 ? '此處僅能選一張，已取第一張。' : '', !!rejected.length);
      });
    }
    el('drop').onclick = () => el('files').click();
    el('files').onchange = event => {
      const files = Array.from(event.target.files);
      event.target.value = '';
      addFiles(files);
    };
    dialog.ondragover = event => {
      event.preventDefault();
      if (!settingsOnly && !busy) dialog.classList.add('mu-drag');
    };
    dialog.ondragleave = event => {
      if (!dialog.contains(event.relatedTarget)) dialog.classList.remove('mu-drag');
    };
    dialog.ondrop = event => {
      event.preventDefault();
      dialog.classList.remove('mu-drag');
      if (!settingsOnly) addFiles(Array.from(event.dataTransfer.files));
    };

    el('stop').onclick = () => {
      stop = true;
      el('stop').disabled = true;
      message('正在完成這張圖片，剩下的會保留在清單中。');
    };

    function upload(entries) {
      return run(async () => {
        const connection = await connect();
        // Check a newly entered token before transferring any image bytes.
        if (connection.url !== account?.url || connection.token !== account?.token) await readLibrary(connection);
        progress.max = entries.length;
        progress.value = 0;
        progress.hidden = false;
        stop = el('stop').disabled = false;
        for (const entry of entries) {
          if (stop) break;
          el('stop').hidden = progress.value + 1 === entries.length;
          message('正在上傳第 ' + (progress.value + 1) + '／' + entries.length + ' 張 · ' + entry.file.name);
          try {
            const result = await request(connection.url, {
              action: 'adventureUpload', adminToken: connection.token, uploadId: entry.uploadId,
              category, groupId: String(groupId).slice(0, 200), groupName: String(groupName).slice(0, 200),
              title, fileName: entry.file.name, mimeType: entry.mimeType,
              base64: await base64(entry.file), previewBase64: await base64(entry.preview)
            });
            if (!result.item?.id || !result.item.viewUrl || !result.item.previewUrl) throw new Error('未取得圖片連結，請重試。');
            remember(connection);
            entry.item = result.item;
            entry.file = entry.preview = entry.error = null;
            library.set(entry.item.id, entry.item);
          } catch (err) { entry.error = err.message; }
          progress.value++;
        }
        const failed = entries.filter(entry => entry.error);
        const done = queue.some(entry => !entry.item) ? '清單中還有待上傳的圖片。' : '已上傳，確認順序後即可插入。';
        message((stop ? '已暫停。' : '') + (failed.length ? failed.length + ' 張上傳失敗。' + failed[0].error : done), !!failed.length);
      });
    }

    submit.onclick = () => {
      const pending = queue.filter(entry => !entry.item);
      if (pending.length) return upload(pending);
      try {
        if (onInsert(queue.map(entry => entry.item)) !== false) close();
      } catch (err) { message(err.message || '插入失敗，請重試。', true); }
    };
    function close() {
      dialog.close();
      for (const entry of queue) if (entry.src) URL.revokeObjectURL(entry.src);
      codeField.value = '';
      dialog.remove();
    }
    el('close').onclick = el('cancel').onclick = close;
    dialog.oncancel = event => { event.preventDefault(); if (!busy) close(); };
    dialog.onkeydown = event => event.stopPropagation();
    document.body.append(dialog);
    dialog.showModal();
    render();
    // A paste or drop on a book page only preselects the files. The same
    // verification, preview and explicit upload action still apply.
    if (!settingsOnly && options.files?.length) addFiles(Array.from(options.files));
  }

  return {
    open,
    settings: () => open(),
    authorize: callback => open({ onAuthorize: callback }),
    serviceUrl: () => verifiedURL
  };
})();
