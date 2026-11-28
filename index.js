// -- Streambert main process entry point ---------------------------------------
// Responsible for: window creation, session setup, ad-blocking, scheduled
// backup trigger, and app lifecycle. All heavy IPC logic lives in src/ipc/.

const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  webContents,
  screen,
  Notification,
  globalShortcut,
} = require("electron");
const path = require("path");
const fs = require("fs");

// -- RAM / performance flags ---------------------------------------------------
// Low-RAM mode is ON by default. Disable it with STREAMBERT_LOW_RAM=0.
if (process.env.STREAMBERT_LOW_RAM === undefined) {
  process.env.STREAMBERT_LOW_RAM = "1";
}
if (process.env.STREAMBERT_LOW_RAM === "1") {
  app.commandLine.appendSwitch(
    "js-flags",
    "--max-old-space-size=256 --expose-gc",
  );
  console.log("STREAMBERT_LOW_RAM mode on");
  // Run the network stack in the browser process → one less utility process
  app.commandLine.appendSwitch("enable-features", "NetworkServiceInProcess2");
  // Cap disk cache and limit renderer processes
  app.commandLine.appendSwitch("disk-cache-size", String(80 * 1024 * 1024));
  app.commandLine.appendSwitch("renderer-process-limit", "3");
} else {
  console.log("STREAMBERT_LOW_RAM mode off");
}

// -- Startup benchmark ---------------------------------------------------------
const _t0 = Date.now();
const _bench = (label) =>
  console.log(`[boot] ${label}: +${Date.now() - _t0}ms`);

// -- Sub-modules ---------------------------------------------------------------
const blockStats = require("./src/ipc/blockStats");
const siteTweaks = require("./src/ipc/siteTweaks");
const storageIpc = require("./src/ipc/storage");
const downloadsIpc = require("./src/ipc/downloads");
const subtitlesIpc = require("./src/ipc/subtitles");
const hianimeIpc = require("./src/ipc/hianime");
const playerIpc = require("./src/ipc/player");
const networkIpc = require("./src/ipc/network");
const adultChannelsIpc = require("./src/ipc/adultChannels");
const widevineIpc = require("./src/ipc/widevine");
const videoEnhanceIpc = require("./src/ipc/videoEnhance");

// WebRTC IP-leak protection is a command-line switch — must land before ready.
networkIpc.applyWebRtcFlag();
widevineIpc.applyWidevineFlag();
const discordRpc = require("./src/ipc/discordRpc");

// -- Ad/tracker block list -----------------------------------------------------
const BLOCKED_HOSTS = [
  "*://www.google-analytics.com/*",
  "*://analytics.google.com/*",
  "*://googletagmanager.com/*",
  "*://www.googletagmanager.com/*",
  "*://googletagservices.com/*",
  "*://doubleclick.net/*",
  "*://*.doubleclick.net/*",
  "*://adservice.google.com/*",
  "*://adservice.google.de/*",
  "*://pagead2.googlesyndication.com/*",
  "*://stats.g.doubleclick.net/*",
  "*://yt3.ggpht.com/ytc/*",
  "*://fonts.googleapis.com/*",
  "*://fonts.gstatic.com/*",
  "*://googleapis.com/*",
  "*://gstatic.com/*",
  "*://cdn.adx1.com/*",
  "*://intelligenceadx.com/*",
  "*://adsco.re/*",
  "*://mc.yandex.com/*",
  "*://mc.yandex.ru/*",
  "*://bvtpk.com/*",
  "*://my.rtmark.net/*",
  "*://b7510.com/*",
  "*://gt.unbrownunflat.com/*",
  "*://im.malocacomals.com/*",
  "*://users.videasy.net/*",
  "*://nf.sixmossin.com/*",
  "*://realizationnewestfangs.com/*",
  "*://acscdn.com/*",
  "*://lt.taloseempest.com/*",
  "*://pl26708123.profitableratecpm.com/*",
  "*://preferencenail.com/*",
  "*://protrafficinspector.com/*",
  "*://s10.histats.com/*",
  "*://weirdopt.com/*",
  "*://cloudflareinsights.com/*",
  "*://*.cloudflareinsights.com/*",
  "*://kettledroopingcontinuation.com/*",
  "*://wayfarerorthodox.com/*",
  "*://woxaglasuy.net/*",
  "*://adeptspiritual.com/*",
  "*://www.calculating-laugh.com/*",
  "*://amavhxdlofklxjg.xyz/*",
  "*://7jtjubf8p5kq7x3z2.u3qleufcm6vure326ktfpbj.cfd/*",
  "*://5mq.get64t9vqg8pnbex1y463o.rest/*",
  "*://usrpubtrk.com/*",
  "*://adexchangeclear.com/*",
  "*://rzjzjnavztycv.online/*",
  "*://tmstr4.cloudnestra.com/*",
  "*://tmstr4.neonhorizonworkshops.com/*",
  "*://hameltnoummos.com/*",
  "*://ancillammmm.com/*",
  "*://*.ancillammmm.com/*",
  "*://hubeamily.com/*",
  "*://*.hubeamily.com/*",
  "*://llvpn.com/*",
  "*://americanacademyofthermology.org/*",
  "*://d2pf0ys5xus6n.cloudfront.net/*",
  "*://gillyspencie.com/*",
  "*://soakysecrets.com/*",
  "*://*.soakysecrets.com/*",
  "*://mdstats.info/*",
  "*://ads-twitter.com/*",
  "*://*.ads-twitter.com/*",
  "*://connatix.com/*",
  "*://*.connatix.com/*",
  "*://imasdk.googleapis.com/*",
  "*://jwpltx.com/*",
  "*://*.jwpltx.com/*",
  "*://improving.duckduckgo.com/*",
  "*://openfpcdn.io/*",
  "*://phruk.org/*",
  "*://welcomingexpulsion.com/*",
  "*://pgo99.com/*",
  "*://todditehexarch.com/*",
  "*://*.todditehexarch.com/*",
  "*://uniolaicecaps.com/*",
  "*://*.uniolaicecaps.com/*",
  "*://alloha.tv/*",
  "*://*.alloha.tv/*",
  "*://pc.alloviewroll.com/*",
  "*://yadro.ru/*",
  "*://*.yadro.ru/*",
  "*://getaim.org/*",
  "*://*.getaim.org/*",
  "*://myangular.life/*",
  "*://*.myangular.life/*",
  "*://rstprgapipt.com/*",
  "*://*.rstprgapipt.com/*",
  "*://veselchaga.link/*",
  "*://webvisor.org/*",
  "*://*.webvisor.org/*",
  "*://datariaarpent.com/*",
  "*://*.datariaarpent.com/*",
  "*://gamesrevenue.com/*",
  "*://*.gamesrevenue.com/*",
  "*://73ed366d3137ec936bd60b1184467776.com/*",
  "*://shankedunwindy.cyou/*",
  "*://*.shankedunwindy.cyou/*",
  "*://908df012d9bb72e6d26b41054588d758.com/*",
  "*://asemquips.cfd/*",
  "*://*.asemquips.cfd/*",
  "*://epicgameshubham.com/*",
  "*://tantrajoni.cfd/*",
  "*://thatdisform.cyou/*",
  "*://vdrk.site/*",
  "*://*.vdrk.site/*",
  "*://*.adsco.re/*",
  "*://aarems.org/*",
  "*://*.aarems.org/*",
  "*://aerionvel.com/*",
  "*://*.aerionvel.com/*",
  "*://cdn4ads.com/*",
  "*://*.cdn4ads.com/*",
  "*://directyp.org/*",
  "*://*.directyp.org/*",
  "*://fakerstoterframing.qpon/*",
  "*://*.fakerstoterframing.qpon/*",
  "*://karthliunstagy.com/*",
  "*://*.karthliunstagy.com/*",
  "*://nresystems.com/*",
  "*://*.nresystems.com/*",
  "*://sainwertapr.com/*",
  "*://*.sainwertapr.com/*",
  "*://*.tantrajoni.cfd/*",
  "*://*.thatdisform.cyou/*",
  "*://pxltag.com/*",
  "*://*.pxltag.com/*",
  "*://runative-syndicate.com/*",
  "*://*.runative-syndicate.com/*",
  "*://saidairakas.com/*",
  "*://*.saidairakas.com/*",
  "*://coiffesreal.qpon/*",
  "*://*.coiffesreal.qpon/*",
  "*://solarcyclonesky.com/*",
  "*://*.solarcyclonesky.com/*",
  "*://bawrelcuttail.com/*",
  "*://*.bawrelcuttail.com/*",
  "*://tabaxirethnize.cyou/*",
  "*://*.tabaxirethnize.cyou/*",
  "*://thyriswh.cyou/*",
  "*://*.thyriswh.cyou/*",
  "*://ukankingwithea.com/*",
  "*://*.ukankingwithea.com/*",
  "*://uuidksinc.net/*",
  "*://*.uuidksinc.net/*",
  "*://blockadsnot.com/*",
  "*://*.blockadsnot.com/*",
  "*://canseealltheugline.org/*",
  "*://*.canseealltheugline.org/*",
  "*://eifitcannotke.org/*",
  "*://*.eifitcannotke.org/*",
  "*://embercascademaple.com/*",
  "*://*.embercascademaple.com/*",
  "*://bancadeltempoidea.org/*",
  "*://*.bancadeltempoidea.org/*",
  "*://1158060716.rsc.cdn77.org/*",
  "*://facebook.com/*",
  "*://tryedesign.com/*",
  "*://*.tryedesign.com/*",
  "*://ahacdn.me/*",
  "*://*.ahacdn.me/*",
  "*://autorepairworcester.com/*",
  "*://aelwynvel.com/*",
  "*://*.aelwynvel.com/*",
  "*://cometslourdy.cfd/*",
  "*://*.cometslourdy.cfd/*",
  "*://pusleybrand.cyou/*",
  "*://*.pusleybrand.cyou/*",
  "*://luugy.com/*",
  "*://*.luugy.com/*",
  "*://nimbusgrovelodge.com/*",
  "*://*.nimbusgrovelodge.com/*",
  "*://brushetenglandagacant.qpon/*",
  "*://*.brushetenglandagacant.qpon/*",
  "*://hyaloidsatury.com/*",
  "*://*.hyaloidsatury.com/*",
  "*://*.google-analytics.com/*",
  "*://stummelbeelbow.com/*",
  "*://*.stummelbeelbow.com/*",
  "*://mgid.com/*",
  "*://*.mgid.com/*",
  "*://deedwaifpleas.org/*",
  "*://*.deedwaifpleas.org/*",
  "*://pushaffiliate.net/*",
  "*://*.pushaffiliate.net/*",
  "*://imp-mintads.site/*",
  "*://*.imp-mintads.site/*",
  "*://oceanicdreamcove.com/*",
  "*://*.oceanicdreamcove.com/*",
  "*://xadsmart.com/*",
  "*://*.xadsmart.com/*",
  "*://srvqk3.com/*",
  "*://*.srvqk3.com/*",
  "*://1376341044.rsc.cdn77.org/*",
  "*://adright.xml-v4.ak-is2.net/*",
  "*://csp-reporting.cloudflare.com/*",
  "*://*.facebook.com/*",
  "*://cysyjucymudity.com/*",
  "*://*.cysyjucymudity.com/*",
  "*://pncloudfl.com/*",
  "*://*.pncloudfl.com/*",
  "*://cruzswim.org/*",
  "*://*.cruzswim.org/*",
  "*://darnobedienceupscale.com/*",
  "*://*.darnobedienceupscale.com/*",
  "*://derricknationtop.com/*",
  "*://*.derricknationtop.com/*",
  "*://e89d45b16370ee7e43daeaf6ce8d9547.com/*",
  "*://*.e89d45b16370ee7e43daeaf6ce8d9547.com/*",
  "*://tsyndicate.com/*",
  "*://*.tsyndicate.com/*",
  // Major mainstream + adult ad/tracker networks (log-observed + known lists)
  "*://exoclick.com/*",
  "*://*.exoclick.com/*",
  "*://juicyads.com/*",
  "*://*.juicyads.com/*",
  "*://trafficjunky.com/*",
  "*://*.trafficjunky.com/*",
  "*://trafficjunky.net/*",
  "*://*.trafficjunky.net/*",
  "*://ero-advertising.com/*",
  "*://*.ero-advertising.com/*",
  "*://adnxs.com/*",
  "*://*.adnxs.com/*",
  "*://popads.net/*",
  "*://*.popads.net/*",
  "*://popcash.net/*",
  "*://*.popcash.net/*",
  "*://hilltopads.net/*",
  "*://*.hilltopads.net/*",
  "*://adsterra.com/*",
  "*://*.adsterra.com/*",
  "*://clickadu.com/*",
  "*://*.clickadu.com/*",
  "*://trafficfactory.biz/*",
  "*://*.trafficfactory.biz/*",
  "*://exosrv.com/*",
  "*://*.exosrv.com/*",
  "*://magsrv.com/*",
  "*://*.magsrv.com/*",
  "*://adglare.net/*",
  "*://*.adglare.net/*",
  "*://realsrv.com/*",
  "*://*.realsrv.com/*",
  "*://adskeeper.co.uk/*",
  "*://*.adskeeper.co.uk/*",
  "*://adskeeper.com/*",
  "*://*.adskeeper.com/*",
  "*://revcontent.com/*",
  "*://*.revcontent.com/*",
  "*://taboola.com/*",
  "*://*.taboola.com/*",
  "*://outbrain.com/*",
  "*://*.outbrain.com/*",
  "*://adtng.com/*",
  "*://*.adtng.com/*",
  "*://adtng.net/*",
  "*://*.adtng.net/*",
  "*://mixadvert.com/*",
  "*://*.mixadvert.com/*",
  "*://yllix.com/*",
  "*://*.yllix.com/*",
  "*://plugrush.com/*",
  "*://*.plugrush.com/*",
  "*://ad-maven.com/*",
  "*://*.ad-maven.com/*",
  "*://adriver.ru/*",
  "*://*.adriver.ru/*",
  "*://rapidadexchange.com/*",
  "*://*.rapidadexchange.com/*",
  "*://cepesbritons.qpon/*",
  "*://*.cepesbritons.qpon/*",
  "*://sarplerlacunes.qpon/*",
  "*://*.sarplerlacunes.qpon/*",
  "*://usrpubtrck.com/*",
  "*://*.usrpubtrck.com/*",
  "*://ixiondartman.com/*",
  "*://*.ixiondartman.com/*",
  "*://varnishtala.cyou/*",
  "*://*.varnishtala.cyou/*",
  "*://1037973644.rsc.cdn77.org/*",
  "*://cdn.pncloudfl.com.cdn.cloudflare.net/*",
];

// -- Module-level state --------------------------------------------------------
let mainWindow = null;
const getMainWindow = () => mainWindow;

const playerWcIds = new Set();
// Guest webContents currently holding HTML fullscreen. A guest going
// fullscreen puts the whole window in OS fullscreen — if it leaves,
// navigates, or dies without a leave event we must restore the window
// ourselves or it stays borderless and undraggable.
const fsGuestWcIds = new Set();
let sessionsConfigured = false;

// Page asks to undo a guest's HTML fullscreen: run exitFullscreen() inside
// whichever guest frame is holding it (fullscreen often lives in an iframe).
ipcMain.on("guest-exit-fullscreen", () => {
  for (const id of fsGuestWcIds) {
    try {
      const wc = webContents.fromId(id);
      if (!wc || wc.isDestroyed()) continue;
      for (const f of wc.frames || []) {
        f.executeJavaScript(
          "try{if(document.exitFullscreen)document.exitFullscreen();" +
            "else if(document.webkitExitFullscreen)document.webkitExitFullscreen();" +
            "}catch(e){}",
        ).catch(() => {});
      }
    } catch {}
  }
});

// Returns the default Chromium user agent without Electron/app identifiers.
function buildCleanUserAgent() {
  return app.userAgentFallback
    .replace(/\s?Electron\/\S+/i, "")
    .replace(/\s?streambert\/\S+/i, "")
    .trim();
}

// Single source of truth for the cleaned UA; the renderer reads it synchronously
// via preload (window.electron.cleanUserAgent) for per-source player UAs.
ipcMain.on("get-clean-user-agent", (event) => {
  event.returnValue = buildCleanUserAgent();
});

// -- Popup handling ------------------------------------------------------------
// Webview/pop-out popups are denied. Some players (e.g. Vidrift) test
// window.open() on the first click and show "Remove sandboxing to enable
// playback" when it returns null. For those hosts, hand out a real but
// hidden, stopped window instead (window.open succeeds, nothing is shown).
// Add a host here if another player shows the same message.
const POPUP_STUB_HOSTS = ["vidrift.net", "vidrift.in"];

function urlMatchesHosts(url, hosts) {
  try {
    const host = new URL(url).hostname;
    return hosts.some((h) => host === h || host.endsWith("." + h));
  } catch {
    return false;
  }
}

function installPopupHandler(wc) {
  wc.setWindowOpenHandler(() => {
    if (!urlMatchesHosts(wc.getURL(), POPUP_STUB_HOSTS)) {
      return { action: "deny" };
    }
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        show: false,
        width: 1,
        height: 1,
        skipTaskbar: true,
        webPreferences: { backgroundThrottling: true },
      },
    };
  });
  wc.on("did-create-window", (win) => {
    try {
      win.webContents.setAudioMuted(true);
      // Don't load the popup target; keep the window object alive briefly so
      // `popup.closed` stays false for the opener's check.
      win.webContents.stop();
      setTimeout(() => {
        if (!win.isDestroyed()) win.destroy();
      }, 5000);
    } catch {}
  });
}

// -- Adult-site hardening ------------------------------------------------------
// Adult sites are far more aggressive than streaming embeds: document-wide
// click handlers hijack the MAIN FRAME to ad pages (window.open is already
// denied, so real popup windows can't appear), and full-viewport overlay
// divs masquerade as popups with fake close buttons. Lock main-frame
// navigation to the site's own domain and strip injected overlay ads.
const ADULT_NAV_HOSTS = [
  "eporner.com", "xvideos.com", "pornhub.com", "redtube.com",
  "chaturbate.com", "xnxx.com", "hqporner.com", "hanime.tv",
  "rule34video.com", "javmost.cx", "javtiful.com",
  "javhd.today", "bdsmstreak.com", "hog.tv",
  "punishbang.com", "spankingtube.com", "bdsm.one", "imagefap.com",
  "pornpics.com", "erome.com", "sex.com", "babesource.com",
  "elitebabes.com", "imagepost.com", "eroticbeauties.net",
  "kindgirls.com", "vjav.com", "youav.com", "jav.guru",
  "netflav.com", "sextop1.net", "upornia.com", "madou.club",
  "91porny.com", "fansly.com", "xxxfollow.com", "coomer.st",
  "kemono.cr", "fapopedia.net", "influencersgonewild.com",
  "gotanynudes.com", "erothots.co", "prothots.com", "camwhores.tv",
];
// Noodlemagazine is an aggregator — outbound links are the content, so it
// gets overlay-killing but not the navigation lock or off-domain click block.
const ADULT_OVERLAY_ONLY_HOSTS = ["noodlemagazine.com"];
const ADULT_ALL_HOSTS = [...ADULT_NAV_HOSTS, ...ADULT_OVERLAY_ONLY_HOSTS];

function baseDomain(host) {
  const parts = host.split(".");
  return parts.length > 2 ? parts.slice(-2).join(".") : host;
}

// Injected into adult site pages: kills clicks that lead off-domain (ad
// anchors) and full-screen overlay divs appended after load (extreme z-index
// + viewport coverage is the classic ad-overlay signature; site modals
// almost never use z-index >= 99999999).
const ADULT_POPUNDER_JS = `(function () {
  if (window.__sbAdGuard) return;
  window.__sbAdGuard = true;
  var allowOutbound = location.hostname.indexOf("noodlemagazine") !== -1;
  // window.open is denied by the session (returns null) — sites that call
  // .focus()/.location on the result then crash into their error boundary.
  // Hand back a harmless stub instead.
  try {
    window.open = function () {
      var fake = { closed: false, opener: null };
      fake.focus = fake.blur = fake.postMessage = function () {};
      fake.close = function () {
        fake.closed = true;
      };
      return fake;
    };
  } catch (e) {}
  function base(h) {
    var p = h.split(".");
    return p.length > 2 ? p.slice(-2).join(".") : h;
  }
  function offDomain(u) {
    try {
      return base(new URL(u, location.href).hostname) !== base(location.hostname);
    } catch (e) {
      return false;
    }
  }
  if (!allowOutbound) {
    document.addEventListener(
      "click",
      function (e) {
        var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
        if (a && offDomain(a.getAttribute("href"))) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
  }
  function kill(el) {
    try {
      // Only touch top-level nodes: popunder scripts append overlays
      // directly to <body>; SPA-rendered (React) elements live inside the
      // app container and removing/hiding them can crash the whole app.
      if (
        el.parentNode !== document.body &&
        el.parentNode !== document.documentElement
      )
        return;
      if (!el.querySelector || el.querySelector("video,canvas")) return;
      var cs = getComputedStyle(el);
      if (cs.position !== "fixed" && cs.position !== "absolute") return;
      if (parseInt(cs.zIndex, 10) < 99999999) return;
      var r = el.getBoundingClientRect();
      if (r.width * r.height < innerWidth * innerHeight * 0.5) return;
      // hide, don't remove — removing a framework-managed node can crash
      // the page's router/renderer with "oops"-style error boundaries
      el.style.setProperty("display", "none", "important");
      el.setAttribute("data-sb-hidden", "1");
    } catch (e) {}
  }
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var nodes = muts[i].addedNodes;
      for (var j = 0; j < nodes.length; j++) {
        if (nodes[j].nodeType === 1) kill(nodes[j]);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();`;

// Partitions whose guests get the main-frame nav lock. persist:svc_* stays
// exempt — services like Paramount+ legitimately roam related domains
// (auth.cdn.*, etc.) while browsing.
const LOCKED_NAV_PARTS = (p) =>
  p === "persist:player" ||
  p === "persist:trailer" ||
  (typeof p === "string" && p.startsWith("persist:adult_"));

// Cancels main-frame navigations that leave the current site's domain.
// Covers adult sites (click-hijack redirects) AND regular streaming embeds,
// where the same trick is the dominant "popup" — a click swaps the whole
// webview to an ad page. Domains the guest has already committed are
// remembered, so embeds can still hop back to previously-seen mirrors, and
// the pre-first-commit redirect chain is allowed so a mirror 302 doesn't
// kill the initial load.
function guardGuestNavigation(wc) {
  const seen = new Set();
  wc.on("did-navigate", () => {
    try {
      seen.add(baseDomain(new URL(wc.getURL()).hostname));
    } catch {}
  });
  const onNav = (e, url, _isInPlace, isMainFrame) => {
    try {
      if (isMainFrame === false) return;
      // localhost is the app's own native-player server — always allowed so a
      // captured stream can be swapped into the built-in player
      if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost"))
        return;
      const cur = wc.getURL();
      // Aggregators: outbound links are the content, don't lock them
      if (urlMatchesHosts(cur, ADULT_OVERLAY_ONLY_HOSTS)) return;
      const part = wc.session && wc.session.partition;
      if (!LOCKED_NAV_PARTS(part)) return;
      let curDom = null;
      try {
        curDom = baseDomain(new URL(cur).hostname);
      } catch {}
      const destDom = baseDomain(new URL(url).hostname);
      if (destDom === curDom || seen.has(destDom)) return;
      // Still inside the initial load's redirect chain — let it finish
      if (seen.size === 0) return;
      blockStats.recordBlockedRequest(url);
      e.preventDefault();
    } catch {}
  };
  wc.on("will-navigate", onNav);
  wc.on("will-redirect", onNav);
}

// Shared guest hardening used by webviews AND the pop-out window: popup
// denial, nav lock, beforeunload ad-trap suppression, and the popunder/
// overlay killer on adult hosts (plus every host inside player partitions,
// where the script's click-killer doubles as an anti-clickjack measure).
// Injected into every guest frame: throttled pointer-activity ping emitted
// on the console. Guests swallow input before it reaches the embedder, and
// input-event/cursor-position APIs are unreliable under Wayland — console is
// the channel that always gets out (main reads it via console-message).
const GUEST_ACT_JS = `(function(){
  if(window.__sbActW)return;window.__sbActW=1;
  var _t=0;
  var ping=function(){var n=Date.now();if(n-_t>400){_t=n;try{console.log('__SB_ACT__')}catch(e){}}};
  document.addEventListener('mousemove',ping,true);
  document.addEventListener('mousedown',ping,true);
  document.addEventListener('wheel',ping,true);
})()`;

function hardenGuestWebContents(wc) {
  installPopupHandler(wc);
  guardGuestNavigation(wc);
  // Guests swallow keyboard input once focused — forward Escape so the app
  // can still exit its own player-fullscreen overlay.
  wc.on("before-input-event", (_e, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      try {
        const mw = getMainWindow();
        if (mw && !mw.isDestroyed())
          mw.webContents.send("guest-escape");
      } catch {}
    }
  });
  // Pointer-activity tracking inside the guest: inject a throttled console
  // ping into every frame; forward it to the page as "guest-activity" so
  // fullscreen chrome can auto-hide on real idle.
  const injectAct = () => {
    try {
      for (const f of wc.frames || []) {
        const u = f.url || "";
        if (!u || u === "about:blank") continue;
        f.executeJavaScript(GUEST_ACT_JS).catch(() => {});
      }
    } catch {}
  };
  wc.on("dom-ready", injectAct);
  wc.on("did-frame-navigate", injectAct);
  wc.on("did-navigate-in-page", injectAct);
  let lastActPing = 0;
  wc.on("console-message", (_e, _level, msg) => {
    if (msg !== "__SB_ACT__") return;
    const n = Date.now();
    if (n - lastActPing < 300) return;
    lastActPing = n;
    try {
      const mw = getMainWindow();
      if (mw && !mw.isDestroyed()) mw.webContents.send("guest-activity");
    } catch {}
  });
  // "Leave site?" dialogs are an ad-network trick on guest pages — the app
  // owns navigation, so let unloads proceed silently.
  wc.on("will-prevent-unload", (e) => e.preventDefault());
  wc.on("dom-ready", () => {
    try {
      const url = wc.getURL();
      // Never inject into the app's own native-player pages
      if (
        url.startsWith("http://127.0.0.1") ||
        url.startsWith("http://localhost")
      )
        return;
      const part = wc.session && wc.session.partition;
      const isGuestPart =
        part === "persist:player" ||
        part === "persist:trailer" ||
        (typeof part === "string" && part.startsWith("persist:adult_"));
      if (isGuestPart || urlMatchesHosts(url, ADULT_ALL_HOSTS)) {
        wc.executeJavaScript(ADULT_POPUNDER_JS).catch(() => {});
      }
    } catch {}
  });
}

// Sets the YouTube consent cookie (suppresses the consent gate) in a session.
function setYoutubeConsentCookies(sess) {
  const ytCookie = {
    url: "https://www.youtube.com",
    name: "SOCS",
    value: "CAI",
    path: "/",
    secure: true,
    httpOnly: false,
    sameSite: "no_restriction",
    expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365 * 2,
  };
  for (const domain of [".youtube.com", ".youtube-nocookie.com"]) {
    sess.cookies.set({ ...ytCookie, domain }).catch(() => {});
  }
}

// Applies the shared guest-webview hardening to a session: response-header
// stripping (X-Frame-Options/CSP so embeds can frame), download blocking, and
// tracker/ad blocking. With captureMedia it also intercepts m3u8/vtt/mp4 URLs
// for the renderer and records request headers for stream replay.
// Used for persist:player, persist:trailer, and each persist:adult_<site>
// partition (per-site isolation so adult sites can't share cookie state).
function configureGuestSession(sess, { captureMedia = false } = {}) {
  const stripHeaders = (details, callback) => {
    const headers = { ...details.responseHeaders };
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === "x-frame-options" || lower === "content-security-policy")
        delete headers[key];
    }
    callback({ responseHeaders: headers });
  };

  // No browser downloads from guest pages (also covers the pop-out).
  // Video/subtitle downloads go exclusively through the app's own download
  // manager, never through the webview.
  sess.on("will-download", (event) => event.preventDefault());

  sess.webRequest.onHeadersReceived({ urls: ["*://*/*"] }, stripHeaders);

  if (!captureMedia) {
    // Ads only (no media intercept needed)
    sess.webRequest.onBeforeRequest({ urls: BLOCKED_HOSTS }, (_, cb) =>
      cb({ cancel: true }),
    );
    return;
  }

  // Block ads + intercept m3u8/vtt/mp4 URLs for renderer
  const MEDIA_URLS = [
    "*://*/*.m3u8*",
    "*://*/*.m3u8",
    "*://*/*.vtt*",
    "*://*/*.vtt",
    "*://*/*.mp4*",
    "*://*/*.mp4",
  ];
  sess.webRequest.onBeforeRequest(
    { urls: [...BLOCKED_HOSTS, ...MEDIA_URLS] },
    (details, callback) => {
      const { url } = details;
      const isMedia =
        url.includes(".m3u8") ||
        url.includes(".vtt") ||
        url.includes(".mp4");
      if (!isMedia) {
        blockStats.recordBlockedRequest(url);
        callback({ cancel: true });
        return;
      }
      // Media URL: check if it also happens to be on a blocked domain
      try {
        const host = new URL(url).hostname;
        const blocked = BLOCKED_HOSTS.some((pat) => {
          const hostPat = pat.replace(/^\*:\/\//, "").split("/")[0];
          return hostPat.startsWith("*.")
            ? host.endsWith(hostPat.slice(1))
            : host === hostPat || host === hostPat.replace(/^\*\./, "");
        });
        if (blocked) {
          blockStats.recordBlockedRequest(url);
          callback({ cancel: true });
          return;
        }
      } catch {}
      // Pass through + notify renderer.
      // Loopback URLs are the local player proxy's own requests — reporting
      // them back as "found" streams would feed the proxy into itself.
      const mw = getMainWindow();
      if (mw && !mw.isDestroyed() && !url.startsWith("http://127.0.0.1")) {
        if (url.includes(".m3u8")) {
          mw.webContents.send("m3u8-found", url);
        } else if (url.includes(".mp4")) {
          // Only actual video-element fetches (not thumbnails/ad images)
          if (details.resourceType === "media") {
            mw.webContents.send("mp4-found", url);
          }
        } else if (url.includes(".vtt")) {
          const { extractSubtitleLang } = require("./src/ipc/subtitles");
          mw.webContents.send("subtitle-found", {
            url,
            lang: extractSubtitleLang(url),
          });
        }
      }
      callback({});
    },
  );

  // Record the real request headers of captured m3u8 requests so the external
  // player can replay them (hosts often 403 without Referer/Origin/UA).
  // Cookies are intentionally NOT captured or forwarded.
  // Performance: the request is released immediately and recorded only once
  // per URL, so live playlists that are re-requested every few seconds add
  // no latency or repeated work.
  sess.webRequest.onBeforeSendHeaders(
    {
      urls: [
        "*://*/*.m3u8*",
        "*://*/*.m3u8",
        "*://*/*.mp4*",
        "*://*/*.mp4",
      ],
    },
    (details, callback) => {
      callback({ requestHeaders: details.requestHeaders });
      try {
        if (playerIpc.hasStreamMeta(details.url)) return;
        const h = details.requestHeaders || {};
        const get = (n) =>
          h[Object.keys(h).find((k) => k.toLowerCase() === n) || ""] || "";
        let pageUrl = "";
        try {
          pageUrl = details.frame?.url || details.webContents?.getURL() || "";
        } catch {}
        const pageOrigin = /^https?:/.test(pageUrl)
          ? new URL(pageUrl).origin
          : "";
        const meta = {
          referer: get("referer") || details.referrer || pageUrl,
          origin: get("origin") || pageOrigin,
          userAgent: get("user-agent"),
        };
        playerIpc.rememberStreamMeta(details.url, meta);
      } catch {}
    },
  );

}

function setupSession(playerSession, trailerSession) {
  configureGuestSession(playerSession, { captureMedia: true });
  configureGuestSession(trailerSession, { captureMedia: false });
  // YouTube consent cookie → suppress consent gate (trailer session only)
  setYoutubeConsentCookies(trailerSession);
}

// Lazily apply the same hardening to per-site adult partitions on first use.
const configuredAdultSessions = new Set();
function configureAdultSessionIfNeeded(sess) {
  const part = sess.partition;
  if (
    typeof part !== "string" ||
    !part.startsWith("persist:adult_") ||
    configuredAdultSessions.has(part)
  )
    return;
  configuredAdultSessions.add(part);
  configureGuestSession(sess, { captureMedia: true });
  networkIpc.applyAdultSessionProxy(sess);
}

function createWindow() {
  storageIpc.applySecretMigrationIfNeeded();
  downloadsIpc.loadDownloads();
  blockStats.loadBlockStats();

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0a0a0a",
    icon:
      process.platform === "linux"
        ? path.join(__dirname, "public/sized/256x256.png")
        : undefined,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    frame: process.platform !== "win32",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: true,
      spellcheck: false,
      // Caps the renderer's V8 heap + exposes gc() for manual GC hints after navigation
      additionalArguments:
        process.env.STREAMBERT_LOW_RAM === "1"
          ? ["--js-flags=--max-old-space-size=256 --expose-gc"]
          : [],
    },
  });

  // The renderer never needs real popup windows — external links go through
  // the openExternal IPC. Deny stray window.open/target=_blank outright.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  // Force long-lived disk caching for TMDB images in the default session.
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ["*://image.tmdb.org/*"] },
    (details, callback) => {
      const headers = { ...details.responseHeaders };
      headers["cache-control"] = ["public, max-age=604800, immutable"]; // 7 days
      delete headers["pragma"];
      delete headers["expires"];
      callback({ responseHeaders: headers });
    },
  );

  // -- Lazy session setup ----------------------------------------------------
  // Player/trailer sessions are configured on the first webview attach or
  // when the pop-out window opens, whichever comes first.

  // Configure the player/trailer sessions BEFORE the guest is created, so the
  // very first player load already has ad blocking + document-start guards.
  mainWindow.webContents.on("will-attach-webview", (_, webPreferences) => {
    if (!sessionsConfigured) {
      sessionsConfigured = true;
      setupSession(
        session.fromPartition("persist:player"),
        session.fromPartition("persist:trailer"),
      );
    }
    // Per-site adult partitions: configure before the guest's first load so
    // ad blocking / header stripping / stream capture apply from request one.
    const part = webPreferences && webPreferences.partition;
    if (typeof part === "string" && part.startsWith("persist:adult_")) {
      try {
        configureAdultSessionIfNeeded(session.fromPartition(part));
      } catch {}
    }
    // Service partitions keep their own CSP/trackers (subscription sites
    // break under the embed hardening) — they only get the global proxy.
    if (typeof part === "string" && part.startsWith("persist:svc_")) {
      try {
        networkIpc.applyGlobalSessionProxy(session.fromPartition(part));
      } catch {}
    }
  });

  // Block popups from webviews, intercept fullscreen, lazy-init sessions
  mainWindow.webContents.on("did-attach-webview", (_, wc) => {
    if (!sessionsConfigured) {
      sessionsConfigured = true;
      const playerSession = session.fromPartition("persist:player");
      const trailerSession = session.fromPartition("persist:trailer");
      setupSession(playerSession, trailerSession);
      // The local player proxy can then replay the exact headers the embed
      // used for each captured playlist URL (multi-CDN streams).
      hianimeIpc.setStreamMetaLookup((u) => playerIpc.getStreamMeta(u));
      // Downloads can replay Referer/Origin for hosts that 403 without them
      downloadsIpc.setStreamMetaLookup((u) => playerIpc.getStreamMeta(u));
    }

    // Per-site adult partitions get the same hardening as persist:player
    try {
      configureAdultSessionIfNeeded(wc.session);
    } catch {}

    // Track player webviews for cleanup on player-stopped
    try {
      if (wc.session === session.fromPartition("persist:player")) {
        playerWcIds.add(wc.id);
        wc.once("destroyed", () => playerWcIds.delete(wc.id));
        // Per-site CSS (e.g. show only the player on KinoHub)
        siteTweaks.attach(wc);
      }
    } catch {}

    hardenGuestWebContents(wc);
    // Video enhancement (brightness/contrast/saturation/sharpen filters) on
    // the partitions that play media — services keep their stock look.
    if (wc.session && LOCKED_NAV_PARTS(wc.session.partition))
      videoEnhanceIpc.watch(wc);
    // Only forward fullscreen events for guests hosted by the main window —
    // a guest inside the pop-out window must not toggle the page's overlay.
    const isMainGuest = wc.hostWebContents === mainWindow.webContents;
    const onGuestFsLeave = () => {
      const was = fsGuestWcIds.delete(wc.id);
      // Only tell the page fullscreen ended if this guest actually held it —
      // navigations fire here too and must not exit the overlay spuriously.
      if (was && isMainGuest)
        mainWindow.webContents.send("webview-leave-fullscreen");
      // Watchdog: once no guest holds fullscreen, the window must not stay
      // in OS fullscreen — that state hides the titlebar (undraggable).
      if (
        !fsGuestWcIds.size &&
        !mainWindow.isDestroyed() &&
        mainWindow.isFullScreen()
      )
        mainWindow.setFullScreen(false);
    };
    wc.on("enter-html-full-screen", () => {
      if (!isMainGuest) return;
      fsGuestWcIds.add(wc.id);
      mainWindow.webContents.send("webview-enter-fullscreen");
    });
    wc.on("leave-html-full-screen", onGuestFsLeave);
    wc.on("destroyed", onGuestFsLeave);
    wc.on("did-navigate", onGuestFsLeave);
  });

  mainWindow.loadFile(path.join(__dirname, "dist/index.html"));

  // Trigger scheduled backup after load
  mainWindow.webContents.once("did-finish-load", () => {
    _bench("renderer loaded");
    const sbSettings = storageIpc.loadScheduledBackupSettings();
    if (storageIpc.shouldRunScheduledBackup(sbSettings)) {
      mainWindow.webContents.send("scheduled-backup-requested");
    }
  });

  // Intercept close if downloads are active
  let closeResponsePending = false;
  mainWindow.on("close", (e) => {
    const running = downloadsIpc
      .getDownloads()
      .filter((d) => d.status === "downloading");
    if (running.length === 0) return;
    e.preventDefault();
    if (closeResponsePending) return;
    closeResponsePending = true;
    mainWindow.webContents.send("confirm-close", { count: running.length });
  });

  ipcMain.on("close-response", (_, confirmed) => {
    closeResponsePending = false;
    if (confirmed) {
      downloadsIpc.killAllDownloads();
      mainWindow.destroy();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    app.quit();
  });
}

// -- Register all IPC modules --------------------------------------------------
storageIpc.register();
downloadsIpc.register(getMainWindow);
subtitlesIpc.register({
  getDownloads: downloadsIpc.getDownloads,
  saveDownloads: downloadsIpc.saveDownloads,
});
hianimeIpc.register();
playerIpc.register(getMainWindow, {
  writeSecretMigration: storageIpc.writeSecretMigration,
  openLocalPlayer: openLocalPlayerWindow,
});
blockStats.init(getMainWindow);

// Local player → renderer progress bridge: the player page POSTs its position
// to the localhost server; forward it so Downloads can persist resume points.
hianimeIpc.setProgressListener?.(({ file, t, d }) => {
  const mw = getMainWindow();
  if (file && mw && !mw.isDestroyed()) {
    mw.webContents.send("local-play-progress", {
      filePath: file,
      seconds: Math.floor(t),
      duration: Math.floor(d),
    });
  }
});
discordRpc.register(ipcMain);
networkIpc.register();
adultChannelsIpc.register();
widevineIpc.register();
videoEnhanceIpc.register();
app.whenReady().then(() => networkIpc.applyNetwork());

// get-block-stats lives with its data
ipcMain.handle("get-block-stats", () => blockStats.getBlockStats());

// Wipe the player partition's cookies/cache/site data — clears embedded-site
// logins (e.g. Fansly) and any state streaming sites persisted. Also wipes
// every per-site adult partition (persist:adult_*) discovered under
// userData/Partitions.
ipcMain.handle("clear-player-session", async () => {
  try {
    await session.fromPartition("persist:player").clearData();
    const partsDir = path.join(app.getPath("userData"), "Partitions");
    const dirs = fs.existsSync(partsDir) ? fs.readdirSync(partsDir) : [];
    for (const dir of dirs) {
      if (dir.startsWith("adult_")) {
        try {
          await session.fromPartition(`persist:${dir}`).clearData();
          configuredAdultSessions.delete(`persist:${dir}`);
        } catch {}
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// -- Player memory cleanup ---------------------------------------------
// Called by MoviePage / TVPage on component unmount.
// Mutes the tracked player webview WebContents and triggers GC hints.
// The <webview> teardown itself is left to Electron (no manual destroy).
ipcMain.on("player-stopped", () => {
  // Step 1: Only mute the tracked player WebContents. They must NOT be destroyed
  // manually with wc.destroy(): the <webview> element removal in the renderer
  // already tears the guest down cleanly.
  for (const id of playerWcIds) {
    try {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) {
        try {
          wc.setAudioMuted(true);
        } catch {}
      }
    } catch {}
  }
  playerWcIds.clear();

  // Step 2: HTTP/shader cache flushing of the player session was removed on
  // purpose.

  // Step 3: GC hints
  if (typeof global.gc === "function") global.gc();
  const mw = mainWindow;
  if (mw && !mw.isDestroyed()) {
    mw.webContents
      .executeJavaScript("if(typeof gc==='function') gc();")
      .catch(() => {});
  }
});

// -- Panic button --------------------------------------------------------------
// Ctrl+Shift+X hides + mutes the main window instantly; pressing it again
// restores and unmutes it (toggle). The renderer can also trigger the same
// action via "panic-hide" so the chord works even when the OS swallows the
// global shortcut registration.
let panicHidden = false;

// setAudioMuted on the host WebContents does not reach <webview> guests, so
// the tracked player webviews are muted/unmuted alongside it — otherwise the
// panic mute would leave embed audio playing.
function setPlayerAudioMuted(muted) {
  for (const id of playerWcIds) {
    try {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) wc.setAudioMuted(muted);
    } catch {}
  }
}

function panicToggle() {
  const mw = mainWindow;
  if (!mw || mw.isDestroyed()) return;
  const lpw =
    localPlayerWindow && !localPlayerWindow.isDestroyed()
      ? localPlayerWindow
      : null;
  if (panicHidden || !mw.isVisible()) {
    panicHidden = false;
    if (mw.isMinimized()) mw.restore();
    mw.show();
    mw.focus();
    mw.webContents.setAudioMuted(false);
    setPlayerAudioMuted(false);
    if (lpw) {
      lpw.webContents.setAudioMuted(false);
      if (lpw.isMinimized()) lpw.restore();
      lpw.show();
    }
  } else {
    panicHidden = true;
    mw.webContents.setAudioMuted(true);
    setPlayerAudioMuted(true);
    mw.hide();
    // The separate local-player window would still show media — hide it too
    if (lpw) {
      lpw.webContents.setAudioMuted(true);
      lpw.hide();
    }
  }
}

ipcMain.handle("panic-hide", () => panicToggle());

function registerPanicShortcut() {
  try {
    const ok = globalShortcut.register(
      "CommandOrControl+Shift+X",
      panicToggle,
    );
    if (!ok) {
      // Another app/OS owns the chord — the in-app keydown listener still
      // covers it while the window is focused.
      console.log("[panic] Ctrl+Shift+X unavailable, global hotkey skipped");
    }
  } catch {}
}

// -- Desktop notifications -----------------------------------------------------
// Called from the renderer whenever it wants a native OS notification.
ipcMain.handle(
  "show-notification",
  (_event, { title, body, silent = false }) => {
    try {
      if (!Notification.isSupported()) return;
      const n = new Notification({
        title: String(title),
        body: String(body),
        silent,
      });
      n.show();
    } catch {}
  },
);

// -- Picture-in-Picture / Pop-Out window --------------------------------------
// Opens the player URL in a small always-on-top BrowserWindow (full site UI,
// with subtitles and controls). The Main Window closes the stream to avoid duplication.
let pipWindow = null;
let pipUaCustom = false;
const getPipWindow = () => pipWindow;

// Full-size in-app window for the local player page — used when Watch-ing a
// downloaded file and no external player is installed. Unlike the PiP pop-out
// this is normal-sized and not always-on-top.
let localPlayerWindow = null;
function openLocalPlayerWindow(url, title) {
  if (!url) return;
  if (!sessionsConfigured) {
    sessionsConfigured = true;
    const playerSession = session.fromPartition("persist:player");
    const trailerSession = session.fromPartition("persist:trailer");
    setupSession(playerSession, trailerSession);
  }
  if (localPlayerWindow && !localPlayerWindow.isDestroyed()) {
    localPlayerWindow.loadURL(url);
    localPlayerWindow.focus();
    return;
  }
  localPlayerWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 480,
    minHeight: 270,
    title: title ? `${title} - Streambert` : "Streambert Player",
    backgroundColor: "#000000",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    frame: process.platform !== "win32",
    webPreferences: {
      partition: "persist:player",
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "popout-preload.js"),
    },
  });
  installPopupHandler(localPlayerWindow.webContents);
  siteTweaks.attach(localPlayerWindow.webContents);
  localPlayerWindow.on("closed", () => (localPlayerWindow = null));
  localPlayerWindow.loadURL(url);
}

ipcMain.handle("open-pip-window", (_, { url, title, userAgent }) => {
  if (!url || url === "about:blank") return { ok: false, reason: "no-url" };

  // Guarantee tracker/ad blocking is active in persist:player before any load
  if (!sessionsConfigured) {
    sessionsConfigured = true;
    const playerSession = session.fromPartition("persist:player");
    const trailerSession = session.fromPartition("persist:trailer");
    setupSession(playerSession, trailerSession);
  }

  // Per-source UA (null = Electron default). loadURL's userAgent sticks to the
  // WebContents, so always pass the explicit value when reusing the window.
  const loadOpts = {};
  if (typeof userAgent === "string" && userAgent) {
    loadOpts.userAgent = userAgent;
  }

  if (pipWindow && !pipWindow.isDestroyed()) {
    // Drop a previously applied custom UA when the new source uses the default
    if (pipUaCustom && !loadOpts.userAgent) {
      pipWindow.webContents.setUserAgent(app.userAgentFallback);
    }
    pipUaCustom = !!loadOpts.userAgent;
    pipWindow.loadURL(url, loadOpts);
    pipWindow.focus();
    return { ok: true };
  }

  pipWindow = new BrowserWindow({
    width: 640,
    height: 360,
    minWidth: 320,
    minHeight: 180,
    alwaysOnTop: true,
    title: title ? `${title} - Pop-out` : "Pop-out Player",
    backgroundColor: "#000000",
    // Same custom title bar as the main window
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    frame: process.platform !== "win32",
    webPreferences: {
      partition: "persist:player",
      nodeIntegration: false,
      contextIsolation: true,
      // Injects the custom title bar and wires window-control IPC
      preload: path.join(__dirname, "popout-preload.js"),
    },
  });

  // Block all popup windows from the streaming site and any nested frames,
  // and give the pop-out the same nav lock + overlay killer as webviews
  // (the pop-out runs on persist:player, so the lock applies).
  hardenGuestWebContents(pipWindow.webContents);
  siteTweaks.attach(pipWindow.webContents);

  // If the site uses <webview> elements (unlikely but safe), block there too
  pipWindow.webContents.on("did-attach-webview", (_, wc) => {
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
  });

  pipUaCustom = !!loadOpts.userAgent;
  pipWindow.loadURL(url, loadOpts);

  // Push maximize state into the popout renderer so the title bar icon updates
  pipWindow.on("maximize", () => {
    if (!pipWindow.isDestroyed())
      pipWindow.webContents.send("popout-window-maximized", true);
  });
  pipWindow.on("unmaximize", () => {
    if (!pipWindow.isDestroyed())
      pipWindow.webContents.send("popout-window-maximized", false);
  });

  const notifyMain = (channel) => {
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) mw.webContents.send(channel);
  };

  pipWindow.on("closed", () => {
    pipWindow = null;
    notifyMain("pip-window-closed");
  });

  notifyMain("pip-window-opened");
  return { ok: true };
});

ipcMain.handle("close-pip-window", () => {
  if (pipWindow && !pipWindow.isDestroyed()) pipWindow.close();
});

ipcMain.handle("get-pip-webcontents-id", () => {
  if (pipWindow && !pipWindow.isDestroyed()) return pipWindow.webContents.id;
  return null;
});

// -- Popout window controls (used by popout-preload.js title bar buttons) -----
ipcMain.handle("popout-window-minimize", () => {
  if (pipWindow && !pipWindow.isDestroyed()) pipWindow.minimize();
});
ipcMain.handle("popout-window-toggle-maximize", () => {
  if (!pipWindow || pipWindow.isDestroyed()) return;
  if (pipWindow.isMaximized()) pipWindow.unmaximize();
  else pipWindow.maximize();
});
ipcMain.handle("popout-window-close", () => {
  if (pipWindow && !pipWindow.isDestroyed()) pipWindow.close();
});
ipcMain.handle("popout-window-is-maximized", () => {
  return pipWindow && !pipWindow.isDestroyed()
    ? pipWindow.isMaximized()
    : false;
});

// Clipboard write fallback for renderers where navigator.clipboard is
// unavailable (non-secure-context quirks). Length-capped plain text only.
ipcMain.handle("copy-text", (_, text) => {
  if (typeof text !== "string" || !text) return false;
  const { clipboard } = require("electron");
  clipboard.writeText(text.slice(0, 4096));
  return true;
});

// -- Single-instance lock ------------------------------------------------------
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    _bench("app ready");
    createWindow();
    registerPanicShortcut();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => discordRpc.shutdown());
  app.on("will-quit", () => {
    try {
      globalShortcut.unregisterAll();
    } catch {}
  });
  app.on("activate", () => {
    if (mainWindow === null) createWindow();
  });
}
