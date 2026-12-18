import {icon} from './icons';
import {dock} from './dock';

const sizeControl = `<div class="pet-size">
  <label><span data-text="人物サイズ"></span>
    <input class="pet-range" type="range" min="50" max="200" step="1" value="100">
  </label>
  <output>100%</output>
  <button class="btn reset-view" data-title="視点をリセット" data-text="リセット"></button>
</div>`;

const languageTabs = `<div class="row language-tabs">
  <button class="btn lang-tab" data-lang="ja">日本語</button>
  <button class="btn lang-tab" data-lang="zh">中文</button>
  <button class="btn lang-tab" data-lang="en">English</button>
  <button class="btn lang-tab" data-lang="ko">한국어</button>
</div>`;

export const shell = `
    <div id="panel-talk" class="ui-card">
      <div class="row wrap">
        <span id="llm-dot" class="status-dot"></span>
        <span id="llm-status" class="status-text">LLM</span>
        <button type="button" id="tts-settings-link" class="row" data-title="openVoiceSettings" aria-labelledby="tts-status" aria-controls="panel-settings">
          <span id="tts-dot" class="status-dot"></span>
          <span id="tts-status" class="status-text">TTS</span>
        </button>
        <span id="affection-badge" class="badge" style="margin-left:4px;" data-title="好感度">♥ Lv.1</span>
        <select id="lang-quick-select" class="input" data-title="outputLanguage">
          <option value="ja">日本語</option><option value="zh">中文</option>
          <option value="en">English</option><option value="ko">한국어</option>
        </select>
        <select id="voice-quick-select" class="input"  data-title="使用する音声プリセットを切替"></select>
        <button id="btn-mode-toggle" class="btn active" data-text="AI会話"></button>
        <button id="btn-toggle-llm" class="btn" data-text="LLM起動"></button>
        <button id="btn-clear-chat" class="btn" data-title="短期会話記憶をリセット" data-text="記憶消去"></button>
      </div>
      <div class="row">
        <button id="btn-mic" class="btn" data-title="マイク音声入力">${icon("mic")}</button>
        <input id="talk-input" class="input" type="text" />
        <button id="btn-speak" class="btn primary" data-text="送信"></button>
      </div>
      <div class="row" style="gap:8px;align-items:center;">
        <span class="status-text" data-text="音声音量" style="white-space:nowrap;"></span>
        <input id="talk-tts-volume" type="range" min="0" max="1" step="0.05" value="1" style="flex:1;" />
        <output id="talk-tts-volume-val" for="talk-tts-volume" class="status-text" style="min-width:34px;text-align:right;">100%</output>
      </div>
    </div>

    <div id="panel-expr" class="ui-card hidden">
      <div id="outfits" class="row wrap"></div>
      ${sizeControl}
      <h3 data-text="表情"></h3>
      <div id="expr-list" class="row wrap"></div>
      <div class="divider"></div>
      <h3 data-text="動作"></h3>
      <div id="motion-list" class="row wrap"></div>
      <div class="divider"></div>
      <div class="row wrap">
        <button id="btn-auto-behavior" class="btn active" data-text="自律動作 ON"></button>
        <button id="btn-beat-react" class="btn" data-text="音反応 OFF"></button>
        <button id="btn-vmd-random" class="btn" data-text="VMDランダム"></button>
        <button id="btn-vmd-stop" class="btn" data-text="VMD停止"></button>
        <span id="vmd-status" class="status-text" style="margin-left:auto;">VMD </span>
      </div>
      <div class="row" style="margin-top:8px;align-items:center;">
        <select id="vmd-select" class="input" style="flex:1;min-width:0;"></select>
        <button id="btn-vmd-play" class="btn primary" data-text="VMD再生"></button>
        <button id="btn-vmd-refresh" class="btn" data-text="更新"></button>
      </div>
      <div class="row" style="margin-top:6px;align-items:center;">
        <span class="label" data-text="VMD音量" style="min-width:62px;"></span>
        <input id="vmd-volume" type="range" min="0" max="100" step="1" value="85" style="flex:1;" />
        <span id="vmd-volume-val" class="status-text" style="min-width:36px;text-align:right;">85%</span>
      </div>
    </div>

    <div id="panel-history" class="ui-card hidden">
      <div class="row wrap">
        <button id="subtab-hist" class="btn active" data-text="会話履歴"></button>
        <button id="subtab-mem" class="btn" data-text="長期記憶"></button>
        <span id="audio-cache-size" class="status-text" style="margin-left:auto;"></span>
      </div>
      <div id="view-hist">
        <div class="row wrap" style="margin-bottom:6px;">
          <input id="history-search" class="input" type="text" data-hint="履歴を検索…" />
          <span id="history-count" class="status-text"></span>
          <button id="btn-audio-clean" class="btn" data-title="音声キャッシュのみ消去（テキスト履歴は残ります）" data-text="音声整理"></button>
          <button id="btn-history-clear" class="btn" data-text="全消去"></button>
        </div>
        <div id="history-list" class="history-list"></div>
      </div>
      <div id="view-mem" style="display:none;">
        <div class="row wrap" style="margin-bottom:6px;">
          <span id="mem-affection-text" class="status-text"></span>
          <button id="btn-mem-toggle" class="btn active" style="margin-left:auto;" data-text="長期記憶 ON"></button>
        </div>
        <div class="row" style="margin-bottom:6px;">
          <input id="mem-add-input" class="input" type="text" data-hint="記憶を追加" />
          <button id="btn-mem-add" class="btn primary" data-text="追加"></button>
        </div>
        <div id="mem-list" class="history-list"></div>
      </div>
    </div>

    <div id="panel-settings" class="ui-card hidden">
      <nav id="settings-nav"><button data-text="外観"></button><button data-text="AI会話"></button><button data-text="音声"></button><button data-text="通知"></button></nav>
      <section><h3 data-text="外観と言語"></h3>
      <label class="row"><span class="label" data-text="テーマ"></span><select class="input" id="theme"><option value="snow" data-text="フライトスノー"></option><option value="cosmos" data-text="藍色の宇宙"></option></select></label>
      <label class="row"><span class="label" data-text="表示言語"></span><select class="input" id="ui-lang"><option value="ja">日本語</option><option value="zh">中文</option><option value="en">English</option><option value="ko">한국어</option></select></label>
      <label class="row"><span class="label" data-text="中国語表記"></span><select class="input" id="script"><option value="zh-Hans">简体中文</option><option value="zh-Hant">繁體中文</option></select></label>
      ${sizeControl}
      <div class="row">
        <span class="label" data-text="サイズ"></span>
        <button class="btn size-preset" data-scale="75" data-text="小"></button>
        <button class="btn size-preset" data-scale="100" data-text="中"></button>
        <button class="btn size-preset" data-scale="130" data-text="大"></button>
        <button class="btn size-preset" data-scale="160" data-text="特大"></button>
      </div>

      <div class="row">
        <span class="label" data-text="表示モニター"></span>
        <select id="cfg-display" class="input" style="flex:1;min-width:0;"></select>
        <button id="btn-display-move" class="btn primary" data-text="移動"></button>
        <button id="btn-display-refresh" class="btn" data-text="更新"></button>
      </div>

      <div class="row wrap" id="fps-row" style="align-items:center;">
        <span class="label" data-text="フレームレート"></span>
        <button class="btn fps-preset" data-fps="30">30</button>
        <button class="btn fps-preset" data-fps="60">60</button>
        <button class="btn fps-preset" data-fps="120">120</button>
        <span class="status-text" data-text="ゲーム時30FPS"></span>
      </div>

      <div class="app-icon-picker">
        <div class="row" style="align-items:center;">
          <span class="label" data-text="アプリアイコン"></span>
          <img id="app-icon-thumb" class="app-icon-thumb" alt="" />
          <span id="app-icon-current" class="status-text app-icon-current"></span>
          <button id="btn-app-icon-toggle" class="btn" data-text="選択"></button>
        </div>
        <div id="app-icon-grid" class="app-icon-grid hidden" role="radiogroup"></div>
      </div>

      <div class="divider"></div>

      <div id="light-outfit-switcher" class="row wrap" style="margin-bottom:6px;align-items:center;"></div>
      <div class="row wrap" id="light-part-tabs">
        <button class="btn part-tab active" data-part="all" data-text="部位全体"></button>
        <button class="btn part-tab" data-part="face" data-text="部位顔"></button>
        <button class="btn part-tab" data-part="eye" data-text="部位目"></button>
        <button class="btn part-tab" data-part="skin" data-text="部位肌"></button>
        <button class="btn part-tab" data-part="hair" data-text="部位髪"></button>
        <button class="btn part-tab" data-part="cloth" data-text="部位服"></button>
        <button class="btn part-tab" data-part="accent" data-text="部位飾"></button>
      </div>
      <div class="row wrap" id="custom-look-row" style="margin-top:4px;">
        <span class="label" data-text="マイ質感"></span>
        <select id="custom-look-select" class="input" style="flex:1;min-width:100px;"></select>
        <button id="btn-custom-look-apply" class="btn" data-text="適用"></button>
        <button id="btn-custom-look-save" class="btn primary" data-text="現在を保存"></button>
        <button id="btn-custom-look-del" class="btn" data-text="削除"></button>
      </div>

      <div id="light-global-box">
      <div class="row wrap" id="render-style-row">
        <span class="label" data-text="描画スタイル"></span>
        <button class="btn render-style-btn active" data-style="enhanced" data-text="精細実機"></button>
        <button class="btn render-style-btn" data-style="cel" data-text="軽量トゥーン"></button>
        <button class="btn render-style-btn" data-style="classic" data-text="原版ソフト"></button>
      </div>
      <div class="row wrap">
        <span class="label" data-text="質感プリセット"></span>
        <button class="btn look-preset" data-preset="standard" data-text="標準"></button>
        <button class="btn look-preset" data-preset="game" data-text="ゲーム風"></button>
        <button class="btn look-preset" data-preset="soft" data-text="ふんわり"></button>
        <button class="btn look-preset" data-preset="night" data-text="ナイト"></button>
      </div>
      <div class="row">
        <span class="label" data-text="明るさ"></span>
        <input id="cfg-light-bright" type="range" min="0.6" max="1.6" step="0.05" value="1.0" style="flex:1;" />
        <span id="cfg-light-bright-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <span class="label" data-text="色温度"></span>
        <input id="cfg-light-warm" type="range" min="-1" max="1" step="0.05" value="0" style="flex:1;" />
        <span id="cfg-light-warm-val" class="status-text" style="min-width:36px;text-align:right;">0.0</span>
      </div>
      <div class="row">
        <span class="label" data-text="リム光"></span>
        <input id="cfg-light-rim" type="range" min="0" max="2" step="0.05" value="1.0" style="flex:1;" />
        <span id="cfg-light-rim-val" class="status-text" style="min-width:36px;text-align:right;">1.0</span>
      </div>
      <div class="row">
        <span class="label" data-text="コントラスト"></span>
        <input id="cfg-light-contrast" type="range" min="0.75" max="1.35" step="0.02" value="1.04" style="flex:1;" />
        <span id="cfg-light-contrast-val" class="status-text" style="min-width:36px;text-align:right;">1.04</span>
      </div>
      <div class="row">
        <span class="label" data-text="彩度"></span>
        <input id="cfg-light-sat" type="range" min="0.6" max="1.4" step="0.02" value="1.08" style="flex:1;" />
        <span id="cfg-light-sat-val" class="status-text" style="min-width:36px;text-align:right;">1.08</span>
      </div>
      <div class="row">
        <span class="label" data-text="肌ソフト"></span>
        <input id="cfg-light-skin" type="range" min="0" max="1" step="0.05" value="0.55" style="flex:1;" />
        <span id="cfg-light-skin-val" class="status-text" style="min-width:36px;text-align:right;">0.55</span>
      </div>
      <div class="row">
        <span class="label" data-text="ツヤ・質感"></span>
        <input id="cfg-light-spec" type="range" min="0" max="2" step="0.05" value="1.0" style="flex:1;" />
        <span id="cfg-light-spec-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <span class="label" data-text="光源角度"></span>
        <input id="cfg-light-angle" type="range" min="-90" max="90" step="5" value="25" style="flex:1;" />
        <span id="cfg-light-angle-val" class="status-text" style="min-width:36px;text-align:right;">25°</span>
      </div>
      </div>

      <div id="light-part-box" style="display:none;">
      <div class="row">
        <span class="label" data-text="明るさ"></span>
        <input id="cfg-part-bright" type="range" min="0.6" max="1.5" step="0.02" value="1.0" style="flex:1;" />
        <span id="cfg-part-bright-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <span class="label" data-text="彩度"></span>
        <input id="cfg-part-sat" type="range" min="0.5" max="1.6" step="0.02" value="1.0" style="flex:1;" />
        <span id="cfg-part-sat-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <span class="label" data-text="リム光"></span>
        <input id="cfg-part-rim" type="range" min="0" max="2" step="0.05" value="1.0" style="flex:1;" />
        <span id="cfg-part-rim-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <span class="label" data-text="ツヤ・質感"></span>
        <input id="cfg-part-spec" type="range" min="0" max="2" step="0.05" value="1.0" style="flex:1;" />
        <span id="cfg-part-spec-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <span class="label" data-text="発光"></span>
        <input id="cfg-part-glow" type="range" min="0" max="2" step="0.05" value="1.0" style="flex:1;" />
        <span id="cfg-part-glow-val" class="status-text" style="min-width:36px;text-align:right;">1.00</span>
      </div>
      <div class="row">
        <button class="btn" id="btn-part-reset" data-text="部位リセット"></button>
      </div>
      </div>

      <div class="divider"></div>

      <div class="row">
        <span class="label" data-text="衣装管理"></span>
        <select id="cfg-outfit-select" class="input"></select>
        <button id="btn-outfit-add" class="btn" data-text="新規"></button>
        <button id="btn-outfit-del" class="btn" data-text="削除"></button>
      </div>
      <div class="row">
        <span class="label" data-text="衣装名"></span>
        <input id="cfg-outfit-name" class="input" type="text" data-hint="衣装名" />
      </div>
      <div class="row">
        <span class="label" data-text="PMXモデル"></span>
        <input id="cfg-pmx" class="input" type="text" readonly />
        <button id="btn-pick-pmx" class="btn" data-text="選択"></button>
      </div>
      <div class="row"><button class="btn primary" id="save-outfit" data-text="衣装を保存"></button>
        <button id="btn-reload-model" class="btn" data-text="モデル再読込"></button>
      </div>
      <div class="settings-group">
        <h3 data-text="motionTitle"></h3>
        <p data-text="motionHint"></p>
        <div class="row">
          <span class="label" data-text="motionDir"></span>
          <input id="cfg-vmd-dir" class="input" type="text" readonly />
          <button id="btn-pick-vmd" class="btn" data-text="選択"></button>
        </div>
      </div>
      </section>
      <section hidden><h3 data-text="AI会話設定"></h3>
      <div class="row">
        <span class="label" data-text="LLM設定"></span>
        <select id="cfg-llm-select" class="input"></select>
        <button id="btn-llm-add" class="btn" data-text="新規"></button>
        <button id="btn-llm-del" class="btn" data-text="削除"></button>
      </div>
      <div class="row">
        <span class="label" data-text="設定名"></span>
        <input id="cfg-llm-name" class="input" type="text" />
      </div>
      <div class="row">
        <span class="label">LLM URL</span>
        <input id="cfg-llm-url" class="input" type="text" placeholder="https://generativelanguage.googleapis.com/v1beta/openai" />
      </div>
      <div class="row">
        <span class="label" data-text="LLMモデル"></span>
        <input id="cfg-llm-model" class="input" type="text" placeholder="gemini-3.5-flash-lite" />
      </div>
      <div class="row">
        <span class="label">API Key</span>
        <input id="cfg-llm-key" class="input" type="password" />
      </div>
      <div class="settings-group">
        <h3 data-text="personaTitle"></h3>
        ${languageTabs}
        <label for="cfg-sysprompt" class="status-text"><span data-text="personaLanguage"></span> · <strong id="prompt-language"></strong></label>
        <textarea id="cfg-sysprompt" class="textarea"></textarea>
      </div>
      </section>
      <section hidden>
      <div class="settings-group">
        <div class="row">
          <h3 data-text="engineTitle"></h3>
          <span class="engine-health" role="status"><span id="cfg-tts-dot" class="status-dot"></span><span id="cfg-tts-status" class="status-text" data-text="checkingTts"></span></span>
        </div>
        <p data-text="engineHint"></p>
        <div class="row">
          <span class="label" data-text="TTS設定"></span>
          <select id="cfg-tts-select" class="input"></select>
          <button id="btn-tts-add" class="btn" data-text="新規"></button>
          <button id="btn-tts-del" class="btn" data-text="削除"></button>
        </div>
        <div class="row">
          <span class="label" data-text="設定名"></span>
          <input id="cfg-tts-name" class="input" type="text" />
        </div>
        <div class="row">
          <span class="label" data-text="engineDir"></span>
          <input id="cfg-gpt-sovits-dir" class="input" type="text" />
          <button id="btn-pick-gpt-sovits" class="btn" data-text="選択"></button>
        </div>
        <div class="row">
          <span class="label" data-text="起動スクリプト"></span>
          <input id="cfg-tts-script" class="input" type="text" placeholder=".bat / .exe / .command / .sh (任意)" />
          <button id="btn-pick-tts-script" class="btn" data-text="選択"></button>
        </div>
        <div class="row">
          <span class="label" data-text="ttsAddress"></span>
          <input id="cfg-url" class="input" type="url" placeholder="http://127.0.0.1:9880" />
        </div>
        <div class="row">
          <button id="btn-start-service" class="btn primary" data-text="startService"></button>
          <button id="btn-test-tts" class="btn" data-text="testConnection"></button>
        </div>
      </div>
      <div class="settings-group">
        <h3 data-text="cloneTitle"></h3>
        ${languageTabs}
        <p data-text="cloneHint"></p>
        <div class="row">
          <span class="label" data-text="音声選択"></span>
          <select id="cfg-voice-select" class="input"></select>
          <button id="btn-voice-add" class="btn" data-text="新規"></button>
          <button id="btn-voice-del" class="btn" data-text="削除"></button>
        </div>
        <div class="row">
          <span class="label" data-text="音声名"></span>
          <input id="cfg-voice-name" class="input" type="text" />
        </div>
        <div class="row">
          <span class="label" data-text="referenceWav"></span>
          <input id="cfg-ref" class="input" type="text" />
          <button id="btn-pick-ref" class="btn" data-text="選択"></button>
        </div>
        <div class="row">
          <span class="label" data-text="referenceText"></span>
          <input id="cfg-prompt" class="input" type="text" />
        </div>
        <div class="row">
          <span class="label" data-text="speechSpeed"></span>
          <input id="cfg-speed" type="range" min="0.6" max="1.6" step="0.05" value="1" />
          <output id="cfg-speed-val" for="cfg-speed">1.00x</output>
        </div>
        <div class="row">
          <span class="label" data-text="音声音量"></span>
          <input id="cfg-tts-volume" type="range" min="0" max="1" step="0.05" value="1" />
          <output id="cfg-tts-volume-val" for="cfg-tts-volume">100%</output>
        </div>
        <button id="btn-preview-voice" class="btn primary" data-text="previewVoice"></button>
      </div>
      </section>
      <section hidden><h3 data-text="通知とキャッシュ"></h3>
      <div class="row">
        <span class="label" data-text="声かけ"></span>
        <select id="cfg-reminder" class="input">
          <option value="0" data-text="オフ"></option>
          <option value="30" data-text="30分ごと"></option>
          <option value="60" data-text="60分ごと"></option>
          <option value="-1" data-text="毎時0分(時報)"></option>
        </select>
        <span class="status-text">Alt+Shift+A / H / G</span>
      </div>
      <div class="row">
        <span class="label" data-text="音声保持"></span>
        <select id="cfg-cache-days" class="input">
          <option value="3" data-text="3日"></option>
          <option value="7" data-text="7日"></option>
          <option value="14" data-text="14日"></option>
          <option value="30" data-text="30日"></option>
          <option value="0" data-text="無制限"></option>
        </select>
      </div><div class="row"><span class="label" data-text="上限(MB)"></span>
        <input id="cfg-cache-mb" class="input" type="number" min="20" max="5000" step="20" />
      </div>
      </section>
      <div class="row">
        <button id="btn-save-cfg" class="btn primary" data-text="保存"></button>
      </div>
    </div>
    ${dock}
`;
