'use client';

import Link from 'next/link';
import { useRef, useEffect, useState, useCallback } from 'react';
import { Mic, Video, Pause, Play, Square, Plus, Undo2, RefreshCcw, SwitchCamera, Search, ChevronDown } from 'lucide-react';
import { cameraConstraints, videoProfile, type VideoProfile, type VideoQuality, type VideoOrientation } from '@/lib/video-profile';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { googleTopicSearch } from '@/lib/topic-search';
import { cn, formatDuration } from '@/lib/utils';
import { api } from '@/lib/api';
import { useSettings } from '@/hooks/useSettings';
import { useWakeLock } from '@/hooks/useWakeLock';
import type { RecordingType } from '@/types';
import type { RecorderState } from '@/hooks/useRecorder';

interface AudioDevice {
  deviceId: string;
  label: string;
}

interface RecordingStudioProps {
  state: RecorderState;
  duration: number;
  mediaStream: MediaStream | null;
  recordedUrl: string | null;
  error: string | null;
  onStart: (type: RecordingType, audioDeviceId?: string, facingMode?: string, profile?: VideoProfile) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onReset: () => void;
  savedId: string | null;
  saving: boolean;
  topic: string | null;
  onTopicChange: (topic: string | null) => void;
  isTopicHydrated: boolean;
  recordingType: RecordingType;
  // i18n
  t: (key: string) => string;
  topics: string[];
  locale: string;
}

export function RecordingStudio({
  state,
  duration,
  mediaStream,
  recordedUrl,
  error,
  onStart,
  onPause,
  onResume,
  onStop,
  onReset,
  savedId,
  saving,
  topic,
  onTopicChange,
  isTopicHydrated,
  recordingType,
  t,
  topics,
  locale,
}: RecordingStudioProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playbackRef = useRef<HTMLVideoElement | HTMLAudioElement>(null);
  
  const [isLoadingTopic, setIsLoadingTopic] = useState(false);
  const [isCreatingTopic, setIsCreatingTopic] = useState(false);
  const [customTopic, setCustomTopic] = useState('');
  const [useFrontCamera, setUseFrontCamera] = useState(true);
  const [cameraCount, setCameraCount] = useState(0);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [audioDevices, setAudioDevices] = useState<AudioDevice[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [showMicDropdown, setShowMicDropdown] = useState(false);
  const micDropdownRef = useRef<HTMLDivElement>(null);
  
  // Settings from localStorage
  const { settings, setRecordMode } = useSettings();
  const [quality, setQuality] = useLocalStorage<VideoQuality>('talkup-video-quality', 'practice');
  const [orientation, setOrientation] = useLocalStorage<VideoOrientation>('talkup-video-orientation', 'portrait');
  const profile = videoProfile(quality, orientation);
  const recordMode = settings.recordMode;
  
  // Wake lock to keep screen on while recording
  const { request: requestWakeLock, release: releaseWakeLock } = useWakeLock();

  // Keep screen on while recording
  useEffect(() => {
    if (state === 'recording' || state === 'paused') {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
  }, [state, requestWakeLock, releaseWakeLock]);

  // Enumerate available devices (cameras and microphones)
  useEffect(() => {
    const enumerateDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(d => d.kind === 'videoinput');
        setCameraCount(videoDevices.length);
        
        const audioInputs = devices.filter(d => d.kind === 'audioinput');
        const mics = audioInputs.map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `${t('settings.microphone')} ${i + 1}`,
        }));
        setAudioDevices(mics);
        
        // Set default mic if not already selected
        if (!selectedMicId && mics.length > 0) {
          setSelectedMicId(mics[0].deviceId);
        }
      } catch {
        setCameraCount(0);
        setAudioDevices([]);
      }
    };
    enumerateDevices();
    if (mediaStream || previewStream) {
      enumerateDevices();
    }
  }, [mediaStream, previewStream, t, selectedMicId]);

  // Close mic dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (micDropdownRef.current && !micDropdownRef.current.contains(event.target as Node)) {
        setShowMicDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setPreviewStream(null);
    setPreviewError(false);
    if (state !== 'idle' || recordMode !== 'video') return;

    let cancelled = false;
    let ownedStream: MediaStream | undefined;
    async function openCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: cameraConstraints(videoProfile(quality, orientation), useFrontCamera ? 'user' : 'environment'),
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        ownedStream = stream;
        setPreviewStream(stream);
      } catch {
        if (!cancelled) setPreviewError(true);
      }
    }
    void openCamera();
    return () => {
      cancelled = true;
      ownedStream?.getTracks().forEach(track => track.stop());
    };
  }, [state, recordMode, useFrontCamera, previewAttempt, quality, orientation]);

  const viewMode = state === 'idle' ? recordMode : recordingType;
  const liveStream = state === 'idle' ? previewStream : mediaStream;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !liveStream) return;
    video.srcObject = liveStream;
    return () => { video.srcObject = null; };
  }, [liveStream, viewMode]);

  const isRecording = state === 'recording';
  const isPaused = state === 'paused';
  const isStopped = state === 'stopped';
  const isIdle = state === 'idle';
  const isActive = isRecording || isPaused;

  const handleGetTopic = useCallback(async () => {
    setIsLoadingTopic(true);
    setIsCreatingTopic(false);
    try {
      const data = await api.getRandomTopic(topics);
      onTopicChange(data.title);
    } catch {
      const randomTopic = topics[Math.floor(Math.random() * topics.length)];
      onTopicChange(randomTopic);
    } finally {
      setIsLoadingTopic(false);
    }
  }, [onTopicChange, topics]);

  // Track previous state to detect when returning from stopped
  const prevStateRef = useRef<RecorderState>(state);
  
  // Update prevState ref
  useEffect(() => {
    prevStateRef.current = state;
  }, [state]);

  // Auto-load topic only if none exists after hydration (e.g., first load or after language change)
  useEffect(() => {
    if (isTopicHydrated && !topic && isIdle) {
      handleGetTopic();
    }
  }, [isTopicHydrated, topic, isIdle, handleGetTopic]);

  const handleCreateTopic = () => {
    if (customTopic.trim()) {
      onTopicChange(customTopic.trim());
      setCustomTopic('');
      setIsCreatingTopic(false);
    }
  };

  const handleStart = () => {
    if (previewStream) {
      previewStream.getTracks().forEach(track => track.stop());
      setPreviewStream(null);
    }
    onStart(recordMode, selectedMicId || undefined, useFrontCamera ? 'user' : 'environment', profile);
  };

  const selectedMicLabel = audioDevices.find(d => d.deviceId === selectedMicId)?.label || t('settings.selectMicrophone');

  // Flip camera (front/back) - only works before recording starts
  const handleFlipCamera = useCallback(() => {
    if (!isIdle) return;
    if (previewStream) {
      previewStream.getTracks().forEach(track => track.stop());
      setPreviewStream(null);
    }
    setUseFrontCamera(prev => !prev);
  }, [isIdle, previewStream]);

  return (
    <>
      {/* Camera-style full screen layout */}
      <div className="relative h-full bg-black overflow-hidden [container-type:size]">
        {/* Main viewfinder area - full height */}
        <div className="absolute inset-0 flex items-center justify-center">
          {viewMode === 'video' && !isStopped && (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="object-cover"
              style={{ width: `min(100cqw, ${100 * profile.width / profile.height}cqh)`, aspectRatio: `${profile.width}/${profile.height}` }}
            />
          )}

          {isIdle && viewMode === 'video' && !liveStream && (
            <div role="status" className="absolute top-16 z-30 rounded-lg bg-black/70 px-4 py-2 text-center text-sm">
              {t(previewError ? 'recording.cameraUnavailable' : 'recording.cameraOpening')}
              {previewError && (
                <button className="ml-2 underline" onClick={() => setPreviewAttempt(n => n + 1)}>
                  {t('recording.retryCamera')}
                </button>
              )}
            </div>
          )}

          {viewMode === 'audio' && !isStopped && (
            <div className="absolute inset-0 bg-gradient-to-b from-zinc-900 to-black" />
          )}

          {/* Audio visualization during recording */}
          {recordingType === 'audio' && isActive && (
            <div className="relative z-10 flex flex-col items-center gap-4">
              <div className={cn(
                'w-32 h-32 rounded-full flex items-center justify-center',
                'bg-white/10',
                isRecording && 'animate-pulse'
              )}>
                <Mic className="w-16 h-16 text-white" />
              </div>
            </div>
          )}

          {/* Playback after stopped */}
          {isStopped && recordedUrl && (
            recordingType === 'video' ? (
              <div className="absolute inset-0 flex items-center justify-center bg-black z-20 pb-[140px]">
                <video
                  key={recordedUrl}
                  ref={playbackRef as React.RefObject<HTMLVideoElement>}
                  src={recordedUrl}
                  controls
                  autoPlay
                  playsInline
                  loop
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 w-full px-8 z-20 bg-black">
                <div className="w-24 h-24 rounded-full bg-white/10 flex items-center justify-center">
                  <Mic className="w-12 h-12 text-white" />
                </div>
                <audio
                  key={recordedUrl}
                  ref={playbackRef as React.RefObject<HTMLAudioElement>}
                  src={recordedUrl}
                  controls
                  autoPlay
                  loop
                  className="w-full max-w-sm"
                />
              </div>
            )
          )}

          {/* Topic overlay - IDLE state */}
          {isIdle && !isStopped && (
            <div className="absolute inset-0 flex flex-col items-center justify-center z-10">
              {isCreatingTopic ? (
                <div className="text-center w-full max-w-sm px-4 animate-fade-in">
                  <p className="text-zinc-400 mb-4 text-sm">{t('topic.enterTopic')}</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customTopic}
                      onChange={(e) => setCustomTopic(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleCreateTopic()}
                      placeholder={t('topic.placeholder')}
                      className="flex-1 px-4 py-3 rounded-xl text-base bg-black/60 backdrop-blur placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-white/20"
                      autoFocus
                    />
                    <button
                      onClick={handleCreateTopic}
                      disabled={!customTopic.trim()}
                      className="px-4 py-3 rounded-xl font-semibold text-sm bg-white text-zinc-900 disabled:opacity-40 active:scale-95 transition-all"
                    >
                      {t('topic.use')}
                    </button>
                    <button
                      onClick={() => setIsCreatingTopic(false)}
                      className="p-3 rounded-xl bg-black/60 backdrop-blur active:scale-95 transition-all"
                    >
                      <Undo2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center animate-fade-in px-4">
                  {/* Topic text - clickable */}
                  <div className="mb-6">
                    {topic ? (
                      <a
                        href={googleTopicSearch(topic, locale)}
                        target="_blank" rel="noopener noreferrer"
                        className="group inline-flex items-center gap-2 active:scale-[0.98] transition-all"
                        title={t('topic.search')}
                        aria-label={t('topic.search') + ' · ' + topic}
                      >
                        <span 
                          className="text-3xl md:text-5xl font-bold max-w-[320px] md:max-w-lg truncate"
                          style={{ textShadow: '0 2px 8px rgba(0,0,0,0.5), 0 1px 3px rgba(0,0,0,0.3)' }}
                        >
                          {topic}
                        </span>
                        <Search
                          className="w-5 h-5 group-hover:translate-x-0.5 transition-all flex-shrink-0"
                          style={{ filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.8))' }}
                        />
                      </a>
                    ) : (
                      <span className="text-xl md:text-2xl font-bold text-zinc-500">
                        {isLoadingTopic ? '...' : ''}
                      </span>
                    )}
                  </div>
                  
                  {/* Topic actions */}
                  <div className="flex items-center justify-center gap-3">
                    <button
                      onClick={handleGetTopic}
                      disabled={isLoadingTopic}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-full text-sm font-medium bg-white/10 backdrop-blur hover:bg-white/20 disabled:opacity-50 active:scale-95 transition-all"
                    >
                      <RefreshCcw className={cn('w-4 h-4', isLoadingTopic && 'animate-spin')} />
                      {t('topic.refresh')}
                    </button>
                    <button
                      onClick={() => setIsCreatingTopic(true)}
                      className="w-10 h-10 rounded-full bg-white/10 backdrop-blur hover:bg-white/20 flex items-center justify-center active:scale-95 transition-all"
                      title={t('topic.create')}
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Recording overlay - top bar */}
          {isActive && (
            <div className="absolute top-4 left-0 right-0 px-4 flex items-start justify-between z-10">
              {/* Topic */}
              {topic && (
                <div className="max-w-[60%]">
                  <span className="inline-block px-3 py-1.5 bg-black/60 backdrop-blur rounded-full text-xs font-medium truncate">
                    {topic}
                  </span>
                </div>
              )}
              
              {/* Duration and Mic selector */}
              <div className="flex items-center gap-2">
                {/* Microphone dropdown */}
                {audioDevices.length > 1 && (
                  <div className="relative" ref={micDropdownRef}>
                    <button
                      onClick={() => setShowMicDropdown(!showMicDropdown)}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-black/60 backdrop-blur rounded-xl text-xs font-medium hover:bg-black/70 active:scale-95 transition-all"
                    >
                      <Mic className="w-3 h-3 flex-shrink-0" />
                      <span>{selectedMicLabel}</span>
                      <ChevronDown className={cn('w-3 h-3 flex-shrink-0 transition-transform', showMicDropdown && 'rotate-180')} />
                    </button>
                    
                    {showMicDropdown && (
                      <div className="absolute top-full right-0 mt-1 min-w-[280px] max-w-[90vw] bg-zinc-900/95 backdrop-blur rounded-xl shadow-xl border border-white/10 overflow-hidden z-50">
                        {audioDevices.map((device) => (
                          <button
                            key={device.deviceId}
                            onClick={() => {
                              setSelectedMicId(device.deviceId);
                              setShowMicDropdown(false);
                            }}
                            className={cn(
                              'w-full px-4 py-2.5 text-left text-sm flex items-start gap-2 hover:bg-white/10 transition-colors',
                              selectedMicId === device.deviceId && 'bg-white/10'
                            )}
                          >
                            <Mic className="w-4 h-4 flex-shrink-0 mt-0.5" />
                            <span className="flex-1">{device.label}</span>
                            {selectedMicId === device.deviceId && (
                              <span className="flex-shrink-0 text-green-400">✓</span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              )}
              
              {/* Duration */}
              <div className="flex items-center gap-2 px-3 py-1.5 bg-black/60 backdrop-blur rounded-full">
                <div className={cn(
                  'w-2 h-2 rounded-full',
                  isRecording ? 'bg-red-500 animate-pulse' : 'bg-yellow-500'
                )} />
                <span className="font-mono text-xs tabular-nums">{formatDuration(duration)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Stopped state - duration */}
          {isStopped && (
            <div className="absolute top-4 right-4 px-3 py-1.5 bg-black/60 backdrop-blur rounded-full">
              <span className="font-mono text-sm tabular-nums">{formatDuration(duration)}</span>
            </div>
          )}

          {/* Camera flip button - top right area */}
          {isIdle && recordMode === 'video' && cameraCount > 1 && (
            <button
              onClick={handleFlipCamera}
              className="absolute top-4 right-4 p-3 rounded-full bg-black/40 backdrop-blur hover:bg-black/60 active:scale-95 transition-all z-10"
              title="Flip camera"
            >
              <SwitchCamera className="w-5 h-5" />
            </button>
          )}

          {/* Error display */}
          {error && (
            <div className="absolute bottom-28 left-4 right-4 p-3 bg-red-500/20 backdrop-blur rounded-xl text-red-400 text-sm text-center z-20">
              {error}
            </div>
          )}
        </div>

        {/* Bottom controls bar - floating over preview, above navbar */}
        <div className="absolute left-0 right-0 px-4 py-2 z-30" style={{ bottom: 'calc(96px + env(safe-area-inset-bottom, 0px))' }}>
          {isIdle && recordMode === 'video' && (
            <div className="mx-auto mb-3 flex flex-wrap items-center justify-center gap-2 text-xs">
              <select aria-label={t('recording.quality')} value={quality} onChange={e => setQuality(e.target.value as VideoQuality)} className="rounded-lg bg-zinc-800 px-2 py-2">
                <option value="practice">{t('recording.practiceVideo')} · 720p</option>
                <option value="publish">{t('recording.publishVideo')} · 1080p</option>
              </select>
              <select aria-label={t('recording.orientation')} value={orientation} onChange={e => setOrientation(e.target.value as VideoOrientation)} className="rounded-lg bg-zinc-800 px-2 py-2">
                <option value="portrait">{t('recording.portrait')} 9:16</option>
                <option value="landscape">{t('recording.landscape')} 16:9</option>
              </select>
              <span className="rounded-md bg-black/70 px-2 py-1">{t('recording.sizeEstimate').replace('{size}', quality === 'publish' ? '61' : '12')}</span>
            </div>
          )}
          {/* Idle state controls */}
          {isIdle && (
            <div className="flex items-center justify-center">
              {/* Video/Audio switcher - right side */}
              <div className="absolute right-4 flex items-center gap-1 p-1 rounded-full bg-zinc-800/80 backdrop-blur ring-1 ring-white/20">
                <button
                  onClick={() => setRecordMode('audio')}
                  className={cn(
                    'p-2 rounded-full transition-all',
                    recordMode === 'audio' ? 'bg-white/20' : 'hover:bg-white/10'
                  )}
                  title={t('recording.audio')}
                >
                  <Mic className={cn('w-4 h-4', recordMode === 'audio' ? 'text-white' : 'text-zinc-400')} />
                </button>
                <button
                  onClick={() => setRecordMode('video')}
                  className={cn(
                    'p-2 rounded-full transition-all',
                    recordMode === 'video' ? 'bg-white/20' : 'hover:bg-white/10'
                  )}
                  title={t('recording.video')}
                >
                  <Video className={cn('w-4 h-4', recordMode === 'video' ? 'text-white' : 'text-zinc-400')} />
                </button>
              </div>

              {/* Shutter button - center */}
              <button
                onClick={handleStart}
                disabled={!topic}
                className={cn(
                  'w-[68px] h-[68px] rounded-full',
                  'flex items-center justify-center',
                  'bg-red-500',
                  'ring-[3px] ring-white/90',
                  'active:scale-95 transition-all',
                  'disabled:opacity-40 disabled:cursor-not-allowed'
                )}
              >
                {recordMode === 'video' ? (
                  <Video className="w-6 h-6 text-white" />
                ) : (
                  <Mic className="w-6 h-6 text-white" />
                )}
              </button>
            </div>
          )}

          {/* Recording controls */}
          {isRecording && (
            <div className="flex items-center justify-center gap-4">
              <button
                onClick={onPause}
                className="p-4 rounded-full bg-white active:scale-95 transition-all"
              >
                <Pause className="w-6 h-6 text-zinc-900" />
              </button>
              <button
                onClick={onStop}
                className="w-[72px] h-[72px] rounded-full ring-4 ring-white/90 bg-red-500 flex items-center justify-center active:scale-95 transition-all"
              >
                <Square className="w-8 h-8 text-white fill-white" />
              </button>
            </div>
          )}

          {/* Paused controls */}
          {isPaused && (
            <div className="flex items-center justify-center gap-4">
              <button
                onClick={onResume}
                className="p-4 rounded-full bg-white active:scale-95 transition-all"
              >
                <Play className="w-6 h-6 text-zinc-900" />
              </button>
              <button
                onClick={onStop}
                className="w-[72px] h-[72px] rounded-full ring-4 ring-white/90 bg-red-500 flex items-center justify-center active:scale-95 transition-all"
              >
                <Square className="w-8 h-8 text-white fill-white" />
              </button>
            </div>
          )}

          {/* Stopped controls */}
          {isStopped && (
            <div className="flex items-center justify-center">
              <button
                onClick={onReset}
                disabled={saving}
                className="flex items-center gap-2 px-6 py-3 rounded-full font-semibold bg-zinc-800 hover:bg-zinc-700 active:scale-95 transition-all"
              >
                <Undo2 className="w-5 h-5" />
                {t(saving ? 'recording.saving' : 'recording.again')}
              </button>
              {savedId && (
                <Link href={`/recordings?take=${savedId}`} className="ml-2 rounded-full bg-rose-500 px-4 py-3 text-sm font-semibold">
                  {t('recording.viewTake')}
                </Link>
              )}
            </div>
          )}
        </div>
      </div>

    </>
  );
}
