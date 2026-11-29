function makeConfigureHtml(configParam, baseUrl) {
  const config = configParam ? decodeConfig(configParam) : getDefaultConfig();
  const encodedConfig = configParam || Buffer.from(JSON.stringify(config)).toString('base64url');
  const manifestUrl = `/${encodedConfig}/manifest.json`;
  const fullManifestUrl = `${baseUrl}${manifestUrl}`;
  const stremioUrl = `stremio://${fullManifestUrl.replace(/^https?:\/\//, '')}`;
  const limitValue = config.sorting.limit > 0 ? config.sorting.limit : '';

  const serviceRows = Object.values(DEBRID_SERVICES).map((service) => {
    const serviceConfig = (config.debrid.services && config.debrid.services[service.id]) || {};
    const enabled = !!serviceConfig.enabled;
    const apiKey = serviceConfig.apiKey || '';
    const placeholder = service.supportsCheck === false
      ? `${service.label} API key (auto-check unavailable)`
      : `${service.label} API key`;
    return `<div class="service-row">
        <label class="service-enable">
          <input type="checkbox" name="debrid.services.${service.id}.enabled" ${enabled ? 'checked' : ''}>
          <span class="svc-badge">${service.badge}</span>
          <span>${service.label}</span>
        </label>
        <input type="password" name="debrid.services.${service.id}.apiKey" value="${escapeHtml(apiKey)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" spellcheck="false">
      </div>`;
  }).join('\n');

  // Escape all dynamic values for safe HTML attribute interpolation
  const escFullManifestUrl = escapeHtml(fullManifestUrl);
  const escStremioUrl = escapeHtml(stremioUrl);
  const escConfigPreview = escapeHtml(JSON.stringify(config, null, 2));

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DMM Keyless - Configuration</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0d1117; color: #c9d1d9; line-height: 1.6; padding: 20px; max-width: 820px; margin: 0 auto; }
    h1 { color: #58a6ff; margin-bottom: 8px; font-size: 1.8rem; }
    .subtitle { color: #8b949e; margin-bottom: 24px; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 20px; margin-bottom: 20px; }
    h2 { color: #58a6ff; margin-bottom: 16px; font-size: 1.2rem; display: flex; align-items: center; gap: 8px; }
    .section { margin-bottom: 16px; }
    .section:last-child { margin-bottom: 0; }
    label { display: flex; align-items: center; gap: 10px; cursor: pointer; padding: 8px 0; font-size: 0.95rem; }
    label:hover { color: #fff; }
    input[type="checkbox"] { width: 18px; height: 18px; accent-color: #58a6ff; }
    input[type="text"], input[type="password"], input[type="number"], select, textarea {
      background: #0d1117; border: 1px solid #30363d; color: #c9d1d9; padding: 8px 12px; border-radius: 6px;
      font-size: 0.9rem; width: 100%; max-width: 320px;
    }
    input[type="text"]:focus, input[type="password"]:focus, input[type="number"]:focus, select:focus, textarea:focus {
      outline: none; border-color: #58a6ff; box-shadow: 0 0 0 3px rgba(88, 166, 255, 0.15);
    }
    .row { display: flex; gap: 16px; flex-wrap: wrap; align-items: end; }
    .row > div { flex: 1; min-width: 200px; }
    .btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 24px; border-radius: 6px; font-size: 1rem; font-weight: 600; text-decoration: none; cursor: pointer; border: none; transition: all 0.2s; }
    .btn-primary { background: #238636; color: #fff; }
    .btn-primary:hover { background: #2ea043; }
    .btn-secondary { background: #30363d; color: #c9d1d9; border: 1px solid #30363d; }
    .btn-secondary:hover { background: #3d444d; }
    .btn-group { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 16px; }
    .url-box { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 12px; font-family: monospace; font-size: 0.85rem; word-break: break-all; margin: 12px 0; position: relative; }
    .url-box code { color: #a5d6ff; }
    .copy-btn { position: absolute; top: 8px; right: 8px; background: #30363d; border: 1px solid #30363d; color: #c9d1d9; padding: 4px 10px; border-radius: 4px; font-size: 0.75rem; cursor: pointer; }
    .copy-btn:hover { background: #3d444d; }
    .copy-btn.copied { background: #238636; border-color: #238636; }
    .hint { color: #8b949e; font-size: 0.85rem; margin-top: 4px; }
    .warning { color: #d29922; font-size: 0.85rem; margin-top: 8px; }
    .config-preview { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 12px; font-family: monospace; font-size: 0.75rem; max-height: 220px; overflow: auto; margin-top: 12px; }
    select { appearance: none; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238b949e' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 10px center; padding-right: 36px; }
    .toggle-group { display: flex; flex-wrap: wrap; gap: 12px; }
    .toggle-group label { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 8px 14px; }
    .toggle-group label:hover { border-color: #58a6ff; }
    .toggle-group input[type="checkbox"]:checked + span { color: #58a6ff; }
    .service-row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 8px 0; border-bottom: 1px solid #21262d; }
    .service-row:last-child { border-bottom: none; }
    .service-enable { flex: 0 0 auto; min-width: 190px; padding: 0; }
    .service-row input[type="password"] { flex: 1; min-width: 220px; max-width: none; }
    .svc-badge { display: inline-block; min-width: 42px; text-align: center; font-family: monospace; font-weight: 700; color: #3fb950; background: #0d1117; border: 1px solid #238636; border-radius: 4px; padding: 1px 6px; font-size: 0.8rem; }
    @media (max-width: 600px) { .row { flex-direction: column; } .row > div { width: 100%; } }
  </style>
</head>
<body>
  <h1>🎬 DMM Keyless Configuration</h1>
  <p class="subtitle">Configure your Debrid Media Manager addon for Stremio</p>

<div class="card">
      <h2>📋 Generated URLs</h2>
      <p class="hint">Copy the Manifest URL or click "Install in Stremio" to add directly. The URL is always HTTPS.</p>
      <div class="url-box">
        <strong>Manifest URL:</strong><br>
        <code id="manifestUrl">${escFullManifestUrl}</code>
        <button class="copy-btn" data-copy-manifest="${escFullManifestUrl}">Copy</button>
      </div>
      <div class="btn-group">
        <a class="btn btn-primary" id="installLink" href="${escStremioUrl}" target="_blank">📥 Install in Stremio</a>
        <button class="btn btn-secondary" data-copy-manifest="${escFullManifestUrl}">📋 Copy Manifest URL</button>
      </div>
    </div>

  <form id="configForm">
    <div class="card">
      <h2>🎨 Display Options</h2>
      <p class="hint">Choose which information appears in stream titles.</p>
      <div class="toggle-group">
        <label><input type="checkbox" name="display.showResolution" ${config.display.showResolution ? 'checked' : ''}><span>Resolution (4K, 1080p...)</span></label>
        <label><input type="checkbox" name="display.showSourceQuality" ${config.display.showSourceQuality ? 'checked' : ''}><span>Source Quality (REMUX, BluRay...)</span></label>
        <label><input type="checkbox" name="display.showCodec" ${config.display.showCodec ? 'checked' : ''}><span>Video Codec (x265, AV1...)</span></label>
        <label><input type="checkbox" name="display.showHdr" ${config.display.showHdr ? 'checked' : ''}><span>HDR / Dolby Vision (DV, HDR10+)</span></label>
        <label><input type="checkbox" name="display.showSize" ${config.display.showSize ? 'checked' : ''}><span>File Size (GB/MB)</span></label>
        <label><input type="checkbox" name="display.showSeeders" ${config.display.showSeeders ? 'checked' : ''}><span>Seeders Count</span></label>
        <label><input type="checkbox" name="display.showFilename" ${config.display.showFilename ? 'checked' : ''}><span>Release Filename</span></label>
        <label><input type="checkbox" name="display.showAudioLanguages" ${config.display.showAudioLanguages ? 'checked' : ''}><span>Audio Languages (EN/FR/MULTI)</span></label>
        <label><input type="checkbox" name="display.showSubtitles" ${config.display.showSubtitles ? 'checked' : ''}><span>Subtitles (Subs: EN/FR)</span></label>
        <label><input type="checkbox" name="display.showAudioFormat" ${config.display.showAudioFormat ? 'checked' : ''}><span>Audio Format (DTS-HD MA, Atmos...)</span></label>
        <label><input type="checkbox" name="display.showDuration" ${config.display.showDuration ? 'checked' : ''}><span>Duration</span></label>
        <label><input type="checkbox" name="display.showPackInfo" ${config.display.showPackInfo ? 'checked' : ''}><span>Pack / Multi-file</span></label>
        <label><input type="checkbox" name="display.showCacheIndicator" ${config.display.showCacheIndicator ? 'checked' : ''}><span>Cache Badges (RD+, AD+, ✓)</span></label>
        <label><input type="checkbox" name="display.showUncachedIndicator" ${config.display.showUncachedIndicator ? 'checked' : ''}><span>Uncached Indicator (P2P)</span></label>
      </div>
    </div>

    <div class="card">
      <h2>🔀 Sorting & Limits</h2>
      <div class="row">
        <div>
          <label for="sortMode">Sort Mode</label>
          <select id="sortMode" name="sorting.mode">
            <option value="cache-resolution-size" ${config.sorting.mode === 'cache-resolution-size' ? 'selected' : ''}>Cache → Resolution → Size ↓</option>
            <option value="cache-resolution-seeders" ${config.sorting.mode === 'cache-resolution-seeders' ? 'selected' : ''}>Cache → Resolution → Seeders ↓</option>
            <option value="resolution-cache-size" ${config.sorting.mode === 'resolution-cache-size' ? 'selected' : ''}>Resolution → Cache → Size ↓</option>
            <option value="cache-resolution" ${config.sorting.mode === 'cache-resolution' ? 'selected' : ''}>Cache first, then Resolution ↓</option>
            <option value="cache-seeders" ${config.sorting.mode === 'cache-seeders' ? 'selected' : ''}>Cache first, then Seeders ↓</option>
            <option value="cache-size" ${config.sorting.mode === 'cache-size' ? 'selected' : ''}>Cache first, then Size ↓</option>
            <option value="resolution-cache" ${config.sorting.mode === 'resolution-cache' ? 'selected' : ''}>Resolution first, then Cache & Seeders</option>
            <option value="seeders" ${config.sorting.mode === 'seeders' ? 'selected' : ''}>Seeders ↓</option>
            <option value="size" ${config.sorting.mode === 'size' ? 'selected' : ''}>File Size ↓</option>
          </select>
        </div>
        <div>
          <label for="streamLimit">Max Streams</label>
          <input type="number" id="streamLimit" name="sorting.limit" min="0" max="500" step="10" value="${limitValue}" placeholder="Unlimited">
        </div>
      </div>
      <p class="hint">Leave empty for unlimited (returns every filtered result). A value of 100-200 keeps Stremio fast.</p>
    </div>

    <div class="card">
      <h2>⚡ Presets</h2>
      <p class="hint">Apply a preset, then Save & Generate New URL.</p>
      <div class="btn-group">
        <button type="button" class="btn btn-secondary" data-preset="uhd">🎬 4K / HDR</button>
        <button type="button" class="btn btn-secondary" data-preset="cache">⚡ Débrid Cache Only</button>
        <button type="button" class="btn btn-secondary" data-preset="balanced">⚖️ Équilibré</button>
      </div>
    </div>

    <div class="card">
      <h2>☁️ Debrid Services & API Keys</h2>
      <p class="hint">Add one or more API keys to verify instant availability per service. Badges show exactly where each stream is cached (⚡ RD+, ☁️ AD+, 📦 TB+...). Cached streams are played through a short-lived <code>/play</code> redirect that resolves a direct debrid URL server-side.</p>
      ${serviceRows}
      <div class="toggle-group" style="margin-top: 12px;">
        <label><input type="checkbox" name="debrid.hideUncached" ${config.debrid.hideUncached ? 'checked' : ''}><span>Hide uncached streams (cached only)</span></label>
        <label><input type="checkbox" name="debrid.prioritizeCached" ${config.debrid.prioritizeCached ? 'checked' : ''}><span>Prioritize cached in sorting</span></label>
      </div>
      <p class="hint">When unchecked, both cached and uncached (P2P) streams are returned. When checked, only confirmed cached streams are kept (falls back to the free addon signal if no key is set).</p>
      <p class="warning">⚠️ API keys are stored inside the manifest URL. Keep your addon URL private and do not share it.</p>
    </div>

    <div class="card">
      <h2>🔍 Filters</h2>
      <div class="row">
        <div>
          <label for="minRes">Min Resolution</label>
          <select id="minRes" name="filters.minResolution">
            <option value="" ${!config.filters.minResolution ? 'selected' : ''}>Any</option>
            <option value="480p" ${config.filters.minResolution === '480p' ? 'selected' : ''}>480p</option>
            <option value="720p" ${config.filters.minResolution === '720p' ? 'selected' : ''}>720p</option>
            <option value="1080p" ${config.filters.minResolution === '1080p' ? 'selected' : ''}>1080p</option>
            <option value="2160p" ${config.filters.minResolution === '2160p' ? 'selected' : ''}>4K / 2160p</option>
          </select>
        </div>
        <div>
          <label for="maxRes">Max Resolution</label>
          <select id="maxRes" name="filters.maxResolution">
            <option value="" ${!config.filters.maxResolution ? 'selected' : ''}>Any</option>
            <option value="480p" ${config.filters.maxResolution === '480p' ? 'selected' : ''}>480p</option>
            <option value="720p" ${config.filters.maxResolution === '720p' ? 'selected' : ''}>720p</option>
            <option value="1080p" ${config.filters.maxResolution === '1080p' ? 'selected' : ''}>1080p</option>
            <option value="2160p" ${config.filters.maxResolution === '2160p' ? 'selected' : ''}>4K / 2160p</option>
          </select>
        </div>
      </div>
      <div class="section">
        <label for="excludeKeywords">Exclude Keywords (comma-separated)</label>
        <input type="text" id="excludeKeywords" name="filters.excludeKeywords" value="${escapeHtml(config.filters.excludeKeywords)}" placeholder="CAM, TS, 3D, SCREENER...">
        <p class="hint">Whole-word match: "TS" will not remove "DTS". Streams containing these words will be hidden.</p>
      </div>
      <div class="section">
        <label for="languageExclude">Exclude Languages (comma-separated) <em style="color:#8b949e">(legacy text match)</em></label>
        <input type="text" id="languageExclude" name="filters.languageExclude" value="${escapeHtml(config.filters.languageExclude)}" placeholder="HINDI, TAMIL, KOREAN...">
        <p class="hint">Streams with these language indicators will be filtered out. Use the dedicated audio/subtitle fields below for precise filtering.</p>
      </div>
      <div class="section">
        <h3 style="margin: 8px 0 4px; font-size: 0.95rem; color: #58a6ff;">Quick Quality Filters</h3>
        <div class="toggle-group">
          <label><input type="checkbox" name="filters.only4k" ${config.filters.only4k ? 'checked' : ''}><span>4K / 2160p only</span></label>
          <label><input type="checkbox" name="filters.only1080p" ${config.filters.only1080p ? 'checked' : ''}><span>1080p only</span></label>
          <label><input type="checkbox" name="filters.remuxOnly" ${config.filters.remuxOnly ? 'checked' : ''}><span>REMUX only</span></label>
          <label><input type="checkbox" name="filters.hdrOnly" ${config.filters.hdrOnly ? 'checked' : ''}><span>DV / HDR10 only</span></label>
          <label><input type="checkbox" name="filters.excludeCam" ${config.filters.excludeCam !== false ? 'checked' : ''}><span>Exclude CAM / TS / TC / SCREENER</span></label>
        </div>
      </div>
      <div class="section">
        <h3 style="margin: 8px 0 4px; font-size: 0.95rem; color: #58a6ff;">Audio & Subtitle Language Filters</h3>
        <div class="row">
          <div>
            <label for="audioInclude">Audio Languages to Keep</label>
            <input type="text" id="audioInclude" name="filters.audioLanguageInclude" value="${escapeHtml(config.filters.audioLanguageInclude)}" placeholder="FR, EN, MULTI">
            <p class="hint">Comma-separated. MULTI matches any multi-language stream.</p>
          </div>
          <div>
            <label for="audioExclude">Audio Languages to Exclude</label>
            <input type="text" id="audioExclude" name="filters.audioLanguageExclude" value="${escapeHtml(config.filters.audioLanguageExclude)}" placeholder="HINDI, TAMIL...">
            <p class="hint">Streams with these audio languages will be hidden.</p>
          </div>
        </div>
        <div class="row">
          <div>
            <label for="subInclude">Subtitle Languages to Keep</label>
            <input type="text" id="subInclude" name="filters.subtitleLanguageInclude" value="${escapeHtml(config.filters.subtitleLanguageInclude)}" placeholder="FR, EN, MULTI">
            <p class="hint">Comma-separated. MULTI matches multi-sub streams.</p>
          </div>
          <div>
            <label for="subExclude">Subtitle Languages to Exclude</label>
            <input type="text" id="subExclude" name="filters.subtitleLanguageExclude" value="${escapeHtml(config.filters.subtitleLanguageExclude)}" placeholder="AR, HE...">
            <p class="hint">Streams with these subtitle languages will be hidden.</p>
          </div>
        </div>
      </div>
      <div class="row">
        <div>
          <label for="timeoutMs">Request Timeout (ms)</label>
          <input type="number" id="timeoutMs" name="filters.timeoutMs" min="3000" max="15000" step="1000" value="${config.filters.timeoutMs}">
        </div>
      </div>
      <p class="hint">Timeout per source (Torrentio, Peerflix), fetched in parallel. Keep ≤ 8000ms so Stremio does not time out.</p>
    </div>

    <div class="card">
      <h2>📤 Import / Export</h2>
      <div class="btn-group" style="margin-bottom: 12px;">
        <button type="button" class="btn btn-secondary" id="copyJsonBtn">📋 Copy JSON</button>
        <button type="button" class="btn btn-secondary" id="copyB64Btn">📋 Copy Base64</button>
      </div>
      <div class="section">
        <label for="configImport">Import JSON or Base64</label>
        <textarea id="configImport" rows="4" placeholder="Paste JSON or Base64URL config here..."></textarea>
        <div class="btn-group">
          <button type="button" class="btn btn-secondary" id="importBtn">📥 Import</button>
        </div>
      </div>
    </div>
      <button type="button" class="btn btn-primary" id="saveBtn">💾 Save & Generate New URL</button>
      <button type="button" class="btn btn-secondary" id="resetBtn">🔄 Reset to Defaults</button>
    </div>
  </form>

  <div class="card">
    <h2>📦 Current Config (JSON)</h2>
    <div class="config-preview" id="configPreview">${escConfigPreview}</div>
  </div>

  <script>
    (function() {
      'use strict';
      console.log('[DMM] configure script loaded');

      function getDefaultConfig() {
        return {
          display: {
            showResolution: true, showSourceQuality: true, showCodec: true, showSize: true,
            showSeeders: true, showFilename: true, showCacheIndicator: true, showUncachedIndicator: false,
            showAudioLanguages: true, showSubtitles: true, showHdr: true, showAudioFormat: true,
            showDuration: true, showPackInfo: true
          },
          sorting: { mode: 'cache-seeders', limit: 100 },
          debrid: {
            hideUncached: false, prioritizeCached: true,
            services: {
              realdebrid: { enabled: true, apiKey: '' },
              alldebrid: { enabled: false, apiKey: '' },
              torbox: { enabled: false, apiKey: '' },
              premiumize: { enabled: false, apiKey: '' },
              debridlink: { enabled: false, apiKey: '' },
              offcloud: { enabled: false, apiKey: '' },
              highway: { enabled: false, apiKey: '' }
            }
          },
          filters: {
            minResolution: '', maxResolution: '', excludeKeywords: '3D', languageExclude: '',
            audioLanguageInclude: '', audioLanguageExclude: '',
            subtitleLanguageInclude: '', subtitleLanguageExclude: '',
            only4k: false, only1080p: false, remuxOnly: false, hdrOnly: false,
            excludeCam: true, timeoutMs: 7000
          }
        };
      }

      const PRESETS = {
        uhd: {
          'sorting.mode': 'cache-resolution-size',
          'filters.only4k': true,
          'filters.hdrOnly': true,
          'debrid.hideUncached': false
        },
        cache: {
          'sorting.mode': 'cache-resolution-size',
          'debrid.hideUncached': true
        },
        balanced: {
          'sorting.mode': 'cache-seeders',
          'debrid.hideUncached': false,
          'filters.only4k': false,
          'filters.hdrOnly': false,
          'filters.remuxOnly': false,
          'filters.excludeCam': true
        }
      };

      function setNested(obj, path, value) {
        const keys = path.split('.');
        let current = obj;
        for (let i = 0; i < keys.length - 1; i++) {
          if (!current[keys[i]] || typeof current[keys[i]] !== 'object') current[keys[i]] = {};
          current = current[keys[i]];
        }
        current[keys[keys.length - 1]] = value;
      }

      function collectConfig() {
        const form = document.getElementById('configForm');
        const config = getDefaultConfig();
        for (const el of form.querySelectorAll('[name]')) {
          let value;
          if (el.type === 'checkbox') value = el.checked;
          else if (el.type === 'number') value = el.value === '' ? null : Number(el.value);
          else value = el.value.trim();
          setNested(config, el.name, value);
        }
        if (config.sorting.limit == null || Number.isNaN(config.sorting.limit) || config.sorting.limit <= 0) config.sorting.limit = 0;
        if (config.filters.timeoutMs == null || Number.isNaN(config.filters.timeoutMs) || config.filters.timeoutMs <= 0) config.filters.timeoutMs = 7000;
        return config;
      }

      function encodeConfig(config) {
        const json = JSON.stringify(config);
        const b64 = btoa(unescape(encodeURIComponent(json)));
        return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }

      function decodeImport(text) {
        const trimmed = text.trim();
        if (!trimmed) return null;
        if (trimmed.startsWith('{')) {
          try { return JSON.parse(trimmed); } catch { return null; }
        }
        try {
          let b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
          while (b64.length % 4) b64 += '=';
          const json = decodeURIComponent(escape(atob(b64)));
          return JSON.parse(json);
        } catch { return null; }
      }

      function setField(name, value) {
        const form = document.getElementById('configForm');
        const el = form.elements.namedItem(name);
        if (!el) return;
        if (el.type === 'checkbox') el.checked = !!value;
        else el.value = value == null ? '' : value;
      }

      function applyPreset(name) {
        try {
          const preset = PRESETS[name]; if (!preset) return;
          for (const [k, v] of Object.entries(preset)) setField(k, v);
          const config = collectConfig();
          document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
          showToast('Preset applied: ' + name + '. Click Save to apply.');
        } catch (e) {
          console.error('applyPreset error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR applyPreset: ' + e.message;
          showToast('Error applying preset: ' + e.message);
        }
      }

      function importConfig() {
        try {
          const text = document.getElementById('configImport').value;
          const config = decodeImport(text);
          if (!config) { showToast('Invalid config (JSON or Base64 expected).'); return; }
          populateForm(config);
          document.getElementById('configPreview').textContent = JSON.stringify(collectConfig(), null, 2);
          showToast('Config imported. Click Save to apply.');
        } catch (e) {
          console.error('importConfig error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR importConfig: ' + e.message;
          showToast('Error importing config: ' + e.message);
        }
      }

      function copyConfigJson(btn) {
        try {
          const text = JSON.stringify(collectConfig(), null, 2);
          copyToClipboard(text, btn, '📋 Copy JSON');
        } catch (e) {
          console.error('copyConfigJson error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR copyConfigJson: ' + e.message;
          showToast('Error copying JSON: ' + e.message);
        }
      }

      function copyConfigBase64(btn) {
        try {
          const text = encodeConfig(collectConfig());
          copyToClipboard(text, btn, '📋 Copy Base64');
        } catch (e) {
          console.error('copyConfigBase64 error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR copyConfigBase64: ' + e.message;
          showToast('Error copying Base64: ' + e.message);
        }
      }

      function copyToClipboard(text, btn, originalText) {
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(text).then(() => markCopied(btn, originalText))
            .catch(() => fallbackCopy(text, btn, originalText));
        } else {
          fallbackCopy(text, btn, originalText);
        }
      }

      function fallbackCopy(text, btn, originalText) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        try {
          document.execCommand('copy');
          markCopied(btn, originalText);
        } catch {
          showToast('Copy failed: browser blocked clipboard access');
          btn.textContent = 'Failed';
          setTimeout(() => { btn.textContent = originalText; }, 2000);
        }
        document.body.removeChild(textarea);
      }

      function markCopied(btn, originalText) {
        btn.dataset.original = originalText;
        btn.textContent = 'Copied ✓';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = btn.dataset.original || originalText; btn.classList.remove('copied'); }, 2000);
      }

      function saveConfig() {
        try {
          const config = collectConfig();
          document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
          const encoded = encodeConfig(config);
          const origin = window.location.origin;
          const newManifestUrl = origin + '/' + encoded + '/manifest.json';
          const newConfigureUrl = origin + '/' + encoded + '/configure';
          document.getElementById('manifestUrl').textContent = newManifestUrl;
          document.getElementById('installLink').href = 'stremio://' + newManifestUrl.replace(/^https?:\/\//, '');
          history.replaceState(null, '', newConfigureUrl);
          showToast('Configuration saved! URL updated.');
        } catch (e) {
          console.error('saveConfig error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR saveConfig: ' + e.message;
          showToast('Error saving config: ' + e.message);
        }
      }

      function resetToDefaults() {
        try {
          const config = getDefaultConfig();
          populateForm(config);
          document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
          showToast('Reset to defaults. Click Save to apply.');
        } catch (e) {
          console.error('resetToDefaults error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR resetToDefaults: ' + e.message;
          showToast('Error resetting: ' + e.message);
        }
      }

      function populateForm(config) {
        const form = document.getElementById('configForm');
        const walk = (obj, prefix) => {
          for (const [key, value] of Object.entries(obj)) {
            const path = prefix ? prefix + '.' + key : key;
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              walk(value, path);
            } else {
              const el = form.elements.namedItem(path);
              if (!el) continue;
              if (el.type === 'checkbox') el.checked = !!value;
              else el.value = value == null ? '' : value;
            }
          }
        };
        walk(config, '');
      }

      function showToast(msg) {
        console.log('[DMM] toast:', msg);
        const toast = document.createElement('div');
        toast.textContent = msg;
        toast.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#238636;color:#fff;padding:12px 20px;border-radius:6px;z-index:9999;animation:slideIn 0.3s';
        document.body.appendChild(toast);
        setTimeout(() => { toast.style.animation = 'slideOut 0.3s'; setTimeout(() => toast.remove(), 300); }, 3000);
      }

      // Attach event listeners immediately (script runs at end of body, DOMContentLoaded already fired)
      (function attach() {
        // Preset buttons
        document.querySelectorAll('[data-preset]').forEach(btn => {
          btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
        });
        // Import/Export buttons
        const copyJsonBtn = document.getElementById('copyJsonBtn');
        const copyB64Btn = document.getElementById('copyB64Btn');
        const importBtn = document.getElementById('importBtn');
        if (copyJsonBtn) copyJsonBtn.addEventListener('click', () => copyConfigJson(copyJsonBtn));
        if (copyB64Btn) copyB64Btn.addEventListener('click', () => copyConfigBase64(copyB64Btn));
        if (importBtn) importBtn.addEventListener('click', importConfig);
        // Save/Reset buttons
        const saveBtn = document.getElementById('saveBtn');
        const resetBtn = document.getElementById('resetBtn');
        if (saveBtn) saveBtn.addEventListener('click', saveConfig);
        if (resetBtn) resetBtn.addEventListener('click', resetToDefaults);
        // Copy Manifest URL buttons
        document.querySelectorAll('[data-copy-manifest]').forEach(btn => {
          btn.addEventListener('click', () => copyToClipboard(btn.dataset.copyManifest, btn, 'Copy'));
        });
      })();

      // Make functions globally accessible for any remaining onclick handlers
      window.applyPreset = applyPreset;
      window.importConfig = importConfig;
      window.copyConfigJson = copyConfigJson;
      window.copyConfigBase64 = copyConfigBase64;
      window.saveConfig = saveConfig;
      window.resetToDefaults = resetToDefaults;

      const style = document.createElement('style');
      style.textContent = '@keyframes slideIn{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}@keyframes slideOut{from{transform:translateX(0);opacity:1}to{transform:translateX(100%);opacity:0}} .copied{background:#238636!important;border-color:#238636!important;color:#fff!important}';
      document.head.appendChild(style);
    })();
  </script>
</body>
</html>`;
}