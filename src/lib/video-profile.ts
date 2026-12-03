export type VideoQuality = 'practice' | 'publish';
export type VideoOrientation = 'portrait' | 'landscape';

export function videoProfile(quality: VideoQuality, orientation: VideoOrientation) {
  const hd = quality === 'publish';
  const short = hd ? 1080 : 720;
  const long = hd ? 1920 : 1280;
  return {
    width: orientation === 'portrait' ? short : long,
    height: orientation === 'portrait' ? long : short,
    fps: hd ? 30 : 24,
    videoBitsPerSecond: hd ? 8_000_000 : 1_500_000,
    audioBitsPerSecond: hd ? 128_000 : 64_000,
  };
}

export type VideoProfile = ReturnType<typeof videoProfile>;

export function cameraConstraints(profile: VideoProfile, facingMode: string): MediaTrackConstraints {
  return {
    facingMode,
    width: { ideal: profile.width },
    height: { ideal: profile.height },
    aspectRatio: { ideal: profile.width / profile.height },
    frameRate: { ideal: profile.fps, max: profile.fps },
  };
}
