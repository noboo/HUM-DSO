/* =========================================================
   RIG-OS // MK.II — Standalone Engine (Vanilla JS + Web Audio API)
   No build tools required. Ready for GitHub Pages.
   ========================================================= */

(() => {
  const STORAGE_KEY = "rig_os_mk2_logs_v1";
  const THEME_KEY = "rig_os_mk2_theme_v1";
  const MODEL_KEY = "rig_os_mk2_model_v1";

  // State
  let audioLive = false;
  let audioCtx = null;
  let analyser = null;
  let mediaStream = null;
  let timeBuf = null;
  let freqBuf = null;

  let currentTab = "octave";
  let selectedString = { num: 6, label: "6E", freq: 82.41 };
  let scaleMm = 648;
  let currentCent = 8.5;

  // Noise / Pot state
  const noiseHistory = new Array(220).fill(-65);
  const spikeHistory = new Array(220).fill(false);
  let simTouchOn = false;
  let groundRefDb = null;
  let potSpikes = new Set(); // 0..10 integer positions
  let spikeCount = 0;

  // Fretboard state: key = "str-fret" -> "ok" | "buzz" | "choke"
  const fretMap = {};
  let selectedFret = { str: 1, fret: 15 };

  // Logs
  let logs = [];

  // DOM helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // ---------- INIT ----------
  function init() {
    loadTheme();
    loadLogs();
    buildRackLeds();
    buildPotScale();
    buildFretboard();
    bindEvents();
    updateOctaveUI(currentCent, selectedString.freq);
    renderLogs();
    requestAnimationFrame(mainLoop);
  }

  // ---------- THEME ----------
  function loadTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "std";
    setTheme(saved);
  }
  function setTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    $$(".theme-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeSet === theme);
    });
  }

  // ---------- BUILD UI ELEMENTS ----------
  function buildRackLeds() {
    const bar = $("#rack-bar");
    bar.innerHTML = "";
    for (let i = -20; i <= 20; i++) {
      const seg = document.createElement("div");
      seg.className = "led-seg" + (i === 0 ? " center-seg" : "");
      seg.dataset.idx = i;
      bar.appendChild(seg);
    }
  }

  function buildPotScale() {
    const wrap = $("#pot-scale");
    wrap.innerHTML = "";
    for (let i = 0; i <= 10; i++) {
      const cell = document.createElement("div");
      cell.className = "pot-cell";
      cell.id = `pot-cell-${i}`;
      cell.textContent = i;
      wrap.appendChild(cell);
    }
  }

  function buildFretboard() {
    const grid = $("#fretboard-grid");
    grid.innerHTML = "";
    const strNames = ["1E", "2B", "3G", "4D", "5A", "6E"];

    // Header row
    const corner = document.createElement("div");
    corner.className = "fb-hdr";
    corner.textContent = "STR";
    grid.appendChild(corner);

    for (let f = 0; f <= 24; f++) {
      const h = document.createElement("div");
      h.className = "fb-hdr";
      h.textContent = f === 0 ? "OPEN" : f;
      grid.appendChild(h);
    }

    // 6 strings
    for (let s = 1; s <= 6; s++) {
      const lbl = document.createElement("div");
      lbl.className = "fb-str-lbl";
      lbl.textContent = strNames[s - 1];
      grid.appendChild(lbl);

      for (let f = 0; f <= 24; f++) {
        const cell = document.createElement("div");
        cell.className = "fb-cell" + (f === 0 ? " nut-col" : "");
        cell.dataset.str = s;
        cell.dataset.fret = f;
        if (s === selectedFret.str && f === selectedFret.fret) {
          cell.classList.add("selected");
        }
        cell.addEventListener("click", () => selectFret(s, f));
        grid.appendChild(cell);
      }
    }
  }

  // ---------- EVENTS ----------
  function bindEvents() {
    // Tabs
    $$(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentTab = btn.dataset.tab;
        $$(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        $$(".panel-section").forEach((sec) => {
          sec.classList.toggle("active", sec.id === `tab-${currentTab}`);
        });
      });
    });

    // Theme
    $$(".theme-btn").forEach((btn) => {
      btn.addEventListener("click", () => setTheme(btn.dataset.themeSet));
    });

    // Audio toggle
    $("#btn-audio").addEventListener("click", toggleAudio);

    // String selector
    $$("#string-selector .mini-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$("#string-selector .mini-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        selectedString = {
          num: Number(btn.dataset.str),
          label: btn.textContent,
          freq: Number(btn.dataset.freq),
        };
        updateOctaveUI(currentCent, selectedString.freq);
      });
    });

    // Scale selector
    $$("#scale-selector .mini-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$("#scale-selector .mini-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        scaleMm = Number(btn.dataset.scale);
        $("#custom-scale").value = scaleMm;
        updateOctaveUI(currentCent, selectedString.freq);
      });
    });

    $("#custom-scale").addEventListener("input", (e) => {
      const val = parseFloat(e.target.value);
      if (val >= 500 && val <= 900) {
        scaleMm = val;
        $$("#scale-selector .mini-btn").forEach((b) => b.classList.remove("active"));
        updateOctaveUI(currentCent, selectedString.freq);
      }
    });

    $("#screw-pitch").addEventListener("change", () => updateOctaveUI(currentCent, selectedString.freq));
    $("#bridge-type").addEventListener("change", () => updateOctaveUI(currentCent, selectedString.freq));

    // Octave demo slider
    $("#sim-cent").addEventListener("input", (e) => {
      currentCent = parseFloat(e.target.value);
      updateOctaveUI(currentCent, selectedString.freq);
    });
    $("#sim-cent-zero").addEventListener("click", () => {
      currentCent = 0;
      $("#sim-cent").value = 0;
      updateOctaveUI(0, selectedString.freq);
    });

    // Log Octave
    $("#btn-log-octave").addEventListener("click", logOctave);

    // Noise controls
    $("#sim-touch-btn").addEventListener("click", () => {
      simTouchOn = !simTouchOn;
      $("#sim-touch-btn").textContent = `弦タッチ (アース確認: ${simTouchOn ? "ON" : "OFF"})`;
      $("#sim-touch-btn").classList.toggle("active", simTouchOn);
    });

    $("#sim-pot-pos").addEventListener("input", (e) => {
      $("#sim-pot-pos-val").textContent = parseFloat(e.target.value).toFixed(1);
    });

    $("#sim-spike-btn").addEventListener("click", () => {
      const pos = Math.round(parseFloat($("#sim-pot-pos").value));
      triggerScratchSpike(pos);
    });

    $("#btn-ground-ref").addEventListener("click", () => {
      groundRefDb = noiseHistory[noiseHistory.length - 1];
      $("#ground-drop-val").textContent = `基準: ${groundRefDb.toFixed(1)} dB`;
    });

    $("#btn-noise-reset").addEventListener("click", () => {
      noiseHistory.fill(-65);
      spikeHistory.fill(false);
      potSpikes.clear();
      spikeCount = 0;
      groundRefDb = null;
      $("#spike-count-val").textContent = "0 件";
      $("#ground-drop-val").textContent = "未計測";
      renderPotScale();
    });

    $("#btn-log-noise").addEventListener("click", logNoise);

    // Fret controls
    $("#btn-mark-ok").addEventListener("click", () => markFret("ok"));
    $("#btn-mark-buzz").addEventListener("click", () => markFret("buzz"));
    $("#btn-mark-choke").addEventListener("click", () => markFret("choke"));
    $("#btn-fret-clear").addEventListener("click", () => {
      Object.keys(fretMap).forEach((k) => delete fretMap[k]);
      refreshFretboardVisuals();
    });
    $("#sim-buzz-btn").addEventListener("click", () => {
      $("#buzz-ratio-val").textContent = "38.6 %";
      $("#sustain-val").textContent = "BUZZ";
      markFret("buzz");
    });
    $("#sim-choke-btn").addEventListener("click", () => {
      $("#buzz-ratio-val").textContent = "64.2 %";
      $("#sustain-val").textContent = "CHOKE-OUT";
      markFret("choke");
    });
    $("#btn-log-fret").addEventListener("click", logFret);

    // Model & Log actions
    const savedModel = localStorage.getItem(MODEL_KEY) || "";
    $("#guitar-model").value = savedModel;
    $("#guitar-model").addEventListener("input", (e) => {
      localStorage.setItem(MODEL_KEY, e.target.value);
    });

    $("#btn-clear-log").addEventListener("click", () => {
      if (confirm("記録された診断ログをすべて消去しますか？")) {
        logs = [];
        saveLogs();
        renderLogs();
        $("#rx-body").innerHTML = `<p class="rx-placeholder">左のログ行をクリックすると、症状に応じたリペア・調整のチェックポイントが表示されます。</p>`;
      }
    });

    $("#btn-print-report").addEventListener("click", () => {
      $("#print-model").textContent = "MODEL: " + ($("#guitar-model").value || "未入力");
      $("#print-date").textContent = "DATE: " + new Date().toLocaleString("ja-JP");
      window.print();
    });
  }

  // ---------- WEB AUDIO I/F ----------
  async function toggleAudio() {
    const btn = $("#btn-audio");
    if (audioLive) {
      if (mediaStream) mediaStream.getTracks().forEach((t) => t.stop());
      if (audioCtx) audioCtx.close();
      audioLive = false;
      btn.classList.remove("live");
      $("#audio-label").textContent = "DEMO SIM";
      $$(".demo-bar").forEach((el) => el.classList.remove("hidden"));
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 4096;
      src.connect(analyser);

      timeBuf = new Float32Array(analyser.fftSize);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);

      audioLive = true;
      btn.classList.add("live");
      $("#audio-label").textContent = "AUDIO I/F LIVE";
      $$(".demo-bar").forEach((el) => el.classList.add("hidden"));
    } catch (err) {
      alert("オーディオ入力の取得に失敗しました。HTTPS環境（GitHub Pages）またはマイク許可を確認してください。\n" + err.message);
    }
  }

  // Simple Autocorrelation Pitch Detector
  function detectPitch(buf, sampleRate) {
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    if (rms < 0.008) return -1;

    let bestOffset = -1;
    let bestCorr = 0;
    const minOffset = Math.floor(sampleRate / 1200);
    const maxOffset = Math.floor(sampleRate / 65);

    for (let offset = minOffset; offset < maxOffset; offset++) {
      let corr = 0;
      for (let i = 0; i < 1024; i++) {
        corr += buf[i] * buf[i + offset];
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestOffset = offset;
      }
    }
    return bestOffset > 0 ? sampleRate / bestOffset : -1;
  }

  function freqToNearestNote(freq) {
    const notes = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const midi = 69 + 12 * Math.log2(freq / 440);
    const nearest = Math.round(midi);
    const cent = (midi - nearest) * 100;
    const name = notes[((nearest % 12) + 12) % 12] + (Math.floor(nearest / 12) - 1);
    return { name, cent };
  }

  // ---------- OCTAVE / SADDLE CALC ----------
  function updateOctaveUI(cent, freq) {
    const sign = cent > 0 ? "+" : "";
    $("#oct-cent-display").textContent = `${sign}${cent.toFixed(1)} cent`;
    $("#oct-freq").textContent = `${freq.toFixed(2)} Hz`;

    const noteInfo = freqToNearestNote(freq);
    $("#oct-note").textContent = audioLive ? noteInfo.name : selectedString.label;

    // LED Bar (-50c to +50c mapped to -20..+20)
    const activeIdx = Math.max(-20, Math.min(20, Math.round(cent / 2.5)));
    const absC = Math.abs(cent);
    const statusPill = $("#oct-status");

    $$("#rack-bar .led-seg").forEach((seg) => {
      seg.classList.remove("lit-ok", "lit-warn", "lit-fail");
      const idx = Number(seg.dataset.idx);
      if (idx === activeIdx) {
        if (absC <= 2) seg.classList.add("lit-ok");
        else if (absC <= 10) seg.classList.add("lit-warn");
        else seg.classList.add("lit-fail");
      }
    });

    if (absC <= 2) {
      statusPill.className = "status-pill ok";
      statusPill.textContent = "◆ LOCKED";
    } else if (absC <= 10) {
      statusPill.className = "status-pill warn";
      statusPill.textContent = "▲ ADJUST";
    } else {
      statusPill.className = "status-pill fail";
      statusPill.textContent = "✕ OUT OF TUNE";
    }

    // Physical saddle delta: dL = L * (2^(cent/1200) - 1)
    const deltaMm = scaleMm * (Math.pow(2, cent / 1200) - 1);
    const pitchMm = parseFloat($("#screw-pitch").value);
    const turns = Math.abs(deltaMm) / pitchMm;
    const bridge = $("#bridge-type").value;

    const mmText = $("#saddle-mm-text");
    const turnText = $("#saddle-turns-text");

    if (Math.abs(deltaMm) < 0.08) {
      mmText.textContent = "調整不要 (ジャスト ±0.00 mm)";
      turnText.textContent = "サドル位置は適正です";
    } else if (deltaMm > 0) {
      mmText.textContent = `後ろへ（テール側） +${deltaMm.toFixed(2)} mm`;
      turnText.textContent = `ビス回転目安: 約 ${turns.toFixed(1)} 回転（締める / 時計回り）`;
    } else {
      mmText.textContent = `前へ（ネック側） ${deltaMm.toFixed(2)} mm`;
      turnText.textContent = `ビス回転目安: 約 ${turns.toFixed(1)} 回転（緩める / 反時計回り）`;
    }

    // TOM alert
    const tomAlert = $("#tom-alert");
    if (bridge === "tom" && deltaMm > 4.5) {
      tomAlert.classList.remove("hidden");
    } else {
      tomAlert.classList.add("hidden");
    }

    // Update SVG Vector
    const offsetPx = Math.max(-120, Math.min(120, deltaMm * 22));
    const targetX = 180 + offsetPx;
    $("#vec-arrow-line").setAttribute("x2", targetX);
    $("#vec-target-box").setAttribute("x", targetX - 7);
    if (offsetPx >= 0) {
      $("#vec-arrow-head").setAttribute("points", `${targetX},45 ${targetX - 10},39 ${targetX - 10},51`);
    } else {
      $("#vec-arrow-head").setAttribute("points", `${targetX},45 ${targetX + 10},39 ${targetX + 10},51`);
    }
  }

  // ---------- NOISE & POT ----------
  function triggerScratchSpike(pos) {
    spikeCount++;
    potSpikes.add(pos);
    noiseHistory[noiseHistory.length - 1] = -14;
    spikeHistory[spikeHistory.length - 1] = true;
    $("#spike-count-val").textContent = `${spikeCount} 件`;
    renderPotScale();
  }

  function renderPotScale() {
    for (let i = 0; i <= 10; i++) {
      const cell = $(`#pot-cell-${i}`);
      const hit = potSpikes.has(i);
      cell.classList.toggle("has-spike", hit);
      cell.textContent = hit ? `${i} ✕` : `${i}`;
    }
  }

  function drawNoiseScope() {
    const canvas = $("#noise-canvas");
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const styles = getComputedStyle(document.documentElement);
    const cAccent = styles.getPropertyValue("--accent").trim();
    const cFail = styles.getPropertyValue("--fail").trim();
    const cLine = styles.getPropertyValue("--line").trim();

    ctx.clearRect(0, 0, w, h);

    // Grid
    ctx.strokeStyle = cLine;
    ctx.lineWidth = 1;
    for (let y = 30; y < h; y += 35) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Line
    ctx.strokeStyle = cAccent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < noiseHistory.length; i++) {
      const x = (i / (noiseHistory.length - 1)) * w;
      const norm = Math.max(0, Math.min(1, (noiseHistory[i] + 90) / 80));
      const y = h - norm * (h - 20) - 10;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Spike markers
    ctx.fillStyle = cFail;
    for (let i = 0; i < spikeHistory.length; i++) {
      if (spikeHistory[i]) {
        const x = (i / (spikeHistory.length - 1)) * w;
        ctx.fillRect(x - 2, 0, 4, h);
      }
    }
  }

  // ---------- FRETBOARD ----------
  function selectFret(str, fret) {
    selectedFret = { str, fret };
    $("#fret-pos-val").textContent = `${str}弦 ${fret === 0 ? "開放" : fret + "F"}`;
    $$(".fb-cell").forEach((c) => {
      c.classList.toggle("selected", Number(c.dataset.str) === str && Number(c.dataset.fret) === fret);
    });
  }

  function markFret(state) {
    const key = `${selectedFret.str}-${selectedFret.fret}`;
    fretMap[key] = state;
    refreshFretboardVisuals();
    const pill = $("#fret-status");
    if (state === "ok") {
      pill.className = "status-pill ok";
      pill.textContent = "◆ NORMAL";
    } else if (state === "buzz") {
      pill.className = "status-pill warn";
      pill.textContent = "▲ BUZZ DETECTED";
    } else {
      pill.className = "status-pill fail";
      pill.textContent = "✕ CHOKE-OUT";
    }
  }

  function refreshFretboardVisuals() {
    $$(".fb-cell").forEach((c) => {
      const key = `${c.dataset.str}-${c.dataset.fret}`;
      const st = fretMap[key];
      c.classList.remove("state-ok", "state-buzz", "state-choke");
      c.textContent = "";
      if (st === "ok") {
        c.classList.add("state-ok");
        c.textContent = "◆";
      } else if (st === "buzz") {
        c.classList.add("state-buzz");
        c.textContent = "▲";
      } else if (st === "choke") {
        c.classList.add("state-choke");
        c.textContent = "✕";
      }
    });
  }

  // ---------- LOGS & PRESCRIPTIONS ----------
  function addLog(entry) {
    logs.unshift({
      id: Date.now(),
      time: new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      ...entry,
    });
    saveLogs();
    renderLogs();
    showPrescription(logs[0]);
  }

  function logOctave() {
    const deltaMm = scaleMm * (Math.pow(2, currentCent / 1200) - 1);
    const absC = Math.abs(currentCent);
    const status = absC <= 2 ? "ok" : absC <= 10 ? "warn" : "fail";
    const dir = deltaMm >= 0 ? `後ろ +${deltaMm.toFixed(2)}mm` : `前 ${deltaMm.toFixed(2)}mm`;
    let rx = "オクターブピッチは良好です。このまま本締め・最終チューニングへ進めます。";
    if (status !== "ok") {
      rx = `${selectedString.label}弦の12F実音が ${currentCent > 0 ? "シャープ" : "フラット"}（${currentCent.toFixed(1)}c）しています。サドルを${dir}動かしてください。`;
      if ($("#bridge-type").value === "tom" && deltaMm > 4.5) {
        rx += " TOMブリッジで可動域が足りない場合は、サドルのコマを180度前後反転させて支点を後ろへ稼いでください。";
      }
    }
    addLog({
      module: "OCTAVE",
      target: `${selectedString.label} (${scaleMm}mm)`,
      result: `${currentCent > 0 ? "+" : ""}${currentCent.toFixed(1)}c / ${dir}`,
      status,
      rx,
    });
  }

  function logNoise() {
    const target = $("#pot-target").value;
    const curDb = noiseHistory[noiseHistory.length - 1];
    const drop = groundRefDb !== null ? groundRefDb - curDb : null;
    let status = "ok";
    let resText = `Floor ${curDb.toFixed(1)}dB / ガリ ${spikeCount}件`;
    let rx = "電装系のノイズレベル・ポット接触は正常範囲内です。";

    if (spikeCount > 0) {
      status = "fail";
      const posList = Array.from(potSpikes).sort((a, b) => a - b).join(", ");
      rx = `${target} の目盛り [${posList}] 付近でガリ（接触不良スパイク）を検知。接点復活剤での洗浄か、ポット本体の交換を推奨します。`;
    } else if (drop !== null && drop < 6) {
      status = "warn";
      resText += ` / アース減衰 ${drop.toFixed(1)}dB`;
      rx = "弦に触れた際のノイズ減衰が小さい（6dB未満）ため、ブリッジ裏の弦アース線の断線・ハンダ浮き、またはジャックのコールド側接触不良を点検してください。";
    } else if (drop !== null) {
      resText += ` / アース減衰 -${drop.toFixed(1)}dB`;
    }

    addLog({ module: "NOISE/POT", target, result: resText, status, rx });
  }

  function logFret() {
    const key = `${selectedFret.str}-${selectedFret.fret}`;
    const st = fretMap[key] || "ok";
    const posStr = `${selectedFret.str}弦 ${selectedFret.fret === 0 ? "開放" : selectedFret.fret + "F"}`;
    const status = st === "ok" ? "ok" : st === "buzz" ? "warn" : "fail";
    let rx = `${posStr} に異常なビビり・音詰まりは見られません。`;
    if (st === "buzz") {
      rx = selectedFret.fret === 0
        ? `${posStr} で金属的なバズを検知。ナット溝の切りすぎ（低すぎ）や溝角度不良の疑いがあります。`
        : `${posStr} で微細なフレットバズを検知。1つ先のフレット浮き、またはネックの逆反り（トラスロッド締めすぎ）をストレートエッジで確認してください。`;
    } else if (st === "choke") {
      rx = `${posStr} でチョーキング音詰まり（チョークアウト）を検知。指板Rに対して弦高が低すぎるか、ハイポジションのハイ起き・部分的なフレット浮きが原因です。`;
    }
    addLog({
      module: "FRET/CHOKE",
      target: posStr,
      result: st.toUpperCase(),
      status,
      rx,
    });
  }

  function saveLogs() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
  }
  function loadLogs() {
    try {
      logs = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    } catch {
      logs = [];
    }
  }

  function renderLogs() {
    const tbody = $("#log-tbody");
    tbody.innerHTML = "";
    logs.forEach((item) => {
      const tr = document.createElement("tr");
      const badgeText = item.status === "ok" ? "◆ OK" : item.status === "warn" ? "▲ WARN" : "✕ FAIL";
      tr.innerHTML = `
        <td>${item.time}</td>
        <td>${item.module}</td>
        <td>${item.target}</td>
        <td>${item.result}</td>
        <td><span class="status-pill ${item.status}">${badgeText}</span></td>
        <td><button class="del-row-btn" title="削除">✕</button></td>
      `;
      tr.addEventListener("click", (e) => {
        if (e.target.classList.contains("del-row-btn")) {
          logs = logs.filter((l) => l.id !== item.id);
          saveLogs();
          renderLogs();
          return;
        }
        $$("#log-tbody tr").forEach((r) => r.classList.remove("selected-row"));
        tr.classList.add("selected-row");
        showPrescription(item);
      });
      tbody.appendChild(tr);
    });
  }

  function showPrescription(item) {
    $("#rx-body").innerHTML = `
      <div class="rx-title">[${item.module}] ${item.target} — ${item.result}</div>
      <p>${item.rx}</p>
    `;
  }

  // ---------- MAIN ANIMATION LOOP ----------
  let lastDb = -65;
  function mainLoop() {
    if (audioLive && analyser) {
      analyser.getFloatTimeDomainData(timeBuf);
      analyser.getByteFrequencyData(freqBuf);

      // Compute RMS dB
      let sum = 0;
      for (let i = 0; i < timeBuf.length; i++) sum += timeBuf[i] * timeBuf[i];
      const rms = Math.sqrt(sum / timeBuf.length);
      const db = Math.max(-90, 20 * Math.log10(rms + 1e-6));

      if (currentTab === "octave") {
        const f = detectPitch(timeBuf, audioCtx.sampleRate);
        if (f > 65 && f < 1200) {
          const info = freqToNearestNote(f);
          currentCent = info.cent;
          updateOctaveUI(currentCent, f);
        }
      } else if (currentTab === "noise") {
        const isSpike = db - lastDb > 18 && db > -38;
        noiseHistory.push(db);
        noiseHistory.shift();
        spikeHistory.push(isSpike);
        spikeHistory.shift();
        if (isSpike) {
          spikeCount++;
          $("#spike-count-val").textContent = `${spikeCount} 件`;
        }
        lastDb = db;
        $("#noise-db-val").textContent = `${db.toFixed(1)} dB`;
        if (groundRefDb !== null) {
          const drop = groundRefDb - db;
          $("#ground-drop-val").textContent = `${drop >= 0 ? "-" : "+"}${Math.abs(drop).toFixed(1)} dB`;
        }
        drawNoiseScope();
      } else if (currentTab === "fret") {
        // High-freq buzz ratio (energy above 3kHz vs total)
        let lowE = 0, highE = 0;
        const binHz = audioCtx.sampleRate / analyser.fftSize;
        const splitBin = Math.floor(3000 / binHz);
        for (let i = 2; i < freqBuf.length; i++) {
          if (i < splitBin) lowE += freqBuf[i];
          else highE += freqBuf[i];
        }
        const ratio = lowE > 50 ? (highE / (lowE + highE)) * 100 : 0;
        $("#buzz-ratio-val").textContent = `${ratio.toFixed(1)} %`;
      }
    } else {
      // DEMO SIM animation for noise timeline
      if (currentTab === "noise") {
        const base = simTouchOn ? -74 : -54;
        const jitter = (Math.random() - 0.5) * 3.5;
        const db = base + jitter;
        noiseHistory.push(db);
        noiseHistory.shift();
        spikeHistory.push(false);
        spikeHistory.shift();
        $("#noise-db-val").textContent = `${db.toFixed(1)} dB`;
        if (groundRefDb !== null) {
          const drop = groundRefDb - db;
          $("#ground-drop-val").textContent = `${drop >= 0 ? "-" : "+"}${Math.abs(drop).toFixed(1)} dB`;
        }
        drawNoiseScope();
      }
    }

    requestAnimationFrame(mainLoop);
  }

  init();
})();
