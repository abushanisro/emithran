import {
  isSpanContextValid,
  SamplingDecision,
  trace,
  type Attributes,
  type Context,
  type Link,
  type SpanKind,
} from '@opentelemetry/api';
import type { Sampler, SamplingResult } from '@opentelemetry/sdk-trace';

export class RemoteParentRatioSampler implements Sampler {
  constructor(
    private readonly ratio: number,
    private readonly inner: Sampler,
    private readonly random: () => number = Math.random,
  ) {}

  shouldSample(
    context: Context,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes: Attributes,
    links: Link[],
  ): SamplingResult {
    const parent = trace.getSpanContext(context);
    if (parent && isSpanContextValid(parent) && parent.isRemote) {
      return {
        decision:
          this.random() < this.ratio
            ? SamplingDecision.RECORD_AND_SAMPLED
            : SamplingDecision.NOT_RECORD,
      };
    }
    return this.inner.shouldSample(
      context,
      traceId,
      spanName,
      spanKind,
      attributes,
      links,
    );
  }

  toString(): string {
    return `RemoteParentRatioSampler{${this.ratio}}`;
  }
}
