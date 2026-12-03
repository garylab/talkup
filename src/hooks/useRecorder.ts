'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { cameraConstraints, videoProfile, type VideoProfile } from '@/lib/video-profile';
import { frameCamera } from '@/lib/framed-camera';
import type { RecordingType } from '@/types';

export type RecorderState = 'idle' | 'recording' | 'paused' | 'stopped';
export type RecordingFormat = 'mp4' | 'webm';

interface UseRecorderOptions {
  onDataAvailable?: (blob: Blob) => void;
  onRecordingComplete?: (blob: Blob, url: string, duration: number, format: RecordingFormat) => void;
}

interface UseRecorderReturn {
  state: RecorderState;
  duration: number;
  mediaStream: MediaStream | null;
  recordedBlob: Blob | null;
  recordedUrl: string | null;
  error: string | null;
  recordingType: RecordingType | null;
  recordingFormat: RecordingFormat | null;
  startRecording: (type: RecordingType, audioDeviceId?: string, facingMode?: string, profile?: VideoProfile) => Promise<void>;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => void;
  resetRecording: () => void;
  switchCamera: (useFrontCamera: boolean) => Promise<void>;
}

// Detect if browser supports MP4 recording (Safari)
function getBestCodec(type: RecordingType): { mimeType: string; format: RecordingFormat } {
  if (type === 'video') {
    // Try MP4/H.264 first (Safari, better iOS compatibility)
    const h264WithAudio = 'video/mp4;codecs=avc1,mp4a.40.2';
    if (MediaRecorder.isTypeSupported(h264WithAudio)) return { mimeType: h264WithAudio, format: 'mp4' };
    // Fall back to WebM/VP9 (Chrome, Firefox, Edge)
    if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
      return { mimeType: 'video/webm;codecs=vp9', format: 'webm' };
    }
    if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
      return { mimeType: 'video/webm;codecs=vp8', format: 'webm' };
    }
    if (MediaRecorder.isTypeSupported('video/mp4')) return { mimeType: 'video/mp4', format: 'mp4' };
    return { mimeType: 'video/webm', format: 'webm' };
  } else {
    // MPEG-4 Audio Object Type 2 is AAC-LC.
    if (MediaRecorder.isTypeSupported('audio/mp4;codecs=mp4a.40.2')) {
      return { mimeType: 'audio/mp4;codecs=mp4a.40.2', format: 'mp4' };
    }
    // Fall back to WebM/Opus (Chrome, Firefox, Edge)
    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
      return { mimeType: 'audio/webm;codecs=opus', format: 'webm' };
    }
    if (MediaRecorder.isTypeSupported('audio/webm')) {
      return { mimeType: 'audio/webm', format: 'webm' };
    }
    return { mimeType: '', format: 'webm' };
  }
}

export function useRecorder({ onDataAvailable, onRecordingComplete }: UseRecorderOptions = {}): UseRecorderReturn {
  const [state, setState] = useState<RecorderState>('idle');
  const [duration, setDuration] = useState(0);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null); // For preview
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recordingType, setRecordingType] = useState<RecordingType | null>(null);
  const [recordingFormat, setRecordingFormat] = useState<RecordingFormat | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null); // The stream being recorded (don't modify!)
  const starting = useRef(false);
  const mounted = useRef(true);
  const releaseFrame = useRef<(() => void) | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const startTimeRef = useRef<number>(0);
  const pausedDurationRef = useRef<number>(0);
  const finalDurationRef = useRef<number>(0);
  const onRecordingCompleteRef = useRef(onRecordingComplete);
  
  // Keep the callback ref updated
  useEffect(() => {
    onRecordingCompleteRef.current = onRecordingComplete;
  }, [onRecordingComplete]);

  // Store values in refs for cleanup on unmount only
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedUrlRef = useRef<string | null>(null);

  // Keep refs in sync
  useEffect(() => {
    mediaStreamRef.current = mediaStream;
  }, [mediaStream]);

  useEffect(() => {
    recordedUrlRef.current = recordedUrl;
  }, [recordedUrl]);

  // Cleanup on unmount only
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      releaseFrame.current?.();
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(track => track.stop());
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach(track => track.stop());
      }
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
      }
    };
  }, []);

  const startTimer = useCallback(() => {
    startTimeRef.current = Date.now() - pausedDurationRef.current * 1000;
    timerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
      setDuration(elapsed);
    }, 100);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startRecording = useCallback(async (type: RecordingType, audioDeviceId?: string, facingMode?: string, profile = videoProfile('practice', 'portrait')) => {
    if (starting.current || (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive')) return;
    starting.current = true;
    try {
      setError(null);
      const chunks: Blob[] = [];
      setRecordingType(type);

      // Use specified microphone or default
      const audioConstraints: MediaTrackConstraints = {};
      if (audioDeviceId) audioConstraints.deviceId = { exact: audioDeviceId };
      audioConstraints.channelCount = { ideal: 1 };

      // Build video constraints with facingMode
      let videoConstraints: MediaTrackConstraints | boolean = false;
      if (type === 'video') {
        videoConstraints = cameraConstraints(profile, facingMode || 'user');
      }

      const constraints: MediaStreamConstraints = {
        audio: audioConstraints,
        video: videoConstraints,
      };

      console.log('[useRecorder] Requesting media with constraints:', JSON.stringify(constraints));
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!mounted.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      
      // Store the recording stream (don't modify this while recording!)
      recordingStreamRef.current = stream;
      // Also use it for preview initially
      const framed = type === 'video' ? await frameCamera(stream, profile) : null;
      if (!mounted.current) {
        framed?.release();
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      releaseFrame.current = framed?.release ?? null;
      const capture = framed?.stream ?? stream;
      setMediaStream(capture);

      // Get best codec for this browser (MP4 for Safari, WebM for others)
      const { mimeType, format } = getBestCodec(type);

      const options: MediaRecorderOptions = mimeType ? { mimeType } : {};
      options.audioBitsPerSecond = type === 'video' ? profile.audioBitsPerSecond : 64_000;
      if (type === 'video') options.videoBitsPerSecond = profile.videoBitsPerSecond;
      const mediaRecorder = new MediaRecorder(capture, options);
      mediaRecorderRef.current = mediaRecorder;

      const finalMimeType = mediaRecorder.mimeType || mimeType || `${type}/${format}`;
      const finalFormat = finalMimeType.includes('mp4') ? 'mp4' : format;
      setRecordingFormat(finalFormat);

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunks, { type: finalMimeType });
        releaseFrame.current?.();
        releaseFrame.current = null;
        stream.getTracks().forEach(track => track.stop());
        if (mediaStreamRef.current !== stream) mediaStreamRef.current?.getTracks().forEach(track => track.stop());
        recordingStreamRef.current = null;
        setMediaStream(null);
        setState('stopped');
        stopTimer();
        if (!blob.size) {
          setError('The camera returned an empty recording. Please record again.');
          return;
        }
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setRecordedUrl(url);
        onDataAvailable?.(blob);
        // Auto-save callback with format info
        onRecordingCompleteRef.current?.(blob, url, finalDurationRef.current, finalFormat);
      };

      mediaRecorder.start(1000); // Collect data every second
      setState('recording');
      pausedDurationRef.current = 0;
      startTimer();
    } catch (err) {
      releaseFrame.current?.();
      releaseFrame.current = null;
      recordingStreamRef.current?.getTracks().forEach(track => track.stop());
      recordingStreamRef.current = null;
      setMediaStream(null);
      const message = err instanceof Error ? err.message : 'Failed to start recording';
      setError(message);
      console.error('Recording error:', err);
    } finally {
      starting.current = false;
    }
  }, [onDataAvailable, startTimer, stopTimer]);

  // Switch camera (front/back) while recording
  // This creates a NEW preview stream without affecting the recording stream.
  // The recording continues from the original camera.
  const switchCamera = useCallback(async (useFrontCamera: boolean) => {
    if (recordingType !== 'video' || (state !== 'recording' && state !== 'paused')) {
      return;
    }

    try {
      const facingMode = useFrontCamera ? 'user' : 'environment';
      console.log('[useRecorder] Switching camera preview to:', facingMode);
      
      // Stop old preview stream if it's different from recording stream
      if (mediaStream && mediaStream !== recordingStreamRef.current) {
        mediaStream.getTracks().forEach(track => track.stop());
      }
      
      // Get new stream for preview with different facing mode
      const newPreviewStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false, // Audio comes from recording stream
      });
      
      console.log('[useRecorder] Got new preview stream');
      
      // Set the new preview stream (recording stream is untouched)
      setMediaStream(newPreviewStream);
      
      console.log('[useRecorder] Camera preview switched successfully');
      console.log('[useRecorder] Note: Recording continues from original camera');
    } catch (err) {
      console.error('[useRecorder] Failed to switch camera:', err);
    }
  }, [mediaStream, recordingType, state]);

  const pauseRecording = useCallback(() => {
    if (mediaRecorderRef.current && state === 'recording') {
      mediaRecorderRef.current.pause();
      setState('paused');
      stopTimer();
      pausedDurationRef.current = duration;
    }
  }, [state, duration, stopTimer]);

  const resumeRecording = useCallback(() => {
    if (mediaRecorderRef.current && state === 'paused') {
      mediaRecorderRef.current.resume();
      setState('recording');
      startTimer();
    }
  }, [state, startTimer]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive' && (state === 'recording' || state === 'paused')) {
      // Capture final duration before stopping
      finalDurationRef.current = duration;
      mediaRecorderRef.current.stop();
      
      // Keep the camera and microphone alive until the final data event.
      stopTimer();
    }
  }, [state, stopTimer, duration]);

  const resetRecording = useCallback(() => {
    // Stop preview stream
    if (mediaStream) {
      mediaStream.getTracks().forEach(track => track.stop());
    }
    // Stop recording stream if still active
    if (recordingStreamRef.current) {
      recordingStreamRef.current.getTracks().forEach(track => track.stop());
      recordingStreamRef.current = null;
    }
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
    }
    setMediaStream(null);
    setRecordedBlob(null);
    setRecordedUrl(null);
    setDuration(0);
    setState('idle');
    setError(null);
    setRecordingType(null);
    setRecordingFormat(null);
    pausedDurationRef.current = 0;
  }, [mediaStream, recordedUrl]);

  return {
    state,
    duration,
    mediaStream,
    recordedBlob,
    recordedUrl,
    error,
    recordingType,
    recordingFormat,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    resetRecording,
    switchCamera,
  };
}
