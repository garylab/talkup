import { HttpError } from "./api-helpers";
import {
  Input, CustomSource, type Source, MP4, WEBM, Output, BufferTarget,
  Mp4OutputFormat, WebMOutputFormat, EncodedAudioPacketSource, EncodedPacketSink,
} from 'mediabunny';

export function recordingSource(bucket: R2Bucket, key: string, object: R2Object) {
  return new CustomSource({
    getSize: () => object.size,
    prefetchProfile: 'network',
    read: async (start, end) => {
      const part = await bucket.get(key, {
        range: { offset: start, length: end - start },
        onlyIf: { etagMatches: object.etag },
      });
      if (!part || !('body' in part)) throw new Error('Recording changed during analysis.');
      return part.body;
    },
  });
}

/** Copy the encoded microphone track, including its original timing, without re-encoding. */
export async function extractVideoAudio(source: Source, maxBytes: number): Promise<File> {
  const input = new Input({ source, formats: [MP4, WEBM] });
  try {
    const track = await input.getPrimaryAudioTrack();
    const codec = await track?.getCodec();
    if (!track || !codec) throw new Error('No readable audio track in the recording.');
    const webm = codec === 'opus' || codec === 'vorbis';
    const target = new BufferTarget();
    const output = new Output({ target, format: webm ? new WebMOutputFormat() : new Mp4OutputFormat() });
    const audio = new EncodedAudioPacketSource(codec);
    const config = await track.getDecoderConfig();
    output.addAudioTrack(audio);
    await output.start();
    let first = true;
    let bytes = 0;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      bytes += packet.data.byteLength;
      if (bytes > maxBytes) throw new HttpError(413, '评分音轨超过 25 MB，请分段录制。');
      await audio.add(packet, first && config ? { decoderConfig: config } : undefined);
      first = false;
    }
    if (first) throw new Error('The audio track is empty.');
    await output.finalize();
    return new File([target.buffer!], webm ? 'audio.webm' : 'audio.m4a', { type: webm ? 'audio/webm' : 'audio/mp4' });
  } finally {
    input.dispose();
  }
}
