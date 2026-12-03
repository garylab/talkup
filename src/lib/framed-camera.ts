import type { VideoProfile } from './video-profile';

// Some cameras only deliver landscape or 4:3 frames. Crop those cameras to
// the selected frame before encoding; a CSS crop alone wouldn't reach the file.
export async function frameCamera(camera: MediaStream, profile: VideoProfile) {
  const source = document.createElement('video');
  source.muted = true;
  source.playsInline = true;
  source.srcObject = camera;
  await source.play();
  const canvas = document.createElement('canvas');
  canvas.width = profile.width;
  canvas.height = profile.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot frame the camera on this device.');
  function draw() {
    if (!ctx || !source.videoWidth || !source.videoHeight) return;
    const scale = Math.max(canvas.width / source.videoWidth, canvas.height / source.videoHeight);
    const w = source.videoWidth * scale;
    const h = source.videoHeight * scale;
    ctx.drawImage(source, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  }
  draw();
  const framed = canvas.captureStream(profile.fps);
  const timer = window.setInterval(draw, 1000 / profile.fps);
  const stream = new MediaStream([...framed.getVideoTracks(), ...camera.getAudioTracks()]);
  return { stream, release() {
    window.clearInterval(timer);
    framed.getVideoTracks().forEach(track => track.stop());
    source.pause();
    source.srcObject = null;
  } };
}
