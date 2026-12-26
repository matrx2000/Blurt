import type { ToCapture } from '../worker/protocol.ts';
import captureWorkletUrl from './capture-worklet.ts?worker&url';

/**
 * The microphone. It is opened when recording starts and closed the moment it stops, so the browser's
 * recording indicator is only on while the key is held.
 */
export class Microphone {
  private context: AudioContext | undefined;
  private node: AudioWorkletNode | undefined;
  private stream: MediaStream | undefined;
  private source: MediaStreamAudioSourceNode | undefined;

  /** Sets up the audio thread once. Returns the rate the sound card delivers. */
  async prepare(): Promise<number> {
    if (!this.context) {
      const context = new AudioContext({ latencyHint: 'interactive' });
      await context.audioWorklet.addModule(captureWorkletUrl);
      this.node = new AudioWorkletNode(context, 'capture', { numberOfInputs: 1, numberOfOutputs: 0 });
      this.context = context;
    }
    return this.context.sampleRate;
  }

  /** Where the audio thread sends the audio: the other end of this port belongs to the speech worker. */
  sendTo(port: MessagePort): void {
    this.tell({ type: 'port', port }, [port]);
  }

  /** Opens the microphone (a chosen one, or the system's default) and starts recording. */
  async start(deviceId = ''): Promise<void> {
    const context = this.context;
    if (!context || !this.node) throw new Error('The microphone was not prepared.');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser offers no microphone access here.');
    const audio: MediaTrackConstraints = { channelCount: 1 };
    if (deviceId) audio.deviceId = { exact: deviceId };
    const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    if (context.state !== 'running') await context.resume();
    this.stream = stream;
    this.source = context.createMediaStreamSource(stream);
    this.source.connect(this.node);
    this.tell({ type: 'start' });
  }

  /** Ends the recording (the audio thread sends what it still holds, then an end mark) and lets go of the microphone. */
  stop(): void {
    this.tell({ type: 'stop' });
    this.source?.disconnect();
    this.source = undefined;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = undefined;
  }

  get recording(): boolean {
    return this.stream !== undefined;
  }

  private tell(message: ToCapture, transfer: Transferable[] = []): void {
    this.node?.port.postMessage(message, transfer);
  }
}
