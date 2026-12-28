import { tryGetProviderForPty } from './provider/registry'
import type { ProducerFlowRequestStatus } from './delivery/pty-producer-flow-control'

export function requestProducerFlow(
  id: string,
  operation: 'pauseProducer' | 'resumeProducer'
): ProducerFlowRequestStatus {
  const provider = tryGetProviderForPty(id)
  if (!provider) {
    return 'missing-provider'
  }
  const method = provider[operation]
  if (!method) {
    return 'unsupported'
  }
  // This confirms only that the provider method was invoked. Legacy providers
  // can silently ignore the request, and a daemon can auto-resume after 5s.
  method.call(provider, id)
  return 'method-invoked-unconfirmed'
}
