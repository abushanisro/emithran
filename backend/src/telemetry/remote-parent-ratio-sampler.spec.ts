import {
  ROOT_CONTEXT,
  SamplingDecision,
  SpanKind,
  TraceFlags,
  trace,
} from '@opentelemetry/api';
import { AlwaysOnSampler } from '@opentelemetry/sdk-trace';

import { RemoteParentRatioSampler } from './remote-parent-ratio-sampler';

const remote = (flags: number) =>
  trace.setSpanContext(ROOT_CONTEXT, {
    traceId: '00000000000000000000000000000001',
    spanId: '0000000000000001',
    traceFlags: flags,
    isRemote: true,
  });
const decide = (sampler: RemoteParentRatioSampler, ctx = ROOT_CONTEXT) =>
  sampler.shouldSample(
    ctx,
    '00000000000000000000000000000001',
    'x',
    SpanKind.SERVER,
    {},
    [],
  ).decision;

describe('RemoteParentRatioSampler', () => {
  it('draws a remote parent at random, ignoring its trace id and its sampled flag', () => {
    const low = new RemoteParentRatioSampler(0.1, new AlwaysOnSampler(), () => 0.5);
    expect(decide(low, remote(TraceFlags.SAMPLED))).toBe(SamplingDecision.NOT_RECORD);
    const lucky = new RemoteParentRatioSampler(0.1, new AlwaysOnSampler(), () => 0.05);
    expect(decide(lucky, remote(TraceFlags.NONE))).toBe(
      SamplingDecision.RECORD_AND_SAMPLED,
    );
  });

  it('leaves every other span to the inner sampler', () => {
    const sampler = new RemoteParentRatioSampler(0, new AlwaysOnSampler(), () => 0.5);
    expect(decide(sampler)).toBe(SamplingDecision.RECORD_AND_SAMPLED);
  });
});
