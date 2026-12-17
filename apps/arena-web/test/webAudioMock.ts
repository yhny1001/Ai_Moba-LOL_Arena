import { vi, type Mock } from 'vitest';

class Param {
  value = 1;
  targets: [number, number, number][] = [];
  cancelScheduledValues: Mock = vi.fn();
  setTargetAtTime(value: number, time: number, seconds: number) { this.targets.push([value,time,seconds]); }
}
class MockNode {
  destination?: MockNode;
  gain = new Param();
  pan = new Param();
  frequency = new Param();
  Q = new Param();
  disconnect: Mock = vi.fn();
  connect(node: MockNode) { this.destination = node; return node; }
}
export class Source extends MockNode {
  buffer?: MockBuffer;
  start: Mock = vi.fn();
  stop: Mock = vi.fn();
  loop = false;
  playbackRate = new Param();
  onended?: () => void;
}
export class MockBuffer {
  data: Float32Array;
  duration: number;
  constructor(length: number, rate: number) { this.data = new Float32Array(length); this.duration = length/rate; }
  getChannelData() { return this.data; }
}
export class MockContext {
  static latest: MockContext;
  currentTime = 0;
  state = 'suspended';
  destination = new MockNode();
  sources: Source[] = [];
  nodes: MockNode[] = [];
  onstatechange?: () => void;
  constructor() { MockContext.latest = this; }
  createBuffer = (_channels: number, length: number, rate: number) => new MockBuffer(length,rate);
  createGain = () => { const n = new MockNode(); this.nodes.push(n); return n; };
  createBiquadFilter = this.createGain;
  createStereoPanner = vi.fn(this.createGain);
  createBufferSource() { const s = new Source(); this.sources.push(s); this.nodes.push(s); return s; }
  decodeAudioData = vi.fn(async () => new MockBuffer(64,32));
  resume = vi.fn(async () => { this.state = 'running'; });
  suspend = vi.fn(async () => { this.state = 'suspended'; });
  close = vi.fn(async () => { this.state = 'closed'; });
}
