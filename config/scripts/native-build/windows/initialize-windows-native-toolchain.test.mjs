import { describe, expect, it } from 'vitest'
import { parseWindowsCompilerEnvironment } from './initialize-windows-native-toolchain.mjs'

function receipt(vscmdVersion) {
  return [
    'noise before the marker',
    'ORCA_WINDOWS_NATIVE_ENVIRONMENT',
    'VCINSTALLDIR=C:\\VS\\VC\\',
    `VSCMD_VER=${vscmdVersion}`,
    'VSCMD_ARG_TGT_ARCH=arm64',
    'WindowsSDKVersion=10.0.26100.0\\',
    'UNRELATED=ignored'
  ].join('\r\n')
}

describe('parseWindowsCompilerEnvironment', () => {
  it.each(['17.14.2', '18.0'])('accepts Visual Studio developer version %s', (version) => {
    const environment = parseWindowsCompilerEnvironment(receipt(version), 'arm64')
    expect(environment.VSCMD_VER).toBe(version)
    expect(environment.UNRELATED).toBeUndefined()
  })

  it.each(['18', 'latest'])('rejects malformed developer version %s', (version) => {
    expect(() => parseWindowsCompilerEnvironment(receipt(version), 'arm64')).toThrow(
      'invalid compiler or Windows SDK version'
    )
  })
})
