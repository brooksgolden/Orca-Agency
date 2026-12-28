import { RuntimeClientError } from '../runtime/connection/types'

export function getPrecheckOnlyFlag(flags: Map<string, string | boolean>): boolean | undefined {
  const value = flags.get('precheck-only')
  if (value === undefined) {
    return undefined
  }
  if (value === false || value === 'false') {
    return false
  }
  if (value !== true && value !== 'true') {
    throw new RuntimeClientError('invalid_argument', '--precheck-only must be true or false')
  }
  const command = flags.get('precheck')
  if (typeof command !== 'string' || !command.trim()) {
    throw new RuntimeClientError('invalid_argument', '--precheck-only=true requires --precheck')
  }
  return true
}
