"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { aidMessages } from "@/lib/aid-messages";
import type { Locale } from "@/lib/messages";
import type { AidVideo } from "@/lib/paper-types";
import { Icon } from "./icons";

type Player = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setPlaybackRate(rate: number): void;
  destroy(): void;
};

type PlayerApi = {
  Player: new (element: HTMLElement, options: Record<string, unknown>) => Player;
};

declare global {
  interface Window {
    YT?: PlayerApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const readyTimeoutMs = 15_000;
const speeds = [0.75, 1, 1.25];
let apiLoad: Promise<PlayerApi> | null = null;

function loadPlayerApi(): Promise<PlayerApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiLoad ??= new Promise<PlayerApi>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      window.clearTimeout(timer);
      script.remove();
      apiLoad = null;
      reject(new Error("YouTube API unavailable"));
    };
    const timer = window.setTimeout(fail, readyTimeoutMs);
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      resolve(window.YT as PlayerApi);
    };
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return apiLoad;
}

function timeLabel(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The approved solution video in the privacy-enhanced player. Nothing loads from YouTube until
 * the panel is opened. Closing pauses, and reopening resumes at the same position.
 */
export function SolutionVideo({ video, visible, locale, number, fallback, onClose }: {
  video: AidVideo;
  visible: boolean;
  locale: Locale;
  number: number | null;
  /** The written recovery action shown when playback fails. */
  fallback: ReactNode;
  onClose?: () => void;
}) {
  const am = aidMessages[locale];
  const videoId = /[?&]v=([\w-]{11})/.exec(video.url)?.[1] ?? null;
  const [failed, setFailed] = useState(videoId === null);
  const [started, setStarted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<Player | null>(null);
  const startRef = useRef(0);
  const speedRef = useRef(1);
  const visibleRef = useRef(visible);

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) playerRef.current?.playVideo();
    else playerRef.current?.pauseVideo();
  }, [visible]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!videoId || !mount) return;
    let disposed = false;
    let player: Player | null = null;
    let timer: number | undefined;
    const fail = () => {
      if (!disposed) setFailed(true);
    };

    loadPlayerApi().then((api) => {
      if (disposed) return;
      const target = document.createElement("div");
      mount.replaceChildren(target);
      timer = window.setTimeout(fail, readyTimeoutMs);
      player = new api.Player(target, {
        host: "https://www.youtube-nocookie.com",
        videoId,
        playerVars: { autoplay: visibleRef.current ? 1 : 0, start: startRef.current, rel: 0, playsinline: 1 },
        events: {
          onReady: () => {
            window.clearTimeout(timer);
            if (disposed || !player) return;
            playerRef.current = player;
            setStarted(true);
            player.setPlaybackRate(speedRef.current);
            if (visibleRef.current) player.playVideo();
            else player.pauseVideo();
          },
          onPlaybackRateChange: (event: { data: number }) => {
            speedRef.current = event.data;
            setSpeed(event.data);
          },
          onError: () => {
            window.clearTimeout(timer);
            fail();
          },
        },
      });
    }).catch(fail);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      playerRef.current = null;
      player?.destroy();
      mount.replaceChildren();
    };
  }, [videoId, attempt]);

  const changeSpeed = useCallback((value: number) => {
    speedRef.current = value;
    setSpeed(value);
    playerRef.current?.setPlaybackRate(value);
  }, []);

  const seek = useCallback((seconds: number) => {
    startRef.current = seconds;
    playerRef.current?.seekTo(seconds, true);
    playerRef.current?.playVideo();
  }, []);

  const retry = () => {
    setStarted(false);
    setFailed(false);
    setAttempt((value) => value + 1);
  };

  const metadata = [
    video.channel,
    "YouTube",
    video.durationSeconds == null ? null : timeLabel(video.durationSeconds),
  ].filter(Boolean).join(" · ");

  return (
    <div className="aid-video">
      <div className="aid-video-head">
        <Icon name="bulb" />
        <div>
          <b>{am.videoTitle(number)}{video.title ? ` · ${video.title}` : ""}</b>
          <span>{metadata}</span>
        </div>
        {onClose && (
          <button type="button" className="aid-close" title={am.videoClose} aria-label={am.videoClose} onClick={onClose}>
            <Icon name="close" />
          </button>
        )}
      </div>

      <div className="aid-player" hidden={failed}>
        <div ref={mountRef} />
        {!started && (
          <button type="button" className="aid-play" aria-label={am.videoPlay} onClick={() => playerRef.current?.playVideo()}>
            <span><Icon name="play" /></span>
            <span>{am.videoInline}</span>
          </button>
        )}
      </div>

      {failed && (
        <div className="aid-video-error">
          <p role="status">{am.videoFailed}</p>
          <div className="aid-row">
            {videoId && (
              <button type="button" className="button button-line" onClick={retry}>{am.videoRetry}</button>
            )}
            {fallback}
          </div>
        </div>
      )}

      {!failed && video.timestamps.length > 0 && (
        <div className="aid-chapters" role="group" aria-label={am.videoChapters}>
          {video.timestamps.map((jump) => (
            <button key={jump.seconds} type="button" onClick={() => seek(jump.seconds)}>
              <b>{timeLabel(jump.seconds)}</b>{jump.label}
            </button>
          ))}
        </div>
      )}

      <div className="aid-video-foot">
        {failed ? <span /> : (
          <div className="aid-speeds" role="group" aria-label={am.videoSpeed}>
            {speeds.map((value) => (
              <button key={value} type="button" aria-pressed={speed === value} onClick={() => changeSpeed(value)}>
                {value}×
              </button>
            ))}
          </div>
        )}
        <a href={video.url} target="_blank" rel="noopener noreferrer">{am.openYouTube}<Icon name="right" /></a>
      </div>
    </div>
  );
}
