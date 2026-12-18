const { app, BrowserWindow, ipcMain, dialog, protocol, net, screen, Tray, Menu, nativeImage, globalShortcut, session, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');

const { anchoredBounds } = require('./bounds.cjs');
const APP_ROOT = path.resolve(__dirname, '..');
const { APP_ICONS, resolveAppIconPaths } = require('./app-icons.cjs');
const {loadConfig, saveConfig, languages} = require('./config.cjs');
const {translate} = require('./i18n.cjs');
const {llamaServerName, ttsLauncherNames, ttsLaunchSpec, ttsPickerExtensions, ollamaCandidates} = require('./launchers.cjs');
const tr = key => translate(loadConfig().uiLang, key);
let refreshTray = () => {};
let geometryTimer;
let geometry;
let resizing = false;
const lockedSize = { pet: { width: 420, height: 620 }, control: { width: 460, height: 640 } };
const getLockedSize = (win) => (win === controlWindow ? lockedSize.control : lockedSize.pet);
function isOnTouchDisplay(win) {
  if (!win || win.isDestroyed()) return false;
  try {
    const d = screen.getDisplayMatching(win.getBounds());
    const primaryId = screen.getPrimaryDisplay().id;
    // Electron on Windows often reports touchSupport='unknown' for USB HID secondary touchscreens (e.g. HYTE Y70 Touch);
    // treat both explicit touchSupport='available' and (on Windows) portrait secondary displays as touch-ready.
    return d.touchSupport === 'available' ||
      (process.platform === 'win32' && d.id !== primaryId && d.bounds.height > d.bounds.width);
  } catch {
    return false;
  }
}
let controlPanelHeight = 640;
function applyTouchControlHeight() {
  if (!controlWindow || controlWindow.isDestroyed() || !isOnTouchDisplay(controlWindow)) return;
  const b = controlWindow.getBounds();
  const work = screen.getDisplayMatching(b).workArea;
  const targetH = Math.max(110, Math.min(640, Math.min(work.height, Math.round(controlPanelHeight))));
  if (Math.abs(b.height - targetH) <= 2) return;
  const bottom = b.y + b.height;
  const nextY = Math.max(work.y, Math.min(bottom - targetH, work.y + work.height - targetH));
  const next = { x: b.x, y: nextY, width: lockedSize.control.width, height: targetH };
  lockedSize.control.height = targetH;
  controlWindow.setBounds(next);
  requestFrameStrip([controlWindow]);
}
function syncPetTouchMode() {
  if (state.gameMode) return;
  for (const win of [petWindow, controlWindow]) {
    if (win && !win.isDestroyed() && isOnTouchDisplay(win)) {
      // On touchscreens (e.g. HYTE Y70 Touch), finger taps have no prior hover event;
      // keeping ignore-mouse off ensures both character and control panel respond on first tap.
      win.setIgnoreMouseEvents(false);
    }
  }
  applyTouchControlHeight();
}
function notifyResize(ok) {
  if (resizing && controlWindow && !controlWindow.isDestroyed()) {
    controlWindow.webContents.send('resize-saved', ok);
  }
  resizing = false;
}
function queueBounds(win, knownRect) {
  const {x, y} = knownRect || win.getBounds();
  geometry = win === controlWindow
    ? {...geometry, controlX:x, controlY:y}
    : {...geometry, windowWidth: lockedSize.pet.width, windowHeight: lockedSize.pet.height, windowX: x, windowY: y };
  clearTimeout(geometryTimer);
  geometryTimer = setTimeout(flushBounds, 350);
}
function flushBounds() {
  if (!geometry) return;
  try {
    saveConfig(geometry);
    notifyResize(true);
    syncPetTouchMode();
  } catch (err) {
    console.error('Window settings', err);
    notifyResize(false);
  }
  geometry = null;
}
const HISTORY_PATH = path.join(APP_ROOT, 'chat-history.json');
const MEMORY_PATH = path.join(APP_ROOT, 'memory.json');
const AUDIO_CACHE_DIR = path.join(APP_ROOT, 'audio-cache');
const ICON_ICO = path.join(APP_ROOT, 'assets', 'aemeath-avatar.ico');
const ICON_PNG = path.join(APP_ROOT, 'assets', 'aemeath-avatar.png');

function toPetFileUrl(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  return `pet-file://local/${encodeURI(normalized)}`;
}

function applyDockIcon(iconId) {
  if (process.platform !== 'darwin' || !app.dock) return;
  try {
    app.dock.setIcon(resolveAppIconPaths(APP_ROOT, iconId).png);
  } catch (err) {
    console.error('Failed to update dock icon:', err);
  }
}

function applyAppIcon(iconId) {
  const paths = resolveAppIconPaths(APP_ROOT, iconId);
  const trayPath = fs.existsSync(paths.png) ? paths.png : ICON_PNG;
  const winPath = process.platform === 'win32' && fs.existsSync(paths.ico) ? paths.ico : trayPath;
  if (tray && typeof tray.setImage === 'function' && fs.existsSync(trayPath)) {
    try {
      tray.setImage(nativeImage.createFromPath(trayPath).resize({ width: 32, height: 32 }));
    } catch (err) {
      console.error('Failed to update tray icon:', err);
    }
  }
  if (process.platform === 'darwin') applyDockIcon(iconId);
  if (process.platform !== 'darwin' && fs.existsSync(winPath)) {
    try {
      const winImg = nativeImage.createFromPath(winPath);
      if (controlWindow && !controlWindow.isDestroyed() && typeof controlWindow.setIcon === 'function') {
        controlWindow.setIcon(winImg);
      }
      if (petWindow && !petWindow.isDestroyed() && typeof petWindow.setIcon === 'function') {
        petWindow.setIcon(winImg);
      }
    } catch (err) {
      console.error('Failed to update window icon:', err);
    }
  }
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.aemeath.desktop.pet');
}

const JSON_FORMAT_SUFFIX = {
  ko: '\n한국어 구어체로만 대답하고 아래 JSON 형식만 반환해. expression과 motion은 목록에서 하나씩 선택해. {"speech":"대답","subtitle":"","expression":"normal, smile, happy, wink, angry, sad, surprised, tsun, star, heart","motion":"none, wave, nod, tilt, happy, shy, stretch"}',
  ja: '\n\n【言語と出力形式（厳守）】\n・speech は必ず自然な日本語（ひらがな・カタカナ・日本の漢字）のみで書くこと。英語の単語（digital ghost 等）・中国語の表現（好好 等）・アンダースコアの混入は厳禁。外来語は必ずカタカナ（例：デジタルゴースト）にすること。\n・マークダウン記法は使わず、次の純粋なJSONオブジェクトのみを返してください：{"speech":"日本語のセリフ","subtitle":"","expression":"normal, smile, happy, wink, angry, sad, surprised, tsun, star, heart から1つ選択","motion":"none, wave, nod, tilt, happy, shy, stretch から1つ選択"}',
  zh: '\n\n【語言與輸出格式（嚴守）】\n・speech 必須完全使用自然的繁體中文口語，嚴禁混雜英文或日文單字。\n・請勿使用 markdown 程式碼區塊，只回傳純 JSON 物件：{"speech":"中文回覆台詞","subtitle":"","expression":"從 normal, smile, happy, wink, angry, sad, surprised, tsun, star, heart 中選一個","motion":"從 none, wave, nod, tilt, happy, shy, stretch 中選一個"}',
  en: '\n\n[Language & Output Format]\n- Write speech strictly in natural English only. Never mix Japanese or Chinese words.\n- Return ONLY a raw JSON object without markdown fences: {"speech":"English reply","subtitle":"","expression":"one of normal, smile, happy, wink, angry, sad, surprised, tsun, star, heart","motion":"one of none, wave, nod, tilt, happy, shy, stretch"}'
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pet-file',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);


let tray = null;
let trayMenu = null;
let ollamaChild = null;
let isQuitting = false;
let forceQuit = false;
let farewellTimer = null;

function beginGracefulQuit() {
  if (forceQuit || !controlWindow || controlWindow.isDestroyed()) {
    forceQuit = true;
    app.quit();
    return;
  }
  if (isQuitting) {
    // Clicking Quit a second time forces immediate exit
    forceQuit = true;
    if (farewellTimer) clearTimeout(farewellTimer);
    app.quit();
    return;
  }
  isQuitting = true;
  if (state.petHidden || state.appHidden) { forceQuit = true; app.quit(); return; }
  controlWindow.webContents.setBackgroundThrottling?.(false);
  controlWindow.webContents.send('pet-farewell');
  farewellTimer = setTimeout(() => {
    forceQuit = true;
    app.quit();
  }, 8500);
}

function loadMemory() {
  try {
    if (fs.existsSync(MEMORY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MEMORY_PATH, 'utf-8').replace(/^\uFEFF/, ''));
      const affection = Math.max(0, Math.min(100, Number(parsed.affection ?? 100)));
      const facts = Array.isArray(parsed.facts) ? parsed.facts.slice(0, 15) : [];
      return { affection, facts };
    }
  } catch (err) {
    console.error('Failed to load memory.json:', err);
  }
  return { affection: 100, facts: [] };
}

function saveMemory(state) {
  const clean = {
    affection: Math.max(0, Math.min(100, Math.round(Number(state.affection ?? 100)))),
    facts: Array.isArray(state.facts) ? state.facts.slice(0, 15) : []
  };
  fs.writeFileSync(MEMORY_PATH, JSON.stringify(clean, null, 2), 'utf-8');
  return clean;
}

function addMemoryFact(text) {
  const cleanText = String(text || '').trim().slice(0, 40);
  const mem = loadMemory();
  if (!cleanText) return mem;
  if (mem.facts.some((f) => f.text === cleanText)) return mem;
  mem.facts.unshift({ id: `m-${Date.now().toString(36)}`, text: cleanText, createdAt: Date.now() });
  return saveMemory(mem);
}

function getAffectionLevelText(affection, lang) {
  const lv = affection >= 80 ? 5 : affection >= 60 ? 4 : affection >= 40 ? 3 : affection >= 20 ? 2 : 1;
  if (lang === 'zh') return `好感度Lv.${lv}(${affection}/100)`;
  if (lang === 'ko') return `호감도 Lv.${lv} (${affection}/100)`;
  if (lang === 'en') return `Affection Lv.${lv} (${affection}/100)`;
  return `好感度Lv.${lv}(${affection}/100)`;
}

function loadHistory() {
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8').replace(/^\uFEFF/, ''));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('Failed to load chat-history.json:', err);
  }
  return [];
}

function saveHistory(list) {
  const trimmed = list.slice(0, 300);
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(trimmed, null, 2), 'utf-8');
  return trimmed;
}

function removeCachedAudio(audioFile) {
  if (!audioFile) return;
  try {
    const safeName = path.basename(audioFile);
    const full = path.join(AUDIO_CACHE_DIR, safeName);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore
  }
}

function getAudioCacheStats() {
  if (!fs.existsSync(AUDIO_CACHE_DIR)) return { count: 0, totalBytes: 0, totalMB: 0 };
  let count = 0;
  let totalBytes = 0;
  try {
    for (const name of fs.readdirSync(AUDIO_CACHE_DIR)) {
      if (!/\.wav$/i.test(name)) continue;
      const stat = fs.statSync(path.join(AUDIO_CACHE_DIR, name));
      count++;
      totalBytes += stat.size;
    }
  } catch {
    // ignore
  }
  return { count, totalBytes, totalMB: Math.round((totalBytes / (1024 * 1024)) * 10) / 10 };
}

function cleanupAudioCache(clearAll = false) {
  const cfg = loadConfig();
  const maxDays = Number(cfg.audioCacheMaxDays ?? 7);
  const maxBytes = Math.max(10, Number(cfg.audioCacheMaxMB ?? 200)) * 1024 * 1024;
  const now = Date.now();
  let removed = 0;
  const removedNames = new Set();

  if (fs.existsSync(AUDIO_CACHE_DIR)) {
    const files = [];
    try {
      for (const name of fs.readdirSync(AUDIO_CACHE_DIR)) {
        if (!/\.wav$/i.test(name)) continue;
        if (
          (name.startsWith('farewell-') ||
            name.startsWith('react-') ||
            name.startsWith('outfit-') ||
            name.startsWith('enter-')) &&
          !clearAll
        ) {
          continue;
        }
        const full = path.join(AUDIO_CACHE_DIR, name);
        const stat = fs.statSync(full);
        files.push({ name, full, mtimeMs: stat.mtimeMs, size: stat.size });
      }
    } catch {
      // ignore
    }

    // Oldest first
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);

    // 1. Delete all or expired files
    const kept = [];
    for (const f of files) {
      const expired = maxDays > 0 && now - f.mtimeMs > maxDays * 86400 * 1000;
      if (clearAll || expired) {
        try {
          fs.unlinkSync(f.full);
          removed++;
          removedNames.add(f.name);
        } catch {
          // ignore
        }
      } else {
        kept.push(f);
      }
    }

    // 2. Enforce total size cap (delete oldest until within maxBytes)
    if (!clearAll) {
      let totalSize = kept.reduce((acc, f) => acc + f.size, 0);
      for (const f of kept) {
        if (totalSize <= maxBytes) break;
        try {
          fs.unlinkSync(f.full);
          totalSize -= f.size;
          removed++;
          removedNames.add(f.name);
        } catch {
          // ignore
        }
      }
    }
  }

  // Sync history entries (keep text, clear audioFile pointer for removed WAVs)
  let list = loadHistory();
  if (removedNames.size > 0 || clearAll) {
    let changed = false;
    for (const entry of list) {
      if (entry.audioFile && (clearAll || removedNames.has(path.basename(entry.audioFile)))) {
        delete entry.audioFile;
        changed = true;
      }
    }
    if (changed) list = saveHistory(list);
  }

  const stats = getAudioCacheStats();
  return { removed, totalMB: stats.totalMB, history: list };
}

const {visibility, stageConfig, dockBounds, characterMenu} = require('./windows.cjs');
const {startFullscreenWatch} = require('./fullscreen-watch.cjs');
let petWindow, controlWindow, menuHostWindow;
let petAnchor = null;
function syncPetAnchor(rect) {
  if (!rect) return;
  petAnchor = {
    cx: rect.x + rect.width / 2,
    bottom: rect.y + rect.height
  };
}
const state = {version:0, gameMode:false, appHidden:false, controlVisible:true, petHidden:false, alwaysOnTop:true};
let manualGameMode = false;
let autoGameMode = false;
let stopFullscreenWatch = () => {};
let hideTimer;
let stageReady = false;
const pendingCommands = [];
function sendStage(command) {
  if (!stageReady) pendingCommands.push(command);
  else petWindow.webContents.send('stage-command', command);
}
function publish() {
  if (forceQuit || petWindow.isDestroyed() || controlWindow.isDestroyed()) return;
  state.version++;
  state.active = petWindow.isVisible() && !petWindow.isMinimized() && !state.appHidden && !state.petHidden;
  for (const win of [petWindow, controlWindow]) win.webContents.send('runtime', state);
}
function restore(win) {
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.showInactive();
}
function reassertTopmost() {
  if (!state.alwaysOnTop) return;
  for (const win of [petWindow, controlWindow]) {
    if (win && !win.isDestroyed() && (!win.isVisible || win.isVisible())) {
      win.setAlwaysOnTop(true, 'screen-saver');
      if (typeof win.moveTop === 'function') win.moveTop();
    }
  }
}
function syncWindows(fade = false) {
  clearTimeout(hideTimer);
  const visible = visibility(state);
  if (visible.pet) restore(petWindow);
  else if (fade && !state.appHidden) hideTimer = setTimeout(() => {
    if (petWindow && !petWindow.isDestroyed()) petWindow.hide();
  }, 260);
  else petWindow.hide();
  if (visible.control) restore(controlWindow);
  else controlWindow.hide();
  reassertTopmost();
  syncPetTouchMode();
  publish();
  refreshTray();
}
let controlVisibleBeforeGameMode = true;
let gameModeStripTimers = [];
function applyGameMode(enabled) {
  if (enabled && !state.gameMode) {
    controlVisibleBeforeGameMode = state.controlVisible;
  }
  state.gameMode = enabled;
  state.controlVisible = enabled ? false : controlVisibleBeforeGameMode;
  // petWindow stays focusable:false permanently so clicking it + clicking elsewhere never triggers WM_NCACTIVATE!
  controlWindow.setFocusable(!enabled);
  if (enabled) {
    petWindow.setIgnoreMouseEvents(true);
    if (controlWindow.isFocused()) controlWindow.blur();
  } else {
    // Resume forwarded motion until the stage confirms a hit (or keep touchable on touchscreens).
    if (isOnTouchDisplay(petWindow)) {
      petWindow.setIgnoreMouseEvents(false);
    } else {
      petWindow.setIgnoreMouseEvents(true, {forward:true});
    }
    syncPetTouchMode();
  }
  reassertTopmost();
  if (process.platform === 'win32') {
    const targets = [petWindow, controlWindow].filter(w => w && !w.isDestroyed());
    requestFrameStrip(targets, true);
    for (const id of gameModeStripTimers) clearTimeout(id);
    gameModeStripTimers = [80, 320].map(delay =>
      setTimeout(() => {
        const live = [petWindow, controlWindow].filter(w => w && !w.isDestroyed());
        if (live.length) void stripWin32Caption(live).then(() => reassertTopmost());
      }, delay)
    );
  }
}
function persist(patch) {
  const cfg = saveConfig(patch);
  if ('alwaysOnTop' in patch) {
    state.alwaysOnTop = cfg.alwaysOnTop;
    for (const win of [petWindow, controlWindow]) win.setAlwaysOnTop(state.alwaysOnTop, 'screen-saver');
  }
  if ('petHidden' in patch) {
    state.petHidden = cfg.petHidden;
    if (state.petHidden && !state.gameMode) state.controlVisible = true;
  }
  if ('gameMode' in patch) {
    manualGameMode = Boolean(cfg.gameMode);
    autoGameMode = false;
    if (cfg.gameMode !== state.gameMode) applyGameMode(cfg.gameMode);
  }
  if ('appIcon' in patch) applyAppIcon(cfg.appIcon);
  if ('petHidden' in patch || 'gameMode' in patch) {
    syncWindows('petHidden' in patch);
  } else {
    publish();
    if ('uiLang' in patch || 'alwaysOnTop' in patch) refreshTray();
  }
  return {...cfg, version:state.version};
}
function tryPersist(patch) {
  try { persist(patch); }
  catch (err) {
    console.error(err);
    // A read-only configuration must never lock the user out of the controls.
    if (state.gameMode && patch.gameMode === false) {
      applyGameMode(false);
      syncWindows();
    }
    controlWindow.webContents.send('stage-event',{type:'saveError'});
    refreshTray();
  }
}
function redock() {
  const pet = petWindow.getBounds();
  const bounds = dockBounds(pet,screen.getDisplayMatching(pet).workArea);
  controlWindow.setBounds(bounds);
  queueBounds(controlWindow);
}
function recoverDisplays() {
  if (!petWindow || petWindow.isDestroyed() || !controlWindow || controlWindow.isDestroyed()) return;
  const pet = petWindow.getBounds();
  const petWork = screen.getDisplayMatching(pet).workArea;
  const cx = pet.x + pet.width / 2;
  // Only rescue petWindow if her visible body center is actually off-screen (e.g. monitor unplugged);
  // never shove her inward from a corner when invisible transparent side padding overhangs the edge.
  const petOffScreen =
    cx < petWork.x + 60 ||
    cx > petWork.x + petWork.width - 60 ||
    pet.y + pet.height < petWork.y + 80 ||
    pet.y > petWork.y + petWork.height - 60;
  if (petOffScreen) {
    const nextPet = anchoredBounds(pet, lockedSize.pet.width, lockedSize.pet.height, petWork);
    lockedSize.pet = { width: nextPet.width, height: nextPet.height };
    petWindow.setBounds(nextPet);
    syncPetAnchor(nextPet);
  }
  const rect = controlWindow.getBounds();
  const work = screen.getDisplayMatching(rect).workArea;
  if (rect.x < work.x || rect.y < work.y || rect.x + rect.width > work.x + work.width ||
      rect.y + rect.height > work.y + work.height) redock();
}
function toggleControl() {
  if (state.gameMode) return revealWindow();
  state.controlVisible = state.appHidden || !state.controlVisible;
  state.appHidden = false;
  if (state.controlVisible) recoverDisplays();
  syncWindows();
}
function revealWindow() {
  if (state.gameMode) {
    tryPersist({gameMode:false});
    if (state.gameMode) return;
  }
  state.appHidden = false;
  state.controlVisible = true;
  recoverDisplays();
  syncWindows();
}
function getMenuHostWindow() {
  if (menuHostWindow && !menuHostWindow.isDestroyed()) return menuHostWindow;
  const pt = typeof screen.getCursorScreenPoint === 'function' ? screen.getCursorScreenPoint() : { x: 0, y: 0 };
  menuHostWindow = new BrowserWindow({
    x: pt.x,
    y: pt.y,
    width: 1,
    height: 1,
    title: '',
    frame: false,
    transparent: true,
    roundedCorners: false,
    autoHideMenuBar: true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    show: false,
    opacity: 0,
    backgroundColor: '#00000000'
  });
  menuHostWindow.setAlwaysOnTop(true, 'screen-saver');
  menuHostWindow.setIgnoreMouseEvents(true);
  return menuHostWindow;
}
function createTray() {
  const trayPath = resolveAppIconPaths(APP_ROOT, loadConfig().appIcon).png;
  const icon = fs.existsSync(trayPath)
    ? nativeImage.createFromPath(trayPath).resize({ width: 32, height: 32 })
    : nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVQ4T2NkoBAwUqifYdQAhtEwYGBg+M/AwHCfgYHhP0mG/2dgYHjAwMDwnSTD/zMwMDxgYGD4T5Lh/xkYGB4wMDB8J8nw/wwMDA8YGBj+k2T4aBgMBgAAo4sQ8Z0M9Y0AAAAASUVORK5CYII='
      );
  tray = new Tray(icon);


  const updateMenu = () => {
    const cfg = loadConfig();
    const tr = key => translate(cfg.uiLang, key);
    tray.setToolTip(tr('title'));
    const menu = Menu.buildFromTemplate([
      {
        label: tr(cfg.petHidden ? 'showPet' : 'hidePet'),
        click: () => {
          state.appHidden = false;
          tryPersist({petHidden: !state.petHidden});
        }
      },
      {
        label: tr('gameMode') + '  Alt+Shift+G',
        type: 'checkbox',
        checked: state.gameMode,
        click: item => tryPersist({gameMode:item.checked})
      },
      {
        label: tr('panel'),
        click: toggleControl
      },
      {
        label: tr('top'),
        type: 'checkbox',
        checked: Boolean(cfg.alwaysOnTop),
        click: item => tryPersist({alwaysOnTop:item.checked})
      },
      {
        label: tr('reset'),
        click: () => {
          if (!controlWindow) return;
          const workArea = screen.getPrimaryDisplay().workArea;
          const { width: w, height: h } = lockedSize.pet;
          const next = { x: workArea.x + workArea.width - w - 24, y: workArea.y + workArea.height - h - 12, width: w, height: h };
          petWindow.setBounds(next);
          syncPetAnchor(next);
          queueBounds(petWindow);
        }
      },
      { type: 'separator' },
      {
        label: tr('start'),
        click: () => startLocalLlm()
      },
      {
        label: tr('stop'),
        click: () => stopLocalLlm()
      },
      {
        label: tr('tts'),
        click: () => launchGptSovitsApi()
      },
      { type: 'separator' },
      {
        label: tr('quit'),
        click: () => beginGracefulQuit()
      }
    ]);
    if (process.platform === 'darwin') {
      // macOS does not emit Tray 'click' once a context menu is attached.
      // Keep the menu for right-click so a left click can still toggle the panel.
      trayMenu = menu;
    } else {
      tray.setContextMenu(menu);
    }
  };

  refreshTray = updateMenu;
  updateMenu();
  tray.on('click', () => state.gameMode || state.appHidden || state.petHidden || controlWindow.isMinimized() ? revealWindow() : toggleControl());
  if (process.platform === 'darwin') {
    tray.on('right-click', () => {
      if (trayMenu) tray.popUpContextMenu(trayMenu);
    });
  }
}

const LLAMA_CPP_DIR = process.env.LLAMA_CPP_DIR || '';
const LLAMA_SERVER_EXE = LLAMA_CPP_DIR ? path.join(LLAMA_CPP_DIR, 'llama-cpp', llamaServerName()) : '';
const LLAMA_MODEL_PATH = LLAMA_CPP_DIR ? path.join(LLAMA_CPP_DIR, 'models', 'model.gguf') : '';

function isCloudLlmUrl(urlStr) {
  const s = String(urlStr || '').trim();
  return /^https?:\/\//i.test(s) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(s);
}

function startLocalLlm() {
  const cfg = loadConfig();
  if (isCloudLlmUrl(cfg.llmUrl)) {
    return { ok: true };
  }
  const wantsLlamaServer = (cfg.llmUrl || '').includes(':8088');

  try {
    if (wantsLlamaServer) {
      if (!LLAMA_CPP_DIR) {
        return {
          ok: false,
          error: tr('dir')
        };
      }
      if (!fs.existsSync(LLAMA_SERVER_EXE)) {
        return { ok: false, error: tr('exe') + ` · ${LLAMA_SERVER_EXE}` };
      }
      if (!fs.existsSync(LLAMA_MODEL_PATH)) {
        return { ok: false, error: tr('model') + ` · ${LLAMA_MODEL_PATH}` };
      }

      const args = [
        '-m', LLAMA_MODEL_PATH,
        '--host', '127.0.0.1',
        '--port', '8088',
        '--fit', 'on',
        '--fit-target', '4096',
        '--load-mode', 'mmap',
        '-fa', 'on',
        '-c', '4096',
        '-np', '1',
        '--jinja',
        '--reasoning', 'off',
        '--reasoning-budget', '0',
        '-t', '8',
        '--temp', '0.55',
        '--top-k', '20',
        '--top-p', '0.9',
        '--min-p', '0',
        '--repeat-penalty', '1.05'
      ];
      const child = spawn(LLAMA_SERVER_EXE, args, {
        cwd: LLAMA_CPP_DIR,
        windowsHide: true,
        detached: true,
        stdio: 'ignore'
      });
      child.on('error', () => {});
      child.unref();
      ollamaChild = child;
      return { ok: true };
    }

    const ollamaExe = ollamaCandidates().find((candidate) => fs.existsSync(candidate));
    const cmd = ollamaExe || 'ollama';
    const child = spawn(cmd, ['serve'], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore'
    });
    child.on('error', () => {});
    child.unref();
    ollamaChild = child;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: tr('startError') + ` · ${err.message}` };
  }
}

function stopLocalLlm() {
  const cfg = loadConfig();
  const useLlamaServer = (cfg.llmUrl || '').includes(':8088');
  try {
    if (ollamaChild && ollamaChild.pid) {
      try {
        process.kill(ollamaChild.pid);
      } catch {
        // ignore
      }
      ollamaChild = null;
    }
    if (process.platform === 'win32') {
      const targetExe = useLlamaServer ? 'llama-server.exe' : 'ollama.exe';
      const killer = spawn('taskkill', ['/IM', targetExe, '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      killer.on('error', () => {});
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: tr('stopError') + ` · ${err.message}` };
  }
}

function spawnTtsLauncher(spec, cwd, env) {
  const child = spawn(spec.command, spec.args, {cwd, env, detached: true, stdio: 'ignore'});
  // Electron is a GUI app, so a missing launcher must surface in the app rather
  // than as an unhandled 'error' event in the main process.
  if (child && typeof child.on === 'function') {
    child.on('error', (err) => console.error('TTS launcher failed:', err.message));
  }
  if (child && typeof child.unref === 'function') child.unref();
  return child;
}

function launchGptSovitsApi() {
  const cfg = loadConfig();
  const activeProfile = Array.isArray(cfg.ttsProfiles)
    ? cfg.ttsProfiles.find((p) => p.id === cfg.activeTtsId) || cfg.ttsProfiles[0]
    : null;
  const dir = cfg.gptSovitsDir;
  const customScript = activeProfile && typeof activeProfile.launchScript === 'string'
    ? activeProfile.launchScript.trim()
    : '';
  const env = { ...process.env };
  try {
    if (dir && fs.statSync(dir).isDirectory()) env.GPT_SOVITS_DIR = dir;
  } catch {
    // Missing or inaccessible installation.
  }

  if (customScript && fs.existsSync(customScript)) {
    const cwd = dir && fs.existsSync(dir) ? dir : path.dirname(customScript);
    spawnTtsLauncher(ttsLaunchSpec(customScript), cwd, env);
    return { ok: true };
  }

  if (dir) {
    try {
      if (fs.statSync(dir).isDirectory()) {
        for (const scriptName of ttsLauncherNames()) {
          const launcher = path.join(dir, scriptName);
          if (fs.existsSync(launcher)) {
            spawnTtsLauncher(ttsLaunchSpec(launcher), dir, env);
            return { ok: true };
          }
        }
      }
    } catch {
      // Missing or inaccessible installation. Fall through to default launcher.
    }
  }
  if (process.platform !== 'win32') return { ok: false, error: tr('missingScript') };
  const batPath = path.join(APP_ROOT, 'start-gpt-sovits-api.bat');
  if (!fs.existsSync(batPath)) {
    return { ok: false, error: tr('missingScript') };
  }
  spawnTtsLauncher(ttsLaunchSpec(batPath), APP_ROOT, env);
  return { ok: true };
}

// Coalesce both windows in one event-loop turn. Only a native style rewrite
// needs another check after a plain setBounds. Never overlap helper processes.
const {stripWin32Caption, warmupFrameWorker, closeFrameWorker} = require('./win32-frame.cjs');
const immediateFrames = new Set();
const delayedFrames = new Set();
let frameTimer;
let checkingFrames = null;

async function flushFrameChecks() {
  if (checkingFrames) return;
  try {
    while (immediateFrames.size) {
      const batch = [...immediateFrames].filter(w => w && !w.isDestroyed());
      immediateFrames.clear();
      if (!batch.length) continue;
      checkingFrames = new Set(batch);
      await stripWin32Caption(batch);
    }
  } catch (err) {
    console.warn('Unable to check Win32 frames', err.stderr || err.message);
  } finally {
    checkingFrames = null;
    if (immediateFrames.size) queueMicrotask(flushFrameChecks);
  }
}

function requestFrameStrip(wins, immediate = true, followUpMs = 60) {
  if (process.platform !== 'win32') return;
  const live = wins.filter(w => w && !w.isDestroyed());
  if (!live.length) return;
  if (immediate) {
    if (!immediateFrames.size) queueMicrotask(flushFrameChecks);
    for (const w of live) immediateFrames.add(w);
  }
  if (followUpMs > 0) {
    for (const w of live) delayedFrames.add(w);
    clearTimeout(frameTimer);
    frameTimer = setTimeout(() => {
      for (const pending of delayedFrames) immediateFrames.add(pending);
      delayedFrames.clear();
      void flushFrameChecks();
    }, followUpMs);
  }
}

function guardWindowFrame(win) {
  if (process.platform !== 'win32') return;
  win.removeMenu();
  win.setMenuBarVisibility(false);
  const recheck = (delay = 60) => requestFrameStrip([win], false, delay);
  const check = () => requestFrameStrip([win], true, 120);
  const checkAll = () => requestFrameStrip([petWindow, controlWindow], true, 80);
  win.once('ready-to-show', check);
  win.on('show', check);
  win.on('restore', check);
  win.on('focus', checkAll);
  win.on('blur', checkAll);
  // Windows can repaint a non-client caption bar during focus/blur/activation transitions
  // even when GWL_STYLE looks unchanged. Coalesce immediately with SWP_NOACTIVATE.
  win.hookWindowMessage(0x0086 /* WM_NCACTIVATE */, () => {
    if (!checkingFrames?.has(win)) requestFrameStrip([win], true, 60);
  });
  // Only re-strip if GWL_STYLE actually changed.
  win.hookWindowMessage(0x007D /* WM_STYLECHANGED */, wParam => {
    if (!checkingFrames?.has(win) && wParam.readInt32LE() === -16 /* GWL_STYLE */) recheck(60);
  });
}

let resizeStripTimer;
function resizeWindowAnchored(win, nextW, nextH) {
  if (!win) return;
  const bounds = win.getBounds();
  const refCx = win === petWindow && petAnchor ? petAnchor.cx : bounds.x + bounds.width / 2;
  const refBottom = win === petWindow && petAnchor ? petAnchor.bottom : bounds.y + bounds.height;
  const display = screen.getDisplayNearestPoint({
    x: Math.round(refCx),
    y: Math.round(refBottom - bounds.height / 2)
  });
  const work = display.workArea;
  if (win === petWindow && petAnchor) {
    const reqW = Math.max(210, Math.round(nextW));
    const reqH = Math.max(310, Math.round(nextH));
    // Character occupies center ~60% of the transparent stage; allow invisible side padding
    // to overhang narrow/vertical displays (e.g. HYTE Y70 Touch) instead of capping scale early.
    const fit = Math.min(1, (work.width * 1.65) / reqW, work.height / reqH);
    const width = Math.max(1, Math.floor(reqW * fit + 1e-6));
    const height = Math.max(1, Math.floor(reqH * fit + 1e-6));
    const clampedCx = Math.max(work.x + 80, Math.min(petAnchor.cx, work.x + work.width - 80));
    const x = Math.round(clampedCx - width / 2);
    const y = Math.max(work.y, Math.min(Math.round(petAnchor.bottom - height), work.y + work.height - height));
    lockedSize.pet = { width, height };
    win.setBounds({ x, y, width, height });
  } else {
    const next = anchoredBounds(bounds, nextW, nextH, work);
    if (win === petWindow) lockedSize.pet = { width: next.width, height: next.height };
    win.setBounds(next);
  }
  queueBounds(win);
  if (process.platform === 'win32') {
    clearTimeout(resizeStripTimer);
    resizeStripTimer = setTimeout(() => { if (!win.isDestroyed()) void stripWin32Caption([win]); }, 80);
  }
}

function installApplicationMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  // macOS routes the standard editing and quit shortcuts through the application
  // menu. With no menu there is no Cmd+C/V/X/A/Z or Cmd+Q in any text field.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Aemeath',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ]));
}

function createWindow() {
  warmupFrameWorker?.();
  const cfg = loadConfig();
  const workArea = screen.getPrimaryDisplay().workArea;
  const w = cfg.windowWidth || 420;
  const h = cfg.windowHeight || 620;
  const x = typeof cfg.windowX === 'number' ? cfg.windowX : workArea.x + workArea.width - w - 24;
  const y = typeof cfg.windowY === 'number' ? cfg.windowY : workArea.y + workArea.height - h - 12;

  const display = screen.getDisplayNearestPoint({x: Math.round(x + w / 2), y: Math.round(y + h / 2)});
  const initial = anchoredBounds({x, y, width:w, height:h}, w, h, display.workArea);
  lockedSize.pet = { width: initial.width, height: initial.height };
  syncPetAnchor(initial);
  installApplicationMenu();

  const initIcon = resolveAppIconPaths(APP_ROOT, cfg.appIcon);
  const options = {
    ...initial,
    title: '',
    icon: process.platform === 'win32' && fs.existsSync(initIcon.ico)
      ? initIcon.ico
      : (fs.existsSync(initIcon.png) ? initIcon.png : ICON_PNG),
    transparent: true,
    frame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: Boolean(cfg.alwaysOnTop),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  };
  state.petHidden = cfg.petHidden;
  state.alwaysOnTop = !!cfg.alwaysOnTop;
  const dock = dockBounds(initial, display.workArea);
  if (Number.isFinite(cfg.controlX) && Number.isFinite(cfg.controlY)) {
    const saved = {x:cfg.controlX,y:cfg.controlY,width:460,height:640};
    Object.assign(dock, anchoredBounds(saved,460,640,screen.getDisplayMatching(saved).workArea));
  }
  petWindow = new BrowserWindow({...options, ...initial, show:false, skipTaskbar: true, focusable: false});
  controlWindow = new BrowserWindow({...options, ...dock, show:false, skipTaskbar: false,
    // Allow Chromium to throttle the hidden Dock by default; temporarily disable only while
    // audio beat detection, TTS lip-sync, or graceful farewell is actively running.
    webPreferences:{...options.webPreferences,backgroundThrottling:true}
  });
  for (const [win, role] of [[petWindow,'pet'],[controlWindow,'control']]) {
    if (state.alwaysOnTop) win.setAlwaysOnTop(true,'screen-saver');
    // A macOS window stays on one Space by default: without this the pet and its
    // panel disappear when the user changes Space. We do not ask for
    // visibleOnFullScreen: Electron implements that by hiding the Dock, which
    // also takes away the menu bar and the Cmd+C/V menu roles the app needs.
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: false, skipTransformProcessType: true});
    }
    win.setIgnoreMouseEvents(true,{forward:true});
    for (const event of ['show','hide','minimize','restore']) win.on(event,publish);
    win.on('close', e => {
      if (!forceQuit) {
        e.preventDefault();
        beginGracefulQuit();
      }
    });
    guardWindowFrame(win);
    // Prevent Windows mixed-DPI display crossing from inflating transparent window size
    let fixingDpi = false;
    win.on('moved', () => {
      if (fixingDpi || win.isDestroyed()) return;
      const size = getLockedSize(win);
      const b = win.getBounds();
      if (Math.abs(b.width - size.width) > 2 || Math.abs(b.height - size.height) > 2) {
        fixingDpi = true;
        try {
          win.setBounds({ x: b.x, y: b.y, width: size.width, height: size.height });
        } finally {
          fixingDpi = false;
        }
      }
    });
    const url = new URL(process.env.VITE_DEV_SERVER_URL || pathToFileURL(path.join(APP_ROOT,'dist','index.html')));
    url.searchParams.set('window',role);
    win.loadURL(url.href);
  }
  manualGameMode = Boolean(cfg.gameMode);
  if (cfg.gameMode) applyGameMode(true);
  syncWindows();
  syncPetTouchMode();
  setTimeout(() => {
    if (process.platform === 'win32' && !petWindow.isDestroyed() && !controlWindow.isDestroyed()) {
      void stripWin32Caption([petWindow, controlWindow]);
    }
  }, 120);
  stopFullscreenWatch();
  stopFullscreenWatch = startFullscreenWatch(isFullscreen => {
    if (forceQuit || !petWindow || petWindow.isDestroyed() || !controlWindow || controlWindow.isDestroyed()) return;
    if (isFullscreen) {
      if (!state.gameMode) {
        autoGameMode = true;
        applyGameMode(true);
        syncWindows();
      }
    } else if (autoGameMode && !manualGameMode) {
      autoGameMode = false;
      applyGameMode(false);
      syncWindows();
    }
  });
  screen.on('display-removed',recoverDisplays);
  screen.on('display-metrics-changed',recoverDisplays);
}
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (controlWindow) revealWindow();
  });
}

app.whenReady().then(() => {
  // Custom protocol to read local PMX & textures safely
  protocol.handle('pet-file', (request) => {
    try {
      const url = new URL(request.url);
      let filePath = decodeURIComponent(url.pathname);
      if (/^\/[A-Za-z]:/.test(filePath)) {
        filePath = filePath.slice(1);
      }
      filePath = path.normalize(filePath);
      if (!fs.existsSync(filePath)) {
        return new Response('File not found: ' + filePath, { status: 404 });
      }
      return net.fetch(pathToFileURL(filePath).toString());
    } catch (err) {
      return new Response('Invalid path: ' + String(err), { status: 400 });
    }
  });

  createWindow();
  createTray();
  applyDockIcon(loadConfig().appIcon);

  // Enable seamless Windows system audio loopback capture for beat reaction (no picker dialog)
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
        return;
      }
    } catch (err) {
      console.error('DisplayMedia handler error:', err);
    }
    callback({});
  });

  // Global hotkeys: Alt+Shift+A (focus chat), Alt+Shift+H (show/hide app), Alt+Shift+G (game mode)
  try {
    globalShortcut.register('Alt+Shift+A', () => {
      if (!controlWindow || controlWindow.isDestroyed()) return;
      revealWindow();
      if (state.gameMode) return;
      controlWindow.focus();
      controlWindow.webContents.send('focus-chat');
    });
    globalShortcut.register('Alt+Shift+G', () => {
      if (!petWindow.isDestroyed() && !controlWindow.isDestroyed()) tryPersist({gameMode:!state.gameMode});
    });
    globalShortcut.register('Alt+Shift+H', () => {
      if (!controlWindow || controlWindow.isDestroyed()) return;
      state.appHidden = !state.appHidden;
      syncWindows();
    });
  } catch (err) {
    console.error('Failed to register global shortcuts:', err);
  }

  // Periodic automatic audio cache cleanup (at startup + every 6 hours)
  cleanupAudioCache(false);
  setInterval(() => cleanupAudioCache(false), 6 * 60 * 60 * 1000);

  const senderWindow = e => BrowserWindow.fromWebContents(e.sender);
  ipcMain.handle('load-config', e => senderWindow(e) === controlWindow ? {...loadConfig(),version:state.version} : stageConfig(loadConfig()));
  ipcMain.handle('save-config', (e,patch) => {
    if (senderWindow(e) !== controlWindow) throw Error('Control only');
    return persist(patch);
  });
  ipcMain.handle('runtime', () => state);
  ipcMain.on('stage-command',(e,command)=>{
    if (senderWindow(e) === controlWindow) sendStage(command);
  });
  ipcMain.on('stage-event',(e,event)=>{
    if (senderWindow(e) !== petWindow) return;
    if (state.gameMode && ['head','face','body'].includes(event.type)) return;
    if (event.type === 'ready') {
      stageReady = true;
      pendingCommands.splice(0).forEach(sendStage);
    }
    controlWindow.webContents.send('stage-event',event);
  });
  ipcMain.on('redock',e=>{ if (senderWindow(e) === controlWindow) redock(); });
  ipcMain.handle('character-menu',e=>{
    if (senderWindow(e) !== petWindow || state.gameMode || !state.active) return;
    const menu = Menu.buildFromTemplate(characterMenu(state,tr,{
      top:alwaysOnTop=>tryPersist({alwaysOnTop}),
      gameMode:gameMode=>tryPersist({gameMode}),
      hide:()=>tryPersist({petHidden:true}),
      toggle:toggleControl,
      reset:()=>sendStage({type:'reset'}),
      hideToTray:()=>{ state.appHidden = true; syncWindows(); }
    }));
    const host = getMenuHostWindow();
    const pt = typeof screen.getCursorScreenPoint === 'function' ? screen.getCursorScreenPoint() : { x: 0, y: 0 };
    host.setBounds({ x: pt.x, y: pt.y, width: 1, height: 1 });
    if (typeof host.show === 'function') host.show();
    else host.showInactive();
    host.focus();
    return new Promise(resolve => menu.popup({
      window: host,
      callback: () => {
        if (host && !host.isDestroyed()) host.hide();
        resolve();
      }
    }));
  });
  ipcMain.on('hide-controls', () => { state.controlVisible = false; syncWindows(); });
  ipcMain.on('hide-window', () => { state.appHidden = true; syncWindows(); });
  ipcMain.on('set-panel-height', (_e, h) => {
    if (!Number.isFinite(h)) return;
    controlPanelHeight = Math.max(110, Math.min(640, Math.round(h)));
    applyTouchControlHeight();
  });
  ipcMain.on('control-bg-active', (e, active) => {
    if (senderWindow(e) !== controlWindow || !controlWindow || controlWindow.isDestroyed()) return;
    controlWindow.webContents.setBackgroundThrottling?.(!active);
  });
  ipcMain.on('set-ignore-mouse', (e, ignore) => {
    const win = senderWindow(e);
    if (state.gameMode && win === petWindow) return;
    // Keep both petWindow and controlWindow directly touchable when placed on a touchscreen display (no hover before touch!)
    if (win && ignore && !state.gameMode && isOnTouchDisplay(win)) {
      win.setIgnoreMouseEvents(false);
      return;
    }
    win?.setIgnoreMouseEvents(!!ignore, {forward:true});
  });
  ipcMain.on('move-window-by', (e, dx, dy) => {
    const win = senderWindow(e);
    if (state.gameMode || !win || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const [x, y] = win.getPosition();
    const size = getLockedSize(win);
    const next = { x: Math.round(x + dx), y: Math.round(y + dy), width: size.width, height: size.height };
    // Always use setBounds with locked logical DIP size instead of setPosition to avoid
    // Electron's Windows mixed-DPI bug where transparent windows grow on every move across 2K/4K displays
    win.setBounds(next);
    if (win === petWindow) {
      syncPetAnchor(next);
    }
    queueBounds(win, next);
  });
  ipcMain.handle('set-window-size', (e, width, height) => {
    if (senderWindow(e) !== petWindow) throw Error('Stage only');
    resizing = true;
    resizeWindowAnchored(petWindow, width, height);
    return {windowWidth:lockedSize.pet.width,windowHeight:lockedSize.pet.height};
  });
  ipcMain.handle('list-displays', () => {
    const displays = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay().id;
    const petBounds = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null;
    const activeId = petBounds ? screen.getDisplayMatching(petBounds).id : primaryId;
    return displays.map((d, idx) => ({
      id: d.id,
      index: idx + 1,
      label: d.label || '',
      width: Math.round(d.bounds.width * d.scaleFactor),
      height: Math.round(d.bounds.height * d.scaleFactor),
      dipWidth: d.bounds.width,
      dipHeight: d.bounds.height,
      scaleFactor: d.scaleFactor,
      primary: d.id === primaryId,
      active: d.id === activeId
    }));
  });
  ipcMain.handle('move-to-display', (_e, displayId) => {
    const target = screen.getAllDisplays().find((d) => d.id === displayId);
    if (!target || !petWindow || petWindow.isDestroyed()) return false;
    const work = target.workArea;

    // 1. Place character & control panel cleanly on target display without overlapping each other
    const isTallPortrait = work.height > work.width && work.height >= 1200;
    const cw = Math.min(460, Math.max(320, work.width));
    const ch = isTallPortrait
      ? Math.max(110, Math.min(640, Math.min(work.height, Math.round(controlPanelHeight))))
      : Math.min(640, Math.max(420, work.height));

    const maxPetH = isTallPortrait ? Math.max(420, work.height - Math.min(ch, 240) - 16) : work.height;
    const fit = Math.min(1, (work.width * 1.65) / lockedSize.pet.width, maxPetH / lockedSize.pet.height);
    const w = Math.max(210, Math.floor(lockedSize.pet.width * fit + 1e-6));
    const h = Math.max(310, Math.floor(lockedSize.pet.height * fit + 1e-6));
    const x = Math.round(work.x + (work.width - w) / 2);
    const y = isTallPortrait
      ? Math.max(work.y, Math.round(work.y + work.height - Math.min(ch, 240) - h - 8))
      : Math.max(work.y, Math.round(work.y + work.height - h - 12));
    const nextPet = { x, y, width: w, height: h };
    lockedSize.pet = { width: w, height: h };
    petWindow.setBounds(nextPet);
    syncPetAnchor(nextPet);
    queueBounds(petWindow);

    // 2. Bring control panel along onto the same display cleanly inside workArea
    let nextCtrl = null;
    if (controlWindow && !controlWindow.isDestroyed()) {
      if (isTallPortrait) {
        nextCtrl = {
          x: Math.round(work.x + (work.width - cw) / 2),
          y: Math.max(work.y, work.y + work.height - ch),
          width: cw,
          height: ch
        };
      } else {
        const docked = dockBounds(nextPet, work, cw, ch);
        nextCtrl = {
          x: Math.max(work.x, Math.min(docked.x, work.x + work.width - cw)),
          y: Math.max(work.y, Math.min(docked.y, work.y + work.height - ch)),
          width: cw,
          height: ch
        };
      }
      lockedSize.control = { width: cw, height: ch };
      controlWindow.setBounds(nextCtrl);
      queueBounds(controlWindow);
    }
    syncPetTouchMode();

    // Re-apply once after Windows processes WM_DPICHANGED across mixed-DPI displays (2K / 4K / Y70)
    setTimeout(() => {
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.setBounds(nextPet);
        syncPetAnchor(nextPet);
        syncPetTouchMode();
        queueBounds(petWindow);
      }
      if (nextCtrl && controlWindow && !controlWindow.isDestroyed()) {
        controlWindow.setBounds(nextCtrl);
        queueBounds(controlWindow);
      }
      reassertTopmost();
      requestFrameStrip([petWindow, controlWindow], true, 60);
    }, 60);
    reassertTopmost();
    requestFrameStrip([petWindow, controlWindow], true, 60);
    return true;
  });
  ipcMain.handle('list-app-icons', () =>
    APP_ICONS.map((item) => ({
      id: item.id,
      code: item.code,
      name: item.name,
      previewUrl: toPetFileUrl(resolveAppIconPaths(APP_ROOT, item.id).png)
    }))
  );

  ipcMain.handle('pick-pmx-file', async () => {
    const result = await dialog.showOpenDialog(controlWindow, {
      title: tr('pmx'),
      filters: [{ name: 'MMD PMX Model', extensions: ['pmx'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('pick-audio-file', async () => {
    const result = await dialog.showOpenDialog(controlWindow, {
      title: tr('audio'),
      filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'ogg'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('pick-gpt-sovits-dir', async () => {
    const result = await dialog.showOpenDialog(controlWindow, {
      title: tr('engineDir'),
      properties: ['openDirectory']
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  ipcMain.handle('pick-tts-script', async () => {
    const result = await dialog.showOpenDialog(controlWindow, {
      title: tr('engineDir'),
      filters: [
        { name: 'Launch Script / Executable', extensions: ttsPickerExtensions() },
        { name: 'All Files', extensions: ['*'] }
      ],
      properties: ['openFile']
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });

  ipcMain.handle('pick-vmd-dir', async () => {
    const result = await dialog.showOpenDialog(controlWindow, {
      title: tr('vmd'),
      properties: ['openDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('list-vmd-files', (_event, dirPath) => {
    const targetDir = dirPath || loadConfig().vmdDir;
    if (!targetDir || !fs.existsSync(targetDir)) return [];
    const results = [];
    const propNameRe = /(mic|mike|prop|weapon|item|マイク|話筒|话筒|麦克风|麥克風|道具|武器|小物)/i;
    const audioExtRe = /\.(mp3|wav|ogg|m4a|flac)$/i;

    const findCompanionPmx = (dir) => {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile() && /\.pm[xd]$/i.test(e.name)) return path.join(dir, e.name);
        }
        for (const e of entries) {
          if (!e.isDirectory()) continue;
          const sub = path.join(dir, e.name);
          try {
            const subEntries = fs.readdirSync(sub, { withFileTypes: true });
            for (const se of subEntries) {
              if (se.isFile() && /\.pm[xd]$/i.test(se.name)) return path.join(sub, se.name);
            }
          } catch {
            // ignore unreadable subfolder
          }
        }
      } catch {
        // ignore
      }
      return undefined;
    };

    const walk = (dir, depth = 0) => {
      if (depth > 2) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      const vmds = [];
      const audios = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && /\.vmd$/i.test(entry.name)) {
          const lower = entry.name.toLowerCase();
          if (lower.includes('camera') || lower === 'cam.vmd' || lower.includes('_cam')) continue;
          try {
            const stat = fs.statSync(full);
            if (stat.size < 512) continue;
            vmds.push({ name: entry.name.replace(/\.vmd$/i, ''), path: full, size: stat.size });
          } catch {
            continue;
          }
        } else if (entry.isFile() && audioExtRe.test(entry.name)) {
          audios.push({ name: entry.name.replace(audioExtRe, ''), path: full });
        }
      }

      if (vmds.length === 0) return;
      const propVmds = vmds.filter((v) => propNameRe.test(v.name));
      const charVmds = vmds.filter((v) => !propNameRe.test(v.name));
      const primaryList = charVmds.length > 0 ? charVmds : vmds;
      const companionPropVmd = charVmds.length > 0 && propVmds.length > 0 ? propVmds[0].path : undefined;
      const companionPropPmx = companionPropVmd ? findCompanionPmx(dir) : undefined;

      for (const item of primaryList) {
        const exactAudio = audios.find((a) => a.name.toLowerCase() === item.name.toLowerCase());
        const audioPath = exactAudio ? exactAudio.path : (audios.length > 0 ? audios[0].path : undefined);
        const entry = { name: item.name, path: item.path };
        if (companionPropPmx && companionPropVmd) {
          entry.propPmxPath = companionPropPmx;
          entry.propVmdPath = companionPropVmd;
        }
        if (audioPath) {
          entry.audioPath = audioPath;
        }
        results.push(entry);
      }
    };
    walk(targetDir, 0);
    return results;
  });

  ipcMain.handle('llm-start', () => startLocalLlm());
  ipcMain.handle('llm-stop', () => stopLocalLlm());

  ipcMain.handle('llm-health', async (_event, llmUrl) => {
    const cfg = loadConfig();
    const base = (llmUrl || cfg.llmUrl || 'http://127.0.0.1:8088/v1').replace(/\/+$/, '');
    if (isCloudLlmUrl(base)) {
      const key = (cfg.llmApiKey || '').trim();
      const hasKey = Boolean(key && key !== 'llama' && key !== 'ollama');
      return { online: hasKey, isCloud: true };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const healthUrl = base.includes(':8088') ? base.replace(/\/v1$/, '') + '/health' : `${base}/models`;
      const res = await fetch(healthUrl, { signal: controller.signal });
      clearTimeout(timer);
      return { online: res.ok, isCloud: false };
    } catch {
      return { online: false, isCloud: false };
    }
  });

  ipcMain.handle('memory-load', () => loadMemory());

  ipcMain.handle('memory-add-fact', (_event, text) => addMemoryFact(text));

  ipcMain.handle('memory-delete-fact', (_event, id) => {
    const mem = loadMemory();
    mem.facts = mem.facts.filter((f) => f.id !== id);
    return saveMemory(mem);
  });

  ipcMain.handle('memory-add-affection', (_event, delta) => {
    const mem = loadMemory();
    mem.affection = Math.max(0, Math.min(100, mem.affection + Number(delta || 0)));
    return saveMemory(mem);
  });

  ipcMain.handle('llm-chat', async (_event, payload) => {
    const cfg = loadConfig();
    const lang = languages.includes(payload.lang) ? payload.lang : cfg.activeLang || 'ja';
    const profile = cfg.langProfiles[lang] || cfg.langProfiles.ja;
    const base = (payload.llmUrl || cfg.llmUrl || 'http://127.0.0.1:8088/v1').replace(/\/+$/, '');
    const model = payload.llmModel || cfg.llmModel || 'local-model';
    const apiKey = payload.llmApiKey || cfg.llmApiKey || 'llama';
    const persona = (payload.systemPrompt || profile.systemPrompt || '').trim();
    const suffix = lang === 'zh' && cfg.zhScript === 'zh-Hans'
      ? '\n用自然简体中文口语回答，仅返回 JSON。expression 和 motion 各选一个。{"speech":"回复","subtitle":"","expression":"normal,smile,happy,wink,angry,sad,surprised,tsun,star,heart","motion":"none,wave,nod,tilt,happy,shy,stretch"}' : JSON_FORMAT_SUFFIX[lang];

    // Ultra-low-token long-term memory injection (~0-200 tokens max, zero extra API calls)
    const mem = loadMemory();
    let memBlock = '';
    if (cfg.longTermMemoryEnabled) {
      const affText = getAffectionLevelText(mem.affection, lang);
      const factLines = mem.facts.length > 0 ? mem.facts.map((f) => f.text).join(' / ') : '';
      if (lang === 'ja') {
        memBlock = `\n[${affText}]${factLines ? ` 記憶: ${factLines}` : ''}\n※重要な好みや事実を新たに知った時だけJSONに任意で "memory":"12字以内のメモ" を追加（普段は空文字）。`;
      } else if (lang === 'ko') {
        memBlock = `\n[${affText}] 기억: ${factLines}\n중요한 새 정보가 있을 때만 JSON의 memory에 12자 이내로 기록해.`;
      } else if (lang === 'zh' && cfg.zhScript === 'zh-Hans') {
        memBlock = `\n[${affText}] 记忆: ${factLines}\n仅在得知重要个人信息时在 JSON 中附带 "memory":"12字以内笔记"。`;
      } else if (lang === 'zh') {
        memBlock = `\n[${affText}]${factLines ? ` 記憶: ${factLines}` : ''}\n※僅在得知重要個人資訊時於JSON附帶 "memory":"12字內筆記"（平時留空）。`;
      } else {
        memBlock = `\n[${affText}]${factLines ? ` Memory: ${factLines}` : ''}\nOnly if you learn an important personal fact, add optional "memory":"short note" in JSON.`;
      }
    }

    const systemPrompt = `${persona}${memBlock}${persona.includes('"expression"') ? '' : suffix}`;
    const history = Array.isArray(payload.history) ? payload.history.slice(-10) : [];

    const messages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...history,
      { role: 'user', content: payload.userText }
    ];

    const cloud = isCloudLlmUrl(base);
    if (cloud && (!apiKey || apiKey === 'llama' || apiKey === 'ollama')) {
      return { ok: false, error: tr('key') };
    }

    const reqBody = cloud
      ? {
          model,
          messages,
          temperature: 0.5,
          max_tokens: 256,
          stream: false
        }
      : {
          model,
          messages,
          temperature: 0.4,
          top_p: 0.85,
          top_k: 20,
          repeat_penalty: 1.05,
          max_tokens: 256,
          chat_template_kwargs: { enable_thinking: false },
          stream: false
        };

    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(reqBody)
      });

      if (!res.ok) {
        const errText = await res.text();
        return { ok: false, error: `LLM HTTP ${res.status}: ${errText}` };
      }

      const data = await res.json();
      const raw = (data?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (!raw) {
        return { ok: false, error: tr('empty') };
      }

      let speech = raw;
      let subtitle = '';
      let expression = 'smile';
      let motion = 'nod';
      let memoryAdded = '';
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]);
          const mainText = parsed.speech || parsed.ja || parsed.zh || parsed.en || parsed.reply;
          if (typeof mainText === 'string' && mainText.trim()) speech = mainText.trim();
          if (typeof parsed.subtitle === 'string') subtitle = parsed.subtitle.trim();
          if (typeof parsed.expression === 'string') expression = parsed.expression.trim();
          if (typeof parsed.motion === 'string') motion = parsed.motion.trim();
          if (cfg.longTermMemoryEnabled && typeof parsed.memory === 'string' && parsed.memory.trim()) {
            memoryAdded = parsed.memory.trim().slice(0, 40);
            addMemoryFact(memoryAdded);
          }
        } catch {
          // fallback to raw text
        }
      }

      // Gently increment affection on each conversation turn
      const updatedMem = loadMemory();
      updatedMem.affection = Math.min(100, updatedMem.affection + 1);
      saveMemory(updatedMem);

      return { ok: true, speech, subtitle, expression, motion, memoryAdded, affection: updatedMem.affection, raw };
    } catch (err) {
      return {
        ok: false,
        error: cloud
          ? tr('cloud') + ` · ${base} · ${err.message}`
          : tr('local') + ` · ${base} · ${err.message}`
      };
    }
  });

  ipcMain.handle('history-list', () => loadHistory());

  ipcMain.handle('history-add', (_event, entry) => {
    const list = loadHistory();
    list.unshift(entry);
    // Clean up audio of pruned entries beyond 300
    if (list.length > 300) {
      for (const old of list.slice(300)) {
        removeCachedAudio(old.audioFile);
      }
    }
    return saveHistory(list);
  });

  ipcMain.handle('history-delete', (_event, id) => {
    const list = loadHistory();
    const target = list.find((item) => item.id === id);
    if (target) removeCachedAudio(target.audioFile);
    return saveHistory(list.filter((item) => item.id !== id));
  });

  ipcMain.handle('history-clear', () => {
    const list = loadHistory();
    for (const item of list) removeCachedAudio(item.audioFile);
    return saveHistory([]);
  });

  ipcMain.handle('audio-cache-save', (_event, id, audioBase64) => {
    try {
      if (!fs.existsSync(AUDIO_CACHE_DIR)) {
        fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
      }
      const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
      const fileName = `${safeId}.wav`;
      const fullPath = path.join(AUDIO_CACHE_DIR, fileName);
      fs.writeFileSync(fullPath, Buffer.from(audioBase64, 'base64'));

      const list = loadHistory();
      const idx = list.findIndex((item) => item.id === id);
      if (idx >= 0) {
        list[idx].audioFile = fileName;
        saveHistory(list);
      }
      cleanupAudioCache(false);
      return { ok: true, audioFile: fileName };
    } catch (err) {
      console.error('Failed to save audio cache:', err);
      return { ok: false };
    }
  });

  ipcMain.handle('audio-cache-read', (_event, audioFile) => {
    try {
      const safeName = path.basename(String(audioFile || ''));
      const fullPath = path.join(AUDIO_CACHE_DIR, safeName);
      if (!safeName || !fs.existsSync(fullPath)) return { ok: false };
      const buf = fs.readFileSync(fullPath);
      return { ok: true, audioBase64: buf.toString('base64') };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('audio-cache-stats', () => {
    const { count, totalMB } = getAudioCacheStats();
    return { count, totalMB };
  });

  ipcMain.handle('audio-cache-cleanup', (_event, clearAll) => {
    return cleanupAudioCache(Boolean(clearAll));
  });

  ipcMain.on('farewell-done', () => {
    if (farewellTimer) clearTimeout(farewellTimer);
    forceQuit = true;
    app.quit();
  });

  ipcMain.handle('tts-start', () => launchGptSovitsApi());

  ipcMain.handle('tts-health', async (_event, ttsUrl) => {
    const base = (ttsUrl || 'http://127.0.0.1:9880').replace(/\/+$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(`${base}/openapi.json`, { signal: controller.signal });
      clearTimeout(timer);
      return { online: res.ok };
    } catch {
      return { online: false };
    }
  });

  ipcMain.handle('tts-speak', async (_event, payload) => {
    const cfg = loadConfig();
    const activeLang = languages.includes(payload.textLang) ? payload.textLang : cfg.activeLang || 'ja';
    const profile = cfg.langProfiles[activeLang] || cfg.langProfiles.ja;
    const base = (payload.ttsUrl || cfg.ttsUrl || 'http://127.0.0.1:9880').replace(/\/+$/, '');
    const body = {
      text: payload.text,
      text_lang: payload.textLang || profile.textLang || 'ja',
      ref_audio_path: payload.refAudioPath || profile.refAudioPath || '',
      prompt_text: payload.promptText ?? profile.promptText ?? '',
      prompt_lang: payload.promptLang || profile.promptLang || activeLang,
      text_split_method: 'cut5',
      batch_size: 1,
      media_type: 'wav',
      streaming_mode: false,
      speed_factor: Number(payload.speedFactor || cfg.speedFactor || 1.0)
    };

    if (!body.ref_audio_path) {
      return { ok: false, error: tr('ref') };
    }

    try {
      const res = await fetch(`${base}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const errText = await res.text();
        return { ok: false, error: `GPT-SoVITS HTTP ${res.status}: ${errText}` };
      }

      const arrayBuffer = await res.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString('base64');
      return { ok: true, audioBase64: base64, mimeType: 'audio/wav' };
    } catch (err) {
      return {
        ok: false,
        error: tr('api') + ` · ${base} · ${err.message}`
      };
    }
  });

  app.on('activate', () => {
    if (petWindow && !petWindow.isDestroyed()) revealWindow();
    else if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  stopFullscreenWatch();
  closeFrameWorker?.();
  globalShortcut.unregisterAll();
});

app.on('before-quit', (event) => {
  if (!forceQuit) {
    // Cmd+Q, the Dock's Quit and session logout call app.quit(), which would
    // close the windows before the farewell. Cancel this attempt and begin the
    // same graceful quit that the tray item and the window close use.
    event.preventDefault();
    // If there is nothing to bid farewell to (no panel, a hidden pet or app),
    // beginGracefulQuit calls app.quit() at once. Calling it synchronously while
    // this before-quit is being prevented is ignored, so start on the next tick.
    setImmediate(beginGracefulQuit);
    return;
  }
  flushBounds();
  if (menuHostWindow && !menuHostWindow.isDestroyed()) {
    menuHostWindow.destroy();
    menuHostWindow = null;
  }
  if (ollamaChild) {
    stopLocalLlm();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
