#include <napi.h>
#include <windows.h>

#include <powrprof.h>

#include <cstdint>
#include <string>

namespace {

// Windows FILETIME counts 100 ns ticks from 1601; this is the offset to the Unix epoch.
constexpr std::uint64_t kWindowsEpochOffset100Ns = 116444736000000000ULL;
constexpr std::uint64_t kHundredNsPerMillisecond = 10000ULL;

// Same conversion as the process-tree patch, so creation times compare exactly.
std::int64_t UnixMsFromFileTime(std::uint64_t filetime) {
  if (filetime < kWindowsEpochOffset100Ns) {
    return 0;
  }
  return static_cast<std::int64_t>((filetime - kWindowsEpochOffset100Ns) / kHundredNsPerMillisecond);
}

// Checked so a reused pid cannot receive the setting.
bool MatchesCreationTime(HANDLE handle, std::int64_t creationTimeMs) {
  FILETIME created = {};
  FILETIME exited = {};
  FILETIME kernel = {};
  FILETIME user = {};
  if (!GetProcessTimes(handle, &created, &exited, &kernel, &user)) {
    return false;
  }
  ULARGE_INTEGER ticks = {};
  ticks.LowPart = created.dwLowDateTime;
  ticks.HighPart = created.dwHighDateTime;
  return UnixMsFromFileTime(ticks.QuadPart) == creationTimeMs;
}

bool ValidPid(double pid) {
  return pid >= 1 && pid <= 4294967295.0 && pid == static_cast<double>(static_cast<DWORD>(pid));
}

struct PowerRequestType {
  std::uint32_t bit;
  POWER_REQUEST_TYPE type;
  const char* setFailure;
};

// Bits match POWER_REQUEST_* in index.js.
constexpr PowerRequestType kRequestTypes[] = {
    {1, PowerRequestSystemRequired, "PowerSetRequest(SystemRequired)"},
    {2, PowerRequestDisplayRequired, "PowerSetRequest(DisplayRequired)"},
    {4, PowerRequestExecutionRequired, "PowerSetRequest(ExecutionRequired)"},
};

struct PowerRequest {
  HANDLE handle = nullptr;
  std::uint32_t types = 0;
};

void Release(PowerRequest* request) {
  if (!request->handle) {
    return;
  }
  for (const auto& entry : kRequestTypes) {
    if (request->types & entry.bit) {
      PowerClearRequest(request->handle, entry.type);
    }
  }
  CloseHandle(request->handle);
  request->handle = nullptr;
  request->types = 0;
}

Napi::Value ThrowWin32(Napi::Env env, const char* call, DWORD code) {
  Napi::Error::New(env, std::string(call) + " failed (" + std::to_string(code) + ")")
      .ThrowAsJavaScriptException();
  return env.Undefined();
}

Napi::Value AcquirePowerRequest(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  if (info.Length() < 2 || !info[0].IsString() || !info[1].IsNumber()) {
    Napi::TypeError::New(env, "acquirePowerRequest(reason: string, types: number)")
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }
  std::u16string reason = info[0].As<Napi::String>().Utf16Value();
  const auto types = info[1].As<Napi::Number>().Uint32Value();

  REASON_CONTEXT context = {};
  context.Version = POWER_REQUEST_CONTEXT_VERSION;
  context.Flags = POWER_REQUEST_CONTEXT_SIMPLE_STRING;
  context.Reason.SimpleReasonString = reinterpret_cast<LPWSTR>(reason.data());

  auto* request = new PowerRequest();
  const HANDLE handle = PowerCreateRequest(&context);
  if (handle == nullptr || handle == INVALID_HANDLE_VALUE) {
    const DWORD code = GetLastError();
    delete request;
    return ThrowWin32(env, "PowerCreateRequest", code);
  }
  request->handle = handle;

  for (const auto& entry : kRequestTypes) {
    if (!(types & entry.bit)) {
      continue;
    }
    if (!PowerSetRequest(handle, entry.type)) {
      const DWORD code = GetLastError();
      Release(request);
      delete request;
      return ThrowWin32(env, entry.setFailure, code);
    }
    request->types |= entry.bit;
  }

  // The finalizer releases a request whose owner was collected without releasing it.
  return Napi::External<PowerRequest>::New(env, request, [](Napi::Env, PowerRequest* held) {
    Release(held);
    delete held;
  });
}

Napi::Value ReleasePowerRequest(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsExternal()) {
    Napi::TypeError::New(env, "releasePowerRequest(request)").ThrowAsJavaScriptException();
    return env.Undefined();
  }
  Release(info[0].As<Napi::External<PowerRequest>>().Data());
  return env.Undefined();
}

Napi::Value IsModernStandbyCapable(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  SYSTEM_POWER_CAPABILITIES capabilities = {};
  if (!GetPwrCapabilities(&capabilities)) {
    return env.Null();
  }
  return Napi::Boolean::New(env, capabilities.AoAc != FALSE);
}

// Marks a process HighQoS (enabled) or restores the Windows default (disabled); children do not inherit it.
Napi::Value SetProcessFullSpeed(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  if (info.Length() < 3 || !info[0].IsNumber() || !info[1].IsNumber() || !info[2].IsBoolean()) {
    Napi::TypeError::New(env, "setProcessFullSpeed(pid: number, creationTimeMs: number, enabled: boolean)")
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }
  const double pidValue = info[0].As<Napi::Number>().DoubleValue();
  const auto creationTimeMs = info[1].As<Napi::Number>().Int64Value();
  const bool enabled = info[2].As<Napi::Boolean>().Value();
  if (!ValidPid(pidValue)) {
    return Napi::Boolean::New(env, false);
  }
  const HANDLE handle = OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION,
                                    FALSE, static_cast<DWORD>(pidValue));
  if (handle == nullptr) {
    return Napi::Boolean::New(env, false);
  }
  bool ok = false;
  if (MatchesCreationTime(handle, creationTimeMs)) {
    PROCESS_POWER_THROTTLING_STATE state = {};
    state.Version = 1;
    state.ControlMask = enabled ? PROCESS_POWER_THROTTLING_EXECUTION_SPEED : 0;
    state.StateMask = 0;
    ok = SetProcessInformation(handle, ProcessPowerThrottling, &state, sizeof(state)) != FALSE;
  }
  CloseHandle(handle);
  return Napi::Boolean::New(env, ok);
}

// Reads the HighQoS state back; null when the process cannot be opened or queried.
Napi::Value IsProcessFullSpeed(const Napi::CallbackInfo& info) {
  const auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsNumber()) {
    Napi::TypeError::New(env, "isProcessFullSpeed(pid: number)").ThrowAsJavaScriptException();
    return env.Undefined();
  }
  const double pidValue = info[0].As<Napi::Number>().DoubleValue();
  if (!ValidPid(pidValue)) {
    return env.Null();
  }
  const HANDLE handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE,
                                    static_cast<DWORD>(pidValue));
  if (handle == nullptr) {
    return env.Null();
  }
  PROCESS_POWER_THROTTLING_STATE state = {};
  state.Version = 1;
  const BOOL read = GetProcessInformation(handle, ProcessPowerThrottling, &state, sizeof(state));
  CloseHandle(handle);
  if (!read) {
    return env.Null();
  }
  const bool fullSpeed = (state.ControlMask & PROCESS_POWER_THROTTLING_EXECUTION_SPEED) != 0 &&
                         (state.StateMask & PROCESS_POWER_THROTTLING_EXECUTION_SPEED) == 0;
  return Napi::Boolean::New(env, fullSpeed);
}

}  // namespace

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("acquirePowerRequest", Napi::Function::New(env, AcquirePowerRequest));
  exports.Set("releasePowerRequest", Napi::Function::New(env, ReleasePowerRequest));
  exports.Set("isModernStandbyCapable", Napi::Function::New(env, IsModernStandbyCapable));
  exports.Set("setProcessFullSpeed", Napi::Function::New(env, SetProcessFullSpeed));
  exports.Set("isProcessFullSpeed", Napi::Function::New(env, IsProcessFullSpeed));
  return exports;
}

NODE_API_MODULE(orca_windows_power, Init)
