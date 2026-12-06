// ── Video enhancement for guest webviews ─────────────────────────────────────
// Applies the user's Settings → Player defaults enhancement (brightness /
// contrast / saturation CSS filters + an SVG feConvolveMatrix sharpen) to
// <video> elements inside guest webviews — including embed iframes, via
// per-frame injection. Config is pushed from the renderer over the
// "video-enhance" channel; all-default config injects nothing.

const { ipcMain } = require("electron");

let cfg = {
  enabled: true,
  bright: 1,
  contrast: 1,
  saturate: 1,
  sharpen: false,
  boost: 1,
  fit: "",
};
const watched = new Set(); // live guest webContents

const clamp01 = (v) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0.5 && v <= 2 ? v : 1;
const clampBoost = (v) =>
  typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 4 ? v : 1;

// Fit modes: object-fit for real aspect mismatches; transform:scale for
// letterbox bars baked into the frame (object-fit can't reach those).
const FIT_MAP = {
  cover: { fit: "cover" },
  fill: { fit: "fill" },
  zoom: { scale: 1.34 },
  zoomwide: { scale: 1.55 },
};

const SHARP_DEFS =
  '<filter id="sb-vsharp">' +
  '<feConvolveMatrix order="3" preserveAlpha="true" ' +
  'kernelMatrix="0 -0.3 0 -0.3 2.2 -0.3 0 -0.3 0"/></filter>';

// Volume-boost JS: routes video audio through a GainNode. Cross-origin
// media silences when tapped by WebAudio, so only blob:/MSE or same-origin
// sources are boosted; everything else keeps its direct output. The element's
// own volume still applies upstream of the gain tap.
function boostJs() {
  const b = cfg.enabled === false ? 1 : cfg.boost;
  return `
window.__sbBoost=${b};
if(!window.__sbBoostW){
window.__sbBoostW=1;window.__sbGn=new Map();
window.__sbBoostGo=function(){
 var vs=document.querySelectorAll('video');
 for(var i=0;i<vs.length;i++){var v=vs[i];
  try{
   var gn=window.__sbGn.get(v);
   if(!gn){
    if(!(window.__sbBoost>1))continue;
    var ok=!!v.srcObject;
    if(!ok){var cs=v.currentSrc||v.src||'';
     if(cs.indexOf('blob:')===0)ok=true;
     else if(cs){try{ok=new URL(cs,document.baseURI).origin===location.origin}catch(e){ok=false}}
    }
    if(!ok)continue;
    var AC=window.AudioContext||window.webkitAudioContext;if(!AC)continue;
    var cx=window.__sbAC||(window.__sbAC=new AC());
    var sn=cx.createMediaElementSource(v);
    var g=cx.createGain();
    sn.connect(g);g.connect(cx.destination);
    gn=g;window.__sbGn.set(v,g);
    var rs=function(){try{cx.resume()}catch(e){}};
    v.addEventListener('play',rs);document.addEventListener('click',rs);
   }
   gn.gain.value=window.__sbBoost>1?window.__sbBoost:1;
  }catch(e){}
 }};
setInterval(window.__sbBoostGo,2000);}
window.__sbBoostGo&&window.__sbBoostGo();`;
}

function injectJs() {
  const decls = [];
  if (cfg.enabled !== false) {
    const parts = [];
    if (cfg.bright !== 1) parts.push(`brightness(${cfg.bright})`);
    if (cfg.contrast !== 1) parts.push(`contrast(${cfg.contrast})`);
    if (cfg.saturate !== 1) parts.push(`saturate(${cfg.saturate})`);
    if (cfg.sharpen) parts.push("url(#sb-vsharp)");
    if (parts.length) decls.push(`filter:${parts.join(" ")} !important`);
    const f = FIT_MAP[cfg.fit];
    if (f) {
      if (f.fit) decls.push(`object-fit:${f.fit} !important`);
      if (f.scale) decls.push(`transform:scale(${f.scale}) !important`);
    }
  }
  let visual;
  if (!decls.length) {
    // Defaults / disabled: remove previously injected nodes so the change
    // applies live to an already-playing video.
    visual = `var s=document.getElementById('sb-venh');if(s)s.remove();
      var g=document.getElementById('sb-vsharpdefs');if(g)g.remove();`;
  } else {
    const rule = `video{${decls.join(";")}}`;
    visual = `var st=document.getElementById('sb-venh');
    if(!st){st=document.createElement('style');st.id='sb-venh';
      (document.head||document.documentElement).appendChild(st);}
    st.textContent=${JSON.stringify(rule)};
    if(${cfg.sharpen && cfg.enabled !== false ? "true" : "false"}&&!document.getElementById('sb-vsharpdefs')){
      var s=document.createElementNS('http://www.w3.org/2000/svg','svg');
      s.id='sb-vsharpdefs';s.setAttribute('width','0');s.setAttribute('height','0');
      s.setAttribute('style','position:absolute');
      s.innerHTML=${JSON.stringify(SHARP_DEFS)};
      (document.body||document.documentElement).appendChild(s);
    }`;
  }
  return `(function(){${visual}\n${boostJs()}})()`;
}

function applyTo(wc) {
  if (wc.isDestroyed()) return;
  const js = injectJs();
  try {
    for (const f of wc.frames || []) {
      // The app's own player page manages its filter itself — injecting the
      // !important rule there would defeat its in-player Enhance toggle.
      const u = f.url || "";
      if (
        u.startsWith("http://127.0.0.1") ||
        u.startsWith("http://localhost") ||
        u === "about:blank" ||
        u === ""
      )
        continue;
      f.executeJavaScript(js).catch(() => {});
    }
  } catch {}
}

// Watch a guest so enhancement survives navigations and reaches iframes.
function watch(wc) {
  if (!wc || wc.isDestroyed() || watched.has(wc)) return;
  watched.add(wc);
  wc.once("destroyed", () => watched.delete(wc));
  wc.on("dom-ready", () => applyTo(wc));
  wc.on("did-frame-navigate", () => applyTo(wc));
  wc.on("did-navigate-in-page", () => applyTo(wc));
}

function register() {
  ipcMain.on("video-enhance", (_e, c) => {
    cfg = {
      enabled: c?.enabled !== false,
      bright: clamp01(c?.bright),
      contrast: clamp01(c?.contrast),
      saturate: clamp01(c?.saturate),
      sharpen: c?.sharpen === true,
      boost: clampBoost(c?.boost),
      fit: FIT_MAP[c?.fit] ? c.fit : "",
    };
    // Live-apply to everything currently playing
    for (const wc of watched) applyTo(wc);
  });
}

// Live config snapshot — served over /enhance on the player server so the
// app's own player page can pick up settings changes mid-playback (it can't
// receive IPC without a preload).
function get() {
  return { ...cfg };
}

module.exports = { register, watch, get };
