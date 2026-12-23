const MAX_BATCH = 16;
const MAX_CONCURRENCY = 3;
const REQUEST_TIMEOUT_MS = 120000;
const MAX_RETRIES = 2;
const GRSAI_ENDPOINT = 'https://grsaiapi.com/v1/api/generate';
const STORAGE_KEY = 'clothing-scene-generator-settings-gpt-image-2';
const DEFAULT_PROMPT =
  '以图2作为唯一参考场景，保持机位、构图、背景、灯光、色调、空间关系和拍摄质感一致。把图1中的服装自然呈现在图2场景中，只替换服装主体，不改变场景，不添加多余文字、Logo、水印或无关物体。';
const DEFAULT_SETTINGS = {
  apiKey: '',
  model: 'gpt-image-2.6',
  quality: 'low',
  size: '1024x1024'
};
const VALID_QUALITIES = new Set(['auto', 'low', 'medium', 'high']);
const VALID_SIZES = new Set([
  'auto',
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '2048x2048',
  '2048x1152',
  '3840x2160',
  '2160x3840'
]);
const WATERMARK_RATIO = 0.22; // 水印宽度占图片宽度的比例
const WATERMARK_SRC = './sy.png';
const HISTORY_DB = 'clothing-scene-history';
const HISTORY_STORE = 'results';

const state = {
  sceneFile: null,
  sceneUrl: '',
  items: [],
  history: [],
  historyTab: 'scene',
  isGenerating: false,
  cancelRequested: false,
  activeControllers: new Set(),
  isWatermarking: false,
  watermarkImg: null,
  settings: loadSettings()
};

const el = {
  sceneInput: document.querySelector('#sceneInput'),
  batchInput: document.querySelector('#batchInput'),
  sceneDropzone: document.querySelector('#sceneDropzone'),
  batchDropzone: document.querySelector('#batchDropzone'),
  scenePreview: document.querySelector('#scenePreview'),
  sceneMeta: document.querySelector('#sceneMeta'),
  batchMeta: document.querySelector('#batchMeta'),
  batchGrid: document.querySelector('#batchGrid'),
  promptInput: document.querySelector('#promptInput'),
  generateBtn: document.querySelector('#generateBtn'),
  cancelBtn: document.querySelector('#cancelBtn'),
  progressText: document.querySelector('#progressText'),
  progressCount: document.querySelector('#progressCount'),
  progressFill: document.querySelector('#progressFill'),
  resultGrid: document.querySelector('#resultGrid'),
  resultMeta: document.querySelector('#resultMeta'),
  downloadSelected: document.querySelector('#downloadSelected'),
  downloadAll: document.querySelector('#downloadAll'),
  deleteSelected: document.querySelector('#deleteSelected'),
  historySection: document.querySelector('#historySection'),
  historyGrid: document.querySelector('#historyGrid'),
  historyMeta: document.querySelector('#historyMeta'),
  clearHistory: document.querySelector('#clearHistory'),
  deleteHistorySelected: document.querySelector('#deleteHistorySelected'),
  watermarkBtn: document.querySelector('#watermarkBtn'),
  watermarkSection: document.querySelector('#watermarkSection'),
  watermarkGrid: document.querySelector('#watermarkGrid'),
  watermarkMeta: document.querySelector('#watermarkMeta'),
  watermarkProgress: document.querySelector('#watermarkProgress'),
  watermarkProgressFill: document.querySelector('#watermarkProgressFill'),
  downloadWatermarkedSelected: document.querySelector('#downloadWatermarkedSelected'),
  downloadWatermarkedAll: document.querySelector('#downloadWatermarkedAll'),
  clearAll: document.querySelector('#clearAll'),
  removeScene: document.querySelector('#removeScene'),
  removeBatch: document.querySelector('#removeBatch'),
  settingsDialog: document.querySelector('#settingsDialog'),
  settingsForm: document.querySelector('#settingsForm'),
  openSettings: document.querySelector('#openSettings'),
  resetSettings: document.querySelector('#resetSettings'),
  apiKeyInput: document.querySelector('#apiKeyInput'),
  modelInput: document.querySelector('#modelInput'),
  qualityInput: document.querySelector('#qualityInput'),
  sizeInput: document.querySelector('#sizeInput'),
  toast: document.querySelector('#toast')
};

document.addEventListener('DOMContentLoaded', () => {
  el.promptInput.value = DEFAULT_PROMPT;
  fillSettingsForm();
  bindEvents();
  renderAll();
  loadHistory().then(renderHistory);
  window.lucide?.createIcons();
});

function bindEvents() {
  el.sceneInput.addEventListener('change', (event) => {
    const [file] = Array.from(event.target.files || []);
    if (file) setSceneFile(file);
    el.sceneInput.value = '';
  });

  el.batchInput.addEventListener('change', (event) => {
    addBatchFiles(Array.from(event.target.files || []));
    el.batchInput.value = '';
  });

  bindDropzone(el.sceneDropzone, (files) => {
    const image = files.find(isImageFile);
    if (image) setSceneFile(image);
  });

  bindDropzone(el.batchDropzone, addBatchFiles);

  el.removeScene.addEventListener('click', clearScene);
  el.removeBatch.addEventListener('click', clearBatch);
  el.clearAll.addEventListener('click', clearAll);
  el.generateBtn.addEventListener('click', generateAll);
  el.cancelBtn.addEventListener('click', cancelGeneration);
  el.modelInput.addEventListener('change', () => {
    state.settings.model = normalizeModel(el.modelInput.value);
    saveSettings();
  });
  el.downloadSelected.addEventListener('click', downloadSelected);
  el.downloadAll.addEventListener('click', downloadAll);
  el.deleteSelected.addEventListener('click', deleteSelectedResults);
  el.clearHistory.addEventListener('click', clearHistoryWithConfirm);
  el.deleteHistorySelected.addEventListener('click', () => {
    const ids = [...el.historyGrid.querySelectorAll('[data-history-select]:checked')].map((input) => input.dataset.historySelect);
    if (ids.length) deleteHistory(ids);
  });
  el.historySection.querySelectorAll('[data-history-tab]').forEach((button) => button.addEventListener('click', () => {
    state.historyTab = button.dataset.historyTab;
    el.historySection.querySelectorAll('[data-history-tab]').forEach((tab) => tab.classList.toggle('active', tab === button));
    renderHistory();
  }));
  el.watermarkBtn.addEventListener('click', watermarkAll);
  el.downloadWatermarkedSelected.addEventListener('click', downloadWatermarkedSelected);
  el.downloadWatermarkedAll.addEventListener('click', downloadWatermarkedAll);
  el.openSettings.addEventListener('click', () => {
    fillSettingsForm();
    el.settingsDialog.showModal();
    setTimeout(() => el.apiKeyInput.focus(), 30);
  });
  el.resetSettings.addEventListener('click', () => {
    state.settings = { ...DEFAULT_SETTINGS };
    saveSettings();
    fillSettingsForm();
    toast('已重置设置');
  });
  el.settingsForm.addEventListener('submit', (event) => {
    if (event.submitter?.value === 'cancel') return;
    event.preventDefault();
    readSettingsForm();
    saveSettings();
    el.settingsDialog.close();
    toast('设置已保存');
  });
}

function bindDropzone(node, callback) {
  ['dragenter', 'dragover'].forEach((type) => {
    node.addEventListener(type, (event) => {
      event.preventDefault();
      node.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach((type) => {
    node.addEventListener(type, (event) => {
      event.preventDefault();
      node.classList.remove('dragover');
    });
  });

  node.addEventListener('drop', (event) => {
    callback(Array.from(event.dataTransfer?.files || []));
  });
}

function setSceneFile(file) {
  if (!isImageFile(file)) {
    toast('请上传 png、jpg 或 webp 图片');
    return;
  }
  revokeUrl(state.sceneUrl);
  state.sceneFile = file;
  state.sceneUrl = URL.createObjectURL(file);
  renderScene();
}

function addBatchFiles(files) {
  const images = files.filter(isImageFile);
  if (!images.length) {
    toast('请上传 png、jpg 或 webp 图片');
    return;
  }
  const remain = MAX_BATCH - state.items.length;
  if (remain <= 0) {
    toast('最多上传 16 张服装图片');
    return;
  }
  images.slice(0, remain).forEach((file) => {
    state.items.push({
      id: createId(),
      file,
      url: URL.createObjectURL(file),
      status: 'pending',
      progressText: '待生成',
      resultUrl: '',
      resultBlob: null,
      resultExt: 'png',
      error: '',
      selected: true,
      usage: null,
      watermarkedUrl: '',
      watermarkedBlob: null,
      watermarkError: '',
      watermarkedSelected: true
    });
  });
  if (images.length > remain) toast(`已添加 ${remain} 张，超过上限的图片未加入`);
  renderAll();
}

async function generateAll() {
  if (state.isGenerating) return;
  if (!state.sceneFile) {
    toast('请先上传参考场景');
    return;
  }
  if (!state.items.length) {
    toast('请上传服装图片');
    return;
  }
  if (!state.settings.apiKey.trim()) {
    el.settingsDialog.showModal();
    toast('请先填写 API Key');
    return;
  }

  state.isGenerating = true;
  state.cancelRequested = false;
  setControlsDisabled(true);
  const targets = state.items;
  resetResultsForGeneration(targets);

  let done = 0;
  updateProgress(done, targets.length, '生成中');

  const worker = async () => {
    while (!state.cancelRequested) {
      const item = targets.find((entry) => entry.status === 'pending');
      if (!item) return;
      item.status = 'running';
      item.progressText = '生成中';
      renderResults();
      try {
        const result = await generateWithRetry(item.file, state.sceneFile);
        revokeUrl(item.resultUrl);
        item.resultBlob = result.blob;
        item.resultUrl = URL.createObjectURL(result.blob);
        item.resultExt = result.ext;
        item.usage = result.usage;
        await saveHistory(item, 'scene');
        item.status = 'done';
        item.progressText = '已完成';
      } catch (error) {
        item.status = state.cancelRequested ? 'pending' : 'error';
        item.error = formatError(error);
        item.progressText = state.cancelRequested ? '已取消' : '生成失败';
      } finally {
        done += 1;
        updateProgress(done, targets.length, state.cancelRequested ? '已取消' : done === targets.length ? '已完成' : '生成中');
        renderResults();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENCY, targets.length) }, worker));

  state.isGenerating = false;
  setControlsDisabled(false);
  renderResults();
  toast(state.cancelRequested ? '已取消生成' : '批量生成完成');
}

function cancelGeneration() {
  if (!state.isGenerating) return;
  state.cancelRequested = true;
  state.activeControllers.forEach((controller) => controller.abort());
  toast('正在取消生成…');
}

async function generateWithRetry(clothingFile, sceneFile) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (state.cancelRequested) throw new DOMException('生成已取消', 'AbortError');
    try {
      return await generateOne(clothingFile, sceneFile);
    } catch (error) {
      lastError = error;
      if (error.name === 'AbortError' || state.cancelRequested || attempt === MAX_RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function generateOne(clothingFile, sceneFile) {
  const form = new FormData();
  const model = normalizeModel(state.settings.model);
  const images = await Promise.all([fileToDataUrl(clothingFile), fileToDataUrl(sceneFile)]);
  const body = {
    model,
    prompt: el.promptInput.value.trim() || DEFAULT_PROMPT,
    images,
    replyType: 'json'
  };
  if (model === 'gpt-image-2.6') {
    body.aspectRatio = normalizeSize(state.settings.size);
    body.quality = normalizeQuality(state.settings.quality);
  } else {
    body.aspectRatio = aspectRatioForSize(state.settings.size);
    body.imageSize = imageSizeForSize(state.settings.size);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  state.activeControllers.add(controller);
  let response;
  try {
    response = await fetch(GRSAI_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: normalizeApiKey(state.settings.apiKey),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(state.cancelRequested ? '生成已取消' : '请求超时');
    throw error;
  } finally {
    clearTimeout(timeout);
    state.activeControllers.delete(controller);
  }

  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message = payload?.error?.message || payload?.message || text || `HTTP ${response.status}`;
    throw new Error(message);
  }

  const firstImage = payload?.results?.[0] || payload?.data?.[0];
  const b64 = firstImage?.b64_json;
  const url = firstImage?.url;
  if (!b64 && !url) throw new Error('接口没有返回 b64_json 或 url');
  const parsed = b64 ? dataUrlToBlob(b64) : await imageUrlToBlob(url);
  return {
    blob: parsed.blob,
    ext: parsed.ext,
    usage: payload.usage || null
  };
}

function resetResultsForGeneration(items) {
  items.forEach((item) => {
    revokeUrl(item.resultUrl);
    revokeUrl(item.watermarkedUrl);
    item.status = 'pending';
    item.progressText = '排队中';
    item.resultUrl = '';
    item.resultBlob = null;
    item.resultExt = 'png';
    item.error = '';
    item.selected = true;
    item.usage = null;
    item.watermarkedUrl = '';
    item.watermarkedBlob = null;
    item.watermarkError = '';
    item.watermarkedSelected = true;
  });
  clearWatermarkSection();
  renderResults();
}

function updateProgress(done, total, label) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  el.progressText.textContent = label;
  el.progressCount.textContent = `${done} / ${total}`;
  el.progressFill.style.width = `${percent}%`;
}

function renderAll() {
  renderScene();
  renderBatch();
  renderResults();
}

function renderScene() {
  if (state.sceneFile) {
    el.scenePreview.src = state.sceneUrl;
    el.scenePreview.hidden = false;
    el.sceneMeta.textContent = `${state.sceneFile.name} · ${formatBytes(state.sceneFile.size)}`;
  } else {
    el.scenePreview.removeAttribute('src');
    el.scenePreview.hidden = true;
    el.sceneMeta.textContent = '未上传';
  }
}

function renderBatch() {
  el.batchMeta.textContent = `${state.items.length} / ${MAX_BATCH}`;
  el.batchGrid.innerHTML = '';
  state.items.forEach((item, index) => {
    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    thumb.innerHTML = `<img src="${item.url}" alt=""><span>${index + 1}</span>`;
    el.batchGrid.appendChild(thumb);
  });
}

function renderResults() {
  const completed = state.items.filter((item) => item.status === 'done').length;
  el.resultMeta.textContent = completed ? `已生成 ${completed} 张` : '尚无结果';
  el.resultGrid.innerHTML = '';

  state.items.forEach((item, index) => {
    const card = document.createElement('article');
    card.className = 'result-card';
    const visualSrc = item.resultUrl || item.url;
    const status = item.status === 'error' ? item.error : item.progressText;
    const statusContent = item.status === 'running'
      ? `<span class="loading-spinner" aria-hidden="true"></span><span>${escapeHtml(status)}</span>`
      : escapeHtml(status);
    card.innerHTML = `
      <div class="result-visual">
        <img src="${visualSrc}" alt="">
        <div class="result-status">${statusContent}</div>
      </div>
      <div class="result-footer">
        <label>
          <input type="checkbox" ${item.selected ? 'checked' : ''} ${item.status === 'done' ? '' : 'disabled'} data-select="${item.id}">
          ${index + 1}
        </label>
        <button class="text-button secondary" type="button" ${item.status === 'done' ? '' : 'disabled'} data-download="${item.id}">
          <i data-lucide="download"></i>
          下载
        </button>
      </div>
    `;
    el.resultGrid.appendChild(card);
  });

  el.resultGrid.querySelectorAll('[data-select]').forEach((input) => {
    input.addEventListener('change', (event) => {
      const item = state.items.find((entry) => entry.id === event.target.dataset.select);
      if (item) item.selected = event.target.checked;
      updateDownloadButtons();
    });
  });

  el.resultGrid.querySelectorAll('[data-download]').forEach((button) => {
    button.addEventListener('click', () => {
      const item = state.items.find((entry) => entry.id === button.dataset.download);
      if (item?.resultBlob) downloadBlob(item.resultBlob, buildFilename(item));
    });
  });

  updateDownloadButtons();
  window.lucide?.createIcons();
}

function updateDownloadButtons() {
  const done = state.items.filter((item) => item.status === 'done');
  el.downloadAll.disabled = !done.length;
  el.downloadSelected.disabled = !done.some((item) => item.selected);
  el.deleteSelected.disabled = !done.some((item) => item.selected);
  el.watermarkBtn.disabled = !done.length || state.isWatermarking;
}

function updateWatermarkButtons() {
  const wmDone = state.items.filter((item) => item.watermarkedBlob);
  el.downloadWatermarkedAll.disabled = !wmDone.length;
  el.downloadWatermarkedSelected.disabled = !wmDone.some((item) => item.watermarkedSelected);
}

async function downloadSelected() {
  const items = state.items.filter((item) => item.status === 'done' && item.selected);
  await downloadAsZip(items, 'selected-clothing-scenes.zip');
}

async function downloadAll() {
  const items = state.items.filter((item) => item.status === 'done');
  await downloadAsZip(items, 'all-clothing-scenes.zip');
}

function openHistoryDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(HISTORY_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveHistory(item, type = 'scene', blob = item.resultBlob) {
  try {
    const db = await openHistoryDb();
    const tx = db.transaction(HISTORY_STORE, 'readwrite');
    tx.objectStore(HISTORY_STORE).put({
      id: item.id,
      name: item.file.name,
      blob,
      ext: item.resultExt,
      type,
      createdAt: Date.now()
    });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    await loadHistory();
    renderHistory();
  } catch {
    toast('生成完成，但本地缓存保存失败');
  }
}

async function loadHistory() {
  try {
    const db = await openHistoryDb();
    const tx = db.transaction(HISTORY_STORE, 'readonly');
    const request = tx.objectStore(HISTORY_STORE).getAll();
    state.history = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt - a.createdAt));
      request.onerror = () => reject(request.error);
    });
    db.close();
  } catch {
    state.history = [];
  }
}

function renderHistory() {
  if (!el.historyGrid) return;
  const visibleHistory = state.history.filter((entry) => (entry.type || 'scene') === state.historyTab);
  el.historySection.hidden = !state.history.length;
  el.historyMeta.textContent = `${visibleHistory.length} 条记录`;
  el.historyGrid.innerHTML = '';
  visibleHistory.forEach((entry) => {
    const url = URL.createObjectURL(entry.blob);
    const card = document.createElement('article');
    card.className = 'result-card';
    card.innerHTML = `<div class="result-visual"><img src="${url}" alt=""></div><div class="result-footer"><label><input type="checkbox" data-history-select="${entry.id}">${escapeHtml(entry.name)}</label><button class="text-button secondary" type="button" data-history-delete="${entry.id}">删除</button></div>`;
    card.querySelector('img').addEventListener('load', () => URL.revokeObjectURL(url));
    el.historyGrid.appendChild(card);
  });
  el.historyGrid.querySelectorAll('[data-history-delete]').forEach((button) => button.addEventListener('click', () => deleteHistory([button.dataset.historyDelete])));
}

async function deleteSelectedResults() {
  const items = state.items.filter((item) => item.status === 'done' && item.selected);
  if (!items.length) return;
  await deleteHistory(items.map((item) => item.id));
  items.forEach((item) => {
    revokeUrl(item.resultUrl);
    state.items = state.items.filter((entry) => entry !== item);
  });
  renderAll();
}

async function deleteHistory(ids) {
  const db = await openHistoryDb();
  const tx = db.transaction(HISTORY_STORE, 'readwrite');
  ids.forEach((id) => tx.objectStore(HISTORY_STORE).delete(id));
  await new Promise((resolve) => { tx.oncomplete = resolve; });
  db.close();
  await loadHistory();
  renderHistory();
}

async function clearHistoryWithConfirm() {
  if (!state.history.length) return;
  if (!window.confirm(`确定清空全部 ${state.history.length} 条历史记录吗？此操作不可恢复。`)) return;
  const db = await openHistoryDb();
  const tx = db.transaction(HISTORY_STORE, 'readwrite');
  tx.objectStore(HISTORY_STORE).clear();
  await new Promise((resolve) => { tx.oncomplete = resolve; });
  db.close();
  state.history = [];
  renderHistory();
  toast('历史记录已清空');
}

/* ===================== 水印功能 ===================== */

async function loadWatermarkImage() {
  if (state.watermarkImg) return state.watermarkImg;
  const response = await fetch(new URL(WATERMARK_SRC, document.baseURI).href);
  if (!response.ok) throw new Error('水印图片 sy.png 加载失败，请确认文件存在');
  const img = await loadBlobImage(await response.blob());
  state.watermarkImg = img;
  return img;
}

function loadBlobImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('原图加载失败'));
    };
    img.src = url;
  });
}

async function watermarkAll() {
  if (state.isWatermarking) return;
  const targets = state.items.filter((item) => item.status === 'done');
  if (!targets.length) {
    toast('请先生成图片');
    return;
  }

  state.isWatermarking = true;
  el.watermarkBtn.disabled = true;
  el.watermarkSection.hidden = false;
  el.watermarkProgress.hidden = false;
  el.watermarkGrid.innerHTML = '';

  let wmImg;
  try {
    wmImg = await loadWatermarkImage();
  } catch (error) {
    toast(error.message);
    state.isWatermarking = false;
    el.watermarkBtn.disabled = false;
    el.watermarkProgress.hidden = true;
    return;
  }

  let done = 0;
  updateWatermarkProgress(done, targets.length, '水印处理中');

  for (const item of targets) {
    try {
      const blob = await watermarkOne(item, wmImg);
      revokeUrl(item.watermarkedUrl);
      item.watermarkedBlob = blob;
      item.watermarkedUrl = URL.createObjectURL(blob);
      item.watermarkError = '';
      await saveHistory(item, 'watermark', blob);
    } catch (error) {
      item.watermarkedBlob = null;
      revokeUrl(item.watermarkedUrl);
      item.watermarkedUrl = '';
      item.watermarkError = formatError(error);
    } finally {
      done += 1;
      updateWatermarkProgress(done, targets.length, done === targets.length ? '水印完成' : '水印处理中');
      renderWatermarks();
    }
  }

  state.isWatermarking = false;
  el.watermarkBtn.disabled = false;
  el.watermarkProgress.hidden = true;
  renderWatermarks();
  const failed = targets.filter((item) => item.watermarkError).length;
  toast(failed ? `水印处理完成：${targets.length - failed} 张成功，${failed} 张失败` : '水印添加完成');
}

async function watermarkOne(item, wmImg) {
  const baseImg = await loadBlobImage(item.resultBlob);

  const canvas = document.createElement('canvas');
  canvas.width = baseImg.naturalWidth;
  canvas.height = baseImg.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) throw new Error('原图尺寸无效，无法添加水印');
  if (!wmImg.naturalWidth || !wmImg.naturalHeight) throw new Error('水印图片尺寸无效');

  ctx.drawImage(baseImg, 0, 0);

  const wmWidth = canvas.width * WATERMARK_RATIO;
  const wmHeight = wmWidth * (wmImg.naturalHeight / wmImg.naturalWidth);
  const x = (canvas.width - wmWidth) / 2;
  const y = (canvas.height - wmHeight) / 2;
  ctx.drawImage(wmImg, x, y, wmWidth, wmHeight);

  // Force a readback so cross-origin contamination is reported here with a clear error.
  try {
    ctx.getImageData(0, 0, 1, 1);
  } catch {
    throw new Error('图片存在跨域限制，请通过本地服务打开页面后再添加水印');
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('水印合成失败'));
    }, 'image/png');
  });
}

function updateWatermarkProgress(done, total, label) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  el.watermarkMeta.textContent = `${label} ${done} / ${total}`;
  el.watermarkProgressFill.style.width = `${percent}%`;
}

function renderWatermarks() {
  const wmItems = state.items.filter((item) => item.watermarkedBlob);
  const failedItems = state.items.filter((item) => item.watermarkError);
  el.watermarkMeta.textContent = wmItems.length || failedItems.length
    ? `已添加水印 ${wmItems.length} 张${failedItems.length ? `，失败 ${failedItems.length} 张` : ''}`
    : '尚无水印结果';

  el.watermarkGrid.innerHTML = '';
  state.items.forEach((item, index) => {
    if (!item.watermarkedBlob && !item.watermarkError) return;
    const card = document.createElement('article');
    card.className = 'result-card watermark-card';
    if (item.watermarkError) {
      card.innerHTML = `
        <div class="result-visual">
          <img src="${item.resultUrl || item.url}" alt="">
          <div class="result-status watermark-error">水印失败：${escapeHtml(item.watermarkError)}</div>
        </div>
        <div class="result-footer"><span>${index + 1}</span></div>
      `;
      el.watermarkGrid.appendChild(card);
      return;
    }
    card.innerHTML = `
      <div class="result-visual">
        <img src="${item.watermarkedUrl}" alt="">
        <div class="result-status">已加水印</div>
      </div>
      <div class="result-footer">
        <label>
          <input type="checkbox" ${item.watermarkedSelected ? 'checked' : ''} data-wm-select="${item.id}">
          ${index + 1}
        </label>
        <button class="text-button secondary" type="button" data-wm-download="${item.id}">
          <i data-lucide="download"></i>
          下载水印版
        </button>
      </div>
    `;
    el.watermarkGrid.appendChild(card);
  });

  el.watermarkGrid.querySelectorAll('[data-wm-select]').forEach((input) => {
    input.addEventListener('change', (event) => {
      const item = state.items.find((entry) => entry.id === event.target.dataset.wmSelect);
      if (item) item.watermarkedSelected = event.target.checked;
      updateWatermarkButtons();
    });
  });

  el.watermarkGrid.querySelectorAll('[data-wm-download]').forEach((button) => {
    button.addEventListener('click', () => {
      const item = state.items.find((entry) => entry.id === button.dataset.wmDownload);
      if (item?.watermarkedBlob) downloadBlob(item.watermarkedBlob, buildWatermarkFilename(item));
    });
  });

  updateWatermarkButtons();
  window.lucide?.createIcons();
}

function clearWatermarkSection() {
  state.items.forEach((item) => {
    revokeUrl(item.watermarkedUrl);
    item.watermarkedUrl = '';
    item.watermarkedBlob = null;
    item.watermarkedSelected = true;
  });
  el.watermarkSection.hidden = true;
  el.watermarkGrid.innerHTML = '';
  el.watermarkProgress.hidden = true;
  el.watermarkProgressFill.style.width = '0%';
  el.watermarkMeta.textContent = '尚无水印结果';
}

async function downloadWatermarkedSelected() {
  const items = state.items.filter((item) => item.watermarkedBlob && item.watermarkedSelected);
  await downloadWatermarkedZip(items, 'selected-watermarked.zip');
}

async function downloadWatermarkedAll() {
  const items = state.items.filter((item) => item.watermarkedBlob);
  await downloadWatermarkedZip(items, 'all-watermarked.zip');
}

async function downloadWatermarkedZip(items, filename) {
  if (!items.length) return;
  if (!window.JSZip) {
    items.forEach((item) => downloadBlob(item.watermarkedBlob, buildWatermarkFilename(item)));
    return;
  }
  const zip = new JSZip();
  items.forEach((item) => zip.file(buildWatermarkFilename(item), item.watermarkedBlob));
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, filename);
}

function buildWatermarkFilename(item) {
  const index = state.items.indexOf(item) + 1;
  const stem = sanitizeFilename(item.file.name.replace(/\.[^.]+$/, '')) || `clothing-${index}`;
  return `${String(index).padStart(2, '0')}-${stem}-watermark.png`;
}

/* ===================== 水印功能结束 ===================== */

async function downloadAsZip(items, filename) {
  if (!items.length) return;
  if (!window.JSZip) {
    items.forEach((item) => downloadBlob(item.resultBlob, buildFilename(item)));
    return;
  }

  const zip = new JSZip();
  items.forEach((item) => zip.file(buildFilename(item), item.resultBlob));
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, filename);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function buildFilename(item) {
  const index = state.items.indexOf(item) + 1;
  const stem = sanitizeFilename(item.file.name.replace(/\.[^.]+$/, '')) || `clothing-${index}`;
  return `${String(index).padStart(2, '0')}-${stem}.${item.resultExt || 'png'}`;
}

function clearScene() {
  revokeUrl(state.sceneUrl);
  state.sceneFile = null;
  state.sceneUrl = '';
  renderScene();
}

function clearBatch() {
  state.items.forEach((item) => {
    revokeUrl(item.url);
    revokeUrl(item.resultUrl);
    revokeUrl(item.watermarkedUrl);
  });
  state.items = [];
  updateProgress(0, 0, '待生成');
  clearWatermarkSection();
  renderAll();
}

function clearAll() {
  clearScene();
  clearBatch();
  toast('已清空');
}

function setControlsDisabled(disabled) {
  el.generateBtn.disabled = disabled;
  el.cancelBtn.disabled = !disabled;
  el.clearAll.disabled = disabled;
  el.removeScene.disabled = disabled;
  el.removeBatch.disabled = disabled;
  el.openSettings.disabled = disabled;
}

function fillSettingsForm() {
  el.apiKeyInput.value = state.settings.apiKey;
  state.settings.model = normalizeModel(state.settings.model);
  el.modelInput.value = state.settings.model;
  state.settings.quality = normalizeQuality(state.settings.quality);
  state.settings.size = normalizeSize(state.settings.size);
  el.qualityInput.value = state.settings.quality;
  el.sizeInput.value = state.settings.size;
}

function readSettingsForm() {
  state.settings = {
    apiKey: el.apiKeyInput.value.trim(),
    model: normalizeModel(el.modelInput.value),
    quality: normalizeQuality(el.qualityInput.value),
    size: normalizeSize(el.sizeInput.value)
  };
}

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
}

function normalizeApiKey(value) {
  const trimmed = value.trim();
  return trimmed.toLowerCase().startsWith('bearer ') ? trimmed : `Bearer ${trimmed}`;
}

function normalizeModel(model) {
  return ['gpt-image-2.6', 'nano-banana-3'].includes(model) ? model : DEFAULT_SETTINGS.model;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`图片读取失败：${file.name || '未命名文件'}`));
    reader.readAsDataURL(file);
  });
}

function aspectRatioForSize(size) {
  if (size.includes('1536x1024') || size.includes('2048x1152') || size.includes('3840x2160')) return '16:9';
  if (size.includes('1024x1536') || size.includes('2160x3840')) return '9:16';
  return '1:1';
}

function imageSizeForSize(size) {
  if (size.startsWith('2048') || size.startsWith('3840') || size.startsWith('2160')) return '2K';
  return '1K';
}

function normalizeQuality(quality) {
  return VALID_QUALITIES.has(quality) ? quality : DEFAULT_SETTINGS.quality;
}

function normalizeSize(size) {
  return VALID_SIZES.has(size) ? size : DEFAULT_SETTINGS.size;
}

function createId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isImageFile(file) {
  return ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** power).toFixed(power ? 1 : 0)} ${units[power]}`;
}

function dataUrlToBlob(value) {
  const match = /^data:([^;,]+);base64,(.*)$/i.exec(value);
  const mimeType = match?.[1] || 'image/png';
  const base64 = match?.[2] || value;
  return {
    blob: base64ToBlob(base64, mimeType),
    ext: extensionFromMime(mimeType)
  };
}

async function imageUrlToBlob(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`图片 URL 下载失败：HTTP ${response.status}`);
  const blob = await response.blob();
  const mimeType = blob.type || 'image/png';
  return {
    blob,
    ext: extensionFromMime(mimeType)
  };
}

function base64ToBlob(base64, mimeType) {
  const normalized = base64.includes(',') ? base64.split(',').pop() : base64;
  const byteCharacters = atob(normalized);
  const byteArrays = [];
  for (let offset = 0; offset < byteCharacters.length; offset += 1024) {
    const slice = byteCharacters.slice(offset, offset + 1024);
    const byteNumbers = Array.from(slice, (char) => char.charCodeAt(0));
    byteArrays.push(new Uint8Array(byteNumbers));
  }
  return new Blob(byteArrays, { type: mimeType });
}

function extensionFromMime(mimeType) {
  if (mimeType.includes('jpeg')) return 'jpg';
  if (mimeType.includes('webp')) return 'webp';
  return 'png';
}

function sanitizeFilename(name) {
  return name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').slice(0, 70);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function revokeUrl(url) {
  if (url) URL.revokeObjectURL(url);
}

function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.toast.classList.remove('show'), 2200);
}
