import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  useCallback,
  useMemo,
} from "react";
import {
  tmdbFetch,
  imgUrl,
  PLAYER_SOURCES,
  getSourceUrl,
  sourceSupportsProgress,
  sourceSkipsResetGuard,
  sourceProgressViaFrames,
  sourceIsAsync,
  sourceSupportsAnime,
  sourceIsAnimeCapable,
  getAnimeSourceUrl,
  fetchAnilistData,
  cleanAnilistDescription,
  isAnimeContent,
  ANIME_DEFAULT_SOURCE,
  NON_ANIME_DEFAULT_SOURCE,
  CLEAN_USER_AGENT,
  sourceUsesCleanUa,
  getNextNonAsyncSource,
} from "../utils/api";
import {
  PlayIcon,
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  StarIcon,
  FilmIcon,
  DownloadIcon,
  WatchedIcon,
  TrailerIcon,
  RatingShieldIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  CastIcon,
} from "../components/Icons";
import DownloadModal from "../components/DownloadModal";
import TrailerModal from "../components/TrailerModal";
import BlockedStatsModal from "../components/BlockedStatsModal";
import EnhancePanel from "../components/EnhancePanel";
import { useBlockedStats } from "../utils/useBlockedStats";
import MediaCard from "../components/MediaCard";
import ScrollRow from "../components/ScrollRow";
import {
  storage,
  STORAGE_KEYS,
  getFailoverSource,
  setFailoverSource,
  clearFailoverSource,
  getSourceStats,
  recordSourceResult,
  sourceScore,
  getTitleSource,
  recordTitleSource,
} from "../utils/storage";
import {
  fetchMovieRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../utils/ageRating";
import CastModal from "../components/CastModal";
import { useCredits } from "../utils/useCredits";
import {
  GAMEPAD_PLAYER_SCRIPT,
  GAMEPAD_EXIT_CHECK_JS,
  GAMEPAD_EXIT_RESET_JS,
  GAMEPAD_CLEANUP_JS,
} from "../utils/playerGamepadScript";
import { useSourceId } from "../utils/useSourceId";
import { sortSubsByPref } from "../utils/subtitles";
import { fetchStudioMap } from "../utils/studios";
import { playerDefaults } from "../utils/playerPrefs";
import { setPlayerGamepadActive } from "../utils/gamepadPlayerState";
import HiAnimeLoader from "../components/HiAnimeLoader";
import Toast, { useToast } from "../components/Toast";

export default function MoviePage({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onSelect,
  onBrowse,
}) {
  const [details, setDetails] = useState(null);
  const [studios, setStudios] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [trailerKey, setTrailerKey] = useState(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const [showCast, setShowCast] = useState(false);
  const credits = useCredits("movie", item.id, apiKey);

  const [m3u8Url, setM3u8Url] = useState(null);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(
    () => storage.get("playerSource") || NON_ANIME_DEFAULT_SOURCE,
  );
  // Mirrors for effects/handlers with empty deps
  const playerSourceRef = useRef(playerSource);
  playerSourceRef.current = playerSource;
  // Source reliability: true once this play produced a stream or video
  const statsOkRef = useRef(false);
  // True only once a video has actually been seen playing (ct > 2) — a
  // stronger success signal than "an m3u8 got fetched", which aggregators
  // emit even when their backend then fails inside their own error UI.
  const sawPlaybackRef = useRef(false);
  const playStartRef = useRef(Date.now());
  // Sources already tried this play — drives the cascade failover
  const triedSourcesRef = useRef(new Set());
  const [allSourcesFailed, setAllSourcesFailed] = useState(false);
  // One-shot resume seek per play
  const resumedRef = useRef(false);

  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [showEnh, setShowEnh] = useState(false);
  const [enhPos, setEnhPos] = useState(null);
  const enhRef = useRef(null);
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.HIANIME_DUB_MODE) || "sub",
  );
  const [anilistData, setAnilistData] = useState(null);
  const [menuPos, setMenuPos] = useState(null);
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const webviewRef = useRef(null);
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  // HiAnime async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  // Native player: replay captured streams through the app's own hls.js
  // player instead of the embed. Preference persists across plays.
  const [nativeMode, setNativeMode] = useState(
    () => storage.get("nativePlayer") === true,
  );
  const [nativePlayerUrl, setNativePlayerUrl] = useState(null);
  const nativeSwapRef = useRef(false);
  const [collection, setCollection] = useState(null); // { name, parts }
  const [similar, setSimilar] = useState(null); // More-like-this row
  const [ovFull, setOvFull] = useState(false); // expand long overview
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);
  // Small non-blocking notice (e.g. silent source failover)
  const [toast, showToast] = useToast();
  // Play-on-TV QR overlay (only when a native/local player URL exists)
  const [showTv, setShowTv] = useState(false);

  // ID the selected source expects (TMDB id, or converted IMDb id)
  const srcId = useSourceId(playerSource, "movie", item.id, apiKey);
  // Re-show the loading overlay once a resolved IMDb id swaps in the real URL
  useEffect(() => {
    if (srcId.id && playing) setWebviewLoading(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcId.id]);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  // true when fullscreen came from the embed's own button — toolbar stays
  // hidden then so it doesn't collide with the embed's fullscreen UI.
  const [embedFs, setEmbedFs] = useState(false);
  // pipOpen=true: main webview shows about:blank, pop-out window has the real player
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null); // URL to restore when pop-out closes
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(
    () => isAnimeContent(item, details),
    [item.id, details],
  );

  // Direct (non-async) player URL. Anime-capable sources (Vidnest) use their
  // anime route (AniList id + episode 1 + sub/dub) when AniList data exists;
  // otherwise the regular TMDB movie route is used.
  const playerDirectUrl = useMemo(() => {
    if (isAnime && sourceSupportsAnime(playerSource) && anilistData?.id) {
      const animeUrl = getAnimeSourceUrl(
        playerSource,
        anilistData.id,
        1,
        dubMode,
      );
      if (animeUrl) return animeUrl;
    }
    return getSourceUrl(
      playerSource,
      "movie",
      srcId.id,
      null,
      null,
      {},
      playerAccentColor,
      playerSubLang,
    );
  }, [
    isAnime,
    playerSource,
    anilistData,
    dubMode,
    srcId.id,
    playerAccentColor,
    playerSubLang,
  ]);
  const [downloaderFolder, setDownloaderFolder] = useState(
    () => storage.get("downloaderFolder") || "",
  );

  // Blocked request stats
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(item.id);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);

  const progressKey = `movie_${item.id}`;
  // Mirror for effects/handlers with empty deps (e.g. the m3u8 listener)
  const progressKeyRef = useRef(progressKey);
  progressKeyRef.current = progressKey;
  const pct = progress[progressKey] || 0;
  const isWatched = !!watched?.[progressKey];
  const hasProgress = pct > 0;

  // ── Derived display values (must be declared before any callbacks that use them) ──
  const d = details || item;
  const title = d.title || d.name;
  const year = (d.release_date || "").slice(0, 4);
  const mediaName = `${title}${year ? " (" + year + ")" : ""}`;

  const { watchedSecs, totalSecs, displayPct, progressLabel } = useMemo(() => {
    const watchedSecs = storage.get("dlTime_" + progressKey) || 0;
    const totalSecs = d?.runtime ? d.runtime * 60 : 0;
    const derivedPct =
      watchedSecs > 0 && totalSecs > 0
        ? Math.floor((watchedSecs / totalSecs) * 100)
        : 0;
    const displayPct = pct > 0 ? pct : derivedPct;
    const fmt = (s) => {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = Math.floor(s % 60);
      return h > 0
        ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
        : `${m}:${String(sec).padStart(2, "0")}`;
    };
    const progressLabel =
      watchedSecs > 0 && totalSecs > 0
        ? `${fmt(watchedSecs)} / ${fmt(totalSecs)}`
        : watchedSecs > 0
          ? fmt(watchedSecs)
          : displayPct > 0
            ? `${displayPct}%`
            : null;
    return { watchedSecs, totalSecs, displayPct, progressLabel };
  }, [progressKey, pct, d?.runtime]);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(
    () => storage.get("watchedThreshold") ?? 20,
  );

  // Ref to prevent double-marking
  const autoMarkedRef = useRef(false);
  // Tracks last known playback position, used to detect resolution-change resets
  const lastKnownTimeRef = useRef(0);
  // Timestamp until which we ignore reset detection (post-seekback cooldown)
  const seekBackCooldownRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    tmdbFetch(`/movie/${item.id}`, apiKey)
      .then((d) => {
        if (mounted) setDetails(d);
      })
      .catch(() => {
        if (mounted) setDetails(item);
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  // Production companies via Wikidata (keyless: item.id is the IMDb id;
  // TMDB mode uses details.imdb_id)
  useEffect(() => {
    const imdbId = /^tt/.test(String(item.id))
      ? String(item.id)
      : details?.imdb_id;
    if (!imdbId) return;
    let mounted = true;
    fetchStudioMap([imdbId]).then((m) => {
      if (mounted) setStudios(m.get(imdbId) || []);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, details?.imdb_id]);

  useEffect(() => {
    let mounted = true;
    fetchMovieRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating(r);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry]);

  useEffect(() => {
    let mounted = true;
    tmdbFetch(`/movie/${item.id}/videos`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const videos = data.results || [];
        const trailer =
          videos.find((v) => v.type === "Trailer" && v.site === "YouTube") ||
          videos.find((v) => v.site === "YouTube");
        if (trailer) setTrailerKey(trailer.key);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  // Fetch movie collection (sequels/prequels)
  useEffect(() => {
    setCollection(null);
    if (!details?.belongs_to_collection?.id) return;
    let mounted = true;
    tmdbFetch(`/collection/${details.belongs_to_collection.id}`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const parts = (data.parts || [])
          .map((p) => ({ ...p, media_type: "movie" }))
          .sort((a, b) =>
            (a.release_date || "").localeCompare(b.release_date || ""),
          );
        if (parts.length > 1) {
          setCollection({ name: data.name, parts });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details?.belongs_to_collection?.id, apiKey]);

  // "More like this": TMDB recommendations when a key is configured, else the
  // title's top genre catalog (Cinemeta has no recommendations endpoint)
  useEffect(() => {
    setSimilar(null);
    const gid = details?.genres?.[0]?.id;
    let mounted = true;
    tmdbFetch(`/movie/${item.id}/recommendations`, apiKey)
      .then((d) =>
        d?.results?.length
          ? d.results
          : gid != null
            ? tmdbFetch(
                `/discover/movie?with_genres=${gid}&sort_by=popularity.desc`,
                apiKey,
              ).then((x) => x.results || [])
            : [],
      )
      .then((list) => {
        if (!mounted) return;
        const seen = new Set([String(item.id)]);
        const out = [];
        for (const it of list || []) {
          if (!it?.id || seen.has(String(it.id))) continue;
          seen.add(String(it.id));
          out.push({ ...it, media_type: "movie" });
          if (out.length >= 20) break;
        }
        if (out.length) setSimilar(out);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [item.id, details?.genres?.[0]?.id, apiKey]);

  // Surprise: roll again — random popular-catalog page → random movie
  const surprisePick = async () => {
    for (let tries = 0; tries < 3 && onSelect; tries++) {
      try {
        const page = 1 + Math.floor(Math.random() * 10);
        const d = await tmdbFetch(
          `/discover/movie?sort_by=popularity.desc&page=${page}`,
          apiKey,
        );
        const pool = (d?.results || [])
          .map((i) => ({ ...i, media_type: "movie" }))
          .filter((i) => String(i.id) !== String(item.id));
        if (pool.length) {
          onSelect(pool[Math.floor(Math.random() * pool.length)]);
          return;
        }
      } catch {}
    }
  };

  // Reset m3u8 URL, subtitle URL and source menu whenever the movie or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    setAnilistData(null);
    setNativePlayerUrl(null);
    nativeSwapRef.current = false;
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    setWebviewLoading(true); // instantly blank the player on every source/item switch
  }, [item.id, playerSource, dubMode]);

  // Per-title source memory: if a previous play on this title succeeded on a
  // specific source, default the picker to it — unless that source has since
  // proven unreliable (score < 0.35).
  useEffect(() => {
    const remembered = getTitleSource(progressKey);
    if (!remembered || remembered === playerSourceRef.current) return;
    if (!PLAYER_SOURCES.some((s) => s.id === remembered)) return;
    const sc = sourceScore(remembered);
    if (sc !== null && sc < 0.35) return;
    setPlayerSource(remembered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  // Fetch AniList data + auto-set source for anime/non-anime
  useEffect(() => {
    let mounted = true;
    if (isAnime) {
      fetchAnilistData(item.title || item.name, "ANIME", item.id).then(
        (data) => {
          if (mounted && data) setAnilistData(data);
        },
      );
      // Switch to anime source if current source is not an anime source
      // (anime-only tagged sources and anime-capable ones like Vidnest are fine)
      if (!sourceIsAnimeCapable(playerSource)) {
        const saved = storage.get("playerSource");
        setPlayerSource(
          sourceIsAnimeCapable(saved) ? saved : ANIME_DEFAULT_SOURCE,
        );
      }
    } else {
      // Switch back to non-anime source if current source is anime-only
      const currentSrc = PLAYER_SOURCES.find((s) => s.id === playerSource);
      if (currentSrc?.tag) {
        const saved = storage.get("playerSource");
        const savedSrc = PLAYER_SOURCES.find((s) => s.id === saved);
        setPlayerSource(!savedSrc?.tag ? saved : NON_ANIME_DEFAULT_SOURCE);
      }
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime]);

  // Resolve HiAnime movie URL via main-process IPC (scraping, no CORS)
  useEffect(() => {
    if (!playing) return;
    const epKey = `movie_${item.id}_${dubMode}`;

    // Auto-failover: if a previous attempt taught us HiAnime doesn't have
    // this title, skip straight to the cached fallback source.
    if (sourceIsAsync(playerSource)) {
      const cached = getFailoverSource(epKey);
      if (cached && cached !== playerSource) {
        setM3u8Url(null);
        setInterceptedSubs([]);
        setNativePlayerUrl(null);
        nativeSwapRef.current = false;
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPlayerSource(cached);
        return;
      }
    }

    if (!sourceIsAsync(playerSource)) return;
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;
    window.electron
      .resolveHiAnime({
        title,
        seasonNumber: 1,
        episodeNumber: 1,
        isMovie: true,
        translationType: dubMode,
      })
      .then((res) => {
        if (!mounted) return;
        if (res?.ok && res.url) {
          clearFailoverSource(epKey);
          if (res.isDirectMp4 !== undefined) {
            window.electron
              .setPlayerVideo({
                url: res.url,
                referer: res.referer || "https://hianime.at/",
                subtitle: res.subtitle || null,
                startTime,
                prefs: playerDefaults(),
              })
              .then((r) => {
                if (!mounted) return;
                resolvedPlayerUrlRef.current = r.playerUrl;
                setResolvedPlayerUrl(r.playerUrl);
                setM3u8Url(res.url);
              })
              .catch(() => {
                if (mounted) setResolveError("Failed to start local player");
              });
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          // HiAnime doesn't have this title → switch to the next source
          // automatically and remember the choice for next time.
          const next = getNextNonAsyncSource(playerSource);
          if (next) {
            recordSourceResult(playerSource, false);
            setFailoverSource(epKey, next);
            setM3u8Url(null);
            setInterceptedSubs([]);
            resolvedPlayerUrlRef.current = null;
            setResolvedPlayerUrl(null);
            setResolveError(null);
            setPlayerSource(next);
          } else {
            setResolveError(res?.error || "Movie not found on HiAnime");
          }
        }
      })
      .catch((e) => {
        if (mounted) setResolveError(e.message || "Error");
      })
      .finally(() => {
        if (mounted) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [playing, playerSource, dubMode]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((url) => {
      setM3u8Url((prev) => (prev !== url ? url : prev));
      // A real stream URL means the source delivered — count it once per play
      // and remember it for this title
      if (!statsOkRef.current) {
        statsOkRef.current = true;
        recordSourceResult(
          playerSourceRef.current,
          true,
          Date.now() - playStartRef.current,
        );
        recordTitleSource(progressKeyRef.current, playerSourceRef.current);
      }
    });
    return () => window.electron.offM3u8Found(handler);
  }, []);

  // m3u8Url resets to null on every play/source/item change → re-arm stats
  useEffect(() => {
    if (!m3u8Url) {
      statsOkRef.current = false;
      sawPlaybackRef.current = false;
      resumedRef.current = false;
      playStartRef.current = Date.now();
    }
  }, [m3u8Url]);

  // A play that produced no playback after a grace period counts as a source
  // failure. Progress-tracked sources require an actually-playing video —
  // aggregators fetch playlists during probing even when the backend then
  // fails inside its own error UI, so m3u8 alone isn't proof. Each failure
  // hops to the next untried source (best-proven first, then list order)
  // until something plays or every source has been tried.
  useEffect(() => {
    if (!playing) return;
    const delay = triedSourcesRef.current.size > 0 ? 15000 : 30000;
    const t = setTimeout(() => {
      const cur = playerSourceRef.current;
      const sawOk = sourceSupportsProgress(cur)
        ? sawPlaybackRef.current
        : statsOkRef.current;
      if (sawOk || resolvedPlayerUrlRef.current || nativeSwapRef.current)
        return;
      recordSourceResult(cur, false);
      triedSourcesRef.current.add(cur);
      // Prefer the best-proven untried source…
      let best = null;
      let bestScore = 0;
      for (const src of PLAYER_SOURCES) {
        if (src.async || triedSourcesRef.current.has(src.id)) continue;
        const sc = sourceScore(src.id);
        if (sc !== null && sc > bestScore) {
          best = src.id;
          bestScore = sc;
        }
      }
      // …otherwise just the next untried source in list order
      const next =
        best && bestScore >= 0.6
          ? best
          : (PLAYER_SOURCES.find(
              (s) => !s.async && !triedSourcesRef.current.has(s.id),
            )?.id ?? null);
      if (next) {
        const fromLabel =
          PLAYER_SOURCES.find((s) => s.id === cur)?.label ?? cur;
        const toLabel =
          PLAYER_SOURCES.find((s) => s.id === next)?.label ?? next;
        showToast(`${fromLabel} failed — trying ${toLabel}`);
        // Transient switch: don't overwrite the saved default on a flaky day
        setPlayerSource(next);
      } else {
        setAllSourcesFailed(true);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [playing, playerSource]);

  // Re-arm the cascade on each new play/title
  useEffect(() => {
    triedSourcesRef.current.clear();
    setAllSourcesFailed(false);
  }, [playing, item.id]);

  // Native player: on the first real stream URL, replay it through the app's
  // own hls.js player and swap the webview to it (killing the embed). Runs at
  // most once per play; if it fails the embed simply keeps playing.
  useEffect(() => {
    if (!nativeMode || !m3u8Url || sourceIsAsync(playerSource)) return;
    if (nativeSwapRef.current) return;
    nativeSwapRef.current = true;
    const subsSorted = sortSubsByPref(
      interceptedSubs,
      playerSubLang || "en",
    );
    const sub = subsSorted[0] || null;
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    window.electron
      ?.nativePlay({
        url: m3u8Url,
        subtitle: sub?.url || null,
        subtitles: subsSorted,
        startTime,
        prefs: playerDefaults(),
      })
      .then((r) => {
        if (r?.ok && r.playerUrl) {
          setNativePlayerUrl(r.playerUrl);
        } else {
          nativeSwapRef.current = false; // stay on the embed
        }
      })
      .catch(() => {
        nativeSwapRef.current = false;
      });
  }, [nativeMode, m3u8Url, playerSource, interceptedSubs, progressKey]);

  // Close enhance panel on click-outside
  useEffect(() => {
    if (!showEnh) return;
    const handleClick = (e) => {
      if (enhRef.current?.contains(e.target) || e.target.closest(".enh-panel"))
        return;
      setShowEnh(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showEnh]);

  // Close source dropdown on scroll or click-outside
  useEffect(() => {
    if (!showSourceMenu) return;
    const close = () => setShowSourceMenu(false);
    window.addEventListener("scroll", close, { capture: true, passive: true });
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest(".source-dropdown")
      )
        return;
      close();
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang }) => {
      // Only keep VTT, deduplicate per language (latest wins)
      if (!url || !url.toLowerCase().includes(".vtt")) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

  // Reset auto-mark guard when a new movie loads or watched state resets
  useEffect(() => {
    autoMarkedRef.current = false;
    lastKnownTimeRef.current = 0;
    seekBackCooldownRef.current = 0;
  }, [item.id, isWatched]);

  // Show loader instantly when play starts
  useEffect(() => {
    if (playing) setWebviewLoading(true);
  }, [playing]);

  // ── Webview memory cleanup ────────────────────────────────────────────────
  // useLayoutEffect fires synchronously BEFORE React mutates the DOM, so the
  // webview is still attached when we navigate it to about:blank.
  // This lets Chromium unload.
  useLayoutEffect(() => {
    if (playing) return;
    const wv = webviewRef.current;
    if (wv) {
      try {
        wv.src = "about:blank";
      } catch {}
    }
  }, [playing]);

  // On unmount: signal main process to destroy the player WebContents and flush session cache.
  useEffect(() => {
    return () => {
      window.electron?.playerStopped?.();
    };
  }, []);

  // ── Controller support: play/pause, seek, volume, fullscreen ─────────────
  // Only active while the "controller support" setting is on.
  const [gamepadEnabled, setGamepadEnabled] = useState(
    () => storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false, // default on
  );
  useEffect(() => {
    const handler = () =>
      setGamepadEnabled(storage.get(STORAGE_KEYS.GAMEPAD_ENABLED) !== false);
    window.addEventListener("streambert:gamepad-settings-changed", handler);
    return () =>
      window.removeEventListener(
        "streambert:gamepad-settings-changed",
        handler,
      );
  }, []);

  useEffect(() => {
    setPlayerGamepadActive(gamepadEnabled && playing);
    return () => setPlayerGamepadActive(false);
  }, [playing, gamepadEnabled]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !playing || !gamepadEnabled) return;

    const inject = () => {
      wv.executeJavaScript(GAMEPAD_PLAYER_SCRIPT).catch(() => {});
    };
    wv.addEventListener("dom-ready", inject);
    try {
      inject();
    } catch {}

    // Poll for a B-button "leave the player" request from the guest script.
    const exitPoll = setInterval(async () => {
      try {
        const requested = await wv.executeJavaScript(GAMEPAD_EXIT_CHECK_JS);
        if (requested) {
          wv.executeJavaScript(GAMEPAD_EXIT_RESET_JS).catch(() => {});
          setPlaying(false);
        }
      } catch {}
    }, 250);

    return () => {
      wv.removeEventListener("dom-ready", inject);
      clearInterval(exitPoll);
      try {
        wv.executeJavaScript(GAMEPAD_CLEANUP_JS);
      } catch {}
    };
    // playerSource: the webview is remounted when the UA mode changes
  }, [playing, gamepadEnabled, playerSource]);

  // Attach webview load events so we know when the new source has painted
  useEffect(() => {
    if (!playing) return;
    const wv = webviewRef.current;
    if (!wv) return;
    const done = () => setWebviewLoading(false);
    wv.addEventListener("did-finish-load", done);
    wv.addEventListener("did-fail-load", done);
    return () => {
      wv.removeEventListener("did-finish-load", done);
      wv.removeEventListener("did-fail-load", done);
    };
  }, [playing, playerSource, item.id]);

  // ── Auto-track progress + auto-watched every 5s ──────────────────────────
  useEffect(() => {
    if (!playing || !sourceSupportsProgress(playerSource)) return;
    let interval = null;
    const timer = setTimeout(() => {
      interval = setInterval(async () => {
        try {
          const wv = webviewRef.current;
          if (!wv) return;
          let result;
          // When the pop-out window is open the main webview shows about:blank
          // -> query the pip window's webContents directly.
          if (
            pipWebContentsIdRef.current != null &&
            window.electron?.queryVideoProgress
          ) {
            result = await window.electron.queryVideoProgress(
              pipWebContentsIdRef.current,
            );
          } else if (progressViaFrames && window.electron?.queryVideoProgress) {
            result = await window.electron.queryVideoProgress(
              wv.getWebContentsId(),
            );
          } else {
            result = await wv.executeJavaScript(`
              (() => {
                const v = document.querySelector('video')
                if (!v || !v.duration || v.duration === Infinity || v.paused) return null
                // Re-attach seek tracker if video element was recreated (e.g. quality change)
                if (!v._seekTracked) {
                  v._seekTracked = true
                  v.addEventListener('seeked', () => {
                    v._lastUserSeek = Date.now()
                    v._lastUserSeekTo = v.currentTime
                  })
                }
                return {
                  currentTime: v.currentTime,
                  duration: v.duration,
                  recentUserSeek: v._lastUserSeek ? (Date.now() - v._lastUserSeek < 6000) : false,
                  lastUserSeekTo: v._lastUserSeekTo ?? null,
                }
              })()
            `);
          }
          if (result && result.duration > 0) {
            const ct = result.currentTime;

            // Video actually playing (covers progressive mp4 too) → source ok
            if (ct > 2) sawPlaybackRef.current = true;
            if (ct > 2 && !statsOkRef.current) {
              statsOkRef.current = true;
              recordSourceResult(
                playerSource,
                true,
                Date.now() - playStartRef.current,
              );
              recordTitleSource(progressKey, playerSource);
            }

            // Resume: player started near the beginning but we have a saved
            // position → seek once (sources that don't self-persist).
            if (!resumedRef.current) {
              resumedRef.current = true;
              const savedSecs = storage.get("dlTime_" + progressKey) || 0;
              if (
                savedSecs > 10 &&
                ct < savedSecs - 10 &&
                savedSecs < result.duration - 10
              ) {
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video');
                      if (v) v.currentTime = ${savedSecs};
                    })()
                  `);
                } catch {}
                return; // next tick reads the seeked position
              }
            }

            // ── Resolution-change reset detection ──────────────────────────
            // Videasy resets to 0 on quality change. We only seek back if:
            // - ct is near zero (≤5s)
            // - we were well into the video (>30s)
            // - the user did NOT manually seek in the last 6s
            const now = Date.now();
            if (
              !sourceSkipsResetGuard(playerSource) &&
              lastKnownTimeRef.current > 30 &&
              ct <= 5 &&
              !result.recentUserSeek
            ) {
              if (now > seekBackCooldownRef.current) {
                // First reset: seek back and start cooldown
                const seekTo = lastKnownTimeRef.current;
                seekBackCooldownRef.current = now + 8000;
                try {
                  await wv.executeJavaScript(`
                    (() => {
                      const v = document.querySelector('video')
                      if (v) v.currentTime = ${seekTo}
                    })()
                  `);
                } catch {}
              }
              // In both cases (first reset or cooldown): skip progress save with wrong position
              return;
            }

            // If user seeked, update ref to their chosen position immediately
            if (result.recentUserSeek && result.lastUserSeekTo !== null) {
              lastKnownTimeRef.current = result.lastUserSeekTo;
            } else {
              lastKnownTimeRef.current = ct;
            }
            const p = Math.floor((ct / result.duration) * 100);
            saveProgressRef.current(progressKey, Math.min(p, 100));
            // Also persist actual seconds so DownloadsPage can show resume position
            storage.set("dlTime_" + progressKey, Math.floor(ct));

            // Auto-mark watched when remaining time ≤ threshold
            const remaining = result.duration - ct;
            if (
              !autoMarkedRef.current &&
              remaining <= watchedThreshold &&
              remaining >= 0
            ) {
              autoMarkedRef.current = true;
              onMarkWatchedRef.current?.(progressKey);
            }
          }
        } catch {}
      }, 5000);
    }, 3000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [playing, progressKey, watchedThreshold, playerSource, progressViaFrames]);

  const handlePlay = useCallback(() => {
    // If the saved source has proven unreliable, silently prefer the best
    // proven one — the user can always override in the source menu.
    const sel = sourceScore(playerSource);
    if (sel !== null && sel < 0.35) {
      let best = null;
      let bestScore = 0;
      for (const src of PLAYER_SOURCES) {
        if (src.id === playerSource || src.async) continue;
        const sc = sourceScore(src.id);
        if (sc !== null && sc > bestScore) {
          best = src.id;
          bestScore = sc;
        }
      }
      if (best && bestScore >= 0.6) {
        const fromLabel =
          PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
          playerSource;
        const toLabel =
          PLAYER_SOURCES.find((s) => s.id === best)?.label ?? best;
        showToast(`${fromLabel} was unreliable — switched to ${toLabel}`);
        setPlayerSource(best);
        storage.set(STORAGE_KEYS.PLAYER_SOURCE, best);
      }
    }
    setM3u8Url(null);
    setInterceptedSubs([]);
    setNativePlayerUrl(null);
    nativeSwapRef.current = false;
    setPlaying(true);
    onHistory({ ...d, media_type: "movie" });
  }, [d, onHistory, playerSource, showToast]);

  // Track fullscreen requests from embedded players. If our overlay is
  // already up, a guest fullscreen-enter means the user clicked the player's
  // fullscreen button intending to EXIT — don't stack a second (OS window)
  // fullscreen on top: undo it and drop the overlay, so one click gets out.
  const playerFullscreenRef = useRef(playerFullscreen);
  playerFullscreenRef.current = playerFullscreen;
  const embedFsRef = useRef(embedFs);
  embedFsRef.current = embedFs;
  useEffect(() => {
    if (!playing) return;
    const enterH = window.electron?.onWebviewEnterFullscreen?.(() => {
      if (playerFullscreenRef.current && !embedFsRef.current) {
        window.electron?.exitGuestFullscreen?.();
        setPlayerFullscreen(false);
        return;
      }
      setEmbedFs(true);
      setPlayerFullscreen(true);
    });
    const leaveH = window.electron?.onWebviewLeaveFullscreen?.(() => {
      setEmbedFs(false);
      setPlayerFullscreen(false);
      if (document.fullscreenElement) document.exitFullscreen?.();
    });
    return () => {
      if (enterH) window.electron?.offWebviewEnterFullscreen?.(enterH);
      if (leaveH) window.electron?.offWebviewLeaveFullscreen?.(leaveH);
    };
  }, [playing, playerSource]);

  // Auto-enter player fullscreen when playback starts (playerAutoFs pref,
  // default on).
  const autoFsRef = useRef(storage.get("playerAutoFs") !== false);
  useEffect(() => {
    if (!playing || !autoFsRef.current) return;
    setPlayerFullscreen(true);
    return () => {
      setEmbedFs(false);
      setPlayerFullscreen(false);
      if (document.fullscreenElement) document.exitFullscreen?.();
    };
  }, [playing]);

  // Exit paths while player-fullscreen is up: Esc in the page AND Esc inside
  // a focused guest webview (guests swallow keys — main process forwards it).
  const exitPlayerFs = useCallback(() => {
    setEmbedFs(false);
    setPlayerFullscreen(false);
    // A guest fullscreen puts the whole WINDOW in OS fullscreen — exiting
    // our overlay without this leaves the window stuck (undraggable).
    if (document.fullscreenElement) document.exitFullscreen?.();
  }, []);
  useEffect(() => {
    if (!playerFullscreen) return;
    const onKey = (e) => {
      if (e.key === "Escape") exitPlayerFs();
    };
    window.addEventListener("keydown", onKey);
    const escH = window.electron?.onGuestEscape?.(() => exitPlayerFs());
    return () => {
      window.removeEventListener("keydown", onKey);
      if (escH) window.electron?.offGuestEscape?.(escH);
    };
  }, [playerFullscreen, exitPlayerFs]);

  // Idle-hide the fullscreen overlay chrome (toolbar + ✕) after 3s of no
  // input — like a normal video player. Mouse over the webview never
  // reaches us, so guest activity is forwarded from the main process.
  const [uiIdle, setUiIdle] = useState(false);
  const uiIdleTimerRef = useRef(null);
  useEffect(() => {
    const uiBusy =
      showSourceMenu || showEnh || showBlockedModal || showDownload || showTv;
    if (!playerFullscreen || uiBusy) {
      setUiIdle(false);
      return;
    }
    const wake = () => {
      setUiIdle(false);
      clearTimeout(uiIdleTimerRef.current);
      uiIdleTimerRef.current = setTimeout(() => setUiIdle(true), 3000);
    };
    wake();
    window.addEventListener("mousemove", wake);
    window.addEventListener("mousedown", wake);
    window.addEventListener("keydown", wake);
    window.addEventListener("touchstart", wake);
    const actH = window.electron?.onGuestActivity?.(() => wake());
    return () => {
      clearTimeout(uiIdleTimerRef.current);
      window.removeEventListener("mousemove", wake);
      window.removeEventListener("mousedown", wake);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("touchstart", wake);
      if (actH) window.electron?.offGuestActivity?.(actH);
    };
  }, [
    playerFullscreen,
    showSourceMenu,
    showEnh,
    showBlockedModal,
    showDownload,
    showTv,
  ]);

  // ── PiP pop-out: navigate main webview away so only one stream is active ──
  useEffect(() => {
    if (!playing) return;
    const openH = window.electron?.onPipOpened?.(async () => {
      setPipOpen(true);
      pipWebContentsIdRef.current =
        (await window.electron.getPipWebContentsId?.()) ?? null;
    });
    const closeH = window.electron?.onPipClosed?.(() => {
      pipUrlRef.current = null;
      pipWebContentsIdRef.current = null;
      setPipOpen(false);
    });
    return () => {
      if (openH) window.electron?.offPipOpened?.(openH);
      if (closeH) window.electron?.offPipClosed?.(closeH);
    };
  }, [playing]);

  const handleSetDownloaderFolder = useCallback((folder) => {
    setDownloaderFolder(folder);
    storage.set("downloaderFolder", folder);
  }, []);

  // Prefer AniList metadata for anime when available
  const displayOverview =
    isAnime && anilistData?.description
      ? cleanAnilistDescription(anilistData.description)
      : d.overview;
  const displayScore =
    isAnime && anilistData?.averageScore
      ? (anilistData.averageScore / 10).toFixed(1)
      : d.vote_average > 0
        ? d.vote_average.toFixed(1)
        : null;
  const displayGenres =
    isAnime && anilistData?.genres?.length
      ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
      : d.genres || [];

  // Unreleased detection
  const isUnreleased = useMemo(() => {
    if (!d.release_date) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(d.release_date) > today;
  }, [d.release_date]);

  // Check if this movie is already downloaded or currently downloading
  const movieDownload = (downloads || []).find(
    (dl) =>
      dl.mediaType === "movie" &&
      (dl.tmdbId === item.id || dl.mediaId === item.id) &&
      (dl.status === "completed" ||
        dl.status === "local" ||
        dl.status === "downloading"),
  );

  return (
    <div className="fade-in">
      <div className="detail-hero">
        <div
          className="detail-bg"
          style={{
            backgroundImage: `url(${imgUrl(d.backdrop_path, "w1280")})`,
          }}
        />
        <div className="detail-gradient" />
        <div className="detail-content">
          <div className="detail-poster" style={{ position: "relative" }}>
            {d.poster_path ? (
              <img src={imgUrl(d.poster_path)} alt={title} loading="lazy" />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text3)",
                }}
              >
                <FilmIcon />
              </div>
            )}
            {isWatched && (
              <div className="detail-watched-badge">
                <WatchedIcon size={36} />
              </div>
            )}
          </div>
          <div className="detail-info">
            <div className="detail-type">Movie</div>
            <div className="detail-title">{title}</div>
            <div className="genres">
              {displayGenres.map((g) => (
                <span key={g.id} className="genre-tag">
                  {g.name}
                </span>
              ))}
              {studios.map((s) => (
                <span
                  key={s}
                  className="genre-tag genre-tag--link"
                  title={`Browse movies by ${s}`}
                  onClick={() => onBrowse?.({ type: "movie", studio: s })}
                >
                  {s}
                </span>
              ))}
            </div>
            <div className="detail-meta">
              {displayScore && (
                <span className="detail-rating">
                  <StarIcon /> {displayScore}
                </span>
              )}
              {year && <span>{year}</span>}
              {d.runtime && <span>{d.runtime} min</span>}
              {d.original_language && (
                <span>{d.original_language?.toUpperCase()}</span>
              )}
            </div>
            {rating.cert && (
              <div
                className={`age-rating-pill${restricted ? " age-rating-pill--restricted" : ""}`}
              >
                {restricted ? (
                  <RatingLockIcon size={13} />
                ) : (
                  <RatingShieldIcon size={13} />
                )}
                <span className="age-rating-pill-cert">{rating.cert}</span>
                {restricted && (
                  <span className="age-rating-pill-label">
                    Inappropriate for your age setting
                  </span>
                )}
              </div>
            )}
            <p className={`detail-overview${ovFull ? " expanded" : ""}`}>
              {displayOverview}
            </p>
            {(displayOverview || "").length > 320 && (
              <button
                className="overview-toggle"
                onClick={() => setOvFull((v) => !v)}
              >
                {ovFull ? "Show less" : "Read more"}
              </button>
            )}
            {!isWatched && displayPct > 0 && (
              <div className="progress-bar-row" style={{ marginBottom: 12 }}>
                <div className="progress-bar-outer">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${Math.min(displayPct, 100)}%` }}
                  />
                </div>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {progressLabel}
                </span>
              </div>
            )}
            <div className="detail-actions">
              {isUnreleased ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title="This movie has not been released yet"
                >
                  🔒 Unreleased
                </button>
              ) : restricted ? (
                <button
                  className="btn btn-primary btn-restricted"
                  disabled
                  title="Inappropriate for your age rating setting"
                >
                  🔒 Restricted
                </button>
              ) : (
                <button className="btn btn-primary" onClick={handlePlay}>
                  <PlayIcon /> {playing ? "Restart" : "Play"}
                </button>
              )}
              {trailerKey &&
                (restricted ? (
                  <button
                    className="btn btn-secondary btn-restricted"
                    disabled
                    title="Inappropriate for your age rating setting"
                  >
                    🔒 Trailer
                  </button>
                ) : (
                  <button
                    className="btn btn-secondary"
                    onClick={() => setShowTrailer(true)}
                  >
                    <TrailerIcon /> Trailer
                  </button>
                ))}
              <button
                className="btn btn-secondary"
                onClick={() => setShowCast(true)}
              >
                <CastIcon /> Cast
              </button>
              <button className="btn btn-secondary" onClick={onSave}>
                {isSaved ? <BookmarkFillIcon /> : <BookmarkIcon />}
                {isSaved ? "Saved" : "Save"}
              </button>
              {!isUnreleased &&
                (isWatched ? (
                  <button
                    className="btn btn-ghost watched-btn"
                    onClick={() => onMarkUnwatched?.(progressKey)}
                  >
                    <WatchedIcon size={16} /> Watched
                  </button>
                ) : (
                  <>
                    <button
                      className="btn btn-ghost"
                      onClick={() => onMarkWatched?.(progressKey)}
                    >
                      ✓ Mark Watched
                    </button>
                    {hasProgress && (
                      <button
                        className="btn btn-ghost"
                        style={{ fontSize: 13 }}
                        onClick={() => {
                          saveProgress(progressKey, 0);
                          storage.set("dlTime_" + progressKey, null);
                        }}
                      >
                        ⊘ Not Started
                      </button>
                    )}
                  </>
                ))}
              <button
                className="btn btn-ghost"
                onClick={surprisePick}
                title="Jump to a random movie"
              >
                🎲 Surprise
              </button>
              <button className="btn btn-ghost" onClick={onBack}>
                <BackIcon /> Back
              </button>
            </div>
          </div>
        </div>
      </div>

      {playing && !restricted && !isUnreleased && (
        <div className="section">
          <div
            className={`player-wrap${playerFullscreen ? " player-wrap--fullscreen" : ""}${embedFs ? " embed-fs" : ""}${uiIdle ? " player-wrap--idle" : ""}`}
            ref={playerWrapRef}
          >
            {playerFullscreen && (
              <button
                className="player-fs-exit"
                title="Exit fullscreen (Esc)"
                onClick={exitPlayerFs}
              >
                ✕
              </button>
            )}
            {/* Universal source-loading overlay, shown instantly on every source/item switch */}
            {webviewLoading && !resolveError && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 14,
                  borderRadius: "inherit",
                }}
              >
                {sourceIsAsync(playerSource) ? (
                  <HiAnimeLoader
                    what="movie"
                    playerStarting={!resolvingUrl && !!resolvedPlayerUrl}
                  />
                ) : (
                  <>
                    <div className="spinner" />
                    <span style={{ fontSize: 14, color: "var(--text2)" }}>
                      {`Loading ${PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ?? "source"}…`}
                    </span>
                  </>
                )}
              </div>
            )}
            {/* HiAnime: error if lookup failed */}
            {sourceIsAsync(playerSource) && resolveError && !resolvingUrl && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  Movie not found on HiAnime
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {resolveError}
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  Try a different source, or switch sub/dub.
                </span>
              </div>
            )}
            {/* ID conversion failed (sources that need an IMDb / Kinopoisk ID) */}
            {srcId.error && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 11,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.85)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  Could not resolve the {srcId.idLabel} for this title
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  {srcId.error}. Try a different source.
                </span>
              </div>
            )}
            {/* Every source exhausted by the failover cascade */}
            {allSourcesFailed && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 10,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.9)",
                  gap: 10,
                  borderRadius: "inherit",
                }}
              >
                <span style={{ fontSize: 28 }}>⚠️</span>
                <span style={{ fontSize: 14, color: "var(--text2)" }}>
                  This one won't play right now
                </span>
                <span style={{ fontSize: 12, color: "var(--text3)" }}>
                  Every source failed to respond — try again, or pick a
                  source manually above.
                </span>
                <button
                  className="player-overlay-btn player-overlay-btn--static"
                  onClick={() => {
                    triedSourcesRef.current.clear();
                    setAllSourcesFailed(false);
                    const saved =
                      storage.get(STORAGE_KEYS.PLAYER_SOURCE) ||
                      NON_ANIME_DEFAULT_SOURCE;
                    setPlayerSource(saved);
                  }}
                >
                  Try again
                </button>
              </div>
            )}
            {/* Pop-out active: main stream is paused, pop-out has the real player */}
            {pipOpen && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 20,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.92)",
                  gap: 16,
                  borderRadius: "inherit",
                }}
              >
                <PopOutIcon size={36} />
                <span
                  style={{
                    fontSize: 15,
                    color: "var(--text1)",
                    fontWeight: 600,
                  }}
                >
                  Playing in pop-out window
                </span>
                <span
                  style={{
                    fontSize: 12,
                    color: "var(--text2)",
                    textAlign: "center",
                    maxWidth: 260,
                  }}
                >
                  Closing the pop-out will reload the player here.
                </span>
                <button
                  className="player-overlay-btn"
                  onClick={() => window.electron?.closePipWindow?.()}
                  style={{ marginTop: 4 }}
                >
                  Close pop-out &amp; return
                </button>
              </div>
            )}
            <webview
              ref={webviewRef}
              // A fresh guest per UA mode: loadURL's userAgent override sticks
              // to the WebContents, so it can't be unset on a reused webview.
              key={sourceUsesCleanUa(playerSource) ? "ua-clean" : "ua-default"}
              useragent={
                sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : undefined
              }
              src={
                pipOpen
                  ? "about:blank"
                  : sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl || "about:blank"
                    : nativePlayerUrl || playerDirectUrl || "about:blank"
              }
              partition="persist:player"
              allowpopups="false"
              sandbox="allow-scripts allow-same-origin allow-forms"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                border: "none",
                visibility:
                  webviewLoading ||
                  (sourceIsAsync(playerSource) && !resolvedPlayerUrl)
                    ? "hidden"
                    : "visible",
              }}
            />
            {/* Left-side overlay button group, flex row, no fixed px offsets */}
            <div className="player-overlay-group">
              <button
                ref={sourceRef}
                className="player-overlay-btn"
                onClick={() => {
                  const rect = sourceRef.current?.getBoundingClientRect();
                  if (rect)
                    setMenuPos({ top: rect.bottom + 6, left: rect.left });
                  setShowSourceMenu((v) => !v);
                }}
                title="Change source"
              >
                <SourceIcon />
                {PLAYER_SOURCES.find((s) => s.id === playerSource)?.label ??
                  "Source"}
              </button>
              {/* In-player picture controls (brightness/contrast/colour/sharpen) */}
              <button
                ref={enhRef}
                className="player-overlay-btn"
                onClick={() => {
                  const rect = enhRef.current?.getBoundingClientRect();
                  if (rect)
                    setEnhPos({ top: rect.bottom + 6, left: rect.left });
                  setShowEnh((v) => !v);
                }}
                title="Picture settings"
                style={showEnh ? { color: "var(--red)" } : undefined}
              >
                ⚙
              </button>
              {/* Native player toggle: replay the captured stream in the
                  app's own hls.js player instead of the embed */}
              {!sourceIsAsync(playerSource) && (
                <button
                  className="player-overlay-btn"
                  onClick={() => {
                    const next = !nativeMode;
                    setNativeMode(next);
                    storage.set("nativePlayer", next);
                    if (!next && nativePlayerUrl) {
                      // back to the embed
                      setNativePlayerUrl(null);
                      nativeSwapRef.current = false;
                    }
                  }}
                  title="Play through the app's own player instead of the embed site"
                  style={
                    nativeMode ? { color: "var(--red)" } : undefined
                  }
                >
                  Native
                </button>
              )}
              {/* Play on TV: LAN QR share — needs the local player URL */}
              {nativePlayerUrl && (
                <button
                  className="player-overlay-btn"
                  title="Play on TV — QR code for a device on this network"
                  onClick={() => setShowTv(true)}
                >
                  📺
                </button>
              )}
              {/* Sub/Dub toggle: HiAnime, and anime-capable sources (Vidnest) on anime titles */}
              {(sourceIsAsync(playerSource) ||
                (isAnime && sourceSupportsAnime(playerSource))) && (
                <button
                  className="player-overlay-btn"
                  onClick={() => {
                    const next = dubMode === "sub" ? "dub" : "sub";
                    setDubMode(next);
                    storage.set(STORAGE_KEYS.HIANIME_DUB_MODE, next);
                    setM3u8Url(null);
                    setInterceptedSubs([]);
                    setNativePlayerUrl(null);
                    nativeSwapRef.current = false;
                    resolvedPlayerUrlRef.current = null;
                    setResolvedPlayerUrl(null);
                    resolvingUrlRef.current = false;
                    setResolvingUrl(false);
                    setResolveError(null);
                  }}
                  title="Toggle Sub/Dub"
                >
                  {dubMode === "sub" ? "SUB" : "DUB"}
                </button>
              )}
              {/* Blocked ads & trackers button */}
              <button
                className="player-overlay-btn"
                onClick={() => {
                  setShowSourceMenu(false);
                  setShowBlockedModal(true);
                }}
                title="Blocked ads & trackers"
              >
                <ShieldBlockIcon />
                {blockedSession > 0 && (
                  <span className="player-blocked-badge">{blockedSession}</span>
                )}
              </button>
              {/* Pop-out button*/}
              <button
                className="player-overlay-btn"
                onClick={() => {
                  if (pipOpen) {
                    window.electron?.closePipWindow?.();
                    return;
                  }
                  const url = sourceIsAsync(playerSource)
                    ? resolvedPlayerUrl
                    : nativePlayerUrl || playerDirectUrl;
                  if (!url) return;
                  pipUrlRef.current = url;
                  window.electron?.openPipWindow?.(
                    url,
                    item.title,
                    sourceUsesCleanUa(playerSource) ? CLEAN_USER_AGENT : null,
                  );
                }}
                title={pipOpen ? "Close pop-out" : "Pop out player"}
                disabled={
                  !pipOpen &&
                  (webviewLoading ||
                    !!(sourceIsAsync(playerSource) && !resolvedPlayerUrl))
                }
                style={pipOpen ? { color: "var(--red)" } : undefined}
              >
                <PopOutIcon />
              </button>
            </div>
            {showEnh && enhPos && (
              <EnhancePanel
                style={{ top: enhPos.top, left: enhPos.left }}
              />
            )}
            {showSourceMenu && menuPos && (
              <div
                className="source-dropdown source-dropdown--fixed"
                style={{ top: menuPos.top, left: menuPos.left }}
                onClick={(e) => e.stopPropagation()}
              >
                {PLAYER_SOURCES.map((src) => {
                  const sc = sourceScore(src.id);
                  return (
                    <button
                      key={src.id}
                      className={
                        "source-dropdown__item" +
                        (playerSource === src.id
                          ? " source-dropdown__item--active"
                          : "")
                      }
                      onClick={() => {
                        setShowSourceMenu(false);
                        if (src.id === playerSource) return;
                        // Manual selection wins over auto-failover
                        clearFailoverSource(`movie_${item.id}_${dubMode}`);
                        triedSourcesRef.current.clear();
                        setAllSourcesFailed(false);
                        setPlayerSource(src.id);
                        storage.set(STORAGE_KEYS.PLAYER_SOURCE, src.id);
                        setM3u8Url(null);
                        setInterceptedSubs([]);
                        setNativePlayerUrl(null);
                        nativeSwapRef.current = false;
                        resolvedPlayerUrlRef.current = null;
                        setResolvedPlayerUrl(null);
                        resolvingUrlRef.current = false;
                        setResolvingUrl(false);
                        setResolveError(null);
                      }}
                    >
                      <span>{src.label}</span>
                      {src.tag && (
                        <span className="source-dropdown__tag">{src.tag}</span>
                      )}
                      {src.note && (
                        <span className="source-dropdown__note">
                          {src.note}
                        </span>
                      )}
                      {sc !== null && (
                        <span
                          className={`source-dot source-dot--${sc >= 0.7 ? "good" : sc >= 0.4 ? "mid" : "bad"}`}
                          title={`${Math.round(sc * 100)}% of plays worked`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              className="player-overlay-btn"
              onClick={() =>
                movieDownload
                  ? onGoToDownloads?.(movieDownload.id)
                  : (setShowSourceMenu(false), setShowDownload(true))
              }
              title={
                movieDownload
                  ? movieDownload.status === "downloading"
                    ? "Downloading… - view in Downloads"
                    : "Already downloaded - view in Downloads"
                  : "Download"
              }
            >
              {movieDownload ? (
                <span
                  className="player-downloaded-icon"
                  style={{
                    color:
                      movieDownload.status === "downloading"
                        ? "var(--red)"
                        : "#4caf50",
                  }}
                >
                  {movieDownload.status === "downloading" ? "↓" : "✓"}
                </span>
              ) : (
                <DownloadIcon />
              )}
              {!movieDownload && m3u8Url && (
                <span className="player-overlay-dot" />
              )}
              {!sourceSupportsProgress(playerSource) && (
                <span
                  className="player-no-progress-hint"
                  title="No automatic progress tracking for this source"
                >
                  ⚠ no tracking
                </span>
              )}
            </button>
          </div>

          {displayPct > 0 && (
            <div className="progress-bar-row">
              <div className="progress-bar-outer">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${Math.min(displayPct, 100)}%` }}
                />
              </div>
              <span style={{ fontSize: 12, color: "var(--text3)" }}>
                {progressLabel}
              </span>
            </div>
          )}
          <div className="progress-mark-row">
            <span
              style={{ fontSize: 12, color: "var(--text3)", marginRight: 4 }}
            >
              Mark progress:
            </span>
            {[25, 50, 75, 100].map((p) => (
              <button
                key={p}
                className="btn btn-ghost"
                style={{ padding: "5px 14px", fontSize: 12 }}
                onClick={() => saveProgress(progressKey, p)}
              >
                {p}%
              </button>
            ))}
          </div>
        </div>
      )}

      {collection && onSelect && (
        <div className="section">
          <div className="section-title">{collection.name}</div>
          <ScrollRow>
            {collection.parts.map((part) => {
              const pk = `movie_${part.id}`;
              const isCurrent = part.id === item.id;
              return (
                <CollectionCard
                  key={part.id}
                  part={part}
                  pk={pk}
                  isCurrent={isCurrent}
                  onSelect={onSelect}
                  progress={progress[pk] || 0}
                  watched={watched}
                  onMarkWatched={onMarkWatched}
                  onMarkUnwatched={onMarkUnwatched}
                />
              );
            })}
          </ScrollRow>
        </div>
      )}

      {similar && onSelect && (
        <div className="section">
          <div className="section-title">More like this</div>
          <ScrollRow>
            {similar.map((s) => (
              <CollectionCard
                key={s.id}
                part={s}
                isCurrent={false}
                onSelect={onSelect}
                progress={progress[`movie_${s.id}`] || 0}
                watched={watched}
                onMarkWatched={onMarkWatched}
                onMarkUnwatched={onMarkUnwatched}
              />
            ))}
          </ScrollRow>
        </div>
      )}

      {showTrailer && trailerKey && (
        <TrailerModal
          trailerKey={trailerKey}
          title={title}
          onClose={() => setShowTrailer(false)}
        />
      )}

      {showCast && (
        <CastModal
          cast={credits.cast}
          crew={credits.crew}
          title={title}
          onClose={() => setShowCast(false)}
        />
      )}

      {showBlockedModal && (
        <BlockedStatsModal
          sessionDomains={getBlockedDomains()}
          sessionTotal={blockedSession}
          alltimeTotal={blockedAlltime}
          onClose={() => setShowBlockedModal(false)}
        />
      )}

      {showDownload && (
        <DownloadModal
          onClose={() => setShowDownload(false)}
          m3u8Url={m3u8Url}
          subtitles={interceptedSubs}
          mediaName={mediaName}
          downloaderFolder={downloaderFolder}
          setDownloaderFolder={handleSetDownloaderFolder}
          onOpenSettings={onSettings}
          onDownloadStarted={onDownloadStarted}
          mediaId={item.id}
          mediaType="movie"
          posterPath={d.poster_path}
          tmdbId={details?.moviedb_id || item.id}
        />
      )}

      {showTv && nativePlayerUrl && (
        <div className="tv-share-overlay" onClick={() => setShowTv(false)}>
          <iframe
            className="tv-share-frame"
            title="Play on TV"
            src={nativePlayerUrl.replace("/player?", "/tv?")}
          />
        </div>
      )}

      <Toast toast={toast} />
    </div>
  );
}

// ── CollectionCard ─────────────────────────────────────────────────────────
// Isolated memo'd wrapper so the onClick for each collection part is stable
// and doesn't cause MediaCard to re-render on every progress tick.
const CollectionCard = memo(function CollectionCard({
  part,
  isCurrent,
  onSelect,
  progress,
  watched,
  onMarkWatched,
  onMarkUnwatched,
}) {
  const handleClick = useCallback(() => onSelect(part), [onSelect, part]);
  return (
    <div
      style={{
        opacity: isCurrent ? 0.5 : 1,
        pointerEvents: isCurrent ? "none" : "auto",
      }}
    >
      <MediaCard
        item={part}
        onClick={handleClick}
        progress={progress}
        watched={watched}
        onMarkWatched={onMarkWatched}
        onMarkUnwatched={onMarkUnwatched}
      />
    </div>
  );
});
